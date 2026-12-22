"""Run a local OAuth public client against a disposable server."""

from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from integration import launch


def check_par(url: str) -> None:
    run(["node", "tools/appview/oauth-par.mjs", url], check=True, timeout=15)


def check() -> None:
    with (
        TemporaryDirectory() as tmp,
        launch(["node", "tools/pds/start.mjs", tmp]) as url,
    ):
        check_par(url)
    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "account"
        run(["sh", "tools/init-local.sh", account, "repository.test"], check=True)
        args = [str(Path(".work/server").resolve()), "local", "did:web:repository.test"]
        with launch(args, account) as url:
            check_par(url)
            run(
                ["node", "tools/appview/oauth.mjs", url, account],
                check=True,
                timeout=40,
            )


if __name__ == "__main__":
    check()
