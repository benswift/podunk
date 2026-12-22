# Architecture

The native test driver in src/main.cinch reads arguments under the IO effect. Pure parsers in src/syntax.cinch return optional abstract types. Only the defining module can construct them. Length and character checks happen at runtime. The harness checks exact rendering and rejection against independent inputs. We rely on the runtime to decode arguments and write bytes. The argument transport cannot represent embedded NUL.

## Planned boundaries

Decode XRPC requests into typed values before calling repository code. Keep canonical encoding, MST edits and commit construction independent of HTTP and storage. Pass clock readings and a signing interface explicitly. Use an audited library for signing.

Commit blocks, repository head and sequenced events in one SQLite transaction. Publish events after commit so reconnecting clients can resume from durable sequence numbers. Validate imported repositories before replacing a head. Keep keys outside exported data.

## Repository paths

The path module pairs an NSID with a record key. The URI sum type distinguishes a repository, a collection and a specific record. A record target therefore carries both path components. Rendering preserves case. Canonicalisation for identity comparison still needs a separate API.

## Data model

Text.Json parses input into a Json tree. The model module turns that tree into a `Value`: null, boolean, 64-bit integer, text, bytes, link, list or map. It checks integer bounds, links, blob references and the special `$link` and `$bytes` forms on the way in. A record is a `Value` whose top level is a map. Encoding a `Value` cannot fail. Code past this point works on `Value` and converts back to Json only to answer a request. Lexicon validation runs on the Json input before the conversion. Text.Json represents fractional spellings as F64, so extreme inputs can round before the integer test. Bound depth and input size and review numeric token handling before exposing this parser to a network.

The binary reader requires a complete top-level document. It bounds-checks declared lengths before copying and rejects adjacent duplicate keys. Re-encoding must reproduce the entire input, which also rejects unsorted keys, nonadjacent duplicates and non-minimal integers. The current local limits are 64 nesting steps and 1024 entries per container. These limits are provisional. A record write is encoded and read back before it is kept, so a record past either limit is an invalid request. Malformed input and resource-limit errors share an Option result at present.

## Tree construction

The tree builder takes a list of `TreeKey` and `Cid` pairs. It sorts the pairs and partitions them at the maximum key height. Pivots stay at that layer. Each intervening span becomes a child exactly one level down, including intermediate nodes without pivots. Prefix compression resets at each node. The same canonical encoder and CID functions used for records serialise nodes.

A `TreeKey` accepts the MST key grammar used by the official fixtures. Repository code builds one from a `RepoPath`, which has a parsed collection and record key. A complete rebuild provides a simple reference for incremental edits.

## Block storage and CAR

A Block seals a copy of a payload with its computed CID. Accessors return copies of mutable buffers. The CAR writer emits a canonical v1 header and length-prefixed sections. The reader currently requires one root present in the archive, a canonical header and correct hashes for every section. It accepts raw and DAG-CBOR sections. Hash verification alone does not validate node structure, reachability or commit signatures.

Tree restoration consumes blocks once, checks prefix lengths and strictly ascending keys during traversal, and rejects unconsumed nodes. Rebuilding the map must reproduce the original root. The current importer expects a complete archive of MST nodes only. It does not accept record payloads or a signed commit as the archive root.

## Verification

The verifier and loopback server share the signature adapter. Cinch decodes public inputs and binds the multicodec to the algorithm. The C adapter converts compact signature components to OpenSSL’s internal DER input, enforces low S using the provider's curve order and calls EVP_DigestVerify with SHA-256. The driver returns 0 for verification, 1 for rejection and 2 for malformed invocation or provider failure. It never needs the private signing key.

## Signed snapshot import

The repository verifier accepts an expected DID and public key separately from the archive. It requires the version-3 commit shape with null prev, validates the revision, removes sig, encodes the unsigned fields and verifies their signature. It reconstructs the MST, validates each repository path and loads the referenced DAG-CBOR documents. Identity resolution, record-specific Lexicon checks and freshness checks are separate work. The signature proves integrity under the supplied key only.

## Read-only service

The server loads one complete signed CAR before opening its listener. Only
the repository module can construct VerifiedRepo. It checks the expected
DID, signature, MST and record payloads and rejects unrelated blocks.
The handler retains both the verified index and original bytes so a full
export preserves the CAR exactly. A restart verifies the file again.
The operator supplies the public key until DID resolution is available.

