import json
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from http.client import HTTPConnection
from selectors import EVENT_READ, DefaultSelector
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

DESCRIBE = "/xrpc/com.atproto.server.describeServer"


@contextmanager
def launch(args: list[str]) -> Iterator[str]:
    with subprocess.Popen(
        args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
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
            yield address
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


if __name__ == "__main__":
    if len(sys.argv) > 1:
        exercise(sys.argv[1])
    else:
        with (
            TemporaryDirectory() as tmp,
            launch(["node", "tools/pds/start.mjs", tmp]) as reference,
        ):
            exercise(reference)
        with launch([".work/server"]) as native:
            exercise(native)
