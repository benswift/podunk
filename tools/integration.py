import base64
import json
import sqlite3
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from selectors import EVENT_READ, DefaultSelector
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlsplit

DESCRIBE = "/xrpc/com.atproto.server.describeServer"


@contextmanager
def launch(args: list[str], cwd: Path | None = None) -> Iterator[str]:
    with launch_process(args, cwd) as (address, _):
        yield address


@contextmanager
def launch_process(
    args: list[str], cwd: Path | None = None
) -> Iterator[tuple[str, int]]:
    with subprocess.Popen(
        args, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
    ) as proc:
        assert proc.stdout and proc.stdin
        try:
            with DefaultSelector() as selector:
                selector.register(proc.stdout, EVENT_READ)
                if not selector.select(20):
                    raise TimeoutError("No server address after 20 seconds")
            address = proc.stdout.readline().strip()
            if not address:
                raise RuntimeError(f"No address from {args[0]}")
            yield address, proc.pid
        finally:
            proc.stdin.close()
            if args[0] != "node":
                proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise


def exercise(address: str) -> None:
    url = urlsplit(address)
    if url.scheme != "http" or url.hostname != "127.0.0.1" or not url.port:
        raise ValueError("Supply an isolated loopback HTTP URL")
    for method, path in [
        ("GET", DESCRIBE),
        ("POST", DESCRIBE),
        ("GET", "/xrpc/com.example.missing"),
    ]:
        conn = HTTPConnection(url.hostname, url.port, timeout=5)
        try:
            conn.request(method, path, headers={"Connection": "close"})
            response = conn.getresponse()
            raw = response.read()
            assert response.headers.get_content_type() == "application/json", (
                response.headers
            )
            if response.getheader("Content-Length") is not None:
                assert int(response.getheader("Content-Length")) == len(raw)
            result = json.loads(raw)
            if method == "GET" and path == DESCRIBE:
                assert response.status == 200, (response.status, result)
                assert result["did"].startswith("did:web:localhost")
                assert isinstance(result["availableUserDomains"], list)
                assert all(
                    domain.startswith(".") for domain in result["availableUserDomains"]
                )
            else:
                assert response.status == 400, (response.status, result)
                assert result["error"] == "InvalidRequest" and result["message"]
            print(method, path, response.status)
        finally:
            conn.close()


def query(
    address: str,
    method: str,
    params: dict[str, str],
    status: int = 200,
    media: str = "application/json",
) -> bytes:
    """GET an XRPC query without credentials."""
    url = urlsplit(address)
    assert url.hostname == "127.0.0.1" and url.port
    conn = HTTPConnection(url.hostname, url.port, timeout=5)
    try:
        conn.request(
            "GET",
            f"/xrpc/com.atproto.{method}?{urlencode(params)}",
            headers={"Connection": "close"},
        )
        response = conn.getresponse()
        raw = response.read()
        assert response.status == status, (method, response.status, raw[:200])
        assert response.headers.get_content_type() == media
        if response.getheader("Content-Length") is not None:
            assert int(response.getheader("Content-Length")) == len(raw)
        return raw
    finally:
        conn.close()


