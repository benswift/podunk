#!/bin/sh
# Print the path of the system's SQLite. The server links it, and so does cinch-sqlite,
# which checks the server's SQL with the version that will run it.
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
if [ "${SQLITE_ARCHIVE:-}" ]; then
    realpath "$SQLITE_ARCHIVE"
elif pkg-config --exists sqlite3; then
    echo "$(pkg-config --variable=libdir sqlite3)/libsqlite3.$extension"
else
    clang -print-file-name=libsqlite3.so.0
fi
