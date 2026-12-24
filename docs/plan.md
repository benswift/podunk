# Plan: a public server, several accounts and a comparison

This is the plan for stages 10 to 12 of the [roadmap](../ROADMAP.md). It is a
proposal until it has been reviewed. Tick items off in the roadmap and update
this file when a design changes.

## Goal

Run podunk on the public network for a month with one real account, an
unofficial bot that posts news about Cinch. Then host several accounts, and
record how Cinch compares with Rattle by exploring what
[diamondback](https://github.com/haileyok/diamondback) covers.

Podunk should stay a good example of Cinch. A feature that needs unidiomatic
Cinch waits, and the reason goes in [CINCH.md](../CINCH.md).

The bot stage leaves out signing in from the Bluesky app, OAuth for any client,
AppView proxying beyond the current four queries, email and private data. The
bot writes through the local endpoint and people read it from their own
accounts.

## Where podunk is now

These facts, checked at version 0.2.0, shape the plan.

- One process serves one account from its working directory. It runs one
  thread, handles one request at a time and has one subscriber slot.
- It listens on 127.0.0.1 only. It answers for loopback names and the account's
  handle, and derives its own service DID and OAuth issuer from the port.
- deploy/Caddyfile publishes the read and sync endpoints. It limits the
  subscriber slot to the addresses in `PDS_RELAY` and expects its own
  certificate.
- `head_v1` holds the whole signed archive as one value of at most 4 MiB, which
  was about 8,000 small records in our measurements. The history keeps up to 64
  complete copies.
- The ML-DSA signature covers the exact bytes of the archive.
- Event numbers start again after an import, so a relay with an old cursor gets
  FutureCursor.
- A held head makes a read about 2 ms and a write about 26 ms at 8,000 records.
- TLS mode and read-only mode verify the repository for every request.

## Decisions for the review

| Question | Proposal |
| --- | --- |
| Which domain and handle? | Ben chooses. Use one hostname for the server and one for the bot, both under a domain he controls. The server's hostname goes in the DID document, so changing it later needs a PLC operation. |
| What is the bot called, and may it repost forum topics? | Ask Ian. Say "unofficial" in the profile either way. |
| Who holds the PLC recovery key? | Ben, offline. It ranks above any key that the tools use. |
| Where do backups go? | An object store outside Fly, encrypted before upload. The decryption key stays off the Machine. |
| Should several accounts share one database? | Yes. See [stage 11](#one-database-for-every-account). |
| How far should podunk follow diamondback? | Explore every area and write up the result. Merge only what stays idiomatic. |

These steps need Ben's explicit approval each time: anything on the live
network, a PLC operation, `requestCrawl`, a Fly deployment, and the bot's first
post. An entry in the PLC directory can never be removed.

## Order of work

| Step | Result | Depends on |
| --- | --- | --- |
| 10.1 | Several subscribers, and an answer on worker threads | |
| 10.2 | Event numbers that survive an import or restore | |
| 10.3 | A configured public hostname | |
| 10.4 | A container that runs on Fly, tested locally | 10.3 |
| 10.5 | Encrypted backups and a rehearsed restore | 10.2 |
| 10.6 | Tools for the DID and the crawl request | 10.3 |
| 10.7 | The bot | |
| 10.8 | Launch, then a month of running | 10.1 to 10.7 |
| 10.9 | Public traffic without Caddy | 10.8 |
| 11.1 | Types and routes generated from Lexicons | |
| 11.2 | Records and blocks stored separately | 10.2 |
| 11.3 | Several accounts | 11.1, 11.2 |
| 12 | The comparison with diamondback | starts with 11 |

10.1, 10.2, 10.3 and 10.7 are independent.

## Stage 10: a public bot

### 10.1 Several subscribers

Bluesky does not appear to publish the addresses of its relay. If that holds, an
address list cannot reserve the one slot, and any stranger could take it. The
server therefore needs several slots before launch.

Start with the compiler problem, and stop after two working sessions. CINCH.md
describes it under Concurrency: a cancellable accept loop passes in a small
program and fails in the full server with a diagnostic that names
`cbor.encode`. Cut the server down until the failure is a small program. Try it
on the current upstream compiler too. File it as a `possible upstream bug`.

Then take one of two designs.

- **Workers, if the compiler accepts them.** One worker owns the head and does
  every write. Connection workers send it requests over a bounded channel. Each
  subscriber has a bounded queue, and one that falls behind is closed with
  `ConsumerTooSlow`.
- **A subscriber list in the present loop, otherwise.** `follow` in
  src/stream.cinch tracks one socket and the last event it sent. Track a bounded
  list of them. Each pass answers waiting requests, then sends each subscriber
  what it lacks. This needs no threads in Cinch.

The second design is enough for launch. In it a slow socket delays the others,
so give each send a short deadline and drop a subscriber that misses it.
Allow eight subscribers, and two from one client address.

Tests: eight subscribers receive identical frames in order; the ninth is turned
away; a stalled subscriber is dropped within its deadline while the others and
ordinary requests continue; a subscriber resumes from its cursor after a
restart; two Indigo relays follow one server.

### 10.2 Event numbers

An import or a restore must continue from a number higher than any that a relay
has seen. A backup cannot know the last number sent, so a restore needs a jump.

- Start a new database at the present time in microseconds since 1970. This
  fits in 53 bits, so JavaScript clients read it exactly.
- On recovery, move the counter to the larger of the present time and the last
  number plus one.
- Keep adding one for each event after that.

Tests: import and recover each give a number above the source's last one; a
subscriber with the old cursor receives the new events; a clock behind the last
number still moves it forward; an existing 0.2.0 database keeps its numbers.

### 10.3 A public hostname

Add `service.host` to src/config.cinch as an optional, validated setting. When
it is set, the server:

- uses `did:web:HOST` as its service DID and `https://HOST` as its origin
- accepts that Host, as well as loopback names and the account's handle
- keeps listening on 127.0.0.1

OAuth and session routes stay unavailable through the public entry point. Without
the setting nothing changes.

Tests: discovery and `describeServer` give the public name; a foreign Host still
fails; a malformed setting stops the server with status 4.

### 10.4 The Fly container

One always-on Machine with one volume. Fly's proxy ends TLS, so Caddy needs no
certificate here.

- Build the image from the release package on Ubuntu 26.04, as an unprivileged
  user, with a read-only root file system where Fly allows it.
- Set `auto_stop_machines` to `"off"` and `auto_start_machines` to `false`, as
  [Fly's documentation](https://fly.io/docs/launch/autostop-autostart) says for
  always-on Machines. Run exactly one Machine: two would fork the repository.
- Caddy listens on the internal port with the current allowlist and buffering.
  podunk stays on loopback. Operator routes are reached by `fly ssh` only.
- Count subscribers and limit requests by
  [`Fly-Client-IP`](https://fly.io/docs/networking/request-headers/). Trust it
  only on the port that Fly's proxy uses. Find out whether a client can supply
  its own value, and test it after deployment.
- Create keys on the Machine, on the volume. The volume holds every secret of
  the account, so access to the Fly organisation is access to the account.
- A small supervisor starts podunk, Caddy and the bot, and exits if podunk does,
  so that Fly restarts the Machine.
- Stop cleanly on SIGTERM within Fly's grace period.

Keep the files in deploy/fly. Test the image with Podman in CI: the public port
serves only the allowed routes, writes need the local endpoint, the process has
no extra privileges, and a restart keeps the head and the event numbers.

Unknown until deployed: whether Fly's proxy closes a quiet WebSocket. The server
may need to send pings on an interval, so add that with a test beforehand.

### 10.5 Backups and restore

- Take a consistent copy with SQLite's backup API while the server runs, with
  the blobs that the head links.
- Encrypt it on the Machine for a public key, then upload it. Use an established
  tool such as age for both.
- Back up after writes, at most every five minutes, and at least daily. Keep
  daily copies for a month.
- Include the signing key and ML-DSA seed only inside the encrypted copy. Keep
  the ML-DSA public key pin and the latest revision elsewhere, as
  [decision 003](decisions/003-post-quantum.md) asks.
- Report a backup that is older than a day.

Writes since the last backup are lost with the volume. For a bot that is
acceptable, since it can post them again.

Restore with tools/recover.sh. The rehearsal starts from the encrypted copy and
the keys that Ben holds, on an empty machine, and ends with a relay following the
restored server. Do it before launch and once during the month.

### 10.6 The DID and the crawl request

Two operator tools, separate from the server so that it never holds a PLC
rotation key.

- **Create the DID.** Build a genesis operation with the account's signing key,
  the handle, the server's address and two rotation keys, with Ben's recovery key
  first. Print it for review and submit it only with an explicit flag. Compute
  the DID independently and compare it with `@did-plc/lib`.
- **Request a crawl.** Send `com.atproto.sync.requestCrawl` with the hostname.

Write both in Cinch. The standard library has an HTTPS client that podunk has
not used, so probe its certificate checks, timeouts and response limits first.
Use the official library only as the test oracle, against the local directory
that the migration test already runs.

In Indigo's relay a crawl request calls `describeServer`, requires TLS and
refuses a banned domain. It checks an account through `getRepoStatus`. The relay
in our tests covers both. By default it allows 100 accounts for a new host,
which matters in stage 11.

### 10.7 The bot

A separate Cinch program in its own folder, with its own tests. It talks to
podunk as any local client would.

- **Sources:** new releases and a daily digest of commits from
  iand675/cinch, new topics on discuss.cinch.systems once Ian agrees, and
  podunk's own releases. Use public JSON endpoints without credentials.
- **Each post is made once.** Derive the record key from the source item: its
  time gives the seconds and a hash of its identity gives the rest of the TID.
  `createRecord` fails if the key exists, so a retry after a crash cannot post
  twice. Keep the last seen item in a small state file as well.
- **Content:** a fixed template with a title and a link. Treat titles as
  untrusted text. Cut at 300 graphemes, and compute link facets in UTF-8 bytes.
  Skip drafts, deleted items and anything older than a week.
- **Limits:** at most ten posts a day, then a digest.
- **Behaviour:** post only. It does not reply, like, follow or mention anyone.
  The profile has the `bot` self-label, as the
  [bot tutorial](https://atproto.com/guides/bot-tutorial) recommends, and says
  who runs it.
- **Stop switch:** a file that stops posting without stopping the server.

Tests: replay saved source responses through a local podunk; run the bot twice
and kill it between posting and saving, and find one post for each item; check
hostile titles, long titles, emoji, and failures of each source.

### 10.8 Launch

Go or no-go, on the exact build that will run:

- every suite passes, including systemd, VM, package and the new container tests
- a second reviewer, in a fresh session, has attacked the public port of the
  container and its findings are fixed
- the restore rehearsal has passed
- an alert has reached Ben from a test failure
- Ben's own launch list is clear
- Ben has approved the DID, the deployment, the crawl request and the first post

Then create the DID, start the Machine, check the public routes from outside,
request the crawl, publish the profile and make the first post. Check that it
appears through the public AppView.

To back out, deactivate the account, which relays report, and stop the Machine.
The DID stays, and the recovery key can move it to another server.

Watch from outside the Machine: `getLatestCommit` answers, the AppView's copy
matches the server's head, the backup is recent, and disk and memory have room.
Alert on two failures in a row.

The month counts as a success if the relay followed without manual repair, no
acknowledged post was lost, one restore was rehearsed, and each incident has a
test. Record the results in docs/operations.md.

### 10.9 Public traffic without Caddy

Caddy does four jobs here: it filters routes, strips credentials, limits
subscribers and absorbs slow clients. The first three are small, and typed
routes make a clearer example than a proxy configuration. The fourth depends on
serving requests concurrently.

- Add a second listener for public traffic. Requests from it have type
  `Public`, and only read and sync routes accept that type, so exposing a write
  route is a compile error.
- Make the operator's listener a separate value, never a decision based on a
  header.
- Run both setups against slow clients, malformed requests, many connections and
  large downloads. Remove Caddy only if podunk does at least as well.

A certificate client and a general reverse proxy in Cinch are out of scope. Fly
handles certificates, and the metadata proxy for OAuth keeps Caddy for now.

If the result is useful alone, publish the bounded listener as a small Cinch
package.

## Stage 11: several accounts

### 11.1 Types from Lexicons

Generate a Cinch type, a parser, a renderer and a route signature for each
method podunk serves. A handler whose result has the wrong shape should not
compile.

- Write the generator in Cinch, as an ordinary program run by `mise run`.
  Commit its output and check in CI that it is current.
- Cinch cannot parse JSON at compile time yet (see CINCH.md). Move to staging if
  that changes.
- Keep record validation for stored records, where unknown fields and types are
  legal.
- Convert one read, one write and one session method first, and review how they
  read before converting the rest.

Tests: the current XRPC suites pass unchanged, and generated parsers agree with
the official validators on the existing Lexicon fixtures.

### 11.2 Records and blocks

One value for a whole archive limits a repository to 4 MiB and rewrites all of
it for each commit. Store blocks by CID, with a table of records, and write only
the blocks that a commit adds. Commits become an event and a new head in one
transaction, as now.

This changes what the ML-DSA signature covers. Proposal: sign the head CID,
revision and DID with a new context string, `podunk/head-v2`. The CID commits to
every block through SHA-256. The signature then no longer fixes the block order
of an archive, so a verifier checks the blocks against the CID. Record this as a
decision, keep verifying the old form, and keep the old endpoint for old
backups.

- Verify a commit from its own blocks, as `inverts` in src/undo.cinch does.
- Run a full check on demand and before a backup.
- Delete blocks that no retained commit uses. Do the same for blobs, after a
  delay, and add a storage limit for each account.
- Migrate a 0.2.0 database in one transaction and keep the old file until the
  new head verifies.

Target: a write at 100,000 records in the same time as one at 1,000, within a
factor of two. Tests: replay every write history against both stores and compare
heads, kill the server during writes and during migration, and restore an old
backup.

### One database for every account

Keep one SQLite database with an account column. A commit, its event and its
event number then share one transaction, and the server has one event stream
already. The official PDS gives each account its own database and a separate
sequencer. That isolates accounts better but needs a way to recover when only
one of the two was written. SQLite allows one writer either way.

### 11.3 Accounts

- `Account` becomes a value found for each request from the DID, handle or
  token. Make `AccountId` a type that only a lookup creates, and have every
  storage function take one, so that no query can forget the account.
- Replace the check for the working directory's owner with one data folder.
  Keep each signing key in its own file, readable only by the server.
- Hold verified heads for a bounded number of accounts.
- Serialise writes for each account, with a fair queue between them.
- Count rate limits, blobs and records for each account.
- Sessions, OAuth grants and tickets name their account. The consent page asks
  people to sign in, in place of the operator's approval code.
- Create accounts with single-use invite codes. Hash passwords with an
  established function from OpenSSL or libsodium. Email stays out.
- The operator can suspend, reactivate and remove an account. Each change emits
  its event.
- The server needs a PLC rotation key to create accounts. Decide where it lives
  before writing this part, with a decision record.
- Serve `listRepos` and one event stream for all accounts.

Tests: two accounts with the same collections and record keys never see each
other's writes, blobs, tokens or grants; run each existing suite with a second
account present; property tests over random operations on several accounts
compare with separate single-account servers; a deleted account leaves no rows
or files.

Migration in and out must work over XRPC with the official tools, so that nobody
is stuck on podunk.

## Stage 12: comparison with diamondback

Compare against commit
[269c8c2a](https://github.com/haileyok/diamondback/tree/269c8c2a2fa771438bba0edddfc6fdc6d89a835b)
and note newer versions separately. For each area, read its design, build the
smallest fair equivalent in Cinch, and write a page in docs/comparison. A page
says what each language checks, what it leaves to tests, how much code and effort
it took, and what podunk adopted. It gives measurements with the machine, the
sample size and the spread.

| Area | Diamondback | Question for Cinch |
| --- | --- | --- |
| Repository tree | proved in its proof assistant | How much can refinements and properties state, and what remains untested? |
| Storage engine | an append-only log of its own, with commits batched for each sync | Can linear types enforce write, sync, acknowledge? Build a log as an experiment beside SQLite. |
| Serving | event loops with workers for the disk | What do structured concurrency and effects rule out? |
| Continuous backup | encrypted, about a second behind | Can the event log feed it, with a restore to a chosen moment? |
| Memory safety | a proof about the machine code | What do we trust in Cinch's compiler, runtime and our C? |
| Cryptography | its own, in part proved | Podunk keeps established libraries. Compare the trust each choice needs. |
| Method coverage | all 112 methods of the official PDS | Which do real clients need? Use its public scenarios as test cases, with credit. |
| Permissioned spaces | implemented, off by default | Read and write up only, until the protocol settles. |

Reuse of its test data needs its MIT notice, as for the vectors already here.
Share drafts with Hailey before publishing claims about diamondback.

## Risks

| Risk | Response |
| --- | --- |
| The compiler blocks worker threads for longer | The subscriber list in 10.1 is enough for launch |
| A Cinch update breaks the build or changes behaviour | Keep the pin, and move it in its own commit with every suite run |
| The volume or Machine is lost | Encrypted copies elsewhere, a rehearsed restore, and numbers that jump forward |
| Two Machines run at once and fork the repository | One Machine, one volume, no automatic scaling, and a lock on the data folder |
| The signing key leaks | Rotate it with a PLC operation from the recovery key, and rehearse this on the local directory |
| The repository reaches 4 MiB | Ten posts a day stay well below it for the month; alert at half |
| The bot annoys people or misrepresents Cinch | Post only, a daily limit, an "unofficial" label, a stop switch and Ian's view first |
| Nobody independent has reviewed the crypto or runtime | Only the bot's account uses the server until someone has |

## Working through it

Take one step at a time, commit in small increments and leave pushing to Ben.
Each step ends with its tests passing, the full suites passing, and
ARCHITECTURE.md, docs/security.md, CINCH.md and the roadmap up to date. Release
0.3.0 at launch, 0.4.0 without Caddy, and 0.5.0 with several accounts.

The review of this plan should try to answer these questions:

1. Is the bot worth launching before worker threads work?
2. Does the proposed signature in 11.2 still give what decision 003 wanted?
3. Is one database right if an account must be moved or deleted cleanly?
4. Can a client forge `Fly-Client-IP`, and what fails if it can?
5. Which step is larger than it looks, and should be split?
