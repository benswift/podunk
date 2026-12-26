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
set -- --native-object ".work/$target-ecdsa.o" --native-object ".work/$target-sign.o" --native-object "$(pkg-config --variable=libdir libcrypto)/libcrypto.$extension"
set -- "$@" --native-object ".work/$target-graphemes.o" --native-object "$(pkg-config --variable=libdir icu-uc)/libicuuc.$extension"
case "$target" in
    server)
        clang -Wall -Wextra -Werror -pthread -c native/accept.c -o .work/accept.o
        set -- "$@" --native-object .work/accept.o
        database=yes
        ;;
    live)
        # With the precompiled library, this program refers to a function that
        # nothing defines. See "Building" in CINCH.md.
        export CINCH_BASE_ARTIFACT=0
        clang -Wall -Wextra -Werror -I"${SQLITE_INCLUDE:-.work/sqlite/usr/include}" -c native/testing.c -o .work/testing.o
        set -- "$@" --native-object .work/testing.o
        database=yes
        ;;
    *) database= ;;
esac
if [ "$database" ]; then
    clang -Wall -Wextra -Werror -c native/folder.c -o ".work/$target-folder.o"
    set -- "$@" --native-object ".work/$target-folder.o" --native-object "$(sh tools/sqlite.sh)"
fi
# One of the optimiser's passes can call a function that a record holds with the wrong
# layout, and the statements in src/sql are such records.
# https://github.com/iand675/cinch/pull/400 fixes it.
# workaround: closure-with-old-layout
cinch build "src/$target.cinch" --no-specialise-arguments "$@" -o ".work/$target"
