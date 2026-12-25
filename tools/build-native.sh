#!/bin/sh
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/ecdsa.c -o ".work/$1-ecdsa.o"
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/sign.c -o ".work/$1-sign.o"
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir icu-uc)" -c native/graphemes.c -o ".work/$1-graphemes.o"
target=$1
# In a function that holds a linear value, the seed can free another value that
# is still in use. Build from a copy of the source without linear types. `mise
# run check` checks the types as they are written. See "Building" in CINCH.md.
copy=.work/$target-source
rm -rf "$copy"
(cd src && find . -name '*.cinch') | while read -r file; do
    mkdir -p "$copy/$(dirname "$file")"
    sed 's/^data %1 /data /' "src/$file" >"$copy/$file"
done
set -- --native-object ".work/$target-ecdsa.o" --native-object ".work/$target-sign.o" --native-object "$(pkg-config --variable=libdir libcrypto)/libcrypto.$extension"
set -- "$@" --native-object ".work/$target-graphemes.o" --native-object "$(pkg-config --variable=libdir icu-uc)/libicuuc.$extension"
case "$target" in
    server)
        clang -Wall -Wextra -Werror -pthread -c native/accept.c -o .work/accept.o
        set -- "$@" --native-object .work/accept.o
        database=storage
        ;;
    live)
        # With the precompiled library, this program refers to a function that
        # nothing defines. See "Building" in CINCH.md.
        export CINCH_BASE_ARTIFACT=0
        database=testing
        ;;
    *) database= ;;
esac
if [ "$database" ]; then
    clang -Wall -Wextra -Werror -I"${SQLITE_INCLUDE:-.work/sqlite/usr/include}" -c "native/$database.c" -o ".work/$database.o"
    if pkg-config --exists sqlite3; then
        sqlite="$(pkg-config --variable=libdir sqlite3)/libsqlite3.$extension"
    else
        sqlite=$(clang -print-file-name=libsqlite3.so.0)
    fi
    set -- "$@" --native-object ".work/$database.o" --native-object "${SQLITE_ARCHIVE:-$sqlite}"
fi
cinch build "$copy/$target.cinch" "$@" -o ".work/$target"
