import shutil
import subprocess
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory

from check_consent import check as check_consent
from integration import launch, stream_workflow
from package_local import ARCHIVE, NAME


def check() -> None:
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(root, filter="data")
        binaries = root / NAME / "bin"
        check_consent(False, root / NAME)
        stream_workflow(binaries / "server", binaries / "init-local.sh")
        state = root / "account"
        env = {"PATH": "/usr/bin:/bin"}
        subprocess.run(
            [binaries / "init-local.sh", state], cwd=root, env=env, check=True
        )
        args = [str(binaries / "server"), "local", "did:web:repository.test"]
        for phase in ("create", "resume"):
            if phase == "resume":
                state = shutil.copytree(state, root / "restored")
            with launch(args, state) as url:
                subprocess.run(
                    ["node", "tools/pds/client.mjs", url, state, phase],
                    check=True,
                    timeout=20,
                )
    print("Extracted package passed image publishing and offline restore")


if __name__ == "__main__":
    check()
