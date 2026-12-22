"""Hold connections open against the edge proxy and the PDS on loopback."""

import json
import os
import socket
import sqlite3
import ssl
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path
from subprocess import Popen, run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from check_account import procedure
from integration import launch, post
from measure import measure

DID = "did:web:repository.test"
SYNC = "/xrpc/com.atproto.sync."
HEAD = SYNC + "getLatestCommit?did=" + DID
UPGRADE = (
    "GET " + SYNC + "subscribeRepos HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\n"
    "Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n{extra}\r\n"
)


def status(sock: socket.socket) -> int:
    data = b""
    while b"\r\n" not in data:
        chunk = sock.recv(4096)
        if not chunk:
            raise ConnectionError(data)
        data += chunk
    return int(data.split()[1])


def certificate(root: Path) -> tuple[Path, Path]:
    cert, key = root / "edge.crt", root / "edge.key"
    run(
        ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt"]
        + ["ec_paramgen_curve:prime256v1", "-nodes", "-days", "1"]
        + ["-subj", "/CN=repository.test", "-addext"]
        + ["subjectAltName=DNS:repository.test", "-keyout", key, "-out", cert],
        check=True,
        capture_output=True,
    )
    return cert, key


class Edge:
    def __init__(self, port: int, cert: Path) -> None:
        self.port = port
        self.context = ssl.create_default_context(cafile=str(cert))

    def connect(self, receive_buffer: int = 0) -> ssl.SSLSocket:
        sock = socket.socket()
        if receive_buffer:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, receive_buffer)
        sock.settimeout(12)
        sock.connect(("127.0.0.1", self.port))
        return self.context.wrap_socket(sock, server_hostname="repository.test")

    def get(self, path: str) -> float:
        start = time.monotonic()
        with self.connect() as sock:
            sock.sendall(
                f"GET {path} HTTP/1.1\r\nHost: repository.test\r\nConnection: close\r\n\r\n".encode()
            )
            assert status(sock) == 200
        return time.monotonic() - start


@contextmanager
def edge(root: Path, url: str, relay: str) -> Iterator[Edge]:
    cert, key = certificate(root)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    env = os.environ | {
        "HOME": str(root),
        "XDG_DATA_HOME": str(root),
        "XDG_CONFIG_HOME": str(root),
        "PDS_PORT": str(urlsplit(url).port),
        "PDS_HOST": "repository.test",
        "PDS_TLS_PORT": str(port),
        "PDS_CERT": str(cert),
        "PDS_KEY": str(key),
        "PDS_RELAY": relay,
    }
    with (
        root.joinpath("edge.log").open("wb") as log,
        Popen(
            ["caddy", "run", "--config", "deploy/Caddyfile"], env=env, stderr=log
        ) as proc,
    ):
        try:
            proxy = Edge(port, cert)
            for _ in range(100):
                if proc.poll() is not None:
                    raise RuntimeError((root / "edge.log").read_text())
                try:
                    proxy.get(HEAD)
                    break
                except ConnectionRefusedError:
                    time.sleep(0.05)
            else:
                raise TimeoutError("Caddy did not listen")
            yield proxy
        finally:
            proc.terminate()


@contextmanager
def account(**files: str) -> Iterator[tuple[str, Path, str]]:
    with TemporaryDirectory() as tmp:
        state = Path(tmp) / "account"
        run(["sh", "tools/init-local.sh", state, "repository.test"], check=True)
        for name, text in files.items():
            (state / name).write_text(text)
        args = [str(Path(".work/server").resolve()), "local", DID]
        with launch(args, state) as url:
            yield url, state, (state / "access.token").read_text().strip()


def slow_clients() -> str:
    with account() as (url, state, token):
        # Large enough that an unread download fills every socket buffer.
        for index in range(60):
            record = {"$type": "app.example.record", "text": "x" * 60000}
            target = {"repo": DID, "collection": "app.example.record"}
            post(
                url,
                "putRecord",
                token,
                target | {"rkey": str(index), "record": record},
            )
        with edge(state.parent, url, "127.0.0.1/32") as proxy:
            held = []
            for _ in range(4):
                sock = proxy.connect()
                sock.sendall(
                    f"GET {HEAD} HTTP/1.1\r\nHost: repository.test\r\nContent-Length: 1000\r\n\r\n".encode()
                )
                held.append(sock)
            time.sleep(0.3)
            bodies = proxy.get(HEAD)
            for _ in range(4):
                sock = proxy.connect(4096)
                sock.sendall(
                    f"GET {SYNC}getRepo?did={DID} HTTP/1.1\r\nHost: repository.test\r\n\r\n".encode()
                )
                held.append(sock)
            time.sleep(1)
            readers = proxy.get(HEAD)
            for sock in held:
                sock.close()
            assert max(bodies, readers) < 2, (bodies, readers)
    return f"Withheld bodies and unread downloads delayed other clients by {bodies:.2f} s and {readers:.2f} s"


