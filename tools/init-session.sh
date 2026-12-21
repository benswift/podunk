#!/bin/sh
set -euC
umask 077
cd -- "$1"
test -f signing.pem
printf '%s' "${2:-local.test}" >account.handle
openssl rand 32 >session.key
openssl rand -hex 32 >app-password
mkdir -m 700 blobs
