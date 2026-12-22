"""Verify two commits through the pinned Indigo relay on loopback."""

import json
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


def exercise(url: str, state: Path, doc: dict, token: str) -> None:
    addr = urlsplit(url)
    assert addr.hostname == "127.0.0.1" and addr.port
    assert doc["id"] == "did:web:repository.test"
    state.mkdir()
    with Popen(
        [".work/test-relay", str(addr.port), state], stdin=PIPE, stdout=PIPE, text=True
    ) as proc:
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
