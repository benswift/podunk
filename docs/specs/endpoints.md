# XRPC compatibility

| Query | Status | Independent check |
|---|---|---|
| [com.atproto.server.describeServer](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/server/describeServer.json) | local service DID and empty signup domain list | @atproto/pds 0.7.2 |

All other XRPC methods remain unsupported. The [XRPC specification](https://atproto.com/specs/xrpc) defines the wire protocol. The HTTP harness checks status, media type, declared content length where present, required output fields and the official error shape for an incorrect verb and unknown query. It uses a disposable Express app from the official package, without background federation workers. The loopback service DIDs describe test configuration only.
