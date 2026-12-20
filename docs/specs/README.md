# Syntax coverage

[Record keys](https://atproto.com/specs/record-key) and [TIDs](https://atproto.com/specs/tid) use syntax/recordkey_* and syntax/tid_* in vendor/interop. The fixture reader follows [the TypeScript suite](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/syntax/tests/_utils.ts). Lines starting with # are comments, including #extra. Duplicate inputs retain separate line numbers.

The generated tests call upstream TypeScript validators unchanged at the revision in tools/setup.sh. [Indigo](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/atproto/syntax) was inspected for record key behaviour. Its Go tests remain pending. [Smoke](https://github.com/aliceisjustplaying/atproto-smoke/tree/6669808cedbcf624c5e849ac05cf336c12e22953) expects two accounts and a Bluesky browser client. Keep it disconnected until there are two isolated PDS instances and a local client.

[DIDs](https://atproto.com/specs/did), [handles](https://atproto.com/specs/handle) and their union use syntax/did_*, syntax/handle_* and syntax/atidentifier_*. Parsing preserves spelling. Identity resolution and registration require additional checks, including DID percent encoding and handle policy.