def trickled_frame() -> str:
    with (
        account() as (url, state, _),
        edge(state.parent, url, "127.0.0.1/32") as proxy,
        proxy.connect() as sock,
        ThreadPoolExecutor() as pool,
    ):
        sock.sendall(UPGRADE.format(host="repository.test", extra="").encode())
        assert status(sock) == 101
        # A ping split in two within the deadline must keep the subscription.
        ping = bytes([137, 129, 0, 0, 0, 0, 65])
        sock.sendall(ping[:3])
        time.sleep(0.1)
        sock.sendall(ping[3:])
        assert sock.recv(16) == bytes([138, 1, 65])
        time.sleep(0.3)
        sock.sendall(ping)
        assert sock.recv(16) == bytes([138, 1, 65])

        def trickle() -> bool:
            try:
                for byte in bytes([137, 253, 0, 0, 0, 0]) + bytes(125):
                    sock.sendall(bytes([byte]))
                    time.sleep(0.1)
            except OSError:
                return True
            return sock.recv(1) == b""

        dropped = pool.submit(trickle)
        time.sleep(0.2)
        waits = [proxy.get(HEAD) for _ in range(3)]
        assert max(waits) < 2, waits
        assert dropped.result(timeout=20)
        # The slot is free again.
        with proxy.connect() as other:
            other.sendall(UPGRADE.format(host="repository.test", extra="").encode())
            assert status(other) == 101
    return f"Dropped a trickled WebSocket frame. Other clients waited at most {max(waits):.2f} s"


def relay_allowlist() -> str:
    with (
        account() as (url, state, _),
        edge(state.parent, url, "192.0.2.1/32") as proxy,
        proxy.connect() as sock,
    ):
        sock.sendall(UPGRADE.format(host="repository.test", extra="").encode())
        assert status(sock) == 404
    return "Only the configured relay address can use the subscription slot"


def foreign_origins() -> str:
    with account() as (url, state, _):
        port = urlsplit(url).port

        def fetch(host: str, method: str = "GET", path: str = HEAD, **headers) -> int:
            with closing(HTTPConnection("127.0.0.1", port, timeout=5)) as client:
                body = "{}" if method == "POST" else None
                client.request(method, path, body, {"Host": host, **headers})
                return client.getresponse().status

        for host in ("127.0.0.1", f"localhost:{port}", "Repository.Test:443"):
            assert fetch(host) == 200, host
        for host in ("evil.example", "repository.test.evil.example", ""):
            assert fetch(host) == 400, host
            assert fetch(host, path="/local/archive.mldsa65") == 400
        for host, extra, expected in [
            ("127.0.0.1", "", 101),
            ("evil.example", "", 403),
            ("127.0.0.1", "Origin: https://evil.example\r\n", 403),
        ]:
            with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
                sock.sendall(UPGRADE.format(host=host, extra=extra).encode())
                assert status(sock) == expected, (host, extra)
        # A form post from another site needs no CORS preflight. It must not
        # use up the owner's login budget.
        login = "/xrpc/com.atproto.server.createSession"
        for _ in range(15):
            assert (
                fetch("127.0.0.1", "POST", login, **{"Content-Type": "text/plain"})
                == 400
            )
        body = {
            "identifier": DID,
            "password": (state / "app-password").read_text().strip(),
        }
        procedure(url, "createSession", "", body, 200)
        # The next login removes sessions that have fully expired.
        with closing(sqlite3.connect(state / "repo.sqlite")) as db:
            db.execute("UPDATE session_v1 SET access_exp=1,refresh_exp=1")
            db.commit()
            procedure(url, "createSession", "", body, 200)
            assert db.execute("SELECT count(*) FROM session_v1").fetchone() == (1,)
    return "Rejected foreign hosts and browser WebSockets, preserved the login budget and pruned expired sessions"


def silent_tls() -> str:
    with TemporaryDirectory() as tmp:
        state = Path(tmp) / "account"
        run(["sh", "tools/init-local.sh", state, "repository.test"], check=True)
        args = [str(Path(".work/server").resolve()), "secure", DID]
        with launch(args, state) as url:
            port = urlsplit(url).port
            assert port
            with socket.create_connection(("127.0.0.1", port)):
                time.sleep(0.2)
                start = time.monotonic()
                run(
                    ["curl", "--silent", "--show-error", "--fail", "--max-time", "12"]
                    + ["--cacert", state / "tls.crt", "--curves", "X25519MLKEM768"]
                    + ["-o", "/dev/null", url + HEAD],
                    check=True,
                )
                waited = time.monotonic() - start
    assert waited < 8, waited
    return f"A silent TLS connection was dropped after {waited:.1f} s"


def many_records() -> str:
    result = measure(4000, 100)
    # The quadratic verifier needed over 20 seconds for this repository.
    assert result["median_read_ms"] < 2500, result
    assert result["median_write_ms"] < 5000, result
    return "4,000 records: " + json.dumps(result)


if __name__ == "__main__":
    checks = [
        slow_clients,
        trickled_frame,
        relay_allowlist,
        foreign_origins,
        silent_tls,
        many_records,
    ]
    # Each check has its own account and ports.
    with ThreadPoolExecutor(len(checks)) as pool:
        for future in [pool.submit(check) for check in checks]:
            print(future.result(), flush=True)
