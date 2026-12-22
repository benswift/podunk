import json
import os
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from integration import launch


def exercise(url: str, did: str, token: str) -> None:
    run(
        ["node", "tools/pds/blob-list.mjs", url, did],
        env={**os.environ, "TEST_ACCESS": token},
        check=True,
        timeout=20,
    )


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    with launch(["node", "tools/pds/start.mjs", tmp, "relay"]) as url:
        session = json.loads((root / "session.json").read_bytes())
        exercise(url, session["did"], session["token"])
    dest = root / "destination"
    run(["sh", "tools/init-local.sh", dest, "repository.test"], check=True)
    with launch(
        [str(Path(".work/server").resolve()), "local", session["did"]], dest
    ) as url:
        exercise(url, session["did"], (dest / "access.token").read_text().strip())
