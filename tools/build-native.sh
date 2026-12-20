#!/bin/sh
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/ecdsa.c -o ".work/$1-ecdsa.o"
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/sign.c -o ".work/$1-sign.o"
cinch build "src/$1.cinch" --native-object ".work/$1-ecdsa.o" --native-object ".work/$1-sign.o" --native-object "$(pkg-config --variable=libdir libcrypto)/libcrypto.$extension" -o ".work/$1"
