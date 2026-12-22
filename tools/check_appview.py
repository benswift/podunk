"""Run the official AppView and PLC directory against disposable local storage."""

import os
import tarfile
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from package_local import ARCHIVE, NAME


def check() -> None:
    with TemporaryDirectory(dir="/tmp") as tmp:
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(tmp, filter="data")
        binaries = Path(tmp) / NAME / "bin"
        db = Path(tmp) / "db"
        run(
            [
                "initdb",
                "-D",
                db,
                "-U",
                "postgres",
                "--auth-local=trust",
                "--auth-host=reject",
                "--no-locale",
                "-E",
                "UTF8",
            ],
            check=True,
            capture_output=True,
        )
        ctl = ["pg_ctl", "-D", db, "-w"]
        run(
            [
                *ctl,
                "-l",
                Path(tmp) / "log",
                "-o",
                f"-k {tmp} -c listen_addresses='' -F",
                "start",
            ],
            check=True,
        )
        try:
            run(
                [
                    "node",
                    "--no-experimental-webstorage",
                    "--dns-result-order=ipv4first",
                    "tools/appview/social.mjs",
                ],
                env={
                    **os.environ,
                    "PGHOST": tmp,
                    "PDS_BIN": str(binaries),
                    "LOG_ENABLED": "false",
                },
                check=True,
                timeout=60,
            )
        finally:
            run([*ctl, "-m", "immediate", "stop"], check=True)


if __name__ == "__main__":
    check()