def snapshots() -> None:
    examples = json.loads(
        subprocess.check_output(["node", "tools/reference/repo.mjs"], timeout=20)
    )
    assert len(examples) == 6
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "repo.car"
        for sample in examples:
            archive = base64.b64decode(sample["car"], validate=True)
            path.write_bytes(archive)
            did = sample["did"]
            args = [".work/server", did, sample["key"], str(path)]
            owner = {"did": did}
            head = {"cid": sample["root"], "rev": sample["rev"]}
            with launch(args) as url:
                assert json.loads(query(url, "sync.getLatestCommit", owner)) == head
                assert (
                    query(url, "sync.getRepo", owner, media="application/vnd.ipld.car")
                    == archive
                )
                for name, value in sample["records"].items():
                    collection, key = name.split("/")
                    params = {"repo": did, "collection": collection, "rkey": key}
                    cid = sample["cids"][name]
                    expected = {"cid": cid, "uri": f"at://{did}/{name}", "value": value}
                    for filters in [{}, {"cid": cid}]:
                        assert (
                            json.loads(query(url, "repo.getRecord", params | filters))
                            == expected
                        )
                    assert (
                        json.loads(
                            query(
                                url,
                                "repo.getRecord",
                                params | {"cid": head["cid"]},
                                400,
                            )
                        )["error"]
                        == "RecordNotFound"
                    )
                for method, params, error in [
                    (
                        "repo.getRecord",
                        {
                            "repo": did,
                            "collection": "app.example.record",
                            "rkey": "absent",
                        },
                        "RecordNotFound",
                    ),
                    (
                        "repo.getRecord",
                        {
                            "repo": did,
                            "collection": "app.example.record",
                            "rkey": "invalid/key",
                        },
                        "InvalidRequest",
                    ),
                    (
                        "sync.getLatestCommit",
                        {"did": "did:web:other.test"},
                        "RepoNotFound",
                    ),
                    (
                        "sync.getRepo",
                        owner | {"since": sample["rev"]},
                        "InvalidRequest",
                    ),
                ]:
                    body = json.loads(query(url, method, params, 400))
                    assert body["error"] == error and body["message"]
            with launch(args) as url:
                assert json.loads(query(url, "sync.getLatestCommit", owner)) == head
            for rejected in [
                [args[0], "did:web:other.test", *args[2:]],
                [
                    args[0],
                    did,
                    examples[-1 if sample["key"] == examples[0]["key"] else 0]["key"],
                    str(path),
                ],
            ]:
                result = subprocess.run(
                    rejected, check=False, timeout=5, capture_output=True
                )
                assert result.returncode == 4 and not result.stdout
            path.write_bytes(archive[:-1])
            result = subprocess.run(args, check=False, timeout=5, capture_output=True)
            assert result.returncode == 4 and not result.stdout
    print(
        "Verified HTTP reads, restart and truncated archive rejection for six signed repositories"
    )


def post(
    address: str, operation: str, token: str, data: dict[str, object], status: int = 200
) -> dict:
    """Call a com.atproto.repo procedure."""
    url = urlsplit(address)
    assert url.hostname == "127.0.0.1" and url.port
    conn = HTTPConnection(url.hostname, url.port, timeout=5)
    try:
        headers = {"Content-Type": "application/json", "Connection": "close"}
        if token:
            headers["Authorization"] = "Bearer " + token
        conn.request(
            "POST", "/xrpc/com.atproto.repo." + operation, json.dumps(data), headers
        )
        response = conn.getresponse()
        raw = response.read()
        assert response.status == status, (operation, response.status, raw[:200])
        assert response.headers.get_content_type() == "application/json"
        result = json.loads(raw)
        if status != 200:
            assert result["error"] and result["message"]
        return result
    finally:
        conn.close()


def workflow(url: str, did: str, token: str) -> tuple[str, str]:
    collection = "app.example.record"
    target = {"repo": did, "collection": collection, "rkey": "shared"}
    first = {"$type": collection, "text": "first"}
    second = {"$type": collection, "text": "second"}
    made = post(url, "createRecord", token, target | {"record": first})
    assert made["uri"] == f"at://{did}/{collection}/shared"
    assert json.loads(query(url, "repo.getRecord", target)) == {
        "uri": made["uri"],
        "cid": made["cid"],
        "value": first,
    }
    replaced = post(
        url, "putRecord", token, target | {"record": second, "swapRecord": made["cid"]}
    )
    assert replaced["uri"] == made["uri"]
    assert json.loads(query(url, "repo.getRecord", target))["value"] == second
    stale = post(url, "deleteRecord", token, target | {"swapRecord": made["cid"]}, 400)
    assert stale["error"] == "InvalidSwap"
    deleted = post(url, "deleteRecord", token, target | {"swapRecord": replaced["cid"]})
    assert deleted["commit"]["rev"] > replaced["commit"]["rev"] > made["commit"]["rev"]
    assert (
        json.loads(query(url, "repo.getRecord", target, 400))["error"]
        == "RecordNotFound"
    )
    return made["cid"], replaced["cid"]


