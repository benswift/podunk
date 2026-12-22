from hashlib import sha256
from pathlib import Path
from platform import machine, system
from tarfile import open as tar_open

VERSION = "0.1.0-alpha.5"
NAME = f"cinch-pds-{VERSION}-{system().lower()}-{machine()}"
ARCHIVE = Path(".work") / (NAME + ".tar.gz")


def package() -> None:
    files = {
        "bin/server": ".work/server",
        "bin/pq": ".work/pq",
        "LICENSE": "LICENSE",
        "CINCH-LICENSE": ".work/cinch/LICENSE",
        "ATPROTO-LICENSE": "vendor/atproto/LICENSE-MIT.txt",
        "ATPROTO-NOTICE": "vendor/atproto/NOTICE",
        "cinch-revision": "tools/cinch-revision",
        "README.md": "deploy/README.md",
        "cinch-pds.service": "deploy/cinch-pds.service",
        "Caddyfile": "deploy/Caddyfile",
        "ClientCaddyfile": "deploy/ClientCaddyfile",
        "bin/approve.sh": "tools/approve.sh",
    }
    for script in ("init-local.sh", "init-session.sh", "init-pq.sh", "recover.sh"):
        files["bin/" + script] = "tools/" + script
    with tar_open(ARCHIVE, "w:gz") as tar:
        for dest, src in files.items():
            path = Path(src)
            if not path.is_file() or path.is_symlink():
                raise ValueError(src)
            info = tar.gettarinfo(src, arcname=f"{NAME}/{dest}")
            info.uid = info.gid = 0
            info.uname = info.gname = "root"
            info.mode = 0o755 if dest.startswith("bin/") else 0o644
            with path.open("rb") as stream:
                tar.addfile(info, stream)
    ARCHIVE.with_suffix(".gz.sha256").write_text(
        f"{sha256(ARCHIVE.read_bytes()).hexdigest()}  {ARCHIVE.name}\n"
    )
    print(ARCHIVE)


if __name__ == "__main__":
    package()
