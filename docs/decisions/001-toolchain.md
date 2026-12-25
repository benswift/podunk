# Build with the seed CLI

Build Cinch's Rust seed from source and use it to check and build podunk. Keep
tools/cinch-revision at the head of upstream's `main`.

Upstream recommends its self-hosted compiler and keeps the seed as the first step
in building that compiler. The self-hosted compiler can't build podunk yet. At
970e0380, checking the server with it stops for these reasons:

- `deriving` fails with E-META-UNHANDLED-DERIVE unless the program imports the
  library's deriver, such as `meta/derive/eq`, and has its source in the file.
  The seed loads the derivers by itself. With the deriver, `Eq` works, but
  `ToJSON` and `FromJSON` stop in `text/json/types` with "unknown type" for
  `NonEmpty`.
- Its base package leaves out 65 of the library modules that the server needs,
  such as `text/http`, `crypto/tls` and `effect/http/server`. The program and the
  source of those modules have to go into one file.
- It rejects a constructor pattern on the left of `<-?`, as in src/tree.cinch.

A nightly also ships without the library and the runtime that a native build
needs. Try again when upstream documents a build for a project of several
modules that use the whole library.

The self-hosted compiler has the only formatter, so podunk uses that. See
[formatting](../development.md#format-the-source).
