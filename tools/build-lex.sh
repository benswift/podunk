#!/bin/sh
set -eu
case "$(uname -s)" in
    Darwin) extension=dylib ;;
    Linux) extension=so ;;
    *) exit 2 ;;
esac
clang -Wall -Wextra -Werror -I"$(pkg-config --variable=includedir icu-uc)" -c native/graphemes.c -o .work/graphemes.o
cinch build src/lex.cinch --native-object .work/graphemes.o --native-object "$(pkg-config --variable=libdir icu-uc)/libicuuc.$extension" -o .work/lex
