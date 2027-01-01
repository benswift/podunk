#!/bin/sh
# Build the release archive from binaries that are already built. With the
# argument `name`, print the archive's path instead.
set -eu
umask 022
version=0.3.0
name=podunk-$version-$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m)
archive=.work/$name.tar.gz
if [ "${1:-}" = name ]; then
    echo "$archive"
    exit
fi
stage=$(mktemp -d)
trap 'rm -r "$stage"' EXIT
mkdir -p "$stage/$name/bin"
add() {
    if [ ! -f "$2" ] || [ -L "$2" ]; then
        echo "Not a regular file: $2" >&2
        exit 1
    fi
    install -p -m "$1" "$2" "$stage/$name/$3"
}
add 755 .work/server-release bin/server
add 755 .work/pq bin/pq
add 755 .work/plc bin/plc
for script in approve copy import init-local init-session init-pq recover; do
    add 755 "tools/$script.sh" "bin/$script.sh"
done
add 644 LICENSE LICENSE
add 644 .work/cinch/LICENSE CINCH-LICENSE
# Cinch's library has Unicode tables that were made from Go's.
add 644 .work/cinch/tooling/data/unicode17-BSD-LICENSE.txt GO-LICENSE
add 644 vendor/atproto/LICENSE-MIT.txt ATPROTO-LICENSE
add 644 vendor/atproto/NOTICE ATPROTO-NOTICE
add 644 vendor/unicode/LICENSE UNICODE-LICENSE
add 644 tools/cinch-revision cinch-revision
add 644 deploy/README.md README.md
for file in podunk.service Caddyfile routes.caddy ClientCaddyfile; do
    add 644 "deploy/$file" "$file"
done
tar -czf "$archive" --owner=root:0 --group=root:0 --sort=name -C "$stage" "$name"
(cd .work && sha256sum "$name.tar.gz" >"$name.tar.gz.sha256")
echo "$archive"
