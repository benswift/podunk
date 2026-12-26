# podunk

Podunk is a single-user [AT Protocol](https://atproto.com/specs/atp) Personal Data Server
written in [Cinch](https://cinch.systems/). You can create, update and delete
records over XRPC, restart the server and export the signed repository from
SQLite.

The official TypeScript client can log in with a local app password and
publish a post with an image. The server supports 64 WebSocket subscribers,
replay across restarts and authenticated reads from a local AppView. Tests use
two isolated accounts and an Indigo relay. The [development
guide](docs/development.md) covers offline migration, a read-only Caddy
endpoint and loopback OAuth. The operator can approve identity access or allow
a pinned client to write records in chosen collections.

## Current status

Podunk is an experiment and has no published release. Since 26 December 2026 it
has served one public account, the Cinch news bot
[Podunk Post](https://bsky.app/profile/podunk-post.fly.dev). The main account,
repository and sync workflows pass against the official client, an Indigo relay
and the official AppView in isolated tests. The server handles one request at a
time, and nobody outside the project has reviewed it. Run your own on an isolated
network with a disposable account.

The [roadmap](ROADMAP.md) lists what is done and what comes next. See also the
[security review and limits](docs/security.md).

## Local test account

On x86_64 Linux, install Git, mise, pkg-config, Clang 21, OpenSSL 3.5 and the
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

The server prints its loopback URL. [Create your first record](docs/development.md#writable-local-account)
from another shell. To restart, repeat the last command. Keep the account
directory private. It contains unencrypted keys and the write token.
See [hybrid TLS and ML-DSA backup verification](docs/development.md#post-quantum-signatures-and-hybrid-tls).

## Development

Run `mise run package` to build the local Linux archive in `.work/`.
See [installation and recovery](deploy/README.md).

See the [test commands](docs/development.md), [conformance report](CONFORMANCE.md),
[architecture](ARCHITECTURE.md) and [Cinch notes](CINCH.md).

[MIT licence](LICENSE). The [interop fixtures](vendor/interop/LICENSE-CC0) are CC0.
The bundled record schemas come from [atproto](vendor/atproto/NOTICE), used under
its MIT licence. The [write histories](vendor/diamondback/NOTICE) come from
[diamondback](https://github.com/haileyok/diamondback), under its MIT licence.
