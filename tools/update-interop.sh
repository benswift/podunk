#!/bin/sh
set -eu
test "${#1}" = 40
git diff --exit-code HEAD -- vendor
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git init -q "$tmp"
git -C "$tmp" fetch --depth=1 https://github.com/bluesky-social/atproto-interop-tests.git "$1"
test "$(git -C "$tmp" rev-parse FETCH_HEAD)" = "$1"
git -C "$tmp" checkout -q --detach FETCH_HEAD
test -f "$tmp/LICENSE-CC0"
git -C "$tmp" archive HEAD >"$tmp/data.tar"
mkdir "$tmp/new"
tar -xf "$tmp/data.tar" -C "$tmp/new"
mv vendor/interop "$tmp/old"
mv "$tmp/new" vendor/interop
echo "$1" >vendor/REVISION
mise run conformance
git diff -- CONFORMANCE.md
git status --short vendor
