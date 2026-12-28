# Build with the seed CLI

Build Cinch's Rust seed from source and use it to check and build podunk. Keep
tools/cinch-revision at the head of upstream's `main`.

Upstream recommends its self-hosted compiler and keeps the seed as the first step
in building that compiler. The self-hosted compiler can't build podunk yet. At
8e85a3a1 it finds the modules beside the entry file and links C objects. These
things still stop it:

- Its base package leaves out 69 of the library modules that the server needs,
  such as `text/http`, `crypto/tls` and `effect/http/server`. It loads them if
  the entry file's folder has links to their source.
- `cinch build` finds a library module only if the entry file imports it too.
  `cinch check` finds it either way.
- `NonEmpty` from the base package is an unknown type, unless the program calls a
  function from `data/non-empty`. `text/json/types`, which is outside the
  package, uses it.
- `deriving` fails with E-META-UNHANDLED-DERIVE unless the program imports the
  library's deriver, such as `meta/derive/eq`, and has its source in the same
  file. In a folder, that source gives "duplicate module: meta/compiler".
- It rejects some of podunk's own code: a constructor pattern on the left of
  `<-?`, as in src/tree.cinch; a constructor's refined field without brackets, as
  in src/replay.cinch; `ignore` at the end of a block, as in src/console.cinch;
  and `deriving (Eq)` for a type that holds an `Ascii`, as in
  src/identifiers.cinch.

A nightly also ships without the library and the runtime that a native build
needs. Try again when the base package has the whole library.

The self-hosted compiler has the only formatter, so podunk uses that. See
[formatting](../development.md#format-the-source).
