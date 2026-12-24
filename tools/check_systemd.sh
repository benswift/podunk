#!/bin/sh
set -eu
archive=$(sh tools/package.sh name)
test "$(podman info --format '{{.Host.Security.Rootless}}')" = true
# systemd needs mount namespaces to apply the unit sandbox. Keep this
# capability confined to rootless Podman, with no host mounts or network.
image=$(podman build -q tools/systemd)
container=$(podman run -d --network=none --cap-add=SYS_ADMIN --systemd=always "$image")
trap 'podman rm -f "$container" >/dev/null' EXIT
podman exec -i "$container" sh -ec 'mkdir /opt/podunk && tar xzf - --strip-components=1 -C /opt/podunk' <"$archive"
podman exec -i "$container" sh -eu <tools/systemd/verify.sh
