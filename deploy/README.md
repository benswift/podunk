# cinch-pds 0.1.0-alpha.5

Local testing only. Use a disposable identity. The server binds to
127.0.0.1. Anyone on the host can read published records and linked images.
Use app passwords for general writes. Loopback OAuth supports identity
access and post creation for a pinned HTTPS client with
operator approval. Public-network operation has not been tested.

## Run

Use x86_64 Ubuntu 26.04 with OpenSSL 3.5, ICU and SQLite. Verify
the archive checksum before unpacking. From the extracted directory run

```sh
bin/init-local.sh "$HOME/.cinch-pds-test" repository.test
server="$PWD/bin/server"
(cd "$HOME/.cinch-pds-test" && "$server" local did:web:repository.test 2583)
```

Initialise a fresh directory only once. Restart with the same DID. Connect
an AT Protocol client to `http://127.0.0.1:2583`. Use `repository.test` and
the random app password saved in the private account directory. A separate
`access.token` grants permanent write access. Store the directory on an
encrypted private volume. The files contain unencrypted keys.

Use `secure` instead of `local` for TLS 1.3 with X25519MLKEM768 and the
30-day self-signed test certificate `tls.crt`. Only clients that trust the
certificate and support this group can connect.

## Optional systemd service

On a disposable Ubuntu machine, copy the extracted directory to
`/opt/cinch-pds`. The following commands assume root and a fresh installation.

```sh
useradd --system --home-dir /var/lib/cinch-pds --shell /usr/sbin/nologin cinch-pds
/opt/cinch-pds/bin/init-local.sh /var/lib/cinch-pds repository.test
chown -R cinch-pds:cinch-pds /var/lib/cinch-pds
printf '%s\n' 'PDS_DID=did:web:repository.test' >/etc/cinch-pds.conf
install -m 0644 /opt/cinch-pds/cinch-pds.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now cinch-pds
```

## Backup and restore

Stop the service before copying the entire private directory. Include
`repo.sqlite`, all blobs and all keys. Keep a separate trusted copy of
`mldsa.pub`. Restore to an empty private directory owned by the service
user with mode 0700. Compare the public key with the trusted copy, then
start the server with the same DID. Verify the latest commit and retrieve
a known image. Restoring an older database can revive revoked sessions.
Keep old backups offline. A repository CAR alone omits the images and keys.

To verify an exported CAR against its detached signature downloaded from
`/local/archive.mldsa65`, use `bin/pq verify PINNED_PUBLIC_KEY CAR SIGNATURE`.
Download both files at the same revision. This checks integrity, not freshness.

## Limits

The latest signed snapshot must fit in 4 MiB. Images have a 1,000,000-byte
limit. The server recognises PNG, JPEG and GIF headers. It retains unlinked
image files. WebSocket replay can disclose deleted records from retained
snapshots. Only one subscription is supported on the local port. The test account
has no public DID registration or recovery service.
The database keeps up to 64 snapshots including deleted records (up to 256 MiB).

## Optional local AppView

For a test AppView listening on 127.0.0.1, put its DID in `appview.did`
and its decimal TCP port in `appview.port` in the account directory.
Use no trailing newline. Restarting is unnecessary. Authenticated clients
can request getProfile, getPosts, getLikes and getFollowers. The proxy
uses plaintext loopback and a three-second deadline.
The package includes no AppView or identity directory.

## Account controls

Use the local operator token for com.atproto.server.deactivateAccount
with an empty JSON object and com.atproto.server.activateAccount with
no body. Deactivation revokes sessions and discards previous event
history. It retains the signed head and files. Back up before moving
the account.

The included Caddyfile is a read-only test configuration. It defaults
to loopback and needs PDS_HOST, PDS_CERT and PDS_KEY. The private
operator endpoints and OAuth routes stay on the native port.

## Local consent

For a client using `http://localhost` and a loopback callback, use
`atproto` for identity access. Open the client's authorisation URL in
a browser on the PDS host. Use the decoded values from the URL and
the callback registered by the client.

```sh
bin/approve.sh "$HOME/.cinch-pds-test" 2583 "$client_id" "$redirect_uri" "$request_uri"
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
with DPoP, code and refresh grants, and the scope
`atproto repo:app.bsky.feed.post?action=create` to allow new posts.
Use a local backend for OAuth requests. Browser consent is the only
interactive step. Public OAuth hosting remains unsupported.
