# cinch-pds

An independent single-account AT Protocol PDS in development. The executable validates identifiers and JSON, encodes and decodes canonical DAG-CBOR and computes CIDs. There is no network service yet.

On x86_64 Linux install Git, mise, pkg-config, OpenSSL 3 development headers and libraries, a C toolchain and Clang 21 (as clang on PATH). Setup fetches pinned Cinch and TypeScript sources. Allow time for the first compiler and standard library builds.

```sh
mise trust
mise install
mise run setup
mise run build
mise run run -- recordkey self
mise run run -- tid 3jzfcijpj2z2a
mise run run -- atidentifier did:web:example.com
mise run run -- cbor '{"n":1}'
mise run check
mise run test
```

A valid identifier prints `valid:` followed by its original spelling. Rejection prints `invalid`. Both exit successfully. The cbor operation returns padded Base64. An unknown operation or wrong argument count exits 2.

The default tests run offline after setup and the first build. Run `mise run conformance` to regenerate [the report](CONFORMANCE.md) and conformance.json. To update the CC0 snapshot from a clean vendor tree run `mise exec -- sh tools/update-interop.sh FULL_COMMIT_SHA` and review both diffs. The formatter covers Python tooling. Integration and smoke tasks exit 2 until implemented.

See [roadmap](ROADMAP.md), [architecture](ARCHITECTURE.md), [Cinch notes](CINCH.md) and [spec coverage](docs/specs/README.md).

`mise run probes` exercises the standard library and SQLite FFI separately from the identifier suite. See [Cinch notes](CINCH.md) for dependencies. The suite reports an upstream NSID disagreement, so the raw conformance task exits nonzero.

To exercise the tree builder and restore its node archive, run the following after building.

```sh
archive=$(.work/syntax tree-car '{}')
.work/syntax restore "$archive"
```

The input maps MST keys to record CIDs. These archives contain tree nodes only.
