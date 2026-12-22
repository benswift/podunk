#!/bin/sh
set -eu
pid=$(systemctl show --property=MainPID --value podunk)
test "$pid" -gt 1
grep -Eq "^Uid:[[:space:]]+$(id -u podunk)[[:space:]]" "/proc/$pid/status"
grep -Eq '^CapEff:[[:space:]]+0+$' "/proc/$pid/status"
grep -Eq '^NoNewPrivs:[[:space:]]+1$' "/proc/$pid/status"
grep -Eq '^Seccomp:[[:space:]]+2$' "/proc/$pid/status"
test "$(systemctl show --property=MemoryMax --value podunk)" = 536870912
grep -q ' / ro,' "/proc/$pid/mountinfo"
grep -q ' /var/lib/podunk rw,' "/proc/$pid/mountinfo"
test ! -e "/proc/$pid/root/tmp/trusted"
test "$(ls /sys/class/net)" = lo
echo 'VM service isolation verified'
