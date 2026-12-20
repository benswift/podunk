# Architecture

The native test driver in src/main.cinch reads arguments under the IO effect. Pure parsers in src/syntax.cinch return optional abstract types. Only the defining module can construct them. Length and character checks happen at runtime. The harness checks exact rendering and rejection against independent inputs. We rely on the runtime to decode arguments and write bytes. The argument transport cannot represent embedded NUL.

## Planned boundaries

Decode XRPC requests into typed values before calling repository code. Keep canonical encoding, MST edits and commit construction independent of HTTP and storage. Pass clock readings and a signing interface explicitly. Use an audited library for signing.

Commit blocks, repository head and sequenced events in one SQLite transaction. Publish events after commit so reconnecting clients can resume from durable sequence numbers. Validate imported repositories before replacing a head. Keep keys outside exported data.

## Repository paths

The path module pairs an NSID with a record key. The URI sum type distinguishes a repository, a collection and a specific record. A record target therefore carries both path components. Rendering preserves case. Canonicalisation for identity comparison still needs a separate API.
