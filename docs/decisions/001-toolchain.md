# Build with the seed CLI

Build Cinch's Rust seed from source and use it to check and build podunk. Keep
tools/cinch-revision at the head of upstream's `main`.

Upstream recommends its self-hosted compiler and keeps the seed as the first step
in building that compiler. The self-hosted compiler can't build podunk yet. At
7a2ca7d5, checking the server with it stops for these reasons:

- `deriving (Eq)`, `ToJSON` and `FromJSON` fail with E-META-UNHANDLED-DERIVE. The
  seed loads the library's derivers by itself.
- Its base package leaves out 63 of the library modules that the server needs,
  such as `text/http`, `crypto/tls` and `effect/http/server`. The program and the
  source of those modules have to go into one file.
- It rejects a constructor pattern on the left of `<-?`, as in src/tree.cinch.

A nightly also ships without the library and the runtime that a native build
needs. Try again when upstream documents a build for a project of several
modules that use the whole library.

The self-hosted compiler has the only formatter, so podunk uses that. See
[formatting](../development.md#format-the-source).
