#!/bin/bash
# Copy what a new server needs to take over an account, from the public routes of
# its server: copy.sh SERVER DOCUMENT FOLDER
# SERVER is an address, and so is DOCUMENT, where the account's DID document is.
# import.sh reads the new folder. Needs curl and jq.
set -euo pipefail
umask 077
get() { curl --fail --silent --show-error --max-time 60 "$1"; }
sync() { get "$server/xrpc/com.atproto.sync.$1?did=$did${2:-}"; }
latest() { sync getLatestCommit | jq -er .cid; }

server=$1
folder=$3
mkdir "$folder"
trap 'rm -r "$folder"' EXIT
document=$(get "$2")
did=$(jq -er .id <<<"$document")
echo "$did" >"$folder/did"
jq -er '.verificationMethod[] | select(.id | endswith("#atproto")) | "did:key:" + .publicKeyMultibase' \
    <<<"$document" >"$folder/key"
latest >"$folder/head"
sync getRepo >"$folder/repo.car"
cursor=
while :; do
    page=$(sync listBlobs "${cursor:+&cursor=$cursor}")
    # The names become files, so they must be CIDs.
    cids=$(jq -r 'if all(.cids[]; test("^b[a-z2-7]+$")) then .cids[] else error("not a CID") end' <<<"$page")
    for cid in $cids; do
        mkdir -p "$folder/blobs"
        sync getBlob "&cid=$cid" >"$folder/blobs/$cid"
    done
    cursor=$(jq -r '.cursor // empty' <<<"$page")
    if [ -z "$cursor" ]; then break; fi
done
if [ "$(latest)" != "$(cat "$folder/head")" ]; then
    echo 'The account changed during the copy' >&2
    exit 1
fi
trap - EXIT
