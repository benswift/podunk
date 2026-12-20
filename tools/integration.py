import base64
import json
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


def query(
    address: str,
    method: str,
    params: dict[str, str],
    status: int = 200,
    media: str = "application/json",
) -> bytes:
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
        snapshots()
