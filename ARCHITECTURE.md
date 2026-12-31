# Architecture

One process serves one account on one thread. Its working directory is the
account directory, which holds the keys, settings, images and a SQLite
database. The protocol logic is Cinch. C covers OpenSSL ECDSA, a pthread that
waits for a connection and a check of who can use the account directory.
SQLite is used through [cinch-sqlite](https://github.com/benswift/cinch-sqlite).

## Modules

The first lines of each file in src say what it holds. A module imports only
from its own group or one above it. The compiler looks for imports beside the
file it is given, so the modules are in one folder. The test cases are in
subfolders, and `cinch check` reaches them only through their program.
src/sqlite.cinch and src/sqlite are links to the checkout of cinch-sqlite, and
src/terminal-ui to a package in the checkout of Cinch.

| Group | Modules |
| --- | --- |
| Helpers | check, strings, numbers, base58, buffer, console, raw-json, jwt |
| Protocol types | identifiers, address, repo-path, content, model, cbor, formats, language, signatures, identity, scopes |
| Repository | mst, tree, blockset, car, restore, commit, record, diff, undo, repository |
| Lexicon | catalog (generated), lexicon |
| Time and network | clock, loopback, remote |
| Account directory | config, signer, attestation, assemble, sql, database, account, event, storage, blobs, tickets, credentials, session |
| Operations | head, replay, batch, listing, writes, migration, recovery |
| HTTP | reply, origin, appview, queries |
| OAuth | dpop, clients, forms, grants, possession, authorize, tokens, oauth |
| Server | wire, subscribers, stream, routes, handlers, server |
| Operator tools | pq, genesis, plc |
| News bot | news, showcase, bot |
| Tests | offline and live, with their cases in src/offline and src/live |

The programs are server, pq, plc, bot, offline and live. The package includes pq,
which makes an account's ML-DSA public key and verifies a backup's signature, and
plc, which creates a did:plc. The [image for Fly](deploy/fly/README.md) adds the bot
and Caddy to the package.

## A request

1. `serve-local` in src/stream.cinch accepts a connection and reads one
   request. It handles event subscriptions itself. With TLS, `accept-tls` in
   src/server.cinch accepts the connection.
2. `respond` in src/handlers.cinch checks the Host header, finds the route,
   charges its request budget and checks the account status.
3. `parse-route` in src/routes.cinch is the list of every endpoint. It turns
   a method and path into a `Route`.
4. `account-response` has one case for each route. A handler returns an
   `Answer`, and an error response stops it early.

A check of who is asking returns a value that only its own module can make:
`Operator` from src/credentials.cinch, `LiveSession` from src/session.cinch or
the `Permissions` of a grant. An `Owner` is one of the first two. The functions
that change the account or forward a query for it take one of these values. In
the same way, a token can only be issued to a `Sender` from
src/possession.cinch, which is evidence that a client holds its key.

Each subsystem has its own error type. src/handlers.cinch maps them to XRPC
errors, src/oauth.cinch to OAuth errors and src/server.cinch to exit codes.
A failure of the server's own storage gives a 5xx response, because a client
signs out when a 4xx response calls its session or grant invalid.

`trusted-host` accepts loopback names, the configured handle and the public
name in `service.host`. WebSocket upgrades must also carry no Origin. Each
socket operation has a timeout, because a slow client would otherwise hold the
only thread. Part of a control frame waits in its `Channel` for the rest.

## Identifiers and paths

Only src/identifiers.cinch can make a DID, handle, hostname, NSID, record key
or TID. The DID of a server has its own type, `ServiceDid`. A `RepoPath` pairs
an NSID with a record key. An `AtUri` is a repository, a collection or a record.
Rendering gives back the exact input. There is no separate canonical form for
comparing identities.

An `Address` in src/address.cinch is a port on this machine or a public
hostname. The server's own DID and the names it answers to come from it, and
so does the endpoint in the account's DID document. The server listens on
127.0.0.1 either way, and a proxy ends TLS for a public name.

An account can use did:web or did:plc. The handle of a did:web account is the
domain in its DID, and the server publishes its DID document. The PLC directory
publishes the document of a did:plc account, so `did.json` gives HTTP 404 and
`resolveDid` returns what the server expects the document to say.

A rotation key controls a did:plc, and the server must never hold it. So the plc
program runs on the operator's computer. It makes the operation that creates the
DID and sends it to the directory. A `SignedGenesis` in src/genesis.cinch exists
only if the rotation key made the signature and the server's signing key is a
different key. The DID is a hash of the signed operation, so a file that was
changed after signing doesn't open.

## Data model

`text/json` parses input into a `Json` tree. src/model.cinch turns that into
a `Value`: null, boolean, 64-bit integer, text, bytes, link, list or map. It
checks integer bounds, links, blob references and the special `$link` and
`$bytes` forms on the way in. Code past this point works on `Value` and
converts back to `Json` only to answer a request. Lexicon validation runs on
the `Json` before the conversion. `text/json` holds fractions as F64, so an
extreme input can round before the integer test.

Every record, commit, tree node and event is a map at the top, so
src/cbor.cinch encodes and decodes the `Members` of a map. Encoding cannot
fail. The reader requires one map and nothing after it. It checks declared
lengths before copying and rejects adjacent duplicate keys. Encoding the
result again must reproduce the input, which also rejects unsorted keys,
other duplicates and longer spellings of an integer. The limits are 64
nesting steps and 1,024 entries per container.

A `Record` is a path and a block that was read back, so a record past either
limit is an invalid request. Only src/record.cinch can make one.

## Record tree

The builder sorts pairs of `TreeKey` and `Cid` and splits them at the
greatest key height. Each span between entries becomes a child exactly one
level down, including nodes without entries of their own. Prefix compression
starts again at each node.

A `TreeKey` accepts the key grammar of the official MST fixtures, which is
looser than a repository path. Repository code makes one from a `RepoPath`.

A `Tree` is immutable. An edit makes new nodes from the changed key up to the
root and shares the rest, so its cost depends on the height of the tree. A
node can hold 1,024 entries, and a write that needs more is an invalid
request. A tree loaded from part of its blocks marks the missing nodes as
sealed. An edit or proof that needs a sealed node fails.

## Blocks and archives

A `Block` is a copy of a payload with the CID computed from it. Accessors
return copies because `Bytes` is mutable. The CAR writer emits a canonical v1
header and length-prefixed sections. The reader requires one root that is
present in the archive, a canonical header and a correct hash for every
section.

`verify-repo` makes a `VerifiedRepo` from an archive. It takes the expected
DID and public key separately from the archive. It checks the shape of the
version 3 commit, its signature, the tree, every record path and every
record block. Restoring the tree uses each node once, checks prefixes and
strictly ascending keys, and encodes every node again to compare its CID. Any block
left over must be a referenced record, so repeated or unrelated nodes are
rejected. The archive's exact bytes stay with the result, so an export
returns what was signed.

The signature proves integrity under the supplied key. It does not establish
whose key it is, whether the records fit their Lexicons or whether the
archive is the latest.

The serving loop passes the last verified head from one request to the next.
`current` in src/head.cinch reuses it only while SQLite holds the same bytes.
Storage that changes under a running server is verified again. The library's TLS
handler can't give back the head that a write leaves, so that loop calls
`current` after each connection.

## Signatures

Both the server and the verify driver use the adapter in native/ecdsa.c. The
C code converts a compact signature to OpenSSL's DER input, requires low S
and calls EVP_DigestVerify with SHA-256. OpenSSL loads the signing key for
each signature. Startup finds the public key by signing.

Each stored archive also has a detached ML-DSA-65 signature. See
[post-quantum signatures and TLS](docs/decisions/003-post-quantum.md) for
its format and trust boundaries.

## Database

src/sql holds the tables, the migrations that lead to them and every statement.
`mise run sql` checks these files with SQLite and writes src/sql.json. From that
the compiler makes a value for each statement, with types for its parameters and
its columns. src/sql.cinch exports these values.

Only src/database.cinch opens the file. `open-database` runs the migrations that
the file lacks and then gives a `Database`. The other modules pass that to
`with-database` and `change` to run their statements. Each use checks that
nobody else can use the account directory, opens the file and closes it again. A
server whose database disappears answers with errors until it's back.

## Writes

The handler first rejects a procedure that the caller may never use.
`write-records` parses the body into a `Request`, checks that the caller may
make it and compares its swap conditions with the stored head. It applies
the writes to the stored tree and signs the new commit. `accept` checks that
signature against the account's key and makes a `VerifiedRepo` with the
records that the new tree names.
`commit-event` in src/event.cinch then makes the commit's event and checks it
from its own bytes. The account must have signed the commit, and undoing the
operations on the event's blocks must give the previous root. src/undo.cinch
does this as a relay does. A
[conditional SQLite update](docs/decisions/002-local-snapshots.md) then
replaces the stored head if its bytes have not changed, and stores the event
with it. The response follows the update.

Posts, likes, follows and profiles are checked against their Lexicons by
default. An explicit `validate: true` also rejects unknown collections.
Setting it to false skips the schema and keeps the checks on the path, record
type, data model and blobs. A new TID is the current microsecond with clock
identifier zero. If the clock is not past the last revision, the next one is a
microsecond after it, as in the official PDS and Indigo.

## Sessions

Each login makes two HS256 JWTs. SQLite stores a SHA-256 digest of each one
that is still valid. The server looks up the digest of a presented token. It
never reads the claims or checks the signature, so each token has its own key,
which the server doesn't keep. An access token lasts two hours. A refresh within
90 days replaces both digests in one conditional update, and logout deletes the
row. Each login deletes expired sessions.

## Images

An upload goes into the blobs directory under its raw CID, through a rename.
The handler recognises PNG, JPEG and GIF headers and does not decode the
image. A write checks the CID, type and size of each image that its records
refer to. Import and recovery check them all. A read requires a reference
from the current repository and computes the CID again. Once the last
reference is gone the server stops serving the image. It never deletes the
file.

## Events

A commit event carries the changes of one write, the new commit, the tree
nodes that cover each changed path and each new record block once. It holds at
most 200 changes and a CAR of 2,000,000 bytes, and a write past either limit is
an invalid request. Each event is
[stored with the change](docs/decisions/002-local-snapshots.md#events) that it
announces. Replay repeats the check from the write before it sends a commit
event, and checks the signed commit of a sync event. A failed check ends the
subscription.

A new account announces itself with an identity event, an account event and
a sync event. The identity event makes a relay read the DID document again.
SQLite keeps the last DID document that was announced. If a new handle, hostname
or key has changed it when the server starts, the server adds another identity
event.

The number of the first event is the microsecond of the account's first
revision, and each later event adds one. An import starts a new history from
a later revision, so its numbers are higher than any that a relay has seen.

SQLite stamps each event with a UTC time and keeps the last 64. A
subscriber without a cursor receives later events. With a cursor it
resumes at the next number. A cursor from the future gets a FutureCursor
error and a close. A cursor older than the history gets an OutdatedCursor
notice, then every event that remains. A cursor of 0 gets the same events
without the notice. The subscriber may have missed the commits before the
earliest event, so a commit in that place goes out as a sync event, which does
not build on another commit.

Up to 64 subscribers can follow the events, on the same thread as ordinary
requests. In each turn the loop in src/stream.cinch looks for a control frame
from one subscriber for 1 ms. It picks one that is missing an event, sends the
next event to everyone who is missing the same one, then answers one waiting
request. When nobody is missing an event it waits up to 50 ms for a request and
starts again.

When every place is taken and one more subscriber comes, the network with the most
subscribers loses its newest one. A network is an IPv4 address or the first 48 bits
of an IPv6 address, and Caddy names the address in X-Forwarded-For. A stranger with
one network can neither keep a relay out nor close it. When its connection closes,
Indigo's relay comes back at once and gets its last event again. It counts that
event against its limits for each server, such as 2,500 an hour, and stops reading
when it reaches one.

A subscriber has five seconds to take a message and is then closed. The server
waits for it, so a slow request or a slow subscriber can delay the others. After
100 ms a turn starts no more sends, so a waiting request is answered before the
next slow subscriber can hold the server up. The TLS server handles ordinary
requests only.

## AppView reads

The server checks the local session, then forwards a GET from the fixed list
in src/appview.cinch. The account directory names the AppView's DID and port
on 127.0.0.1, and the operator must trust the service there.

Each outgoing request carries a new ES256 JWT signed by the repository key.
It names the account, AppView, method, a random nonce and a lifetime of 60
seconds. Only the query string comes from the client. The exchange has one
deadline of three seconds, follows no redirects and accepts up to 2,000,000
bytes. The client receives the status and JSON body and no other headers. A
timeout or an invalid response gives HTTP 502.

## Request budgets

There are three budgets for each 60 seconds: 12 logins, 180 OAuth requests and
20 status changes. Successful requests count, and any request with DPoP
credentials is an OAuth request. SQLite keeps the counters across restarts. A
request over budget gets HTTP 429 with Retry-After. The budgets apply to all
clients together and do not cover public reads or subscriptions.

## Account status

Only the operator token can change the status. One transaction stores the
change and its events. Deactivation clears sessions, OAuth
state and the earlier events. The head and images stay on disk. Subscribers
see the deactivation and cannot replay what came before it. Reactivation
verifies the head, then adds an account event and a sync event. Repeating a
change has no effect. The server checks `deleteAfter` and does not act on it.
Restoring a backup also restores its status.

## OAuth

OAuth works over plain HTTP on this machine only. A server with a public name
or its own TLS rejects it. The issuer is the bound socket's address. The server
ignores Host and forwarding headers when it checks DPoP targets.

| Step | Module | What it binds |
| --- | --- | --- |
| Push a request | authorize | client, scope, callback, state, PKCE challenge and proof key |
| Consent | authorize | an approval code made by the operator for one request |
| Exchange | tokens | the same client, callback and key, with the PKCE verifier |
| Use a token | tokens, possession | the method, URL, access token and key |

src/grants.cinch holds what is stored between steps, and for how long.
src/tickets.cinch stores each value under a SHA-256 digest of its name and
kind, and one DELETE RETURNING statement spends a ticket. Issuing one deletes
expired tickets, and the table holds at most 4,096.

An access token and its refresh token share a grant that includes the hash of
the access token. On refresh or revocation, one DELETE takes an unexpired
ticket and the other one with the same grant. Issuing the replacements takes
separate statements, so an interruption can require a new sign-in.

The consent page checks Host and Origin. It never receives the operator's
token. The [pinned metadata proxy](docs/decisions/004-client-metadata.md)
separates HTTPS transport from checks on the client and callback.

src/scopes.cinch parses a scope string into `Permissions`: the actions allowed
on records in named collections or in all of them. A request must include
`atproto`, the scope for the account's identity, and every scope in it must be
known. src/writes.cinch checks each write in a request against the grant, and
OAuth writes always keep the Lexicon checks on. `putRecord` needs both `create`
and `update`, because the repository decides which one it is. A batch needs only
the actions of its own writes, as on the official server. No scope allows
uploads.

## The news bot

The bot is a client of the server and runs once an hour. It posts yesterday's
Cinch news, reposts what the curator has liked, takes back a repost when its like
is gone, and asks the relay to follow the server. src/news.cinch and
src/showcase.cinch turn answers from other servers into records and have no
effects. src/bot.cinch asks for the answers and writes the records.

A record's key comes from what the record is about: the day of a digest, the time
of a release or the key of the curator's like. The bot writes with `putRecord` and
`swapRecord: null`, which fails if the record exists, so a run that stopped half
way can be repeated. After it has posted a day's news it saves the day, so a post
that the operator deletes stays deleted. The bot never goes back to an earlier day,
so days that it misses have no posts.

The bot reposts a post only if the AppView shows that it mentions the account, at
the version that the curator liked. The curator's likes come from the server that
holds them. A like that has fallen off the first page keeps its repost.

The operator's token goes only to a port on this machine. The bot has no other
credentials, so GitHub, the AppView, the relay and the curator's server see
anonymous requests.

## Settings

src/config.cinch reads each settings file into a type. An absent file turns a
feature off. The server exits with status 4 at startup if it cannot read a file
or use what it holds, or if only one of a pair is present, and names the file on
standard error. It reads the files again for each request, so a change needs no
restart, except to `service.host`, which it takes at startup. A file that is
broken later turns its feature off until it can be used again.

## Recovery

`server recover DID CID PIN` runs while the service is stopped. It checks the
ML-DSA public key from the restored seed against an independent pin, then the
stored signatures, DID, head CID and every image. SQLite compares the
verified bytes again under a write lock and deletes sessions and OAuth
tickets in the same transaction. The [recovery script](tools/recover.sh)
stages fresh credentials and installs them after the commit. The operator
must trust the database schema and the backup medium.
