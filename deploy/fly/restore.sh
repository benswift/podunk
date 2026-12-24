#!/bin/sh
# Run as root on a Machine that waits for an account, with its public hostname and
# a .tar.gz file: restore.sh HOSTNAME ARCHIVE
# The file holds a folder called copy, which copy.sh made, and any files that the
# account keeps, such as signing.pem. They replace the new ones.
set -eu
umask 077
/opt/podunk/fly/new-account.sh "$1" >/dev/null
cd /data/podunk
runuser -u podunk -- tar -xzf "$2"
runuser -u podunk -- /opt/podunk/bin/import.sh copy .
install -m 644 copy/did /data/did
rm -r copy
