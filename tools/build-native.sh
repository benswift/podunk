#!/bin/sh
# Build a program of src into .work: build-native.sh NAME [release]
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
target=$1
release=${2-}
name=$target${release:+-$release}
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/ecdsa.c -o ".work/$name-ecdsa.o"
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/sign.c -o ".work/$name-sign.o"
set -- --native-object ".work/$name-ecdsa.o" --native-object ".work/$name-sign.o" --native-object "$(pkg-config --variable=libdir libcrypto)/libcrypto.$extension"
case "$target" in
    server)
        clang -Wall -Wextra -Werror -pthread -c native/accept.c -o ".work/$name-accept.o"
        set -- "$@" --native-object ".work/$name-accept.o"
        database=yes
        ;;
    live)
        # With the precompiled library, this program refers to a function that
        # nothing defines. See "Building" in CINCH.md.
        export CINCH_BASE_ARTIFACT=0
        database=yes
        ;;
    *) database= ;;
esac
if [ "$database" ]; then
    clang -Wall -Wextra -Werror -c native/folder.c -o ".work/$name-folder.o"
    set -- "$@" --native-object ".work/$name-folder.o" --native-object "$(sh tools/sqlite.sh)"
fi
if [ "$release" ]; then
    # The optimiser can only inline the library if it's compiled into the program.
    export CINCH_BASE_ARTIFACT=0
    set -- "$@" --opt-level 3
fi
# One of the optimiser's passes can call a function that a record holds with the wrong
# layout, and the statements in src/sql are such records.
# https://github.com/iand675/cinch/pull/400 fixes it.
# workaround: closure-with-old-layout
cinch build "src/$target.cinch" --no-specialise-arguments "$@" -o ".work/$name"
# cinch leaves an executable as it is if nothing in it changes, and mise would then run
# this again for every task that needs it.
touch ".work/$name"
