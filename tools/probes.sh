#!/bin/sh
set -eu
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
clang -Wall -Wextra -Werror -I"${SQLITE_INCLUDE:-/usr/include}" -c probes/sqlite.c -o .work/sqlite.o
cinch build probes/sqlite.cinch --native-object .work/sqlite.o \
    --native-object "${SQLITE_ARCHIVE:-$(clang -print-file-name=libsqlite3.a)}" -o .work/sqlite-test
.work/sqlite-test
