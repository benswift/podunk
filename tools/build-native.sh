#!/bin/sh
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/ecdsa.c -o ".work/$1-ecdsa.o"
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/sign.c -o ".work/$1-sign.o"
target=$1
set -- --native-object ".work/$target-ecdsa.o" --native-object ".work/$target-sign.o" --native-object "$(pkg-config --variable=libdir libcrypto)/libcrypto.$extension"
if [ "$target" = server ]; then
    clang -Wall -Wextra -Werror -pthread -c native/accept.c -o .work/accept.o
    set -- "$@" --native-object .work/accept.o
    clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir icu-uc)" -c native/graphemes.c -o .work/server-graphemes.o
    set -- "$@" --native-object .work/server-graphemes.o --native-object "$(pkg-config --variable=libdir icu-uc)/libicuuc.$extension"
    clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -I"${SQLITE_INCLUDE:-.work/sqlite/usr/include}" -c native/storage.c -o .work/storage.o
    if pkg-config --exists sqlite3; then
        sqlite="$(pkg-config --variable=libdir sqlite3)/libsqlite3.$extension"
    else
        sqlite=$(clang -print-file-name=libsqlite3.so.0)
    fi
    set -- "$@" --native-object .work/storage.o --native-object "${SQLITE_ARCHIVE:-$sqlite}"
fi
cinch build "src/$target.cinch" "$@" -o ".work/$target"