def check_attestation(url: str, account: Path, archive: bytes) -> None:
    address = urlsplit(url)
    assert address.hostname == "127.0.0.1" and address.port
    conn = HTTPConnection(address.hostname, address.port, timeout=5)
    try:
        conn.request("GET", "/local/archive.mldsa65", headers={"Connection": "close"})
        response = conn.getresponse()
        assert response.status == 200
        assert response.headers.get_content_type() == "application/octet-stream"
        sig = response.read()
    finally:
        conn.close()
    assert len(sig) == 3309
    pk = account / "mldsa.pub"
    assert pk.stat().st_size == 1952
    car = account / "backup.car"
    sidecar = account / "backup.sig"
    car.write_bytes(archive)
    sidecar.write_bytes(sig)
    command = [".work/pq", "verify", pk, car, sidecar]
    subprocess.run(command, check=True, timeout=5)
    # DER SubjectPublicKeyInfo for id-ml-dsa-65 and a 1952-byte BIT STRING.
    der = (
        bytes.fromhex("308207b2300b0609608648016503040312038207a100") + pk.read_bytes()
    )
    spki = account / "mldsa.der"
    spki.write_bytes(der)
    subprocess.run(
        [
            "openssl",
            "pkeyutl",
            "-verify",
            "-pubin",
            "-keyform",
            "DER",
            "-inkey",
            spki,
            "-rawin",
            "-in",
            car,
            "-sigfile",
            sidecar,
            "-pkeyopt",
            "context-string:cinch-pds/car-v1",
        ],
        stdout=subprocess.PIPE,
        check=True,
        timeout=5,
    )
    car.write_bytes(archive[:-1])
    assert subprocess.run(command, check=False, timeout=5).returncode == 1
    car.write_bytes(archive)
    sidecar.write_bytes(bytes([sig[0] ^ 1]) + sig[1:])
    assert subprocess.run(command, check=False, timeout=5).returncode == 1
    sidecar.write_bytes(sig)


def hybrid_tls(url: str, account: Path) -> None:
    address = urlsplit(url)
    assert (
        address.scheme == "https" and address.hostname == "127.0.0.1" and address.port
    )
    for group in ("X25519", "X25519MLKEM768"):
        proc = subprocess.run(
            [
                "openssl",
                "s_client",
                "-brief",
                "-ign_eof",
                "-connect",
                address.netloc,
                "-verify_ip",
                "127.0.0.1",
                "-verify_return_error",
                "-CAfile",
                account / "tls.crt",
                "-tls1_3",
                "-groups",
                group,
            ],
            input=f"GET {DESCRIBE} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode(),
            capture_output=True,
            check=False,
            timeout=10,
        )
        if group == "X25519":
            assert proc.returncode and not proc.stdout, proc.stderr
        else:
            assert proc.returncode == 0, proc.stderr
            assert b"Verification: OK" in proc.stderr and b"TLSv1.3" in proc.stderr, (
                proc.stderr
            )
            assert (
                b"200 OK" in proc.stdout and b"availableUserDomains" in proc.stdout
            ), proc.stdout
    print("Hybrid-only TLS 1.3 with an independently verified certificate passed")


