"""Exercise durable account state, authorisation and event ordering."""

import json
import socket
import sqlite3
import time
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from integration import launch, post, query

DID = "did:web:repository.test"


def procedure(url: str, method: str, token: str, body: dict, expected: int) -> dict:
    target = urlsplit(url)
    assert target.hostname == "127.0.0.1" and target.port
    with closing(HTTPConnection(target.hostname, target.port, timeout=8)) as client:
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        client.request(
            "POST", "/xrpc/com.atproto.server." + method, json.dumps(body), headers
        )
        response = client.getresponse()
        assert response.status == expected, (method, response.status)
        if expected == 429:
            assert response.getheader("Retry-After") == "60"
        return json.loads(response.read())


def slow_read(url: str) -> None:
    port = urlsplit(url).port
    assert port
    with socket.create_connection(("127.0.0.1", port), timeout=7) as sock:
        start = time.monotonic()
        sock.sendall(b"GET / HTTP/1.1\r\nHost: localhost\r\n")
        time.sleep(3)
        sock.sendall(b"X-Test: header\r\n")
        assert sock.recv(1) == b""
        assert 4 < time.monotonic() - start < 7


def stream(url: str, account: Path, phase: str) -> None:
    run(["node", "tools/pds/stream.mjs", url, account, phase], check=True, timeout=20)


def unreadable_sessions(url: str, account: Path, access: str) -> None:
    """A client signs out after a 401, so a storage failure must not give one."""
    post(url, "deleteRecord", "unknown", {}, 401)
    with closing(sqlite3.connect(account / "repo.sqlite")) as db:
        db.execute("ALTER TABLE session_v1 RENAME TO kept")
        db.execute(
            "CREATE VIEW session_v1 AS SELECT abs(-9223372036854775807 - 1) AS access,"
            " access_exp, refresh, refresh_exp FROM kept"
        )
        post(url, "deleteRecord", access, {}, 500)
        db.execute("DROP VIEW session_v1")
        db.execute("ALTER TABLE kept RENAME TO session_v1")
    post(url, "deleteRecord", access, {}, 400)


def check() -> None:
    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "account"
        run(["sh", "tools/init-local.sh", account, "repository.test"], check=True)
        admin = (account / "access.token").read_text().strip()
        login = {
            "identifier": DID,
            "password": (account / "app-password").read_text().strip(),
        }
        args = [str(Path(".work/server").resolve()), "local", DID]
        with launch(args, account) as url:
            slow_read(url)
            session = procedure(url, "createSession", "", login, 200)
            access = session["accessJwt"]
            procedure(url, "deactivateAccount", access, {}, 401)
            unreadable_sessions(url, account, access)
            post(
                url,
                "putRecord",
                access,
                {
                    "repo": DID,
                    "collection": "app.example.record",
                    "rkey": "one",
                    "record": {"$type": "app.example.record", "text": "original"},
                },
            )
            with closing(sqlite3.connect(account / "repo.sqlite")) as db:
                db.execute(
                    "CREATE TRIGGER fail_event BEFORE INSERT ON account_event_v1 BEGIN SELECT RAISE(ABORT,'rollback'); END"
                )
                procedure(url, "deactivateAccount", admin, {}, 500)
                assert db.execute("SELECT active FROM account_v1").fetchone() == (1,)
                assert db.execute("SELECT count(*) FROM session_v1").fetchone() == (1,)
                assert db.execute("SELECT count(*) FROM history_v1").fetchone() == (2,)
                db.execute("DROP TRIGGER fail_event")
            stream(url, account, "deactivate")
            assert (
                json.loads(query(url, "sync.getRepo", {"did": DID}, 400))["error"]
                == "RepoDeactivated"
            )
            assert (
                post(url, "deleteRecord", admin, {}, 400)["error"] == "RepoDeactivated"
            )
        with launch(args, account) as url:
            procedure(url, "createSession", "", login, 400)
            stream(url, account, "activate")
            procedure(url, "refreshSession", session["refreshJwt"], {}, 401)
            post(url, "deleteRecord", access, {}, 401)
            procedure(url, "createSession", "", login, 200)
        with launch(args, account) as url:
            assert json.loads(query(url, "sync.getRepoStatus", {"did": DID}))["active"]
            # Establish a fresh window independently of the migration test.
            with closing(sqlite3.connect(account / "repo.sqlite")) as db:
                db.execute("DELETE FROM rate_v1")
                db.commit()
            for _ in range(20):
                procedure(url, "deactivateAccount", access, {}, 401)
            procedure(url, "activateAccount", admin, {}, 429)
            target = urlsplit(url)
            with closing(
                HTTPConnection(target.hostname, target.port, timeout=5)
            ) as client:
                for expected in [200] * 180 + [429]:
                    client.request("GET", "/.well-known/oauth-authorization-server")
                    response = client.getresponse()
                    assert response.status == expected, response.status
                    response.read()
            procedure(url, "createSession", "", {**login, "password": admin}, 401)
            for _ in range(11):
                procedure(url, "createSession", "", login, 200)
            assert (
                procedure(url, "createSession", "", login, 429)["error"]
                == "RateLimitExceeded"
            )
        with launch(args, account) as url:
            procedure(url, "createSession", "", login, 429)
            with closing(sqlite3.connect(account / "repo.sqlite")) as db:
                db.execute("UPDATE rate_v1 SET started=started-61")
                db.commit()
            procedure(url, "createSession", "", login, 200)
            with closing(sqlite3.connect(account / "repo.sqlite")) as db:
                db.execute(
                    "CREATE TRIGGER fail_limit BEFORE UPDATE ON rate_v1 BEGIN SELECT RAISE(ABORT,'rollback'); END"
                )
                sessions = db.execute("SELECT count(*) FROM session_v1").fetchone()
                procedure(url, "createSession", "", login, 503)
                assert (
                    db.execute("SELECT count(*) FROM session_v1").fetchone() == sessions
                )
    print(
        "Verified independent request limits and expiry, request deadline, account rollback, session revocation, replay and restart"
    )


if __name__ == "__main__":
    check()
