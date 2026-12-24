# Syntax coverage

[Record keys](https://atproto.com/specs/record-key) and [TIDs](https://atproto.com/specs/tid) use syntax/recordkey_* and syntax/tid_* in vendor/interop. The fixture reader follows [the TypeScript suite](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/syntax/tests/_utils.ts). Lines starting with # are comments, including #extra. Duplicate inputs retain separate line numbers.

fixtures/syntax.json holds generated spellings with the verdict of the upstream TypeScript validators, unchanged at the revision in tools/setup.sh. [Indigo](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/syntax) was inspected for record key behaviour. Its Go tests remain pending. [Smoke](https://github.com/aliceisjustplaying/atproto-smoke/tree/6669808cedbcf624c5e849ac05cf336c12e22953) expects two accounts and a Bluesky browser client. Keep it disconnected until the browser client can run against both local PDS instances without public traffic.

[DIDs](https://atproto.com/specs/did), [handles](https://atproto.com/specs/handle) and their union use syntax/did_*, syntax/handle_* and syntax/atidentifier_*. Parsing preserves spelling. Identity resolution and registration require additional checks, including DID percent encoding and handle policy.

[NSIDs](https://atproto.com/specs/nsid) and [public AT URIs](https://atproto.com/specs/at-uri-scheme) use syntax/nsid_* and syntax/aturi_*. The parser covers the Lexicon path subset without fragments. The [repository](https://atproto.com/specs/repository) path parser requires a collection and record key. Generated cases compare both parts with the pinned TypeScript validators.

NSID valid line 4 has a 283-character authority. The specification caps it at 253. TypeScript accepts this fixture and [Indigo's parser](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/syntax/nsid.go) checks only the overall and per-label limits. Preserve the disagreement and the 253/254 boundary tests. See [issue 5](https://github.com/benswift/podunk/issues/5).

[Data model CID profile](https://atproto.com/specs/data-model#link-and-cid-formats) uses CIDv1, SHA-256 and raw or DAG-CBOR. src/offline/encodings.cinch compares generated binary inputs with CIDs whose SHA-256 comes from OpenSSL. The syntax/cid_* fixtures include general multibase strings and other codecs. The narrower AT link parser cannot establish general syntax conformance.

The data-model-valid and data-model-invalid arrays exercise JSON input validation through text/json and the conversion to `Value` in src/model.cinch. The top level must be a map, so a bare link or bytes object is rejected. These cases cover numeric forms, nested lists, typed objects, links, binary fields and blobs. No case covers duplicate keys or extreme number spellings.

The data model makes `=` padding in `$bytes` optional and does not say how strict a decoder should be. src/strings.cinch accepts nonzero spare bits at the end, because the valid Lexicon record fixture holds `123`. It rejects line breaks, as [RFC 4648](https://www.rfc-editor.org/rfc/rfc4648#section-3.3) requires, although the published @atproto/lex-json skips whitespace. src/offline/encodings.cinch checks each spelling.

A blob reference must link to a raw CID. The same Lexicon fixture links one to a DAG-CBOR CID, so src/lexicon.cinch checks only that the text could be a CID. The conversion to `Value` applies the stricter rule to every record before a write. See [issue 8](https://github.com/benswift/podunk/issues/8).

For data-model-fixtures.json the report encodes each JSON document, compares the bytes against cbor_base64, reads them back and compares the derived CID. fixtures/blocks.json holds generated values with the output of the published @atproto/lex-cbor 0.1.13 encode and cidForLex functions. The test also encodes each value with its members reversed. These are separate from the official case counts.

[MST](https://atproto.com/specs/repository) utility cases use mst/common_prefix.json, key_heights.json and example_keys.txt. The second character of each generated example is the expected height, as in [Indigo](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/repo/mst/util_interop_test.go). These inputs do not test tree construction.

fixtures/trees.json includes the four known maps from [Indigo TestInteropKnownMaps](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/repo/mst/mst_interop_test.go) and [TypeScript mst.test.ts](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/repo/tests/mst.test.ts). Each expected root and archive comes from @atproto/repo 0.13.0, including empty and single-leaf maps. The remaining cases compare deterministic permutations and both roots in each firehose fixture. The [commit proof tests](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/repo/tests/commit-proofs.test.ts) are adapted in tools/reference/fixtures.mjs. It writes the block set of each covering proof after inverting every permutation of the edits with only those blocks. The Cinch proof must have the same set. Native inversion of partial trees remains open.

[CAR v1](https://ipld.io/specs/transport/car/carv1/) is tested against archives from @atproto/car 0.1.2. Cinch must write the same blocks for each tree, and read its own archive and the TypeScript one back into the same key/CID pairs. Each block is checked against its CID. Corruption tests exercise truncated payloads, overlong length encodings, missing root blocks and modified content.

[Cryptography](https://atproto.com/specs/cryptography) uses crypto/signature-fixtures.json. The verifier checks the compressed key against did:key and the declared algorithm, accepts compact 64-byte signatures and requires low S. fixtures/signatures.json holds signatures by @atproto/crypto 0.5.9 on both curves, with original and altered messages. fixtures/points.json holds the public points that OpenSSL derives from the W3C private keys.

[Lexicon string formats](https://atproto.com/specs/lexicon) use the upstream datetime, language, URI and CID text files. Date and language checks include the parse-invalid cases. The language parser follows strict parseLanguageString for primary tags, variants and extensions. The lexical CID candidate check follows [Indigo ParseCID](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/syntax/cid.go). Only parse-cid from the content module can make a CID accepted by the repository. An arbitrary candidate need not be a decodable multibase string.

fixtures/repositories.json holds repositories from Repo.formatInitCommit with a fixed revision, an isolated did:web name and fixed test keys on both supported curves. The test checks the DID, revision, root and recovered documents. Import with a different expected DID or a different public key must fail.

For the reverse direction the test signs the same records in Cinch with a new key on each curve. The data root must equal the TypeScript root, and Cinch must verify the result. The integration suite passes live ES256 archives to the official verifyRepoCar. tools/reference/import.mjs does the same for repositories signed on both curves, and compares their records, DID and revision.

## Empty tree regression

The same 100 edits also run against one [Indigo tree](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/repo/mst/tree.go). Its Remove method resets the height to zero when the root becomes empty. All 100 roots agree with Cinch and the fresh TypeScript trees.

fixtures/history.json holds a history with the roots of a newly
constructed TypeScript tree and a long-lived one after each edit. A minimal example uses the same CID for all writes.

1. Insert `app.example.record/5`.
2. Delete it.
3. Insert `app.example.record/11`.

In @atproto/repo 0.13.0, MST.newTree copies the old layer and trimTop
only descends through a sole child. An empty tree has no such child.
The retained layer can add a parent above the new leaf. The
[repository specification](https://atproto.com/specs/repository)
requires deterministic roots for identical contents. The official PDS
signs the wrong root when one `applyWrites` batch makes these three
edits. See [issue 6](https://github.com/benswift/podunk/issues/6).
The test keeps the incremental comparison separate from the fixture totals.

## Local post-quantum extension

[ML-DSA-65](https://csrc.nist.gov/pubs/fips/204/final) signs the exported
CAR independently of the [AT Protocol signature](https://atproto.com/specs/cryptography).
The [local format](../decisions/003-post-quantum.md) has no official AT
Protocol fixtures. `src/offline/proofs.cinch` checks OpenSSL signatures in Cinch.
`src/live/repository.cinch` checks the reverse direction, modified bytes, startup
checks and hybrid TLS negotiation. These tests run outside the fixture totals.

The [Lexicon specification](https://atproto.com/specs/lexicon) maps to vendor/interop/lexicon. src/offline/conformance.cinch loads the catalogue and checks schema and record cases. These fixtures cover a subset of schema rules. They do not establish complete meta-schema validation or XRPC coverage.

src/lexicon.cinch parses every document before it checks a record, so one malformed schema fails the whole catalogue. A union tag can name a main definition as `nsid` or `nsid#main`, as in [refsContainType](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/lexicon/src/validators/complex.ts#L197-L210). A bare `#name` tag matches no variant, because a record has no document to resolve it against. References can recurse, and a check fails past 64 levels.

## Local record catalogue

Run `mise run catalog` with the
[pinned checkout](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff)
at .work/atproto to regenerate src/catalog.cinch. The generator follows
references from post, like, follow and profile records in packages/pds/lexicons
and includes core types from lexicons/com. See vendor/atproto for attribution.
The official client scenario exercises post keys, length limits, required
fields, dates, image embeds and rejection of invalid updates in a batch.

## Sync reads

The [getRecord Lexicon](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/sync/getRecord.json)
requires proof even for an absent record. The server includes the current
signed commit, covering tree blocks and the record block when present.
The [getBlocks handler](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src/api/com/atproto/sync/getBlocks.ts)
uses a rootless CAR. A missing block fails the whole request. Cinch uses
the declared BlockNotFound error where that handler uses InvalidRequest
([issue 7](https://github.com/benswift/podunk/issues/7)).
Neither route queries retained snapshots. The normal single-root repository
importer still rejects a rootless CAR.

## Offline commit messages

The [subscribeRepos Lexicon](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/sync/subscribeRepos.json)
defines the commit body, operation fields and size limits. The integration
test reads consecutive packed archives from SQLite after stopping the
server. It checks each against the previously verified HTTP export.
The native verifier checks both repository signatures with one DID and
key before constructing the two DAG-CBOR objects in a message.

tools/reference/local.mjs checks canonical re-encoding, previous tree root,
revisions, stored sequence numbers, operations and successful application
of each embedded CAR via TypeScript verifyDiffCar. Time comes from the stored SQLite
timestamp. This covers transitions between snapshots, excluding genesis,
missing history, oversized events and WebSocket delivery.

## Indigo relay

tools/relay/main.go adapts the [Indigo relay test runner](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/relay/testing/runner.go)
and reuses its consumer. See tools/relay/LICENSE-DUAL and LICENSE-MIT.
Both HTTP listeners bind to loopback. The harness loads Cinch's DID
document over HTTP. For the TypeScript reference actor the harness builds
a document from the disposable actor's signing public key. The in-memory
directory maps the advertised service to a local HTTP proxy. The proxy
signals when the upstream WebSocket upgrade succeeds so the first write
cannot race subscription setup.

In one scenario Podunk is killed after the relay has forwarded two commits.
The account comes back on another server, from an export that lacks the
second commit and with a new signing key. The relay reconnects with its old
cursor. It caches identities, so it can check the new commits only after
the identity event.

The relay performs strict commit validation and checks the account host.
An admin subscription starts the test. Public DNS, certificate validation,
PLC registration and requestCrawl discovery are outside its scope.

## AppView service authentication

The [XRPC specification](https://atproto.com/specs/xrpc) describes
inter-service authentication and proxying. Compare the reference
[service token implementation](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/xrpc-server/src/auth.ts).
Run `mise run test:appview` to check authenticated viewer state against
the official AppView and verify the method, audience, issuer, lifetime,
nonce and ES256 signature separately using @atproto/crypto.

## Offline repository import

The migration test adapts the export, blob transfer and repository
comparison from the [PDS account migration test](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/tests/account-migration.test.ts).
The [repository specification](https://atproto.com/specs/repository)
defines the signed commit and MST. The test uses the official PDS to
create the source and @atproto/repo to check both signatures and compare
the data roots across a change of signer. The isolated AppView test also rotates the PLC signing key and
service endpoint. It activates the destination and deactivates the source through the operator endpoints.

## OAuth proof checks

fixtures/dpop.json holds ES256 proofs signed by jose and the public key
thumbprint it computes. To replace them, run `mise run setup:appview` and
`mise run fixtures:dpop`.
Cinch checks the signature with crypto/ecdsa and validates the request
method, target, timestamp, nonce and access token hash. The caller
must bind the verified key to the grant and reject repeated proof IDs.
See [the AT Protocol OAuth profile](https://atproto.com/specs/oauth),
[DPoP](https://www.rfc-editor.org/rfc/rfc9449) and
[JWK thumbprints](https://www.rfc-editor.org/rfc/rfc7638).

The [token revocation tests](../../tools/appview/oauth.mjs) use
[RFC 7009](https://www.rfc-editor.org/rfc/rfc7009) and
`@atproto/oauth-client` 0.11.1. Both servers receive the same discovery,
PAR and unknown-token revocation checks. The Cinch tests also exercise
each credential type, misleading hints, unrelated keys, repeated proofs,
concurrent grants and rollback after a failed second deletion.

## Commit and record limits

The [sync specification](https://atproto.com/specs/sync) deprecates
`tooBig` and requires producers to keep it false. The WebSocket test
submits 201 operations and a request over the local 65,536-byte limit,
checks that the archive is unchanged, then verifies the next sequence
and a 200-operation diff with `@atproto/repo`. Record writes construct and check the CAR
slice before updating SQLite. Live delivery and replay call the same
function. The boundary test in src/offline/repositories.cinch signs
archives of 2,000,000 and 2,000,001 bytes. The diff
from an empty tree includes all the new blocks. Both archives must
verify, and only the first can form a commit event.

The specifications set no limit on nesting or container length. The
[data validation guide](https://atproto.com/guides/data-validation)
suggests 32 levels and 131,072 elements. The decoder allows 65 levels,
counting the record and its innermost value, and 1,024 entries per list
or map. The WebSocket test writes one record at each limit, which
`@atproto/repo` must verify, and one just past it, which must return
`InvalidRequest`.

Tree nodes pass through the same decoder. The
[repository specification](https://atproto.com/specs/repository#security-considerations)
advises such a limit, because an account can search for record keys that
all land in one node. A write that puts more than 1,024 keys in a node
returns `InvalidRequest` and leaves the repository unchanged. Offline and
server tests cover 1,024 and 1,025 keys.

## Consent and scoped writes

[Client metadata and authorisation](https://atproto.com/specs/oauth)
are exercised by [the consent workflow](../../tools/appview/consent.mjs).
It validates client metadata with the official schema, serves it over
test HTTPS, checks rejection of redirects and client mismatches, and
exercises a grant for new posts and a wider grant with different actions in
two collections. The scope syntax follows
[the permission specification](https://atproto.com/specs/permission) and
[the reference scope tests](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/oauth/oauth-scopes/src/scopes/repo-permission.test.ts).
The loopback Chromium check is separate from the form and XRPC tests.
