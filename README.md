# podunk

Podunk is a single-user [AT Protocol](https://atproto.com/specs/atp) Personal
Data Server written in [Cinch](https://cinch.systems/). You can create, update
and delete records over XRPC, restart the server and export the signed
repository from SQLite.

The official TypeScript client can log in with a local app password and publish
a post with an image. The server supports 64 WebSocket subscribers, event replay
across restarts and authenticated reads from a local AppView. The
[development guide](docs/development.md) covers offline migration, a read-only
Caddy endpoint and loopback OAuth, where the operator can approve identity
access or let a pinned client write records in selected collections.

## Current status

Podunk is experimental and has no binary releases. Since 26 December 2026 it has
served one public account, the Cinch news bot
[Podunk Post](https://bsky.app/profile/podunk-post.fly.dev). The main account,
repository and sync workflows pass in isolated tests against the official
client, an Indigo relay and, with two accounts, the official AppView. The server
handles one request at a time and has had no independent review, so run your own
on an isolated network with a disposable account.

The [roadmap](ROADMAP.md) tracks completed and planned work; the
[security review](docs/security.md) documents known limits.

## Local test account

On x86_64 Linux, install Git, mise, pkg-config, GCC, OpenSSL 3.5 and the
development libraries for OpenSSL, ICU (libicu-dev) and SQLite.

```sh
mise trust
mise install
mise run setup
mise run server-build
sh tools/init-local.sh .work/account
(cd .work/account && ../server create did:web:repository.test)
(cd .work/account && ../server local did:web:repository.test)
```

The server prints its loopback URL.
[Create your first record](docs/development.md#writable-local-account) from
another shell. Repeat the last command to restart, and keep `.work/account`
private because it stores unencrypted keys, the app password and the write
token.

For post-quantum signatures and TLS, see
[hybrid TLS and ML-DSA backup verification](docs/development.md#post-quantum-signatures-and-hybrid-tls).

## Development

Run `mise run package` to build a local Linux archive in `.work/` for
[installation and recovery](deploy/README.md). The docs cover
[test commands](docs/development.md), the [conformance report](CONFORMANCE.md),
the [architecture](ARCHITECTURE.md) and [Cinch notes](CINCH.md).

Podunk is licensed under the [MIT licence](LICENSE). The
[interop fixtures](vendor/interop/LICENSE-CC0) are CC0; bundled record schemas
come from [atproto](vendor/atproto/NOTICE) and
[write histories](vendor/diamondback/NOTICE) from
[diamondback](https://github.com/haileyok/diamondback), both used under the MIT
licence.