def writes(expected: tuple[str, str]) -> None:
    did = "did:web:repository.test"
    owner = {"did": did}
    collection = "app.example.record"
    target = {"repo": did, "collection": collection, "rkey": "self"}
    first = {"$type": collection, "text": "first"}
    second = {"$type": collection, "text": "second"}
    snapshots = []
    args = [str(Path(".work/server").resolve()), "local", did]

    def check_history(db: sqlite3.Connection) -> None:
        rows = db.execute("SELECT seq,archive FROM history_v1 ORDER BY seq").fetchall()
        # Genesis plus three writes from workflow() precede the captured updates.
        assert [seq for seq, _ in rows] == list(range(1, len(snapshots) + 4))
        for index, ((seq, packed), snapshot) in enumerate(
            zip(rows[3:], snapshots, strict=True), 4
        ):
            assert seq == index
            assert packed[3309:] == base64.b64decode(snapshot["archive"], validate=True)
        assert rows[-1][1] == db.execute("SELECT archive FROM head_v1").fetchone()[0]

    def capture(url: str, records: dict) -> dict:
        head = json.loads(query(url, "sync.getLatestCommit", owner))
        archive = query(url, "sync.getRepo", owner, media="application/vnd.ipld.car")
        check_attestation(url, account, archive)
        with sqlite3.connect(account / "repo.sqlite") as db:
            seq, timestamp = db.execute(
                "SELECT seq,time FROM history_time_v1 ORDER BY seq DESC LIMIT 1"
            ).fetchone()
        db.close()
        if snapshots:
            assert head["rev"] > snapshots[-1]["head"]["rev"]
        snapshots.append(
            {
                "head": head,
                "seq": seq,
                "time": timestamp,
                "archive": base64.b64encode(archive).decode(),
                "records": records,
            }
        )
        return head

    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "account"
        subprocess.run(["sh", "tools/init-local.sh", account], check=True)
        token = (account / "access.token").read_text().strip()
        with launch(args, account) as url:
            assert workflow(url, did, token) == expected
            start = capture(url, {})
            create = target | {"record": first}
            for bad in ["", "0" * 64]:
                assert (
                    post(url, "createRecord", bad, create, 401)["error"]
                    == "AuthenticationRequired"
                )
            assert json.loads(query(url, "sync.getLatestCommit", owner)) == start
            made = post(
                url, "createRecord", token, create | {"swapCommit": start["cid"]}
            )
            assert made["uri"] == f"at://{did}/{collection}/self"
            assert capture(url, {collection + "/self": first}) == made["commit"]
            post(url, "createRecord", token, create, 400)
            post(url, "putRecord", token, create | {"validate": True}, 400)
            for stale in [{"swapCommit": start["cid"]}, {"swapRecord": None}]:
                assert (
                    post(url, "putRecord", token, create | stale, 400)["error"]
                    == "InvalidSwap"
                )
            # The Lexicons allow null for swapRecord in putRecord alone.
            for method, bad in [
                ("putRecord", {"swapCommit": None}),
                ("putRecord", {"swapCommit": "bafy"}),
                ("putRecord", {"swapRecord": 1}),
                ("deleteRecord", {"swapRecord": None}),
            ]:
                assert (
                    post(url, method, token, create | bad, 400)["error"]
                    == "InvalidRequest"
                )
            updated = post(
                url,
                "putRecord",
                token,
                target | {"record": second, "swapRecord": made["cid"]},
            )
            assert made["cid"] != updated["cid"]
            assert capture(url, {collection + "/self": second}) == updated["commit"]
            with sqlite3.connect(account / "repo.sqlite") as db:
                db.execute(
                    "CREATE TRIGGER abort_write AFTER UPDATE ON head_v1 BEGIN SELECT RAISE(ABORT, 'rollback'); END"
                )
            post(url, "deleteRecord", token, target, 500)
            assert (
                json.loads(query(url, "sync.getLatestCommit", owner))
                == updated["commit"]
            )
            with db:
                check_history(db)
                db.execute("DROP TRIGGER abort_write")
                db.execute(
                    "CREATE TRIGGER abort_history BEFORE INSERT ON history_v1 BEGIN SELECT RAISE(ABORT, 'history'); END"
                )
            post(url, "deleteRecord", token, target, 500)
            with db:
                check_history(db)
                db.execute("DROP TRIGGER abort_history")
                db.execute(
                    "CREATE TRIGGER abort_stamp BEFORE INSERT ON history_time_v1 BEGIN SELECT RAISE(ABORT, 'stamp'); END"
                )
            post(url, "deleteRecord", token, target, 500)
            with db:
                check_history(db)
                db.execute("DROP TRIGGER abort_stamp")
            db.close()
        with launch(args, account) as url:
            assert json.loads(query(url, "repo.getRecord", target))["value"] == second
            assert (
                json.loads(query(url, "sync.getLatestCommit", owner))
                == updated["commit"]
            )
            deleted = post(
                url, "deleteRecord", token, target | {"swapRecord": updated["cid"]}
            )
            assert capture(url, {}) == deleted["commit"]
        with launch(args, account) as url:
            assert (
                json.loads(query(url, "repo.getRecord", target, 400))["error"]
                == "RecordNotFound"
            )
            auto = post(
                url,
                "createRecord",
                token,
                {"repo": did, "collection": collection, "record": first},
            )
            assert auto["uri"].endswith("/" + auto["commit"]["rev"])
            generated = auto["commit"]["rev"]
            state = {collection + "/" + generated: first}
            capture(url, state.copy())

            def batch(steps: list[tuple[str, str, dict | None]]) -> None:
                writes = []
                for action, key, value in steps:
                    item = {
                        "$type": "com.atproto.repo.applyWrites#" + action,
                        "collection": collection,
                        "rkey": key,
                    }
                    path = collection + "/" + key
                    if value is None:
                        del state[path]
                    else:
                        item["value"] = value
                        state[path] = value
                    writes.append(item)
                result = post(
                    url, "applyWrites", token, {"repo": did, "writes": writes}
                )
                assert capture(url, state.copy()) == result["commit"]

            batch([("create", str(i), first | {"index": i}) for i in range(24)])
            batch(
                [
                    ("delete", generated, None),
                    ("update", "3", second),
                    ("create", "added", second),
                    ("delete", "15", None),
                ]
            )
        with sqlite3.connect(account / "repo.sqlite") as db:
            check_history(db)
            replay = db.execute(
                "SELECT seq,archive,time FROM history_v1 JOIN history_time_v1 USING(seq) "
                "WHERE seq >= ? ORDER BY seq",
                (snapshots[0]["seq"],),
            ).fetchall()
        db.close()
        stored = [
            snapshot
            | {
                "seq": seq,
                "time": timestamp,
                "archive": base64.b64encode(packed[3309:]).decode(),
            }
            for snapshot, (seq, packed, timestamp) in zip(
                snapshots, replay, strict=True
            )
        ]
        assert stored == snapshots
        subprocess.run(
            ["node", "tools/reference/local.mjs", account / "signing.pem", did],
            input=json.dumps(stored).encode(),
            check=True,
            timeout=20,
        )
        wrong = subprocess.run(
            [*args[:-1], "did:web:wrong.test"],
            cwd=account,
            check=False,
            capture_output=True,
            timeout=5,
        )
        assert wrong.returncode == 4 and not wrong.stdout
        with launch([args[0], "secure", did], account) as url:
            hybrid_tls(url, account)
        with sqlite3.connect(account / "repo.sqlite") as db:
            check_history(db)
            packed = db.execute("SELECT archive FROM head_v1").fetchone()[0]
            assert (
                packed
                == (account / "backup.sig").read_bytes()
                + (account / "backup.car").read_bytes()
            )
            db.execute(
                "UPDATE head_v1 SET archive=?", (bytes([packed[0] ^ 1]) + packed[1:],)
            )
        db.close()
        rejected = subprocess.run(
            args, cwd=account, check=False, timeout=5, capture_output=True
        )
        assert rejected.returncode == 4 and not rejected.stdout
        # Changing the trusted key must also prevent startup on intact bytes.
        with sqlite3.connect(account / "repo.sqlite") as db:
            db.execute("UPDATE head_v1 SET archive=?", (packed,))
        db.close()
        pin = account / "mldsa.pub"
        original = pin.read_bytes()
        pin.write_bytes(bytes([original[0] ^ 1]) + original[1:])
        assert subprocess.run(args, cwd=account, check=False, timeout=5).returncode == 4
        pin.write_bytes(original)
        # Simulate an existing installation with a valid classical snapshot.
        with sqlite3.connect(account / "repo.sqlite") as db:
            legacy = (account / "backup.car").read_bytes()
            db.execute("UPDATE head_v1 SET archive=?", (legacy,))
            # Reproduce a pre-timestamp database without changing the archive.
            db.execute("DROP TRIGGER history_stamp")
            db.execute("DROP TABLE history_time_v1")
        db.close()
        assert subprocess.run(args, cwd=account, check=False, timeout=5).returncode == 4
        upgrade = [args[0], "upgrade", did]
        assert (
            subprocess.run(
                [*upgrade[:-1], "did:web:wrong.test"],
                cwd=account,
                check=False,
                timeout=5,
            ).returncode
            == 4
        )
        subprocess.run(upgrade, cwd=account, check=True, timeout=5)
        assert (
            subprocess.run(upgrade, cwd=account, check=False, timeout=5).returncode == 4
        )
        with launch(args, account) as url:
            assert (
                query(url, "sync.getRepo", owner, media="application/vnd.ipld.car")
                == legacy
            )
            check_attestation(url, account, legacy)
            with sqlite3.connect(account / "repo.sqlite") as db:
                previous = db.execute("SELECT MAX(seq) FROM history_v1").fetchone()[0]
                assert db.execute("SELECT seq FROM history_time_v1").fetchall() == [
                    (previous,)
                ]
            for i in range(65):
                post(
                    url,
                    "putRecord",
                    token,
                    target | {"record": first | {"text": str(i)}},
                )
            rows = db.execute("SELECT seq FROM history_v1 ORDER BY seq").fetchall()
            assert [seq for (seq,) in rows] == list(range(previous + 2, previous + 66))
            assert (
                db.execute("SELECT seq FROM history_time_v1 ORDER BY seq").fetchall()
                == rows
            )
            db.close()
            subprocess.run(
                [
                    "node",
                    "tools/pds/stream.mjs",
                    url,
                    account,
                    "expired",
                    str(previous + 2),
                ],
                check=True,
                timeout=25,
            )
        print("Retained the latest 64 snapshots across 65 HTTP updates")
        print(
            "Explicit upgrade preserved the original CAR and added a verified ML-DSA signature"
        )
    print(
        "Authenticated writes, swaps, SQLite rollback, restarts and seven independent CAR verifications passed"
    )


