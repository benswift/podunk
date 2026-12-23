"""Move records and image bytes from the official PDS to a new local signer."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from integration import launch


def client(url: str, root: Path, phase: str) -> None:
    run(["node", "tools/pds/migration.mjs", url, root, phase], check=True, timeout=20)


def check() -> None:
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        with launch(["node", "tools/pds/start.mjs", tmp, "relay"]) as url:
            client(url, root, "source")
        print("Verified official signed repository and downloaded its image")
        source = json.loads((root / "session.json").read_bytes())
        meta = json.loads((root / "metadata.json").read_bytes())
        dest = root / "destination"
        run(["sh", "tools/init-local.sh", dest, "repository.test"], check=True)
        server = str(Path(".work/server").resolve())
        archive = root / "source.car"
        did = source["did"]
        args = [server, "import", did, source["signing"], meta["head"], str(archive)]

        def expect(command: list[str], status: int) -> None:
            result = run(command, check=False, cwd=dest, timeout=15)
            assert result.returncode == status, (result.returncode, status)

        expect([*args[:2], "did:web:other.test", *args[3:]], 4)
        expect([*args[:3], meta["unrelated"], *args[4:]], 4)
        expect([*args[:4], meta["cid"], str(archive)], 4)
        # A malformed CID is a usage error, whatever the archive holds.
        expect([*args[:4], "bafy", str(archive)], 2)
        damaged = root / "truncated.car"
        damaged.write_bytes(archive.read_bytes()[:-1])
        expect([*args[:-1], str(damaged)], 4)
        expect(args, 8)
        blob = dest / "blobs" / meta["cid"]
        blob.write_bytes(b"damaged")
        expect(args, 8)
        assert not (dest / "repo.sqlite").exists()
        blob.write_bytes((root / "pixel").read_bytes())
        # A mismatched local attestation key must fail before any head is stored.
        trusted = dest / "mldsa.pub"
        original = trusted.read_bytes()
        trusted.write_bytes(original[:-1])
        expect(args, 5)
        assert not (dest / "repo.sqlite").exists()
        trusted.write_bytes(original)
        with closing(sqlite3.connect(dest / "repo.sqlite")) as db:
            db.execute("BEGIN EXCLUSIVE")
            expect(args, 5)
            db.rollback()
            expect(args, 0)
            expect(args, 6)
            assert db.execute("SELECT COUNT(*) FROM history_v1").fetchone() == (1,)
            assert db.execute("SELECT COUNT(*) FROM history_time_v1").fetchone() == (1,)

        for phase in ("destination", "restart"):
            with launch([server, "local", did], dest) as url:
                client(url, root, phase)
            expect(args, 6)
    print(
        "Preserved the MST root and image, rejected overwrites and verified new writes after restart"
    )


if __name__ == "__main__":
    check()
