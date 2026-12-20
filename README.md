# cinch-pds

An independent single-account AT Protocol PDS in development. The executable validates identifiers and JSON, encodes and decodes canonical DAG-CBOR and computes CIDs. The loopback server can serve a verified, read-only repository.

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

The default tests run offline after setup and the first build. Run `mise run conformance` to regenerate [the report](CONFORMANCE.md) and conformance.json. To update the CC0 snapshot from a clean vendor tree run `mise exec -- sh tools/update-interop.sh FULL_COMMIT_SHA` and review both diffs. The formatter covers Python tooling. The smoke task exits 2 until an isolated two-account environment exists.

The default task currently exits non-zero for two discrepancies. The NSID fixture exceeds the specified authority limit. The incremental TypeScript MST differs from both Cinch and fresh TypeScript trees after deleting the last key. See [the reproducer](docs/specs/README.md#empty-tree-regression).

See [roadmap](ROADMAP.md), [architecture](ARCHITECTURE.md), [Cinch notes](CINCH.md) and [spec coverage](docs/specs/README.md).

`mise run probes` exercises the standard library and SQLite FFI separately from the identifier suite. See [Cinch notes](CINCH.md) for dependencies. The suite reports an upstream NSID disagreement, so the raw conformance task exits nonzero.

To exercise the tree builder and restore its node archive, run the following after building.

```sh
archive=$(.work/syntax tree-car '{}')
.work/syntax restore "$archive"
```

The input maps MST keys to record CIDs. These archives contain tree nodes only.

## Loopback HTTP

Run `mise run serve` to listen on an ephemeral loopback port. Append `/xrpc/com.atproto.server.describeServer` to the printed URL. The [endpoint matrix](docs/specs/endpoints.md) records coverage.

Run `mise run setup:integration` once, then `mise run test:integration` to launch both the official TypeScript app and the Cinch server. To test an existing local instance pass its loopback base URL as an argument to the integration task. No account or public identity is created.

## Signed repository experiment

```sh
mise run verify-build
.work/verify init ES256 did:web:repository.test 3jzfcijpj2z2a '{"app.example.record/self":{"$type":"app.example.record","text":"hello"}}'
```

This local experiment returns a public key and CAR in Base64. It generates a fresh signing key for one commit and discards the key. It cannot update an existing identity. The integration tests use disposable identities and never register them.

To serve a trusted local snapshot, run `mise run server-build` and then
`.work/server "$EXPECTED_DID" "$PUBLIC_DID_KEY" "$CAR_FILE"`. Supply the
expected owner and public signing key independently of the archive. The
server verifies the complete file before printing its loopback URL. It
keeps the archive in memory. Use small test repositories only.
