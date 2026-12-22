import json
import shutil
import sqlite3
import subprocess
import tarfile
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from check_account import procedure
from check_consent import check as check_consent
from integration import launch, query, stream_workflow
from package_local import ARCHIVE, NAME


def recovery(binaries: Path, state: Path, root: Path, did: str) -> None:
    server = str(binaries / "server")
    original = [server, "local", did]
    pin = root / "trusted.pub"
    shutil.copyfile(state / "mldsa.pub", pin)
    with launch(original, state) as url:
        head = json.loads(query(url, "sync.getLatestCommit", {"did": did}))
        # A real challenge ensures the second DELETE has work to do.
        address = urlsplit(url)
        with closing(
            HTTPConnection(address.hostname, address.port, timeout=5)
        ) as client:
            client.request(
                "POST",
                "/oauth/par",
                "",
                {"Content-Type": "application/x-www-form-urlencoded"},
            )
            response = client.getresponse()
            assert response.status == 400 and response.getheader("DPoP-Nonce")
            response.read()
    restored = shutil.copytree(state, root / "recovery")
    client_data = json.loads((restored / "client.json").read_bytes())
    blob = restored / "blobs" / client_data["cid"]
    data = blob.read_bytes()
    command = [server, "recover", did, head["cid"], str(pin)]

    def expect(status: int, args: list[str] = command) -> None:
        result = subprocess.run(
            args, check=False, cwd=restored, capture_output=True, timeout=15
        )
        assert result.returncode == status, (status, result.returncode)
        assert not result.stdout and not result.stderr

    with closing(sqlite3.connect(restored / "repo.sqlite")) as db:

        def counts() -> tuple[int, int]:
            return db.execute(
                "SELECT (SELECT count(*) FROM session_v1), (SELECT count(*) FROM ticket_v1)"
            ).fetchone()

        initial = counts()
        assert all(initial)
        expect(4, [*command[:3], client_data["root"], str(pin)])
        expect(4, [*command[:4], str(restored / "tls.crt")])
        expect(4, [*command[:2], "did:web:wrong.test", *command[3:]])
        blob.write_bytes(data[:-1])
        expect(8)
        blob.write_bytes(data)
        db.execute(
            "CREATE TRIGGER stop_recovery BEFORE DELETE ON ticket_v1 BEGIN SELECT RAISE(ABORT,'rollback'); END"
        )
        expect(5)
        assert counts() == initial
        db.execute("DROP TRIGGER stop_recovery")
        expect(0)
        assert counts() == (0, 0)
        expect(0)

    secrets = ("access.token", "app-password", "session.key")
    wrapper = [binaries / "recover.sh", restored, did, head["cid"], pin]
    invalid = [*wrapper[:-2], client_data["root"], pin]
    assert subprocess.run(invalid, check=False, timeout=15).returncode == 4
    for name in secrets:
        assert (state / name).read_bytes() == (restored / name).read_bytes()
    subprocess.run(wrapper, check=True, timeout=15)
    for name in secrets:
        file = restored / name
        assert file.read_bytes() != (state / name).read_bytes()
        assert file.stat().st_mode & 0o777 == 0o600
    assert not list(restored.glob(".restore.*"))
    with launch(original, restored) as url:
        assert json.loads(query(url, "sync.getLatestCommit", {"did": did})) == head
        procedure(
            url,
            "createSession",
            "",
            {
                "identifier": did,
                "password": (state / "app-password").read_text().strip(),
            },
            401,
        )
        procedure(
            url,
            "deactivateAccount",
            (state / "access.token").read_text().strip(),
            {},
            401,
        )
        subprocess.run(
            ["node", "tools/pds/client.mjs", url, restored, "recovered"],
            check=True,
            timeout=20,
        )
    print(
        "Verified pinned recovery, rollback, session invalidation and signed writes after restore"
    )


def check() -> None:
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(root, filter="data")
        binaries = root / NAME / "bin"
        check_consent(False, root / NAME)
        stream_workflow(binaries / "server", binaries / "init-local.sh")
        state = root / "account"
        env = {"PATH": "/usr/bin:/bin"}
        subprocess.run(
            [binaries / "init-local.sh", state], cwd=root, env=env, check=True
        )
        args = [str(binaries / "server"), "local", "did:web:repository.test"]
        for phase in ("create", "resume"):
            if phase == "resume":
                recovery(binaries, state, root, args[-1])
                state = shutil.copytree(state, root / "restored")
            with launch(args, state) as url:
                subprocess.run(
                    ["node", "tools/pds/client.mjs", url, state, phase],
                    check=True,
                    timeout=20,
                )
    print("Extracted package passed image publishing and offline restore")


if __name__ == "__main__":
    check()
