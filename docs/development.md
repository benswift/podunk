# Development

```sh
mise trust
mise install
mise run setup
mise run check
mise run test
```

`mise run test` builds src/offline.cinch and runs it from the repository root.
It prints a line for each case and a summary of the failures. The cases are in
src/offline and use `effect/test` from the standard library. All of them run in
one process, so a crash ends the run. src/offline/properties.cinch checks
properties of generated records, trees and writes, with a fixed seed.

The tests run offline after setup. `mise run conformance` regenerates
[the report](../CONFORMANCE.md) and conformance.json, and `mise run test` does
so too. To update the CC0 snapshot from a clean vendor tree run
`mise exec -- sh tools/update-interop.sh FULL_COMMIT_SHA` and review both diffs.
The smoke task exits 2 until a Bluesky browser client runs locally with the two
test accounts.

Two upstream discrepancies are pinned by exact position. One NSID fixture
exceeds the specified authority limit, and the report still counts it as FAIL.
The incremental TypeScript MST differs from Cinch, Indigo and fresh TypeScript
trees after deleting the last key. The report names the first and a test pins
the second. Any other failure, or either discrepancy disappearing, fails the
run. See [the reproducer](specs/README.md#empty-tree-regression).

`mise run probes` exercises the standard library and SQLite FFI separately from
the identifier suite. See [Cinch notes](../CINCH.md) for dependencies.

## Update Cinch

Podunk follows the head of upstream's `main`. The
[Upstream Cinch](../.github/workflows/upstream.yml) workflow runs every CI step
against it once a day. When that fails, moving the pin comes before other work.

1. Write the full commit hash to tools/cinch-revision and run `mise run setup`.
2. Run `mise run check` and fix what it reports. Upstream lists the library
   names that it changes in .work/cinch/tooling/codemod/renames.json.
3. Run every suite and `mise run probes`. A program that passes the check can
   still fail to build or crash.
4. Compare `mise run measure` with the
   [earlier results](security.md#resource-use).
5. Read what changed in .work/cinch/design/coding-style.md, and try the
   workarounds in [the Cinch notes](../CINCH.md) again. Delete those that are no
   longer needed.

## Format the source

Format with the self-hosted compiler, because the seed has no formatter.
Download a [nightly](https://github.com/iand675/cinch/releases) of 24 December
2026 or later. `cinch fmt src` can put a copy in place of the link
src/sqlite.cinch, so name the files:

```sh
find src probes -name '*.cinch' -type f -exec cinch fmt {} +
```

`cinch lint` gives useful hints and many false ones. It reads each `&&` and `||`
as an `if`, and most of the imports that it calls unused are in use.

## Change the database

After a change in src/sql, run `mise run sql` and commit src/sql.json with it.
The compiler reads only that file. `mise run check` fails if it's out of date,
or if it comes from another version of SQLite than the system's.

To change the tables, change src/sql/schema.sql, and make the same change in a
new file in src/sql/migrations. The tool runs the migrations and compares the
result with the schema. Leave the files that a release has as they are, because
the server rejects a database that has run another file of the same number. See
[Migrations](https://github.com/benswift/cinch-sqlite/blob/main/docs/migrations.md)
in cinch-sqlite.

Before you install a version with a new migration, try it on a copy of the
account's database:

```sh
.work/check-sql src/sql.json --try repo.sqlite
```

This prints what the server would run or why it would stop, and doesn't change
the copy.

To move to another revision of cinch-sqlite, write its full commit hash to
tools/cinch-sqlite-revision, then run `mise run setup` and `mise run sql`.

## Reference fixtures

The files in fixtures/ pair inputs with the results of the pinned TypeScript and
Go implementations. After changing a version in tools/reference/package.json or
a revision in tools/setup.sh, run `mise run setup` and `mise run fixtures`, then
review the diff. The command keeps the inputs and recomputes the results. A run
without an upstream change leaves the files as they are. fixtures/dpop.json has
its own command, `mise run fixtures:dpop`, and changes on every run because its
signatures are random. The keys in the fixtures protect nothing.
fixtures/github.json holds GitHub's answers about 23 December 2026, without
people's names, and no command changes it. fixtures/storage-0.2.0.sql and
fixtures/storage-0.3.0.sql have the schemas of those releases, so that
`mise run test:migration` can open a database from each.

## Loopback HTTP

Run `mise run serve` to listen on an ephemeral loopback port. Append
`/xrpc/com.atproto.server.describeServer` to the printed URL. The
[endpoint matrix](specs/endpoints.md) records coverage.

Run `mise run setup:integration` once, then `mise run test:integration` to
launch both the official TypeScript app and the Cinch server. src/live.cinch is
the test program and `.work/live SUITE` runs one of its suites from the
repository root. Each scenario in src/live is one case, and its first failed
check ends it. A server that crashes fails its case, and a setting in the tests
makes it crash as soon as it [uses freed memory](../CINCH.md#building). The
storage suite starts no server. It calls the server's modules in its own
process, with times that it chooses. The repository suite provisions a
disposable actor directly in the official PDS database. It does not register any
public identity.

## Add an endpoint

1. Add a constructor to `Route` in src/routes.cinch, or to the type that one of
   its constructors holds, such as `RepoQuery`.
2. Add its method and path to `parse-route`. A new route is closed while the
   account is deactivated. It has no request budget, except for requests with
   DPoP credentials. Change `stays-open` or `budget` if it needs something else.
3. Run `mise exec -- cinch check src/server.cinch`. The compiler names the
   constructor that src/handlers.cinch does not cover yet.
4. Write the handler. It returns an `Answer`, so an error response can stop it
   at any step.
5. Add a test beside the closest existing one. Repository reads and writes are
   in src/live/repository.cinch, and sessions, account status and images in
   src/live/accounts.cinch.
6. Add a row to the [endpoint matrix](specs/endpoints.md).

## Serve a repository snapshot

To serve a trusted local snapshot, run `mise run server-build` and then
`.work/server "$EXPECTED_DID" "$PUBLIC_DID_KEY" "$CAR_FILE"`. Supply the
expected owner and public signing key independently of the archive. The server
verifies the complete file before printing its loopback URL. It keeps the
archive in memory. Use small test repositories only.

## Writable local account

Use a new, private directory and a disposable DID. The init script creates a
P-256 signing key and a random bearer token. Both files are stored unencrypted,
so keep the directory private and outside any shared folder. `server create`
signs an empty repository and stores it in a new database.

```sh
mise run server-build
sh tools/init-local.sh .work/account
(cd .work/account && ../server create did:web:repository.test)
(cd .work/account && ../server local did:web:repository.test)
```

Copy the printed loopback address into `base` in a second shell. From the
project directory, create a record and read it back.

```sh
base=http://127.0.0.1:PORT
sed 's/^/Authorization: Bearer /' .work/account/access.token |
  curl --fail-with-body -H @- -H 'Content-Type: application/json' \
    --data '{"repo":"did:web:repository.test","collection":"app.example.record","rkey":"self","record":{"$type":"app.example.record","text":"hello"}}' \
    "$base/xrpc/com.atproto.repo.createRecord"
curl --fail-with-body "$base/xrpc/com.atproto.repo.getRecord?repo=did:web:repository.test&collection=app.example.record&rkey=self"
```

Restart with the last command and update the port. The two before it run once.
Reuse the directory and DID. Reads are public to local processes. Only use this
mode for testing. The token grants all writes and has no expiry. Use an app
password for repository writes. The loopback OAuth test covers session identity
only.

## Post-quantum signatures and hybrid TLS

New accounts use a separate ML-DSA-65 seed and public key. The usual local
command still serves plain HTTP. For hybrid-only TLS, run the following instead.
The test certificate lasts 30 days. Use a client with OpenSSL 3.5 or equivalent
hybrid group support and verify the certificate.

```sh
(cd .work/account && ../server secure did:web:repository.test)
```

Save a trusted copy of `.work/account/mldsa.pub` independently when provisioning
the account. In a second shell, set `base` to the printed HTTPS URL and `pinned`
to the path of that trusted copy.

```sh
curl --fail --cacert .work/account/tls.crt --curves X25519MLKEM768 \
  "$base/xrpc/com.atproto.sync.getRepo?did=did:web:repository.test" -o backup.car
curl --fail --cacert .work/account/tls.crt --curves X25519MLKEM768 \
  "$base/local/archive.mldsa65" -o backup.sig
.work/pq verify "$pinned" backup.car backup.sig
```

Exit 0 means the signature verified, 1 means rejection and 2 means a file or
invocation error. A concurrent write can separate the two downloads. Fetch both
again if necessary. See
[the format and trust boundaries](decisions/003-post-quantum.md).

## Continuous integration

[GitHub Actions](../.github/workflows/ci.yml) runs on pushes to main, pull
requests and manual dispatches, and once a day against the
[latest Cinch](#update-cinch). GitHub stops the daily run if the repository has
no activity for 60 days. The Ubuntu 26.04 job builds the native executables,
checks the source, runs the standard library probes and compares the local PDS
with a disposable TypeScript instance. It then runs the offline suite, including
every pinned fixture.

After a successful build, test stages run independently so an integration
failure still leaves a conformance report. CI checks both generated files
against Git and uploads them for 14 days. The two known discrepancies are pinned
as they are in `mise run test`. See the
[reproducer](specs/README.md#empty-tree-regression) and
[fixture report](../CONFORMANCE.md).

## Official client workflow

Run `mise run setup:integration` then `mise run test:integration`. The
[client example](../tools/pds/client.mjs) uses a fresh account and
`@atproto/api`. It checks login, image upload, a post, session refresh after
restart, download, deletion and logout.

New accounts have a local handle (default `local.test`) and a random credential
in `app-password`. Pass a handle as the second argument to `tools/init-local.sh`
to change the default. For an existing private account, stop the server and run
`sh tools/init-session.sh .work/account` once. Keep the password private. Do not
replace the generated password with a human password. This prototype stores the
256-bit random credential directly. Reads are public to other processes on the
host.

## Local identity test

Choose the same host for the handle and did:web identifier. The optional last
argument sets the loopback port. Without it, the server takes a free one.

```sh
sh tools/init-local.sh .work/identity repository.test
(cd .work/identity && ../server create did:web:repository.test)
(cd .work/identity && ../server local did:web:repository.test 2583)
```

Inspect `/.well-known/atproto-did` and `/.well-known/did.json` on the printed
URL. The document describes an HTTPS service at the configured host. The server
does not configure DNS, issue a publicly trusted certificate or verify ownership
of the host. Keep this test isolated.

The tests also run a did:plc account and a did:web account on a server with
another name. src/live/local.cinch describes these accounts. The server takes
its name from [`service.host`](../deploy/README.md#public-name).

## Isolated relay

Run `mise run setup:integration` once after setup. `mise run test:relay` builds
the test harness inside a pinned Indigo checkout with Go. The test uses only
loopback sockets, temporary databases and disposable keys.

The same test runs against the official TypeScript PDS and Cinch. It compares
each write response to the corresponding downstream event received through
Indigo. It also restores an account that the relay follows. See
[the relay test](specs/README.md#indigo-relay) for how the local identity
directory works.

## Two local accounts and the official AppView

Run `mise run setup:appview` once, then `mise run test:appview` as an
unprivileged user. The test creates a temporary PostgreSQL cluster with a
private Unix socket. Two servers from the extracted Cinch package each host one
account. The official SDK logs into both, publishes a post, follows the author,
likes the post and deletes all three records.

The test uses a local PLC directory and an in-memory handle map. The official
AppView subscribes to each PDS separately. A third SDK client reads directly
from the AppView. The logged-in clients also fetch the post, author, followers
and likes through their own PDS. Viewer state identifies the records that Bob
created.

The AppView scenario also transfers Alice's repository to a fresh Cinch account.
The harness owns the disposable PLC rotation key. After the destination imports
the CAR, the harness deactivates it, updates the signing key and endpoint
together in the local directory, activates the destination and deactivates the
source. It checks the original record CID, rejection of the old session and a
new authenticated like through the AppView. The harness performs the directory
update outside the PDS.

The test writes the AppView service DID to `appview.did` and its decimal
loopback port to `appview.port` in each account directory. Both files contain a
single value without a trailing newline.

The test pins pg 8.10.0 to match the TypeScript reference lockfile. Newer pg
versions warn about concurrent queries in BsyncService.setupAppEvents.

## A did:plc in a local directory

`mise run test:plc` also needs `mise run setup:appview`. It runs Bluesky's PLC
directory in memory, creates a DID in it with src/plc.cinch and compares the
directory's DID document with the server's. It then changes the handle and the
signing key with goat, as the
[deployment guide](../deploy/README.md#create-a-didplc) describes.

## The news bot

`mise run test:bot` runs src/bot.cinch against a real server for its account and
another for the curator's likes. src/live/stub.cinch answers for GitHub, the
AppView and the relay, from the saved responses in fixtures/github.json.

The bot reads its settings from bot.json in the account directory:

```json
{
  "curator": "did:plc:...",
  "likes": "https://pds.example.com",
  "github": "https://api.github.com",
  "appview": "https://public.api.bsky.app",
  "relay": "https://bsky.network"
}
```

`curator` is the account whose likes the bot follows, and `likes` is the server
that holds that account. Change `likes` when the account moves. An address can
also be on this machine, such as `http://127.0.0.1:2583`.

`bot preview 2026-12-23` prints the posts for one day and writes nothing. It
needs only bot.json in the working directory. `bot run DID PORT` does what is
due, prints a line for each record that it writes or removes, and exits. If one
part fails, the bot says so on standard error, does the other parts and exits
with status 1. While a file called bot.stop exists, it does nothing.

## The image for Fly

On Linux x86_64 with rootless Podman 5, `mise run test:fly` builds the image in
[deploy/fly](../deploy/fly/README.md) and tests it. Run `mise run setup:appview`
first. The build downloads Ubuntu's packages, and the tests use no public
network.

They check the open ports and routes, the privileges of each program, what
survives a restart, and an account that podunk can't use. The last one follows
the launch commands from an empty volume, with Bluesky's PLC directory in memory
and Indigo's relay, until the relay's subscriber receives the bot's posts. Then
it copies the account, deletes the volume and restores the copy on a new one,
and the relay follows the account again.

A published port stands in for Fly's proxy and `podman exec` for `fly ssh`. The
tests give the volume to podunk, as Fly does. They limit the address space of
one command, because a Machine with 512 MB can't reserve
[Cinch's default stack](../CINCH.md#building). To check fly.toml, run
`fly config validate --strict` in deploy/fly.

## Ubuntu service test

On Linux with rootless Podman, run `mise run test:systemd`. The image build
downloads Ubuntu packages. The test boots systemd without external network
access or host mounts. It extracts the package, installs the unit, writes a
record and checks the signed head across restart. It then stops the service,
backs up the account, moves the original aside and runs the
[offline recovery command](../deploy/README.md#backup-and-restore) and checks
the restored key, directory permissions, rotated credentials, head and record.
`mise run test:package` also changes the expected head, pin, DID and image
independently and injects a failure in the second credential deletion. It checks
that both credential tables survive that failure and that successful recovery
requires fresh login.

The container needs SYS_ADMIN within its user namespace for systemd to apply the
unit's mount restrictions. The script checks for rootless Podman before starting
it. The PDS unit has an empty capability set. This test does not exercise a host
firewall or reverse proxy.

On Linux x86_64, `mise run test:vm` repeats that workflow in a fresh Ubuntu
26.04 guest. Install rootless Podman, QEMU (`qemu-system-x86_64`) and e2fsprogs
and check that your user can access `/dev/kvm`. The first build downloads the
Ubuntu virtual kernel and initramfs tools. The guest uses a disposable ext4
disk, 512 MiB of RAM and no network adapter.

After restoring the account, the guest checks the running process's UID,
effective capabilities, no-new-privileges flag, read-only root mount, writable
state directory and private temporary directory. These checks cover service
isolation inside the VM. They leave firewall policy and public ingress untested.

## Import a signed repository offline

Use a disposable account. Run `mise run setup:integration` and
`mise run test:migration` for the complete local example. The test exports a
signed CAR and an image from the TypeScript PDS, stops it, then imports into
Cinch with a new signing key.

For a manual test, copy the account from its server and import the copy.
`$document` is the address of the account's DID document.

```sh
server="$PWD/.work/server"
tools/copy.sh "$source" "$document" .work/copy
sh tools/init-local.sh .work/destination repository.test
tools/import.sh .work/copy .work/destination
(cd .work/destination && "$server" local "$(cat ../copy/did)")
```

The copy has the archive, the images, the head's CID, and the signing key from
the DID document. The head comes from the same server as the archive. If you
don't trust that server, compare the head with a relay's, because a valid
signature alone permits an older snapshot.

The import makes the repository, so leave out `server create`. Neither of them
replaces an existing head. `server create DID` ends with the same statuses.

| Exit | Meaning                                                       |
| ---- | ------------------------------------------------------------- |
| 0    | imported                                                      |
| 2    | invalid arguments                                             |
| 3    | cannot read the CAR                                           |
| 4    | invalid or oversized CAR, wrong DID, signing key or commit    |
| 5    | clock, signing, verification or storage failure               |
| 6    | destination already has a head                                |
| 7    | destination clock has not advanced beyond the source revision |
| 8    | missing, damaged or unsupported blob                          |

The CAR must fit within 4 MiB together with the new server's detached signature.
The importer reads the file before checking the size, so bound the input before
invoking it. It retains record paths and CIDs. The new account has its own app
password, sessions, keys and event sequence. This command leaves the source
account and public DID document untouched. It does not implement the network
account migration workflow or the HTTP importRepo endpoint.

## Rotate a did:web signing key

Import the account into a fresh directory, which has its own keys. Record the
public key from `/.well-known/did.json` and the latest commit CID, export the
CAR, then stop the old server. Copy `blobs/` across and run the
[offline import](#import-a-signed-repository-offline) with the same DID and
handle. Start the new directory in place of the old one. The DID document then
serves the new key. `mise run test:migration` checks that records keep their
CIDs and that the old key no longer verifies new commits.

The new directory numbers its events from the time of the import, so a relay can
resume with the cursor it has. It gets an OutdatedCursor notice, then an
identity event that makes it look up the new key. For did:plc, the
[directory also needs the new key](../deploy/README.md#restore-an-account-that-a-relay-follows).

## Load and resource tests

`mise run test:load` needs `mise run setup:integration`. It holds connections
open through Caddy and directly, checks foreign Host and Origin headers, and
reads and writes a repository of 4,000 records. It also fills every place for a
subscriber, and follows the events with some that stop reading or stop inside a
frame. `mise run measure` prints latency, peak memory and database growth for
several repository sizes. [Results](security.md#resource-use).

## Read-only federation test

The relay test starts Caddy on 127.0.0.1 with a disposable certificate for
repository.test. It checks DID discovery, rejects private paths and writes, then
forwards two writes through a WSS subscription to Indigo. The Go test proxy
trusts only the temporary certificate for that hop. No DNS or public relay
registration is involved.

The sample deploy/Caddyfile requires PDS_HOST, PDS_CERT and PDS_KEY. It defaults
to loopback and port 443, with the native server on port 2583. PDS_BIND,
PDS_TLS_PORT and PDS_PORT override those defaults. It uses a supplied
certificate and disables automatic issuance. Only the listed GET routes pass
through. PDS_RELAY lists the addresses allowed to follow the events and defaults
to 127.0.0.1/32. Caddy buffers requests and responses so that a slow client does
not occupy the PDS, and passes on a limited number at a time. There is no limit
for each client. Keep this test deployment isolated.

## Loopback OAuth

Run `mise run setup:integration` and `mise run setup:appview`, then
`mise run test:oauth`. The official OAuthServerAgent exercises discovery, PAR
and unknown-token revocation against both servers. On Cinch it also exchanges a
code, refreshes the session and signs out. The test pins the disposable did:web
service to the local socket. The client and authorisation server run on the same
host. Start the PDS in local mode on a fixed port to keep the issuer stable
across restarts.

The default public client ID `http://localhost` accepts a callback on IPv4
loopback with an explicit port and root path. Its `atproto` scope allows
getSession. A second, operator-pinned HTTPS client can also ask for
[record permissions](https://atproto.com/specs/permission), such as
`atproto repo:app.bsky.feed.post?action=create`. Its metadata must declare each
scope that it asks for. putRecord needs both `create` and `update`. Blob uploads
still require a separate session.

### Browser consent

Open the authorisation URL from the client. Check the account, client, callback
and requested access. The operator runs the following command on the PDS host,
with the decoded query parameters and callback URL.

```sh
tools/approve.sh "$account" 2583 "$client_id" "$redirect_uri" "$request_uri"
```

Review the JSON returned by the PDS. Type `yes` to obtain a single-use approval
code for that request. Enter the code in the form within 60 seconds and select
Allow. Deny cancels the request without a code. The operator token stays on the
server. The original PAR expires after 90 seconds even if the code was issued
later. The JSON approval API still supports direct operator approval of
identity-only requests.

Run `mise run test:consent-browser` with agent-browser and Chromium installed to
exercise the loopback callback. If Chromium reports "No usable sandbox", as on
Ubuntu, set `AGENT_BROWSER_ARGS=--no-sandbox` for the test, which only opens
podunk's own pages. The regular OAuth suite tests the form over HTTP and
verifies the HTTPS client's callback location without following it. Both tests
use disposable credentials.

### Pinned public client

Configure one trusted HTTPS upstream. Use a dedicated loopback port on an
isolated test host. In the account directory, put its DNS hostname in
`oauth.host` and the proxy port in `oauth.port`, without trailing newlines.
Start a separate Caddy process with `CLIENT_HOST` set to that hostname,
`CLIENT_UPSTREAM` set to the trusted address and TLS port, and
`CLIENT_PROXY_PORT` matching `oauth.port`.

```sh
caddy run --config deploy/ClientCaddyfile --adapter caddyfile
```

The client ID must be `https://HOST/oauth-client-metadata.json` and the callback
must be `https://HOST/callback`. Caddy verifies the server certificate for HOST.
The PDS fetches metadata on PAR and checks the client ID, callback, web
application type, public authentication method, grants, response type, requested
scope and DPoP support. It rejects redirects. The local proxy is trusted. Other
users who can bind that port could impersonate it. Keep OAuth on loopback. This
setup supports a web client with a local backend, without cross-origin browser
API requests or arbitrary remote client registration.

### Sign out

Use the advertised `/oauth/revoke` endpoint to sign out. POST the client ID and
either current token as form fields `client_id` and `token`, with a fresh DPoP
proof from the original key. Prefer the longer-lived refresh token. Revocation
removes both credentials for that session. Upgrading from the original alpha.4
build requires a new OAuth login.
