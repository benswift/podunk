"""Helpers shared by the Python tests that still run a server."""

import json
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from selectors import EVENT_READ, DefaultSelector
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlsplit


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
