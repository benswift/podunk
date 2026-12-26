# podunk

For isolated testing on Linux. Use a disposable identity. The server binds to
127.0.0.1. Anyone on the host can read published records and linked images.
Use app passwords for general writes. Loopback OAuth supports identity
access and post creation for a pinned HTTPS client with
operator approval. On the public network, podunk has only run as
[an image for Fly](https://github.com/benswift/podunk/tree/main/deploy/fly), since
26 December 2026.

## Run

Use x86_64 Ubuntu 26.04 with OpenSSL 3.5, ICU and SQLite. Verify
the archive checksum before unpacking. From the extracted directory run

```sh
bin/init-local.sh "$HOME/.podunk-test" repository.test
server="$PWD/bin/server"
(cd "$HOME/.podunk-test" && "$server" create did:web:repository.test)
(cd "$HOME/.podunk-test" && "$server" local did:web:repository.test 2583)
```

If the machine's memory and swap add up to less than 1 GiB, first run
`export CINCH_STACK_SIZE=256M`. Without it, each command ends with
`cinch: exhausted: threads`.

The first command makes the keys and `server create` an empty repository. Run
each of them once. Restart with the last command and the same DID. Without a
database the server ends with status 3, and with status 4 if it can't use the one
that it finds, such as one from a later version. It never makes another. Connect
an AT Protocol client to `http://127.0.0.1:2583`. Use `repository.test` and
the random app password saved in the private account directory. A separate
`access.token` grants permanent write access. Store the directory on an
encrypted private volume. The files contain unencrypted keys.

Use `secure` instead of `local` for TLS 1.3 with X25519MLKEM768 and the
30-day self-signed test certificate `tls.crt`. Only clients that trust the
certificate and support this group can connect.

## Optional systemd service

On a disposable Ubuntu machine, copy the extracted directory to
`/opt/podunk`. The following commands assume root and a fresh installation.

```sh
useradd --system --home-dir /var/lib/podunk --shell /usr/sbin/nologin podunk
/opt/podunk/bin/init-local.sh /var/lib/podunk repository.test
chown -R podunk:podunk /var/lib/podunk
runuser -u podunk -- env -C /var/lib/podunk /opt/podunk/bin/server create did:web:repository.test
printf '%s\n' 'PDS_DID=did:web:repository.test' >/etc/podunk.conf
install -m 0644 /opt/podunk/podunk.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now podunk
```

## Public name

The server listens on 127.0.0.1 only. To put it behind a proxy that ends TLS,
write the public hostname to `service.host` in the account directory, in lower
case and without a trailing newline, and restart the server.

```sh
printf '%s' pds.example.com >"$HOME/.podunk-test/service.host"
```

The server then answers to that name, calls itself `did:web:pds.example.com`
and gives `https://pds.example.com` as the endpoint in the account's DID
document. It stops serving OAuth, which is for clients on this machine.

The handle of a did:web account must be the domain in its DID.

## Create a did:plc

A did:plc is an entry in the PLC directory. The handle and the server can change
later without losing followers. A rotation key controls the entry. Make the key
on your own computer with [goat](https://github.com/bluesky-social/goat), save it
in a password manager and never put it on the server.

```sh
goat key generate --terse >rotation.key
```

Initialise the account directory with its handle and write `service.host`. On the
server, print the public half of the signing key.

```sh
(cd "$HOME/.podunk-test" && "$server" key)
```

On your own computer, sign the operation that creates the DID, then read the
file. It names both keys, the handle and the server.

```sh
bin/plc sign example.com pds.example.com "$signing_key" rotation.key >genesis.json
bin/plc submit genesis.json https://plc.directory
```

`submit` checks the file again, sends it and prints the DID. You can repeat it
safely. An entry in the directory is public and can never be removed. Delete
rotation.key. Then make the repository with `server create did:plc:…` and start
the account with `server local did:plc:…`.

The handle's domain must also name the DID. The server does that for its own
hostname. Any other domain needs a DNS TXT record called `_atproto.example.com`
that contains `did=did:plc:…`.

### Change the handle

Add the DNS record for the new domain, then update the directory from your own
computer.

```sh
goat plc update --handle new.example.com "$did" >update.json
PLC_SIGNING_KEY=$(cat rotation.key) goat plc sign update.json >signed.json
goat plc submit --did "$did" signed.json
```

Write the new handle to `account.handle` in the account directory, without a
trailing newline, and restart the server. It tells relays to read the directory
again.

## Backup and restore

Keep a trusted copy of `mldsa.pub` outside the account directory.
Quiesce writers and record the `cid` returned by
`com.atproto.sync.getLatestCommit` independently. Stop the service and
back up the entire private directory, including SQLite, all blobs and
all keys. Encrypt backups and keep them offline.

Make a backup before you install a new version, and restore it if you go back to
the old one. Versions up to 0.2.0 number the events of a newer database from 1
again, and a relay then stops following the server.

Restore into an empty private directory owned by the service user with
mode 0700. Keep the service stopped. From the extracted package, run
the following as the service user with the independently saved CID and
an absolute path to the pinned public key.

```sh
bin/recover.sh "$restored" "$did" "$expected_cid" "$pinned_public_key"
```

The command checks the signed head, both local signing keys and linked
blobs. It clears restored sessions and OAuth grants and replaces the
operator token, app password and session key. Each file replacement is
atomic. If interrupted, rerun the command before starting the service.
A failure requires investigation. Do not substitute values taken from
the restored directory for the independent pins.

Start the server with the same DID, check the latest commit, retrieve
a known image and sign in with the new app password. Starting a restored
copy directly can revive previously revoked credentials. The signed
head authenticates repository contents only. Protect the rest of the
backup, including account status, event history and configuration.

### Restore an account that a relay follows

`recover.sh` returns the account to the revision and event numbers in the
backup. A relay ignores a revision that it has already passed, and stops
following a server whose event numbers go back. Use `recover.sh` for an
account that no relay follows. Otherwise import a copy into a new account
directory. The import signs a new commit and sends events with higher numbers
than before.

While the server runs, save a copy with `copy.sh`. It needs curl and jq. It takes
the address of the server and of the account's DID document, and reads only what
is public. A did:web account has its document at `/.well-known/did.json`.

```sh
bin/copy.sh https://pds.example.com "https://plc.directory/$did" copy
```

To restore the copy, import it into a new directory.

```sh
bin/init-local.sh "$restored" example.com
bin/import.sh copy "$restored"
```

The new directory has a new signing key. To keep the old key, replace the new
`signing.pem` with a saved one before the import. Otherwise a did:plc account
needs the new key in the PLC directory before you start the server. `server key`
prints it. Use `--atproto-key` with that key in place of `--handle` in the commands
that [change the handle](#change-the-handle).

To verify an exported CAR against its detached signature downloaded from
`/local/archive.mldsa65`, use `bin/pq verify PINNED_PUBLIC_KEY CAR SIGNATURE`.
Download both files at the same revision. This checks integrity, not freshness.

## Limits

The signed repository must fit in 4 MiB. Images have a 2,000,000-byte
limit. The server recognises PNG, JPEG and GIF headers. It retains unlinked
image files. The database keeps the last 64 events, up to about 130 MB. Subscribers
can read them, including records that have been deleted since. Up to 64
subscribers can follow the events. When one more comes, the
network with the most loses its newest. The test account has no public DID
registration or recovery service.
The server handles one request at a time. Each write stores the whole
repository again. On the development host a repository of 8,000 small records
took 2 ms for a read and 30 ms for a new record.

## Optional local AppView

For a test AppView listening on 127.0.0.1, put its DID in `appview.did`
and its decimal TCP port in `appview.port` in the account directory.
Use no trailing newline. Restarting is unnecessary, but the server will
not start with an unusable value or with only one of the two files. Authenticated clients
can request getProfile, getPosts, getLikes and getFollowers. The proxy
uses plaintext loopback and a three-second deadline.
The package includes no AppView or identity directory.

## Account controls

Use the local operator token for com.atproto.server.deactivateAccount
with an empty JSON object and com.atproto.server.activateAccount with
no body. Deactivation revokes sessions and discards the previous
events. It retains the signed head and files. Back up before moving
the account.

The included Caddyfile is a read-only test configuration. It imports
routes.caddy from the same folder, which lists the public routes. It defaults
to loopback and needs PDS_HOST, PDS_CERT and PDS_KEY. Set PDS_RELAY to the
space-separated CIDR ranges allowed to subscribe to events (default
127.0.0.1/32). A subscriber that stops reading can hold the server for five
seconds, so list only your relay. The private operator endpoints and OAuth routes
stay on the native port. The native port only answers requests for
127.0.0.1, localhost or the configured handle.

## Local consent

For a client using `http://localhost` and a loopback callback, use
`atproto` for identity access. Open the client's authorisation URL in
a browser on the PDS host. Use the decoded values from the URL and
the callback registered by the client.

```sh
bin/approve.sh "$HOME/.podunk-test" 2583 "$client_id" "$redirect_uri" "$request_uri"
```

This command needs curl. Check the client ID, callback and scope before
typing yes. Enter the returned approval code into the local consent form
within one minute. Never enter the operator token into the browser.

For one trusted web client, run a second Caddy process on a dedicated
loopback port. Set CLIENT_HOST to its DNS name, CLIENT_UPSTREAM to its
trusted HTTPS address and port, and CLIENT_PROXY_PORT to a free local
port. Write CLIENT_HOST to `oauth.host` and CLIENT_PROXY_PORT to
`oauth.port` in the account directory without trailing newlines.
Start `caddy run --config ClientCaddyfile --adapter caddyfile`. The proxy
must remain under operator control.

The client ID and callback paths on that HTTPS host are
`/oauth-client-metadata.json` and `/callback`. Use a public web client
with DPoP, code and refresh grants. The scope
`atproto repo:app.bsky.feed.post?action=create` allows new posts. The
client's metadata must declare each scope that it asks for.
Use a local backend for OAuth requests. Browser consent is the only
interactive step. Public OAuth hosting remains unsupported.
