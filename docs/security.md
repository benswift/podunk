# Security review for the isolated Linux alpha

Use a dedicated machine with trusted local users and disposable accounts.
The review covers the packaged Linux x86_64 service and the local test
network. Public deployment remains outside the tested configuration.

## Access and transport

The local listener uses plaintext HTTP on 127.0.0.1. Other processes on
the host can read published data. The operator token can change account
status and approve OAuth requests. An app password can create sessions
with broad repository access. Keep both out of browser storage, command
arguments and logs.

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

## Backup trust

The recovery command requires a trusted head CID and ML-DSA public
key from outside the backup. A valid signature alone cannot distinguish
an old backup from the latest one. The pinned commit authenticates
the current repository. It does not authenticate the SQLite schema,
older history, account activation state or proxy configuration. Restore
only backups protected against tampering. Follow the
[offline recovery procedure](../deploy/README.md#backup-and-restore)
before accepting requests.

## Outstanding release checks

- Measure memory use, database growth and latency near the 4 MiB snapshot
  limit. Each write rebuilds a complete tree. The server retains up to 64
  snapshots. The blob directory can continue growing after record deletion.
- Review write timeouts, slow consumers and resource exhaustion under load.
  The account-wide request limits can also delay the legitimate owner.
- Verify the signing-key rotation procedure with a trusted directory.
  Local PLC tests exercise a disposable identity. They do not test an
  operator losing a rotation key.
- Review the Cinch crypto dependencies and runtime with an independent
  reviewer. OpenSSL interoperability tests establish compatible outputs.
  Key erasure and side-channel properties remain unverified.
- Review host firewall rules, outbound network policy, binary hardening
  and isolation of the local gateway processes before expanding access.

The packaged Linux binaries use PIE and have a non-executable stack.
They also contain [ELF text relocations](../CINCH.md#elf-text-relocations-on-linux-x86_64).
The Ubuntu guest can start the service under its current unit settings.
Check compatibility with stricter executable-memory policies before
deploying elsewhere.
