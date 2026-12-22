#!/bin/sh
set -eu
archive=$(uv run --no-project python -B -c 'import sys; sys.path.insert(0,"tools"); from package_local import ARCHIVE; print(ARCHIVE)')
test "$(podman info --format '{{.Host.Security.Rootless}}')" = true
# systemd needs mount namespaces to apply the unit sandbox. Keep this
# capability confined to rootless Podman, with no host mounts or network.
image=$(podman build -q tools/systemd)
container=$(podman run -d --network=none --cap-add=SYS_ADMIN --systemd=always "$image")
trap 'podman rm -f "$container" >/dev/null' EXIT
podman exec -i "$container" sh -ec 'mkdir /opt/cinch-pds && tar xzf - --strip-components=1 -C /opt/cinch-pds' <"$archive"
podman exec -i "$container" sh -eu <tools/systemd/verify.sh
