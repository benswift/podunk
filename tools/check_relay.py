"""Verify two commits through the pinned Indigo relay on loopback."""

import json
import os
import socket
import ssl
import time
from http.client import HTTPConnection
from pathlib import Path
from selectors import EVENT_READ, DefaultSelector
from subprocess import PIPE, Popen, run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from integration import launch, post


def identity(url: str) -> dict:
    addr = urlsplit(url)
    assert addr.hostname == "127.0.0.1" and addr.port
    client = HTTPConnection(addr.hostname, addr.port, timeout=5)
    try:
        client.request("GET", "/.well-known/did.json")
        response = client.getresponse()
        assert response.status == 200
        doc = json.loads(response.read())
    finally:
        client.close()
    return doc


def exercise(
    url: str, state: Path, doc: dict, token: str, edge: tuple[int, Path] | None = None
) -> None:
    addr = urlsplit(url)
    assert addr.hostname == "127.0.0.1" and addr.port
    assert doc["id"] == "did:web:repository.test"
    state.mkdir()
    argv = [".work/test-relay", str(edge[0] if edge else addr.port), str(state)]
    if edge:
        argv.append(str(edge[1]))
    with Popen(argv, stdin=PIPE, stdout=PIPE, text=True) as proc:
        assert proc.stdin and proc.stdout
        try:
            proc.stdin.write(json.dumps(doc) + "\n")
            proc.stdin.flush()
            with DefaultSelector() as selector:
                selector.register(proc.stdout, EVENT_READ)
                if not selector.select(30):
                    raise TimeoutError("Relay did not subscribe")
                assert proc.stdout.readline().strip() == "subscribed"
            collection = "app.example.record"
            expected = []
            for value in ("first", "second"):
                result = post(
                    url,
                    "putRecord",
                    token,
                    {
                        "repo": doc["id"],
                        "collection": collection,
                        "rkey": "one",
                        "record": {"$type": collection, "text": value},
                    },
                )
                expected.append("commit {cid} {rev}".format(**result["commit"]))
            assert proc.wait(timeout=20) == 0
            actual = proc.stdout.read().splitlines()
            assert actual == expected, actual
        finally:
            proc.kill()
    print(
        "Strict Indigo relay forwarded two verified commits to an independent subscriber"
    )


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    with launch(["node", "tools/pds/start.mjs", tmp, "relay"]) as url:
        session = json.loads((root / "session.json").read_bytes())
        did = session["did"]
        # The test PDS is provisioned offline, without a public DID directory.
        doc = {
            "id": did,
            "verificationMethod": [
                {
                    "id": did + "#atproto",
                    "controller": did,
                    "type": "Multikey",
                    "publicKeyMultibase": session["signing"].removeprefix("did:key:"),
                }
            ],
            "service": [
                {
                    "id": "#atproto_pds",
                    "type": "AtprotoPersonalDataServer",
                    "serviceEndpoint": "https://repository.test",
                }
            ],
        }
        exercise(url, root / "reference", doc, session["token"])
    account = root / "account"
    run(["sh", "tools/init-local.sh", account, "repository.test"], check=True)
    state = root / "relay"
    args = [str(Path(".work/server").resolve()), "local", "did:web:repository.test"]
    with launch(args, account) as url:
        exercise(
            url, state, identity(url), (account / "access.token").read_text().strip()
        )
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        cert, key = root / "edge.crt", root / "edge.key"
        run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "ec",
                "-pkeyopt",
                "ec_paramgen_curve:prime256v1",
                "-nodes",
                "-days",
                "1",
                "-subj",
                "/CN=repository.test",
                "-addext",
                "subjectAltName=DNS:repository.test",
                "-keyout",
                key,
                "-out",
                cert,
            ],
            check=True,
            capture_output=True,
        )
        env = {
            **os.environ,
            "HOME": tmp,
            "XDG_DATA_HOME": tmp,
            "XDG_CONFIG_HOME": tmp,
            "PDS_PORT": str(urlsplit(url).port),
            "PDS_HOST": "repository.test",
            "PDS_BIND": "127.0.0.1",
            "PDS_TLS_PORT": str(port),
            "PDS_CERT": str(cert),
            "PDS_KEY": str(key),
        }
        ctx = ssl.create_default_context(cafile=str(cert))

        def fetch(method: str, path: str, code: int) -> bytes:
            with (
                socket.create_connection(("127.0.0.1", port), timeout=5) as sock,
                ctx.wrap_socket(sock, server_hostname="repository.test") as tls,
            ):
                client = HTTPConnection("repository.test", port)
                client.sock = tls
                client.request(method, path, headers={"Connection": "close"})
                response = client.getresponse()
                assert response.status == code, (path, response.status)
                return response.read()

        with (
            root.joinpath("edge.log").open("wb") as log,
            Popen(
                ["caddy", "run", "--config", "deploy/Caddyfile"],
                env=env,
                stderr=log,
            ) as edge,
        ):
            try:
                for _ in range(100):
                    if edge.poll() is not None:
                        raise RuntimeError((root / "edge.log").read_text())
                    try:
                        doc = json.loads(fetch("GET", "/.well-known/did.json", 200))
                        break
                    except ConnectionRefusedError:
                        time.sleep(0.05)
                else:
                    raise TimeoutError("Caddy did not listen")
                assert doc == identity(url)
                for method, path in [
                    ("GET", "/local/archive.mldsa65"),
                    ("GET", "/.well-known/oauth-authorization-server"),
                    ("POST", "/oauth/token"),
                    ("POST", "/oauth/revoke"),
                    ("POST", "/xrpc/com.atproto.server.deactivateAccount"),
                    ("GET", "/xrpc/com.atproto.server.getSession"),
                    ("POST", "/xrpc/com.atproto.repo.putRecord"),
                ]:
                    fetch(method, path, 404)
                exercise(
                    url,
                    root / "secure",
                    doc,
                    (account / "access.token").read_text().strip(),
                    (port, cert),
                )
                did = doc["id"]
                sync = "/xrpc/com.atproto.sync."
                archive = sync + "getRepo?did=" + did
                status = sync + "getRepoStatus?did=" + did
                before = fetch("GET", archive, 200)
                assert before
                for active in (False, True):
                    verb = "activateAccount" if active else "deactivateAccount"
                    admin = (account / "access.token").read_text().strip()
                    local = HTTPConnection("127.0.0.1", urlsplit(url).port, timeout=5)
                    try:
                        local.request(
                            "POST",
                            "/xrpc/com.atproto.server." + verb,
                            None if active else b"{}",
                            {
                                "Authorization": "Bearer " + admin,
                                "Content-Type": "application/json",
                            },
                        )
                        assert local.getresponse().status == 200
                    finally:
                        local.close()
                    assert json.loads(fetch("GET", status, 200))["active"] == active
                    if active:
                        assert fetch("GET", archive, 200) == before
                    else:
                        assert (
                            json.loads(fetch("GET", archive, 400))["error"]
                            == "RepoDeactivated"
                        )
            finally:
                edge.terminate()
        print(
            "Verified DID discovery and relay subscription over loopback HTTPS and WSS"
        )
