#!/bin/sh
# Build the image for Fly from the release archive, the bot and Caddy. The
# archive and the bot must exist already.
set -eu
archive=$(sh tools/package.sh name)
context=$(mktemp -d)
trap 'rm -r "$context"' EXIT
mkdir -m 755 "$context/podunk" "$context/podunk/fly"
tar -xzf "$archive" --strip-components=1 -C "$context/podunk"
install -m 755 .work/bot "$(mise which caddy)" "$context/podunk/bin"
install -m 755 deploy/fly/start.sh deploy/fly/new-account.sh deploy/fly/restore.sh "$context/podunk/fly"
install -m 644 deploy/fly/Caddyfile deploy/fly/profile.json "$context/podunk/fly"
# After a day the system's packages are fetched again.
podman build --cache-ttl=24h --tag podunk-post --file deploy/fly/Containerfile "$context"
