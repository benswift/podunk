#!/bin/bash
# Check that a relay and an AppView have the newest commit and the newest post of
# an account: compare.sh SERVER DID RELAY APPVIEW
# Needs curl and jq.
set -euo pipefail
get() { curl --fail --silent --show-error --max-time 60 "$1/xrpc/$2"; }
commit() { get "$1" "com.atproto.sync.getLatestCommit?did=$did" | jq -ec '[.rev, .cid]'; }
expect() {
    if [ "$2" != "$3" ]; then
        echo "The server has $2 and the $1 has ${3:-nothing}" >&2
        exit 1
    fi
}

did=$2
head=$(commit "$1")
expect relay "$head" "$(commit "$3")"
post=$(get "$1" "com.atproto.repo.listRecords?repo=$did&collection=app.bsky.feed.post&limit=1" |
    jq -c '.records[] | [.uri, .cid]')
if [ -n "$post" ]; then
    uri=$(jq -r '.[0]' <<<"$post")
    expect AppView "$post" "$(get "$4" "app.bsky.feed.getPosts?uris=$uri" | jq -c '.posts[] | [.uri, .cid]')"
fi
