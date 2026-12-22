#!/bin/sh
# Run on the PDS host. Only the short-lived code goes into the browser.
set -eu
if [ "$#" != 5 ]; then
    echo "usage: $0 ACCOUNT PORT CLIENT_ID REDIRECT_URI REQUEST_URI" >&2
    exit 2
fi
case "$2" in ''|*[!0-9]*) exit 2;; esac
target="http://127.0.0.1:$2/oauth/authorize"
# Ignore user curl configuration and proxies. Never follow redirects.
request() {
    curl -q --noproxy '*' --max-time 5 --fail --silent --show-error "$@" "$target"
}
request --get --data-urlencode "client_id=$3" --data-urlencode "request_uri=$5"
printf "\n"
printf '\nCheck the client, callback and permissions above. Type yes to prepare a code: ' >&2
read -r answer
[ "$answer" = yes ] || exit 1
test -r "$1/access.token"
printf 'header = "Authorization: Bearer %s"\n' "$(cat "$1/access.token")" |
    request --config - --data-urlencode "client_id=$3" --data-urlencode "redirect_uri=$4" \
        --data-urlencode "request_uri=$5" --data 'decision=prepare'
printf '\n'
