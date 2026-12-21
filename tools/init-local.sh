#!/bin/sh
set -eu
umask 077
mkdir -m 700 -- "$1"
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 >"$1/signing.pem"
openssl rand -hex 32 >"$1/access.token"
sh "$(dirname "$0")/init-pq.sh" "$1"
sh "$(dirname "$0")/init-session.sh" "$1" "${2:-local.test}"
