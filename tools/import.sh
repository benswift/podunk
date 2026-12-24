#!/bin/sh
# Import a copy that copy.sh made into a new account directory. The account signs
# its records again with the directory's key: import.sh COPY DIRECTORY
set -eu
umask 077
bindir="$(cd "$(dirname "$0")" && pwd)"
server="$bindir/server"
if [ ! -x "$server" ]; then server="$bindir/../.work/server"; fi
copy="$(cd -- "$1" && pwd)"
cd -- "$2"
if [ -d "$copy/blobs" ]; then cp "$copy"/blobs/* blobs; fi
exec "$server" import "$(cat "$copy/did")" "$(cat "$copy/key")" "$(cat "$copy/head")" "$copy/repo.car"
