#!/bin/sh
set -eu
test -w /dev/kvm
test "$(podman info --format '{{.Host.Security.Rootless}}')" = true
archive=$(uv run --no-project python -B -c 'import sys; sys.path.insert(0,"tools"); from package_local import ARCHIVE; print(ARCHIVE)')
podman build -q -t localhost/cinch-vm-base tools/systemd
image=$(podman build -q -t localhost/cinch-vm tools/vm)
tmp=$(mktemp -d)
container=$(podman create --network=none "$image")
trap 'podman rm "$container" >/dev/null; rm -rf "$tmp"' EXIT
# Map container ownership into the guest without host root privileges.
podman unshare sh -seu "$container" "$tmp" "$archive" <<'BUILD'
root=$(podman mount "$1")
trap 'podman unmount "$1" >/dev/null' EXIT
mkdir "$root/opt/cinch-pds"
tar xzf "$3" --strip-components=1 -C "$root/opt/cinch-pds"
cat tools/systemd/verify.sh tools/vm/isolation.sh >"$root/verify.sh"
cp tools/vm/verify.service "$root/etc/systemd/system/"
ln -s ../verify.service "$root/etc/systemd/system/multi-user.target.wants/verify.service"
cp "$root"/boot/vmlinuz-* "$2/kernel"
cp "$root"/boot/initrd.img-* "$2/initrd"
truncate -s 2G "$2/disk"
mkfs.ext4 -q -d "$root" "$2/disk"
BUILD
timeout 120 qemu-system-x86_64 -accel kvm -m 1536 -smp 2 -no-reboot \
    -nodefaults -display none -nic none -serial stdio \
    -kernel "$tmp/kernel" -initrd "$tmp/initrd" \
    -drive "file=$tmp/disk,format=raw,if=virtio" \
    -append 'root=/dev/vda rw console=ttyS0 quiet panic=1' >"$tmp/log" ||
    { tail -40 "$tmp/log"; exit 1; }
grep -F 'VM service isolation verified' "$tmp/log" || { tail -40 "$tmp/log"; exit 1; }
