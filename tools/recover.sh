#!/bin/sh
# Run only on a stopped, restored account. Retry the whole operation if
# interrupted. Each rename is atomic, but the set of three is not.
set -eu
umask 077
if [ "$#" != 4 ]; then
    echo "usage: $0 RESTORED_DIRECTORY DID EXPECTED_CID ABSOLUTE_PUBLIC_KEY_PATH" >&2
    exit 2
fi
case "$4" in /*) ;; *) echo "Use an absolute path for the trusted key" >&2; exit 2;; esac
bindir="$(cd "$(dirname "$0")" && pwd)"
server="$bindir/server"
if [ ! -x "$server" ]; then server="$bindir/../.work/server"; fi
cd -- "$1"
test -f repo.sqlite
for file in access.token app-password session.key; do
    test -f "$file" && test ! -L "$file" || exit 1
done
tmp=$(mktemp -d ./.restore.XXXXXXXX)
trap 'rm -f "$tmp/access.token" "$tmp/app-password" "$tmp/session.key"; rmdir "$tmp"' EXIT
openssl rand -hex 32 >"$tmp/access.token"
openssl rand -hex 32 >"$tmp/app-password"
openssl rand 32 >"$tmp/session.key"
"$server" recover "$2" "$3" "$4"
for file in access.token app-password session.key; do
    mv -f "$tmp/$file" "./$file"
done
