#!/bin/sh
set -eu
# Match build-native.sh, with a locally unpacked development package as a fallback.
headers=${SQLITE_INCLUDE:-.work/sqlite/usr/include}
archive=${SQLITE_ARCHIVE:-$(clang -print-file-name=libsqlite3.a)}
if [ ! -f "$archive" ]; then archive=$(echo .work/sqlite/usr/lib/*/libsqlite3.a); fi
cinch build probes/json.cinch -o .work/json
test "$(.work/json '{"b":2,"a":1}')" = '{"a":1,"b":2}'
test "$(.work/json '{"n":9007199254740993}')" = '{"n":9007199254740993}'
for invalid in '{"x":1,"x":2}' '[]x'; do
    status=0
    .work/json "$invalid" || status=$?
    test "$status" = 1
done
cinch build probes/http.cinch -o .work/http
.work/http >.work/http-response
grep -q '^HTTP/1.1 404 ' .work/http-response
clang -Wall -Wextra -Werror -I"$headers" -c probes/sqlite.c -o .work/sqlite.o
cinch build probes/sqlite.cinch --native-object .work/sqlite.o \
    --native-object "$archive" -o .work/sqlite-test
.work/sqlite-test
clang -Wall -Wextra -Werror -I"$headers" probes/storage.c native/storage.c \
    "$archive" -lm -o .work/storage-test
(
    probe="$PWD/.work/storage-test"
    dir=$(mktemp -d)
    trap 'rm -f "$dir/repo.sqlite"; rmdir "$dir"' EXIT
    cd "$dir"
    "$probe"
)
cinch build probes/websocket.cinch -o .work/ws-probe
.work/ws-probe
# The seed frees a value too early here. See "Building" in CINCH.md.
cinch build probes/linear.cinch -o .work/linear
if .work/linear; then
    echo "The seed handles linear types now, so tools/build-native.sh can keep them" >&2
    exit 1
fi
cinch build probes/workers.cinch -o .work/workers
cinch build probes/stall.cinch -o .work/stall
.work/stall
