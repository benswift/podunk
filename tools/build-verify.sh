#!/bin/sh
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir libcrypto)" -c native/ecdsa.c -o .work/ecdsa.o
cinch build src/verify.cinch --native-object .work/ecdsa.o --native-object "$(pkg-config --variable=libdir libcrypto)/libcrypto.$extension" -o .work/verify