def client_workflow() -> None:
    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "client"
        subprocess.run(["sh", "tools/init-local.sh", account], check=True)
        args = [str(Path(".work/server").resolve()), "local", "did:web:repository.test"]
        for phase in ("create", "resume"):
            with launch(args, account) as url:
                subprocess.run(
                    ["node", "tools/pds/client.mjs", url, account, phase],
                    check=True,
                    timeout=20,
                )
    print(
        "Official client login, upload, post, restart, refresh, blob retrieval, delete and logout passed"
    )


def stream_workflow(
    server: Path = Path(".work/server"), init: Path = Path("tools/init-local.sh")
) -> None:
    with TemporaryDirectory() as tmp:
        args = [str(server.resolve()), "local", "did:web:repository.test"]
        for phase in ("limits", "first", "resume"):
            account = Path(tmp) / ("limits" if phase == "limits" else "stream")
            if phase != "resume":
                subprocess.run(["sh", init, account, "repository.test"], check=True)
            with launch(args, account) as url:
                subprocess.run(
                    ["node", "tools/pds/stream.mjs", url, account, phase],
                    check=True,
                    timeout=20,
                )
    print(
        "Verified live WebSocket commits, ping, cursor replay after restart and future cursor rejection"
    )


def identity_workflow() -> None:
    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "identity"
        subprocess.run(
            ["sh", "tools/init-local.sh", account, "repository.test"], check=True
        )
        args = [str(Path(".work/server").resolve()), "local", "did:web:repository.test"]
        with launch(args, account) as url:
            port = urlsplit(url).port
        with launch([*args, str(port)], account) as url:
            assert urlsplit(url).port == port
            subprocess.run(
                ["node", "tools/pds/identity.mjs", url], check=True, timeout=20
            )


if __name__ == "__main__":
    if len(sys.argv) > 1:
        exercise(sys.argv[1])
    else:
        with (
            TemporaryDirectory() as tmp,
            launch(["node", "tools/pds/start.mjs", tmp]) as reference,
        ):
            exercise(reference)
            session = json.loads((Path(tmp) / "session.json").read_bytes())
            expected = workflow(reference, session["did"], session["token"])
        with launch([".work/server"]) as native:
            exercise(native)
        snapshots()
        writes(expected)
        client_workflow()
        identity_workflow()
        stream_workflow()
