#!/bin/sh
set -eu
umask 077
mkdir -m 700 -- "$1"
cd -- "$1"
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 -out signing.pem
openssl rand -hex 32 >access.token
