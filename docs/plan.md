# Plan: a public bot, several accounts and a comparison

This is the plan for stages 10 to 12 of the [roadmap](../ROADMAP.md). Tick items
off in the roadmap and update this file when a design changes.

## Goal

Run podunk on the public network for a month with one real account. Podunk Post
is an unofficial bot that posts news about Cinch and reposts what people make
with it. Use what the month shows to decide how podunk should host several
accounts. Compare Cinch with Rattle in three areas that
[diamondback](https://github.com/haileyok/diamondback) covers.

Podunk should stay a good example of Cinch, for people and for agents. A feature
that needs unidiomatic Cinch waits, and the reason goes in
[CINCH.md](../CINCH.md).

The bot stage leaves out signing in from the Bluesky app, OAuth for any client,
AppView proxying beyond the current four queries, email and private data.

## Decisions

| Question                              | Decision                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Which Cinch?                          | Current upstream, however fast it moves.                                                               |
| How much should the types say?        | Enough to stop a mistake that someone could make, with a compiler message that leads to the fix.       |
| Which kind of DID?                    | did:plc, created by a tool written in Cinch.                                                           |
| Who holds the PLC rotation key?       | Ben, in his password manager. There is one key, and it never reaches the server.                       |
| Which hostname?                       | `podunk-post.fly.dev`, which is free, for both the server and the handle. The handle can change later. |
| What does the bot post?               | A daily digest of merged pull requests, and a post for each release that isn't a pre-release.          |
| What does the bot repost?             | Posts that tag it, once Ben has liked them from his own account.                                       |
| Where do copies and alerts come from? | A scheduled GitHub Actions workflow.                                                                   |
| Who are several accounts for?         | Decided after the month.                                                                               |
| Are types generated from Lexicons?    | Later, as an example. Nothing waits for it.                                                            |
| How far does the comparison go?       | Three areas in one document.                                                                           |

Tell Ian about the bot before launch.

Ben approves each of these steps when it comes up: a PLC operation, a Fly
deployment, the first crawl request, the bot's first post, and anything else on
the live network. Approving the launch covers the crawl requests that the bot
repeats by itself. An entry in the PLC directory can never be removed.

## Where podunk is now

These facts, checked at version 0.2.0, shape the plan.

- One process serves one account from its working directory. It has one thread
  and one subscriber slot.
- An idle subscriber raises the median time of a small read from 1 ms to 103 ms,
  because the loop waits 50 ms for the subscriber twice in each request.
- Event numbers start again at 1 after an import. A relay with an old cursor
  then gets `FutureCursor` and stops following.
- `recover` restores the old revision, and a relay drops events whose revision
  it has already passed. `import` signs a new commit, which a relay accepts.
- The server never sends `#identity`, the event that makes a relay read a DID
  document again. Indigo's relay otherwise caches the keys for a day.
- `atproto-did`, `did.json`, `resolveHandle`, `resolveDid` and `describeRepo`
  return 400 for a did:plc account.
- The archive is one value of at most 4 MiB. A repository of 8,000 small records
  takes 2.1 MB.

## Order of work

| Step  | Result                                                    | Depends on                 |
| ----- | --------------------------------------------------------- | -------------------------- |
| 10.1  | Current upstream Cinch, and a daily build against it      |                            |
| 10.2  | Types that stop the mistakes found in the audit           | 10.1                       |
| 10.3  | Event numbers that survive a restore                      | 10.1                       |
| 10.4  | Several subscribers on the present loop                   | 10.3                       |
| 10.5  | A public hostname and did:plc accounts                    | 10.1                       |
| 10.6  | A tool that creates the DID, and a handle that can change | 10.5                       |
| 10.7  | The bot                                                   | 10.1                       |
| 10.8  | A container for Fly, tested locally                       | 10.4 to 10.7               |
| 10.9  | Copies, alerts and a rehearsed restore                    | 10.8                       |
| 10.10 | Launch, then a month of running                           | all of the above           |
| 11    | Work chosen from what the month shows                     | 10.10                      |
| 12    | The comparison with diamondback                           | can start during the month |

## Stage 10: a public bot

### 10.1 Current upstream Cinch

Move the pin to upstream `main` and keep it moving. The standard library was
renamed on 24 December 2026, and upstream publishes the renames as rules for its
own codemod.

- Apply the rules to src/ and probes/ in one commit, then fix what they miss.
- Build with the compiler that upstream recommends if it accepts podunk, and
  update [decision 001](decisions/001-toolchain.md).
- Run every suite before and after, and compare the measurements in
  [the security notes](security.md).
- Try the workarounds in CINCH.md again and delete those that are no longer
  needed.
- Add a daily workflow that builds upstream `main` and runs the offline tests.
  When it fails, moving the pin is the next job.

Moving the pin is then routine: one commit, with every suite run.

### 10.2 Types for readers

Make realistic mistakes in copies of the code, such as swapping two arguments or
using a stale head. Record which ones the compiler catches, and whether its
message leads to the fix. Then:

- give a type of its own to each value that such a mistake can confuse, starting
  with mistakes that could damage data or expose the account
- simplify types that cost a reader more than the mistakes they stop
- test that a checked type can only be made by its own module
- apply the same measure to the new code in the steps below.

### 10.3 Event numbers

An account that comes back must continue from a number higher than any that a
relay has seen.

- Start a new database at the present time in microseconds since 1970, then add
  one for each event. The number fits in 53 bits, so JavaScript clients read it
  exactly. Import creates a new database, so a restored account moves forward.
- Send `#identity`, then `#account`, when an account is created or imported.
- Restore a followed account with `import`. Say in deploy/README.md that
  `recover` suits an account that no relay follows.

Tests: a subscriber with the old cursor receives the events that follow an
import; a 0.2.0 database keeps its numbers; Indigo's relay follows an account
through a restore and accepts its next commit.

### 10.4 Several subscribers

Bluesky doesn't publish the addresses of its relay, so an address list cannot
reserve the one slot.

- Keep up to 64 subscribers in a list, each with its own position. In December
  2026 [firehose.directory](https://firehose.directory) lists 15 public relays,
  and 13 of them follow a typical small server.
- Give the wait for a new connection a time limit, and make it the only long
  wait. A request that is waiting is answered at once. Each pass then checks one
  subscriber for control frames, in turn, for 1 ms, and prepares one event for
  everyone who is missing it.
- When the list is full, make room by closing the newest subscription from the
  network that has the most. A network is an IPv4 address or an IPv6 /48. Closing the
  oldest would let a stranger push out the relays, and always closing the newest
  would let one who came first keep them out. Indigo's relay reconnects at once,
  gets its last event again and stops reading after 2,500 events in an hour. In a
  test with room for eight and 12 other relays, it stopped within four minutes.
- Give each send a deadline and drop a subscriber that misses it.

Tests: 64 subscribers receive identical frames in order; one more replaces the
newest, which resumes from its cursor; a relay gets a place, and keeps it, beside a
stranger who wants them all; stalled subscribers are dropped while the others and
ordinary requests continue; 64 idle subscribers add less than 5 ms to the median
small read.

### 10.5 A public hostname and did:plc accounts

Add `service.host` to src/config.cinch as an optional, validated setting. When
it is set, the server uses `did:web:HOST` as its service DID and `https://HOST`
as the endpoint in the account's DID document, and accepts that Host. It offers
no OAuth, which works on loopback only. It still listens on 127.0.0.1 only.
Without the setting nothing changes.

Answer for an account of either DID method. `atproto-did` and `resolveHandle`
give the account's DID. `resolveDid` and `describeRepo` build its DID document
from the handle, the signing key and the public hostname. `did.json` is served
for did:web accounts only, because a did:plc document comes from the directory.

Tests: run the discovery, session and relay suites with an account of each
method; a foreign Host still fails; a malformed setting stops the server with
status 4.

### 10.6 The DID

A separate program, src/plc.cinch, with two commands. The server never holds the
rotation key.

- `plc sign` takes the handle, the hostname, the signing key's did:key and the
  file of the rotation key. It prints a signed genesis operation and its DID for
  review.
- `plc submit` reads that file, checks the signature and the DID again, and
  sends it to the directory.

Later operations, such as a new signing key, use Bluesky's
[goat](https://github.com/bluesky-social/goat). Rehearse a new signing key and a
new handle on a local directory.

The handle can move to another domain without losing followers, because they
follow the DID. That takes one PLC operation, a new `account.handle` and a
restart. The server then sends `#identity`, so that relays and the AppView read
the DID document again. It does so whenever it starts with a handle or a
hostname that it hasn't announced.

Tests: `@did-plc/lib` accepts the operation and computes the same DID; the local
directory accepts it and serves a document that equals the server's own; a
changed operation is not sent; swapping the two keys does not compile; a
subscriber sees one `#identity` after the handle changes and none after an
ordinary restart.

### 10.7 The bot

A separate program, src/bot.cinch, that posts what is due and exits. The
container runs it every hour under `timeout`, because Cinch's HTTPS client
checks certificates but does not apply its own time limits to a stalled server.

- Ask GitHub's search for the pull requests merged on the previous day, in UTC,
  without credentials. Post the number, the titles that fit in 300 characters and
  a link card for the full list. A link card has no byte offsets to get wrong.
  Post nothing on a quiet day.
- Make one post for each release published that day, unless GitHub marks it as a
  pre-release. Every Cinch release so far is one.
- Put titles in the text as they are. They come from strangers, so nothing in
  them becomes a mention or a link.
- Derive the record key from the day or the release time, as a TID. `putRecord`
  with `swapRecord: null` fails if the record exists, so a retry cannot post
  twice. Keep the last day handled in a state file, so that a post Ben deletes
  stays deleted.
- Read the newest likes in Ben's public repository, which needs no credentials,
  and repost each liked post that tags the account. Likes on other posts do
  nothing. The repost takes the record key of the like, so a retry cannot repost
  twice, and the bot removes the repost when the like is gone.
- End each run with `requestCrawl`. A relay ignores it while it is connected,
  and stops trying after about five minutes of failed connections until it is
  asked again.
- `bot preview` prints what would be posted. A stop file prevents posting while
  the server keeps running.

The bot never replies, likes, follows or mentions anyone, and it reposts only
posts that tag it. Anyone can tag it, so Ben's like keeps spam out. The profile
has the `bot` self-label, as the
[bot tutorial](https://atproto.com/guides/bot-tutorial) recommends. The display
name is Podunk Post. The description says that the bot is unofficial, who runs
it, and that people can tag it to share what they have made.

Tests: replay saved GitHub responses through a local podunk; kill the bot
between posting and saving, run it again and find one post; check long titles,
emoji, hostile titles, a day with no pull requests and each kind of failed
response; like a post that tags the account and one that doesn't, and find one
repost; take the like back and find none.

### 10.8 The Fly container

One Machine with one volume, in Singapore, in an app called `podunk-post`. Fly's
proxy ends TLS for `podunk-post.fly.dev`, so Caddy needs no certificate.

- Build the image from the release package on Ubuntu 26.04 and run it as an
  unprivileged user.
- A short shell script starts podunk, Caddy and the bot's hourly loop, and exits
  when podunk or Caddy does, so that Fly restarts the Machine. While no account
  exists, or while a hold file is present, it only waits. That leaves time to
  create or restore an account over `fly ssh`. The Machine also stays up when
  podunk can't use the account, because nobody can log in to one that restarts
  over and over.
- Caddy publishes the read and sync routes over plain HTTP on the internal port.
  podunk stays on loopback, and operator routes are reached by `fly ssh` only.
- Set `auto_stop_machines` to `"off"`, `auto_start_machines` to `false` and the
  restart policy to `always`. Run one Machine: two would fork the repository.
- Keep Fly's daily volume snapshots for 30 days.

Keep the files in deploy/fly. Test the image with Podman in CI: only the public
routes answer from outside, the process has no extra privileges, and a restart
keeps the head and the event numbers.

Then rehearse the launch without the live network, from an empty volume to a
post that reaches a relay's subscriber. Use the container, the local PLC
directory and tools/relay. Indigo's own relay program accepts public hosts only,
so extend tools/relay with the `describeServer` check that a crawl request makes
and with lookups in the local directory.

### 10.9 Copies, alerts and a restore

Everything in the repository is public, so a copy needs no credentials and no
encryption.

- An hourly GitHub Actions workflow fetches the head, the archive and the blobs
  through the public routes and keeps them for 90 days. It imports the archive
  into an empty folder under a throwaway key, which shows that the copy
  restores.
- The same workflow compares the head with the relay's and the latest post with
  the AppView's. It retries for five minutes before it fails, and GitHub then
  sends Ben an email.
- Ben keeps `signing.pem`, `mldsa.seed` and the ML-DSA public key in his
  password manager.

A restore needs those files, the latest copy and `server import`. Sessions, the
app password and up to an hour of posts are lost.

Rehearse a restore from the workflow's copy onto an empty volume, ending with
the relay following the restored server. Do it before launch and once during the
month.

### 10.10 Launch

Go or no-go, on the exact image that will run:

- every suite that covers the image passes, including the launch rehearsal
- a second reviewer, in a fresh session, has attacked the container's public
  port and the findings are fixed
- the restore rehearsal has passed
- an alert has reached Ben from a test failure
- docs/security.md says which of its conditions for a public deployment are met,
  and which are accepted for this one account
- Ben's own launch list is clear
- Ben has approved the DID, the deployment, the crawl request and the first post

Then:

1. Deploy the image. It waits for an account.
2. Create the signing key on the Machine and save the keys that Ben keeps.
3. Sign the genesis operation on Ben's computer, review it and submit it.
4. Give the Machine the account's DID and check the public routes from outside.
5. Request the crawl and wait for the relay to connect. A new host gets no
   cursor, so events from before that moment may never arrive.
6. Write the profile, make the first post and find it through the public
   AppView.
7. Tag the account from Ben's account, like that post and see it reposted.

To back out, deactivate the account, which relays report, and stop the Machine.
The DID stays, and the rotation key can move it to another server.

The month counts as a success if the relay followed without manual repair, no
acknowledged post was lost, one restore was rehearsed, and each incident has a
test. Record the results in docs/operations.md, then decide whether the account
stays, moves or is deactivated.

## Stage 11: after the month

Choose from this list when the results are in, and write the detail then.

- **Concurrent requests.** Try the worker design again with the current
  compiler: one worker owns the head, connection workers send it requests, and
  each subscriber has a bounded queue.
- **Public traffic without Caddy.** This follows concurrent requests, which slow
  clients need. A second listener gives its requests the type `Public`, so
  publishing a write route is a compile error. Remove Caddy only if podunk does
  at least as well under load.
- **Records and blocks stored separately.** This removes the 4 MiB limit and
  makes the cost of a write independent of the size of the repository. The
  ML-DSA signature would cover the CID of the commit, which already fixes the
  DID, the revision and every block. Accounts move over by export and import.
- **Several accounts.** If they are all Ben's, one process, folder and hostname
  for each may be enough. Accounts for other people need sign-up, password
  storage, moderation and an independent review first. Use one database if they
  share a server, so that a commit and its event number share one transaction.
- **Types from Lexicons.** Generate a type, a parser and a route signature for
  each method, as an example of what Cinch can do with a schema.

## Stage 12: comparison with diamondback

Compare against commit
[269c8c2a](https://github.com/haileyok/diamondback/tree/269c8c2a2fa771438bba0edddfc6fdc6d89a835b)
in one document, docs/comparison.md.

| Area        | Diamondback                                                       | Question for Cinch                                                                      |
| ----------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Record tree | proved in its proof assistant, in about 43,600 lines              | How much can refinements and properties state, and what remains untested?               |
| Storage     | an append-only log of its own, with commits batched for each sync | Can linear types enforce write, sync, acknowledge? Try it in a small log beside SQLite. |
| Trust       | a proof about the machine code of one build                       | What do we trust in Cinch's compiler, runtime and our C?                                |

For each area say what each language checks, what it leaves to tests, and how
much code it took. Give measurements with the machine, the sample size and the
spread. Its test data has several licences, so check each file before reusing
it. Share a draft with Hailey before publishing claims about diamondback.

## Risks

| Risk                                                            | Response                                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| An upstream change breaks the build or changes behaviour        | The daily build shows it within a day, and every suite runs before the pin moves                                          |
| The volume or the Machine is lost                               | Hourly public copies, the keys in Ben's password manager, and a rehearsed import                                          |
| Two Machines run at once and fork the repository                | One Machine and one volume, with no automatic scaling                                                                     |
| The rotation key leaks or is lost                               | A thief could take over the identity, and without the key it can't move or change keys. Accepted for a bot                |
| The signing key leaks                                           | Replace it with a PLC operation, rehearsed on the local directory, and an import under the new key                        |
| The server hangs without exiting                                | The workflow reports it within an hour or two, and Ben restarts the Machine                                               |
| The bot annoys people or misrepresents Cinch                    | At most one digest a day, reposts only after Ben's like, "unofficial" in the description, a stop file, and Ian told first |
| Fly takes the hostname back, or someone else gets it            | The DID and the followers don't depend on it. Move the account to another name with one PLC operation                     |
| Nobody independent has reviewed the cryptography or the runtime | Only the bot's account uses the server until someone has                                                                  |

## Working through it

Take one step at a time, commit in small increments and leave pushing to Ben.
Each step ends with every suite passing, and with ARCHITECTURE.md,
docs/security.md, CINCH.md and the roadmap up to date. Release 0.3.0 at launch.
