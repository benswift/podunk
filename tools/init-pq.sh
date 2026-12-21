#!/bin/sh
set -euC
umask 077
bindir="$(cd "$(dirname "$0")" && pwd)"
pq="$bindir/pq"
if [ ! -x "$pq" ]; then pq="$bindir/../.work/pq"; fi
test -x "$pq"
cd -- "$1"
test -f signing.pem
for path in mldsa.seed mldsa.pub tls.key tls.crt; do
    if [ -e "$path" ] || [ -L "$path" ]; then
        echo "Refusing to overwrite $path" >&2
        exit 1
    fi
done
openssl rand 32 >mldsa.seed
"$pq" public >mldsa.pub
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 >tls.key
openssl req -new -x509 -key tls.key -days 30 -subj /CN=localhost \
    -addext subjectAltName=IP:127.0.0.1,DNS:localhost >tls.crt
