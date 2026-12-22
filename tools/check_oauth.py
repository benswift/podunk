"""Run a local OAuth public client against a disposable server."""

from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from integration import launch


def check() -> None:
    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "account"
        run(["sh", "tools/init-local.sh", account, "repository.test"], check=True)
        args = [str(Path(".work/server").resolve()), "local", "did:web:repository.test"]
        with launch(args, account) as url:
            run(
                ["node", "tools/appview/oauth.mjs", url, account],
                check=True,
                timeout=40,
            )


if __name__ == "__main__":
    check()
