# Security review for the isolated Linux release

Use a dedicated machine with trusted local users and disposable accounts.
The review covers the packaged Linux x86_64 service and the local test
network. Public deployment remains outside the tested configuration.

A separate Claude agent reviewed 0.1.0-alpha.5 by reading the source and
attacking the package on loopback. It reported no authentication bypass,
scope escalation, path traversal or memory-safety error. It found several
ways to stall the server, which 0.1.0 fixes and `mise run test:load`
covers. In December 2026 two more Claude agents attacked the
[image for Fly](#the-fly-machine) through its public port, the second after the
first one's findings were fixed. They found no way to read private data, change the
account or reach a private route. Strangers could stall the server, push out the
relay or keep it out, which is fixed and covered by tests. No person outside the
project has reviewed the code.

## Access and transport

The local listener uses plaintext HTTP on 127.0.0.1. Other processes on
the host can read published data. The operator token can change account
status and approve OAuth requests. An app password can create sessions
with broad repository access. Keep both out of browser storage, command
arguments and logs.

The server answers requests for 127.0.0.1, localhost, the configured handle
and its public name, if it has one. It rejects other Host values, so a website
cannot read it by pointing a hostname at the loopback address. It also rejects
WebSocket upgrades that carry an Origin header.

The Caddy ingress test checks HTTPS and WSS with a private CA. The
read-only allowlist excludes the private OAuth and operator routes.
The metadata proxy is a separate trusted process. Its target and
certificate name come from operator configuration. The server checks
the metadata document and only permits the configured callback.
The loopback connection between the proxy and PDS has no peer
authentication. A process that takes over the port could supply its
own metadata.

The OAuth tests cover nonce and proof reuse, key substitution, scope
enforcement, client binding, refresh rotation, sign-out and rollback.
The Chromium flow uses a one-time code and same-origin form submission.
The browser never receives the permanent operator token. A client can
still misrepresent its intentions to an operator. Check both the client
and callback before approving the request.

## The rotation key

Anyone who has the rotation key of a did:plc can move the account to another
server and replace every other key. Keep it in a password manager. The server
has no use for it, and `plc sign` doesn't accept one key as both the rotation key
and the signing key. `plc sign` reads the rotation key from a file, so that it
never appears in an argument list. If someone steals the signing key from the
server, the owner can replace it with the rotation key.

The directory keeps every operation forever. `plc submit` checks the signature
and the DID before it sends anything, and reads the entry back afterwards.

## The news bot

The bot reads the operator token from the account directory and sends it to a port
on this machine only. The compiler rejects code that sends it to one of the
addresses in bot.json.

Pull request titles come from strangers. They go into a post as plain text, so a
title can't mention or link to anyone. The bot reposts what the curator likes, if
the post mentions the account. Whoever controls the curator's account, or the
server that holds it, can therefore choose the bot's reposts.

The bot's HTTPS client checks certificates and ignores its own time limits, so run
the bot under `timeout`.

## Availability

The server handles one request at a time.

- Caddy buffers request bodies and responses, so slow public clients wait
  on Caddy.
- [Caddy](../deploy/routes.caddy) passes on 64 small requests at a time. Archives,
  images, blocks and lists of records can be large and stay in its memory until
  the client has read them, so it passes on eight of those. The others wait for
  up to five seconds and then get a 503 response.
- Caddy cuts off a client that hasn't read its answer after 30 seconds. Until
  then eight such clients can keep everyone else from downloading. Small requests
  and subscriptions continue.
- [On Fly](../deploy/fly/start.sh) Caddy also has a limit on its open files and a
  target for its memory. In a test 16,000 clients asked for a 3.8 MB archive, each
  with 15 kB of headers, and never read it. With a full processor the container
  used 254 of its 512 MiB, and with a sixteenth of one, 280. A connected relay
  still got its event. Other clients waited for 15 seconds or more, on the slow
  processor until 33 seconds after the flood. Set both on any small server.
- There is no limit on the requests of each client. The development host answers
  about 400 small requests a second, and a flood delays everyone's requests. Relays
  that are connected still get each event.
- 64 subscribers can follow the events. When one more comes, the network with the
  most loses its newest one, so keeping a relay out takes dozens of networks. A
  network is an IPv4 address or the first 48 bits of an IPv6 address. In a test one
  address connected 12,000 times in 40 seconds, before and after a restart, and never
  closed the connection of Indigo's relay.
- A subscriber that stops reading holds the server for five seconds once the
  buffers on the way to it are full. It is then closed, and it can come back.
  Filling the buffers takes megabytes of events. deploy/Caddyfile only forwards
  subscriptions from the addresses in PDS_RELAY.
- Local processes bypass Caddy. Each idle connection can hold the server
  for five seconds, in both plain and hybrid TLS modes.
- The request limits apply to the whole account, so an attacker who can
  reach the login route can delay the owner.

## Resource use

The server verifies the complete repository when the stored bytes change. It
keeps the result and compares the stored bytes for each later request. In
hybrid TLS mode it also verifies the repository after each of its own writes.
`TMPDIR=/dev/shm mise run measure` gave these medians on the development host,
with the account in memory and 100-byte records. Each write creates a record. On
the host's disk a write took 5 to 17 ms longer.

| Records | CAR | Read | Write | Peak memory |
|---:|---:|---:|---:|---:|
| 1 | 570 B | 0.5 ms | 4 ms | 17 MiB |
| 200 | 53 kB | 0.6 ms | 5 ms | 18 MiB |
| 1,000 | 263 kB | 0.6 ms | 8 ms | 21 MiB |
| 4,000 | 1.0 MB | 1.1 ms | 23 ms | 36 MiB |
| 8,000 | 2.1 MB | 1.9 ms | 41 ms | 54 MiB |
| 64 | 3.8 MB | 3.8 ms | 41 ms | 66 MiB |

The last row uses 59,000-byte records and ends near the 4 MiB limit on a signed
archive. A write that would pass the limit fails and leaves the head unchanged.
The database keeps 64 events with their new records, up to about 130 MB. The
blob directory has no quota and keeps images after their records are deleted.

Subscribers cost the other requests little. In a repository of one record a read
took 1 ms, both alone and beside 64 subscribers. A write took 5 ms, and its event
had reached one subscriber or all 64 after 8 ms.

## Service isolation

The systemd unit runs without capabilities, with a read-only root, a
system call filter, a 512 MiB memory limit and IP traffic restricted to
loopback. The Ubuntu guest test checks the running process. The AppView
and OAuth metadata connections also use loopback, so the unit needs no
outbound network access. Host firewall rules for Caddy are up to the operator.

The packaged binaries use PIE and have a non-executable stack. They also
contain [ELF text relocations](../CINCH.md#elf-text-relocations-on-linux-x86_64),
so the unit leaves out MemoryDenyWriteExecute.
[Issue 4](https://github.com/benswift/podunk/issues/4) describes the alternative.

## The Fly Machine

The [image for Fly](../deploy/fly/README.md) runs podunk, Caddy and the bot as one
user that has no capabilities and can't gain any. Only Caddy listens for
connections from outside. Its public routes are the same as in deploy/Caddyfile,
except that anyone can subscribe to the events, because Bluesky doesn't publish the
addresses of its relay. `mise run test:fly` checks all of this.

Someone who takes over Caddy can read the account's keys, because both programs
have the same user. Nothing filters system calls or outbound traffic.

Fly guarantees this size of Machine
[a sixteenth of a processor](https://docs.fly.io/machines/cpu-performance/) and
lets it save up unused time. With that share in Podman and a year of daily posts,
the image started in three seconds, used 13% of the share while idle and answered
about 20 small requests a second. In a flood of 40 a second to a new account, a
write took about four seconds to get in and then reached the connected relay
within 0.1 seconds.

Fly holds the volume and its snapshots, which contain the account's keys without
encryption by podunk. Every member of the app's Fly organisation can log in to the
Machine and read them. The rotation key is never on the Machine, so its owner can
take the account back.

## Backup trust

The recovery command requires a trusted head CID and ML-DSA public
key from outside the backup. A valid signature alone cannot distinguish
an old backup from the latest one. The pinned commit authenticates
the current repository. It does not authenticate the SQLite schema,
older history, account activation state or proxy configuration. Restore
only backups protected against tampering. Follow the
[offline recovery procedure](../deploy/README.md#backup-and-restore)
before accepting requests.

A copy that [copy.sh](../tools/copy.sh) made contains only what the server
publishes. The import checks the archive against the key and the head that came
with it. Someone who can change a copy can change all three, so keep copies where
only you can write.

## Before a public deployment

A server whose owner depends on the account needs all of these first.

- Have an independent person review the Cinch cryptography and runtime.
  Interoperability tests establish compatible outputs. Key erasure and
  side-channel properties remain unverified.
- Rehearse key rotation against the real directory. Local tests cover
  did:web rotation and a disposable PLC directory. They do not cover an
  operator losing a PLC rotation key.
- Serve requests concurrently before exposing the server to many clients.
- Add blob quotas and per-client limits at the ingress.

The account of [Podunk Post](../deploy/fly/README.md) went public before all of them
were met, and its owner has accepted the risks below. The server holds nothing else,
and nobody depends on the account.

| Condition | For Podunk Post |
|---|---|
| Independent review | Accepted. With a stolen signing key someone could post as the bot until its owner replaces the key with the rotation key. |
| Key rotation | Accepted. Tests change the handle and the key in a disposable directory. If the rotation key is lost, the bot needs a new account. |
| Concurrent requests | Accepted. A flood of requests or slow downloads delays others, as described under [Availability](#availability). |
| Blob quotas | Met. Only someone on the Machine can upload. |
| Limits for each client | Met for subscriptions and accepted for other requests. One client can't disconnect a relay, and a bot run that fails in a flood is tried again after five minutes. |
