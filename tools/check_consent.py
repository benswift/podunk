"""Exercise browser consent and a pinned HTTPS public client on loopback."""

import sys
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from integration import launch


def check(browser: bool, package: Path | None = None) -> None:
    scripts = package / "bin" if package else Path("tools")
    server = package / "bin/server" if package else Path(".work/server")
    proxy = (package or Path("deploy")) / "ClientCaddyfile"
    with TemporaryDirectory() as tmp:
        account = Path(tmp) / "account"
        run(["sh", scripts / "init-local.sh", account, "repository.test"], check=True)
        args = [str(server.resolve()), "local", "did:web:repository.test"]
        with launch(args, account) as url:
            command = [
                "node",
                "tools/appview/consent.mjs",
                url,
                str(account),
                str(scripts / "approve.sh"),
                str(proxy),
            ]
            if browser:
                command.append("browser")
            run(command, check=True, timeout=70)


if __name__ == "__main__":
    check(sys.argv[1:] == ["--browser"])