## Local write path

src/server.cinch routes requests and maps errors to responses.
src/queries.cinch answers reads from a verified repository.
src/writes.cinch and src/batch.cinch apply writes.

The local entry point takes a DID and runs in a private account directory.
OpenSSL loads the same signing key on each write. Startup derives the
public key by signing an empty repository, conditionally initialises the
head and verifies the stored CAR against that public key and DID.

The effectful HTTP handler reads the current verified head. For writes it
checks a single bearer header using the local token file, then parses the
JSON request and validates the target path and optional swap constraints.
The writer checks the record type against the collection. Single and batch
writes validate posts, likes, follows and profiles by default. An explicit
`validate: true` also rejects unknown collections. Setting it to false skips
schema checks while retaining path, record type, data model and blob checks.
A new TID uses the current
microsecond and clock identifier zero. A clock reading that would repeat
or decrease the revision fails the write.

The writer rebuilds the tree, signs the commit and imports the result
through the same verifier used by read-only mode. Cinch signs the complete
CAR with ML-DSA-65 and checks the result against the local public key. A
[conditional SQLite update](docs/decisions/002-local-snapshots.md)
then replaces the stored snapshot. The commit response follows the update.
See [post-quantum signatures and TLS](docs/decisions/003-post-quantum.md)
for the detached signature format, upgrade path and trust boundaries.

## Local sessions and images

Each login mints two HS256 JWTs. The client receives the tokens. SQLite
stores SHA-256 digests of the exact issued tokens in separate access and
refresh columns. The server checks membership and expiry in that table
instead of trusting claims parsed from a request. Access lasts two hours.
A refresh within 90 days replaces both digests in a conditional update.
Logout deletes the row. Expired sessions still need periodic cleanup.

Image uploads go into the private blobs directory. The upload handler
recognises PNG, JPEG and GIF headers only. It publishes the bytes under
their raw CID by renaming a temporary file. A write checks the CID, type
and size of each referenced blob against the stored bytes. Reads require a
reference in the current signed repository and recompute the CID. After
the last reference disappears the server stops serving the blob. Physical
garbage collection and complete image validation remain outstanding.

## Commit replay

The diff module compares two validated record indexes. The Change type
requires the previous CID on updates and deletions. The encoder selects
covering tree blocks for all changed paths and includes each new record
block once, even if several paths share it. The signed commit is the CAR
root. The encoder rejects more than 200 changes or a CAR over 2,000,000
bytes. The subscriber receives a sync event in those cases.

The caller supplies adjacent snapshots, sequence and commit time.
Increasing revisions alone cannot establish adjacency. The integration
harness checks contiguous SQLite sequence numbers. A SQLite trigger stores
a UTC timestamp when each new revision enters history. Older snapshots have
no timestamp.

## Local subscriptions

The plaintext loopback server uses a pthread to accept one pending
connection during a subscription. The foreground
owns all repository operations. It services one pending HTTP request
between subscription events or idle polls. A second subscriber gets
HTTP 503. A slow ordinary request can delay delivery. A single five
second monotonic deadline covers reading the entire HTTP request. It does not
limit total request duration. The separate hybrid TLS server handles
ordinary XRPC requests only.

Before acknowledging an upgrade the server reads the current sequence.
A subscriber without a cursor receives later revisions. With a cursor,
the server resumes at the next sequence. A future cursor produces a
FutureCursor error and close. For a cursor outside retained history,
the server sends OutdatedCursor and starts with a sync event containing
the earliest available signed commit. Subscribers can fetch the current
full CAR via sync.getRepo.

A caught-up worker checks for incoming control frames with a 50 ms read
timeout, then polls SQLite again. Before sending historical data it
checks the detached ML-DSA attestation, the commit signature, the DID
and the repository contents. A verification failure stops delivery.
The database contains the only replay buffer. The listener has no
identity events yet.

## Local AppView reads

The PDS checks the local session before forwarding a supported GET.
The request path comes from a fixed list in src/appview.cinch. The
account directory supplies the AppView DID and TCP port. The host is
always 127.0.0.1. Operators must trust the service on that port.

