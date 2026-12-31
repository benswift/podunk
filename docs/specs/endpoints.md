# XRPC compatibility

| Method | Status | Independent check |
|---|---|---|
| [com.atproto.server.describeServer](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/server/describeServer.json) | service DID from the port or the public hostname, empty signup domain list | @atproto/pds 0.7.2 |
| com.atproto.repo.getRecord | local DID or handle, collection, rkey and optional CID | TypeScript records and cidForLex |
| com.atproto.repo.listRecords | local DID or handle, cursor, limit, reverse | official client pagination in both directions |
| com.atproto.repo.applyWrites | atomic batch, unique paths, commit metadata and a result for each write, no commit if nothing changes | official client rollback and stale swap tests |
| com.atproto.sync.getLatestCommit | local DID | TypeScript commit CID and revision |
| com.atproto.sync.listBlobs | linked CIDs in ascending order, cursor and limit, no since filter | shared image references and deletion compared with the official PDS |
| com.atproto.sync.getRepoStatus | local DID only | official client |
| com.atproto.server.activateAccount, com.atproto.server.deactivateAccount | operator token, local status and stream events | restart, rollback, session revocation and two-server migration |
| com.atproto.repo.describeRepo | did:plc, or did:web with the same domain as the handle | official client |
| com.atproto.identity.resolveHandle | the account's own handle | official client |
| com.atproto.identity.resolveDid | the account's own DID, did:plc or did:web | @atproto/common-web, signing key checked against the CAR |
| com.atproto.sync.getRepo | full CAR only | byte comparison with TypeScript export |
| com.atproto.sync.getRecord | current signed inclusion or absence proof | @atproto/repo verifyProofs after restart and deletion |
| com.atproto.sync.getBlocks | rootless CAR, current snapshot only | official client and byte comparison with record proof |
| com.atproto.sync.subscribeRepos | up to 64 subscribers, commit, sync, account and identity messages, cursor replay | Node ws client, isolated Indigo relay and nine plain sockets |
| app.bsky.feed.getPosts, app.bsky.feed.getLikes, app.bsky.actor.getProfile, app.bsky.graph.getFollowers | authenticated GET to configured loopback AppView | SDK viewer state and independent service JWT verification |
| com.atproto.repo.createRecord | local token or DPoP `repo` scope, explicit or generated key, swapCommit | TypeScript CAR verification and scoped XRPC checks |
| com.atproto.repo.putRecord | local token or DPoP `repo` scope, swapRecord and swapCommit, no commit if nothing changes | TypeScript CAR verification |
| com.atproto.repo.deleteRecord | local token or DPoP `repo` scope, CID preconditions, no commit if there is no record | rollback, restart and TypeScript CAR verification |
| OAuth metadata, PAR, authorisation, token, revocation, DPoP getSession | loopback and one pinned HTTPS client, browser consent and identity scope | Chromium, jose, @atproto/oauth-types and OAuthServerAgent |
| com.atproto.server.createSession | local handle or DID and generated app password | @atproto/api login, claims checked with Node |
| com.atproto.server.getSession | active access token | @atproto/api |
| com.atproto.server.refreshSession | rotate both tokens | @atproto/api resume after restart |
| com.atproto.server.deleteSession | revoke with refresh token | logout and replay checks |
| com.atproto.repo.uploadBlob | PNG, JPEG or GIF up to 2,000,000 bytes | @atproto/api upload |
| com.atproto.sync.getBlob | only while referenced | exact byte comparison after restart |

Two differences from the official PDS are deliberate. A stale swapRecord or
swapCommit fails even when the write would change nothing. The server sends no
CORS headers, because a website could otherwise read a server on loopback.

All other XRPC methods remain unsupported. The [XRPC specification](https://atproto.com/specs/xrpc) defines the wire protocol. The HTTP harness checks status, media type, declared content length where present, required output fields and the official error shape for an incorrect verb and unknown query. It uses a disposable Express app from the official package, without background federation workers. The loopback service DIDs describe test configuration only.

Repository queries require a loaded archive. Remote handle resolution,
historical reads and incremental sync remain unsupported. The harness uses
the official [repository](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/repo)
and [sync](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/sync)
Lexicons for response shapes. describeServer, generic errors and the shared record write workflow run
against the disposable TypeScript HTTP server.

The shared workflow checks create, read, conditional replacement, stale
delete rejection, conditional delete and missing record responses. Both
servers must compute identical record CIDs. Commit revisions must increase
within each repository. The official test actor uses a disposable session.
Cinch uses its local bearer token. Neither test exercises account signup.
