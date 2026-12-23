# podunk

Podunk is a single-user [AT Protocol](https://atproto.com/specs/atp) Personal Data Server
written in [Cinch](https://cinch.systems/). You can create, update and delete
records over XRPC, restart the server and export the signed repository from
SQLite.

The official TypeScript client can log in with a local app password and
publish a post with an image. The server supports one WebSocket subscriber,
replay across restarts and authenticated reads from a local AppView. Tests use
two isolated accounts and an Indigo relay. The [development
guide](docs/development.md) covers offline migration, a read-only Caddy
endpoint and loopback OAuth. The operator can approve identity access or allow
a pinned client to create posts.

There is no published release. Run the server on an isolated network with
a disposable account. See the [security review and limits](docs/security.md).

## Local test account

On x86_64 Linux, install Git, mise, pkg-config, Clang 21, OpenSSL 3.5 and the
development libraries for OpenSSL, ICU (libicu-dev) and SQLite.

```sh
mise trust
mise install
mise run setup
mise run server-build
sh tools/init-local.sh .work/account
(cd .work/account && ../server local did:web:repository.test)
```

The server prints its loopback URL. [Create your first record](docs/development.md#writable-local-account)
from another shell. To restart, repeat the last command. Keep the account
directory private. It contains unencrypted keys and the write token.
See [hybrid TLS, ML-DSA backup verification and account upgrades](docs/development.md#post-quantum-signatures-and-hybrid-tls).

## Development

Run `mise run package` to build the local Linux archive in `.work/`.
See [installation and recovery](deploy/README.md).

See the [test commands](docs/development.md), [conformance report](CONFORMANCE.md),
[architecture](ARCHITECTURE.md) and [Cinch notes](CINCH.md).

[MIT licence](LICENSE). The [interop fixtures](vendor/interop/LICENSE-CC0) are CC0.
The bundled record schemas come from [atproto](vendor/atproto/NOTICE), used under
its MIT licence.
