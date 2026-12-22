#!/bin/sh
set -eu
pid=$(systemctl show --property=MainPID --value cinch-pds)
test "$pid" -gt 1
grep -Eq "^Uid:[[:space:]]+$(id -u cinch-pds)[[:space:]]" "/proc/$pid/status"
grep -Eq '^CapEff:[[:space:]]+0+$' "/proc/$pid/status"
grep -Eq '^NoNewPrivs:[[:space:]]+1$' "/proc/$pid/status"
grep -q ' / ro,' "/proc/$pid/mountinfo"
grep -q ' /var/lib/cinch-pds rw,' "/proc/$pid/mountinfo"
test ! -e "/proc/$pid/root/tmp/trusted"
test "$(ls /sys/class/net)" = lo
echo 'VM service isolation verified'
