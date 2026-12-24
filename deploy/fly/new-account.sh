#!/bin/sh
# Run once as root on a Machine whose volume is empty, with its public hostname,
# which is also the account's first handle. Prints the public half of the
# account's signing key.
set -eu
umask 077
folder=/data/podunk
/opt/podunk/bin/init-local.sh "$folder" "$1"
printf '%s' "$1" >"$folder/service.host"
# The bot does nothing until the operator removes this file.
touch "$folder/bot.stop"
chown -R podunk:podunk "$folder"
cd "$folder"
exec runuser -u podunk -- /opt/podunk/bin/server key
