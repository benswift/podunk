"""Replace the signing key of a did:web account through an offline import."""

import json
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen

from integration import launch, post, query

DID = "did:web:repository.test"


def signing_key(url: str) -> str:
    assert urlsplit(url).hostname == "127.0.0.1"
    with urlopen(url + "/.well-known/did.json", timeout=5) as response:
        doc = json.loads(response.read())
    return "did:key:" + doc["verificationMethod"][0]["publicKeyMultibase"]


def check() -> None:
    server = str(Path(".work/server").resolve())
    local = [server, "local", DID]
    collection = "app.example.record"
    target = {"repo": DID, "collection": collection, "rkey": "one"}
    record = {"$type": collection, "text": "kept"}
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        old, new = root / "old", root / "new"
        for state in (old, new):
            run(["sh", "tools/init-local.sh", state, "repository.test"], check=True)
        with launch(local, old) as url:
            token = (old / "access.token").read_text().strip()
            made = post(url, "putRecord", token, target | {"record": record})
            before = signing_key(url)
            head = json.loads(query(url, "sync.getLatestCommit", {"did": DID}))
            (root / "repo.car").write_bytes(
                query(
                    url,
                    "sync.getRepo",
                    {"did": DID},
                    media="application/vnd.ipld.car",
                )
            )
        run(
            [server, "import", DID, before, head["cid"], root / "repo.car"],
            cwd=new,
            check=True,
            timeout=15,
        )
        with launch(local, new) as url:
            after = signing_key(url)
            assert after != before
            kept = json.loads(query(url, "repo.getRecord", target))
            assert (kept["cid"], kept["value"]) == (made["cid"], record)
            moved = json.loads(query(url, "sync.getLatestCommit", {"did": DID}))
            assert moved["rev"] > head["rev"]
            # The retired operator token must not work on the new account.
            post(url, "deleteRecord", token, target, 401)
            token = (new / "access.token").read_text().strip()
            post(url, "putRecord", token, target | {"record": record | {"n": 1}})
            head = json.loads(query(url, "sync.getLatestCommit", {"did": DID}))
            (root / "rotated.car").write_bytes(
                query(
                    url,
                    "sync.getRepo",
                    {"did": DID},
                    media="application/vnd.ipld.car",
                )
            )
        fresh = root / "fresh"
        run(["sh", "tools/init-local.sh", fresh, "repository.test"], check=True)
        for key, expected in ((before, 4), (after, 0)):
            result = run(
                [server, "import", DID, key, head["cid"], root / "rotated.car"],
                cwd=fresh,
                check=False,
                timeout=15,
            )
            assert result.returncode == expected, (key, result.returncode)
    print("Rotated the did:web signing key and rejected the retired key")


if __name__ == "__main__":
    check()