Each outgoing request carries a fresh ES256 JWT signed by the repository
key. The claims bind the account DID, AppView DID, method, random nonce
and 60 second validity period. Only the query string passes through
from the incoming request. The HTTP client follows no redirects and
limits the response to 2,000,000 bytes. The PDS returns the JSON body
and status without upstream cookies or other headers.

The proxy sets one three-second monotonic deadline for the entire
upstream exchange. It uses effect/net deadline operations, requests
Connection: close and parses a single response with text/http. The
server returns HTTP 502 on timeout or an invalid upstream response.

## Request budgets

The local account has three independent 60-second windows. It accepts
12 login attempts, 180 OAuth requests and 20 account status changes per
window. Successful requests count. SQLite stores the counters across
restarts. Excess requests receive HTTP 429 and Retry-After. These limits
apply across all clients and do not cover public reads or WebSockets.

## Account lifecycle

The account starts active. Only the operator token can change its status.
A SQLite trigger records the transition and its event in one statement.
Deactivation clears login sessions and the previous replay history.
The head and linked image files remain on disk. New and existing
subscribers can see the deactivation event. They cannot replay prior
record contents. Reactivation verifies the head and appends an account
event and a sync event. Repeating a transition has no effect.

The server validates deleteAfter when supplied. It has no automatic
deletion policy. Restoring a backup also restores its account status.

## Loopback OAuth grants

The issuer comes from the bound socket. The PDS ignores caller-supplied
host and forwarding headers when checking DPoP targets. PAR binds the
ES256 public key thumbprint, S256 challenge, state, callback and issuer.
The token exchange verifies the same key and the PKCE verifier before
consuming the code. Resource proofs include the access token hash.

SQLite stores domain-separated SHA-256 digests of random ticket names
and associated grant data. DELETE RETURNING consumes single-use tickets.
A nonce lasts 120 seconds, a pushed request 90 seconds, a code 60 seconds,
an access token five minutes and a refresh token one hour. Issuance
prunes expired entries and caps the store at 4096 rows. Account
deactivation clears the table.

The access and refresh rows share a grant containing a unique access
token digest. A single conditional DELETE removes the matching pair on
refresh or revocation. It requires an unexpired presented credential and
the exact grant bytes. A grant from another sign-in has a different
digest even if the client reuses its proof key. Issuing replacement
credentials takes separate statements. An interruption can require a
fresh login. The v2 ticket prefixes invalidate pre-upgrade OAuth pairs
because their rows lacked a shared grant.

## Consent and repository permissions

The [pinned metadata proxy](docs/decisions/004-client-metadata.md)
separates HTTPS transport from client and callback validation. The
request, authorisation code and token pair carry the same client ID and
scope. The consent form checks Host and Origin. The operator prepares
a single-use code bound to a particular PAR. The form never receives
the operator's bearer credential.

A DPoP write must bind its proof to the method, target, access token,
issuer and proof key. The post-create scope permits only createRecord
on app.bsky.feed.post with validation enabled. The regular repository
writer checks the owner, key, record and existing state. The scope
does not authorise batch, update, delete or blob operations.

## Request boundary

`trusted-host` accepts loopback names and the configured handle before any
route runs. WebSocket upgrades must also carry no Origin. One thread
serves requests and the subscriber in turn, so each socket operation has a
timeout and each control frame has one deadline.

Verification indexes an archive's blocks by CID and counts repeats. Taking
a tree node removes one copy. Any block left over must be a referenced
record, so repeated or unrelated nodes are still rejected. A write checks
the image files of the records it changes. Import and recovery check them all.

## Offline recovery

`server recover DID CID PIN` checks the ML-DSA public key derived from
the restored seed against the independent pin, verifies the signed
snapshot, derives the local repository public key and verifies the CAR
against it. The head CID and DID must match. All referenced blobs must
match their CIDs, media types and sizes.

SQLite compares the verified snapshot again under a write lock. It
deletes sessions and OAuth tickets in the same transaction. The
[recovery script](tools/recover.sh) stages fresh credentials and
installs them after the commit. The operator must keep the service
stopped until all replacements succeed. Normal restarts retain sessions.
The trust boundary includes the database schema and the backup medium.
