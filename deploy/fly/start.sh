#!/bin/bash
# Runs podunk, Caddy and the bot in the Machine, as an unprivileged user. Ends
# when podunk or Caddy does, so that Fly starts the Machine again.
set -eu
umask 077
ulimit -c 0
# Each connection takes memory in Caddy. More clients than this wait outside it.
ulimit -n 1024
trap 'exit 0' INT TERM

# The operator writes /data/did once the account is complete, and /data/hold to
# keep podunk stopped.
held() { [ ! -r /data/did ] || [ -e /data/hold ]; }
if held; then echo 'Waiting until /data/did is readable and /data/hold is gone'; fi
while held; do sleep 2; done
did=$(cat /data/did)
cd /data/podunk

podunk() {
    status=0
    /opt/podunk/bin/server local "$did" 2583 || status=$?
    # Podunk can't use the account or its settings. A restart wouldn't help, and
    # nobody can log in to a Machine that restarts over and over.
    if [ "$status" -ge 2 ] && [ "$status" -le 4 ]; then
        echo "podunk can't use the account (status $status). Repair it, then restart the Machine" >&2
        sleep infinity
    fi
}

bot() {
    until curl -fso /dev/null http://127.0.0.1:2583/xrpc/com.atproto.server.describeServer; do sleep 1; done
    while :; do
        # The relay often refuses the first request after a start, because Fly's
        # proxy doesn't lead here yet.
        if timeout 120 /opt/podunk/bin/bot run "$did" 2583; then
            sleep 3600
        else
            sleep 300
        fi
    done
}

podunk &
server=$!
# Caddy has no certificates to store, but wants a folder for them. The limit is a
# target for its memory: without one it grows to twice what it needs.
GOMEMLIMIT=200MiB XDG_DATA_HOME=/tmp /opt/podunk/bin/caddy run --config /opt/podunk/fly/Caddyfile &
caddy=$!
bot &
wait -n "$server" "$caddy" || true
echo 'podunk or Caddy stopped' >&2
exit 1
