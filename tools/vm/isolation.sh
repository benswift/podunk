#!/bin/sh
set -eu
pid=$(systemctl show --property=MainPID --value cinch-pds)
test "$pid" -gt 1
grep -Eq "^Uid:[[:space:]]+$(id -u cinch-pds)[[:space:]]" "/proc/$pid/status"
grep -Eq '^CapEff:[[:space:]]+0+$' "/proc/$pid/status"
grep -Eq '^NoNewPrivs:[[:space:]]+1$' "/proc/$pid/status"
grep -Eq '^Seccomp:[[:space:]]+2$' "/proc/$pid/status"
test "$(systemctl show --property=MemoryMax --value cinch-pds)" = 536870912
grep -q ' / ro,' "/proc/$pid/mountinfo"
grep -q ' /var/lib/cinch-pds rw,' "/proc/$pid/mountinfo"
test ! -e "/proc/$pid/root/tmp/trusted"
test "$(ls /sys/class/net)" = lo
echo 'VM service isolation verified'
