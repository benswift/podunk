# Cinch field notes

## Style

The source follows [design/coding-style.md](https://github.com/iand675/cinch/blob/afc1a8f94197e7930b1c14a82b44cc1e15d95964/design/coding-style.md)
in the pinned compiler repository. Its samples use an older spelling. The
pinned compiler wants `:` for signatures and lower-case module paths such
as `data/char`.

- Parse input into a type once and pass that type on. `Value`, `RepoPath`,
  `TreeKey`, `Cid`, `Did` and `Tid` never go back through JSON.
- Use `<-?` for early exit from `Option`, `Result` and either of them under
  `[IO]`. `ensure` and `expect` in src/check.cinch turn a condition into a step.
- Define one error type per subsystem. Map it to an HTTP response or exit
  code in one function in src/server.cinch.
- Use a data type for a mode or an outcome. Status codes from C become
  constructors in the module that declares the foreign import.
- Import a module `as` a short name and qualify when its exports are
  common words, as in `repo/head-cid`.

## Enum results in nested cases

A type whose constructors all lack fields is an unboxed tag at run time.
When one `case` chooses such a value and another matches on it, the pinned
compiler can read the tag as a pointer. This program passes `cinch check`,
builds, and exits with SIGSEGV on x86_64 Linux.

```cinch
data Answer
  | Yes
  | No

answer: Option Int -> Answer
answer found = case found of
  Some n -> if n == 1 then Yes else No
  None -> No

#[noinline]
code: Option Int -> Int
code found = case answer found of
  Yes -> 0
  No -> 3

main: Int
main = code (Some 1)
```

The compiler inlines `answer` into `code`. `case_of_case` in
seed/src/simplify.rs then moves the outer `case` into each branch of the
inner one and loses the fact that the value is a tag. A branch that gives a
bare constructor still works. A branch that gets its result from an `if` or
a call crashes. `Bool` is unaffected, and so is a type where any constructor
has a field. Upstream e5cec225 has the same bug. The self-hosted compiler
from that revision runs an equivalent program correctly.

To avoid the crash, put `#[noinline]` on the function that returns the enum.
`spend` in src/account.cinch takes a `Budget` with an `Unmetered` case, so
its caller has nothing to branch on. We compiled all six programs with a copy
of the pinned compiler that reports each place where it assumes a pointer in
this way, and it reported none. The type checker cannot find the bug. Run
`mise run test:integration` after changing a function that returns an enum.

## Syntax that differs from the guides

- `proof`, `handle`, `handler`, `resume` and `signature` are keywords. The
  error usually names the next token.
- `(..)` is valid in an export list only. An import list names each
  constructor. A plain import brings in everything exported.
- Build a record inside a constructor with its type name, as in
  `Err (Failure { code = 1 })`. The contextual form `Err { code = 1 }` fails.
- In a `do` block an `else` in the same column as its `if` starts a new
  statement. Indent it further.
- `x : xs` infers the element type before it checks a refinement. Use
  `Cons x xs` for a list such as `List (InRange 0 255 Nat)`.
- A local module named `text` hides standard library modules such as
  `text/scan`, though `text/show` still resolves. The shared string helpers
  are in src/strings.cinch.
- Matching on a borrowed value gives references to its fields. Use `copyOut` to read
  a machine word through `Ref r a`.

## Termination

`#[diverges]` does not spread to callers. Only loops that run until a peer
or the operator stops them need it. That is the accept loops, the
subscription loop and the socket readers. Lexicon references can recurse, so src/lexicon.cinch
passes a depth that decreases on every nested call.

The checker accepts recursion through `map` and `concat-map` when the list
is part of the argument, with a named function or a lambda. `to-json` in
src/model.cinch and `blobs-in` in src/blobs.cinch work this way. It rejects
recursion over the result of `sort-by`, so `encode` in src/cbor.cinch
encodes map entries before it sorts them.

## Compiler and native builds

tools/cinch-revision pins the source, and `mise run setup` builds its Rust seed with Cargo. Rust 1.100.1 emits warnings in upstream code. The [nightly](https://github.com/iand675/cinch/releases/tag/nightly-20261222-e5cec2255531-51054249989) is the self-hosted compiler. It has a different interface and ships without the standard library. On Linux x86_64 its `cinch build a.cinch -o a` exits 1 with `invalid arguments`. `cinch --check` on a program that imports `data/option` exits 4 with `missing source module or checked interface`.

Even `cinch check src/main.cinch` compiles the base library on a cold cache. Clang 18 rejects the LLVM return attribute `range(i64 -1, 2)` in base.ll. Use Clang 21 on PATH. The cache lives outside the project. The seed help lists no fmt command.

## SHA-512 on later revisions

The pin is one merge behind upstream `main` as of 22 December 2026. The
next revision, [e5cec225](https://github.com/iand675/cinch/commit/e5cec2255531d9e3b21e5fb053213d3e2272aa79),
passes the server in `cinch check` and then fails to build it. Small
programs that call `sha384-sum` or `sha512-sum` fail the same way. TLS uses
both hashes. This program builds with the pinned compiler and exits 0.

```cinch
import data/bytes
import text/sha512

main: Int
main = if bytes-len (sha512-sum (bytes-from-list [])) == 64 then 0 else 1
```

With e5cec225 `cinch build` exits 1. It reports that
`text/sha512.sha512-rounds` takes words and is passed an `I128`/`U128`
value. Commit [271be41f](https://github.com/iand675/cinch/commit/271be41f76c5366551694082045e2e1b581797b8)
set `lend_prims = true` in seed/src/rc.rs, which lets `blocks-loop` borrow
its `Bytes`. Code generation then gives every function in that recursive
group a worker that takes 64-bit words, and the worker for `sha512-rounds`
cannot take its `U128` parameters. Putting back the earlier value,
`boundary.closed`, lets this program build. Build it before moving the pin.

## Standard library survey

The [source tree](https://github.com/iand675/cinch/tree/afc1a8f94197e7930b1c14a82b44cc1e15d95964/packages/stdlib) includes Data.Bytes, Data.NonEmpty, Text.Json, Effect.Http, Effect.Http.Server, Effect.Tls, Effect.Concurrent, Effect.Fs and Effect.Test.Quick. Effect.Sql defines a backend protocol. SQLite and WebSocket support remain unverified. Test the C ABI, ownership across callbacks, refinement proofs, HTTP cancellation and cross-target builds before relying on them.

## Effects and identifiers

The string-scalars benchmark uses `with (io = newIO ()) in case process-args () of`. The pinned seed reports newIO as an unknown name. Use `case process-args of` inside an IO computation. Binding ioWrite with an ordinary let also fails because let requires purity. The driver sequences output with do.

Plain type exports hide constructors. Validate byte length before unpacking bounded ASCII identifiers. The 512-byte boundary passed through process arguments, unpack, validation and rendering. A warm test run with an unchanged executable took about 0.3 seconds on the development host.

## Using stdlib patterns

[Data.Ascii](https://github.com/iand675/cinch/blob/afc1a8f94197e7930b1c14a82b44cc1e15d95964/packages/stdlib/data/ascii.cinch) defines an erased String refinement. The record key constructor now requires Ascii. Use to-ascii for runtime evidence and unrefine for rendering. Returning the payload directly as String produces a refinement mismatch. The compiler checks ASCII evidence, while the parser checks punctuation, reserved names and length.

Text.Cookie scans one label at a time. Its leading-dot and numeric host rules differ from AT handles. The first parser called itself on the remainder of Data.List.break. The compiler could not prove that remainder smaller. Pattern matching on Cons and recurring on the tail establishes structural descent. The accumulator holds a reversed label, so its endpoints swap and the TLD check must inspect the original first character.

## Executable probes

Run `mise run probes` with SQLite development headers and a static archive installed. Set SQLITE_INCLUDE and SQLITE_ARCHIVE for a local unpacked development package.

- Text.Json.parse-json rejected duplicate keys and trailing garbage. canonical-json sorted object keys and emitted 1e0 for both 1.0 and 1e0. It retained 9007199254740993 as an integer. Check the 64-bit protocol limit separately and distinguish it from the 53-bit JavaScript recommendation and retain the JSON number variant until validation.
- The SQLite probe links an object and libsqlite3.a through two --native-object arguments. The IO entry point calls a C function that opens an in-memory database, creates a table and checks a rolled-back insert with a prepared query. SQLite 3.46.1 returned success. This establishes linking and basic transaction behaviour. The C probe owns all handles. Cinch resource ownership across the FFI still needs testing.
- Effect.Http.Server.http-serve-bytes processed one HTTP/1.1 GET with Connection close. The standard not-found handler produced a 404 with a 19-byte body. This checks the in-memory wire path only. Compiling this probe with the debug seed took about two and a half minutes on the first build.

## Content addresses

Data.Bytes.sha256-bytes calls the existing Cinch runtime implementation. We checked the Linux implementation against Python hashlib, including SHA-256 padding boundaries, and against three official CBOR blocks. This establishes interoperability on those inputs. The runtime's portable backend has no audit evidence here. Review it or use a vetted system provider before deployment. No signing primitive is implemented.

Data.Bytes is mutable. The CID module keeps its 36-byte buffer private and copies on export. Parsing decodes standard raw Base32 and requires exact re-encoding to exclude noncanonical padding and case.

## Canonical encoding

Text.Binary supplies big-endian fixed-width integers. Sorting map entries by UTF-8 byte length then string-compare matched the official vectors and generated TypeScript cases. The encoder currently concatenates child buffers at each level. Data.BytesBuilder offers linear buffers for a future measured comparison.

## Decoder termination

The first decoder counted depth upwards. The checker could not prove termination through the mutually recursive value, array and map readers. Passing remaining depth downwards let it verify the nested calls. List tails consume the remaining declared length. This required no divergence annotation on the CBOR reader.

## OpenSSL 3

The verifier follows Effect.Watch's non-inlined buffer retention idiom around bytes-data. The C call only borrows addresses. OpenSSL owns the imported public key and the ECDSA signature owns its components after ECDSA_SIG_set0 succeeds. The wrapper frees resources on every return path. The native link step uses pkg-config to find libcrypto. Ubuntu's static archive also needs jitterentropy and compression libraries. The shared library linked successfully without those additional build inputs.

## HTTP

Effect.Net can bind to 127.0.0.1 port zero and report the actual socket address. The checker rejected discarding net-listener-close's Result with a wildcard binding. The listener entry point now checks the close result. Effect.Http.Server's default listener processes connections sequentially. A slow client can occupy the only handler. Establish connection limits, timeouts and cancellation before allowing external access.

## String formats

Text.Time.Iso caps fractions at nine digits and accepts some additional offset forms. Check the zone and all fractional digits separately, parse the whole second for calendar validity and retain the input string. This preserves precision beyond nanoseconds. Text.Uri parses relative references too, so require a scheme explicitly. The pinned seed reports that character literal patterns are unsupported. Bind the character and use equality in the branch.

## Signing key lifetime

The local signing experiment wraps the OpenSSL allocation in a linear Lease. A using binding invokes release on scope exit. The native key pointer remains a machine word inside the module. Linearity applies to the release obligation. Pointer validity still depends on the adapter and on keeping the address private. Only the compressed public key and compact signature cross back into Cinch.

## Stateful HTTP

The standard library accepts an effectful handler via `http-handler-func`.
The server keeps the DID and public key in the handler closure and loads a
verified snapshot per request. The current standard library accept loop
serves one socket at a time. A slow client can delay other requests.

The native storage bridge exposes byte lengths as I64. The reader uses
`checked-nat-from-i64` before allocating a buffer. It checks the second
read against the first length because another process can change the head
between calls. The SQL predicate on the previous bytes protects writes.

## Post-quantum interoperability

The pinned standard library includes Crypto.MlDsa, Effect.Random and
Crypto.Tls. The signature API takes the message before the context.
`mldsa-sign-with` also takes a 32-byte random input. The library exposes
`mldsa-signature-size` for splitting the stored snapshot. OpenSSL 3.5
verified Cinch signatures with the context supplied via `-pkeyopt`.
Cinch verified OpenSSL signatures and rejected an unrelated context.

The TLS listener accepts a curve list. Restricting the server configuration
to `[CurveX25519MlKem768]` negotiated TLS 1.3 with OpenSSL and rejected a
client offering only X25519. The HTTPS path uses the same effectful request
handler as plain HTTP.

## Official client connections

With the default server configuration the accept loop waits for another
request on the current socket. Node fetch can open a second socket while
the first is idle. The client then waits for a response on the second
socket. Reproduce with the login and getSession calls in tools/pds/client.mjs
using the standard library default HTTP configuration. Limiting each
connection to one request lets the loop accept the next client. The local listener uses
a bounded socket queue and per-operation read and write timeouts.

## Grapheme limits

Cinch strings provide byte counts. Lexicon maxGraphemes also needs Unicode extended grapheme boundaries. We use ICU via native/graphemes.c and keep its allocation and cleanup within the call. The compiler tracks that foreign call as IO, so recursive record validation carries IO too. Results depend on the installed ICU Unicode version.

## WebSocket feasibility

The pinned standard library has two HTTP stacks. The current server uses
`effect/http/server`, whose handler returns a response without giving the
application the socket for an upgrade. The lower-level `net/http/server`
has upgrade handling. Its `net/http/web-socket/frame` module also works
independently. See probes/websocket.cinch for the RFC 6455 handshake
example and the 125/126 and 65535/65536 byte frame boundaries.
These probes check the handshake calculation and header sizes. The local
server uses the socket API for upgrades and passes ordinary HTTP to the standard library.

## Shared listeners

probes/workers.cinch uses two scoped workers with a common listener.
The compiler requires `forall r. [Async r, Cancel r, IO]` on the entry
point. With only `[IO]`, it reports an effect row mismatch at the scope.
tools/probe_workers.py leaves the first connection idle until the second
worker has replied. This exercises actual parallel acceptance on Linux.

## Cancellation and ownership

Two independent constraints matter when expanding the probe into the
server. Passing an opaque callback to both workers requires a
`Concurrent` effect row. Capturing the current PublicKey in a callback
also fails task sharing because it contains mutable Bytes. Sharing the
multikey string instead and parsing it inside the callback satisfies
the ownership check.

The compiler still rejects running the entire HTTP handler inside
`spawn`. A cancellation checkpoint at the top of the loop does not cover
nested calls to uncancellable `#[diverges]` functions. To reproduce,
replace the worker body in probes/workers.cinch with a call to a
diverging function that does not poll for cancellation.

The socket-only worker in probes/workers.cinch builds in isolation. A
loop over net-accept and sender-send-or-cancel also needs a call to
`poll-cancel`, because the checker does not count the send as a checkpoint.
With that call the loop passes in a small program that serves TLS. It still
fails in the full server, where the diagnostic names `cbor.encode`. The
loop does not call that function and the cause remains open. While a
subscriber is connected, native/accept.c uses one pthread to wait for a
socket through the pinned runtime's cinch_net_tcp_accept. Check this symbol
and the positive handle convention when updating Cinch.

## Duplicate values in data/list

The pinned stdlib's `nub` removes repeats of the first element only.
This program built successfully and exited 1 on x86_64 Linux.

```cinch
import data/list
import data/string

main: [IO] Int
main = if length (nub ["a","b","b"]) == 2 then 0 else 1
```

In packages/stdlib/data/list.cinch, nub-skip keeps comparing each
element with the original head after emitting a different value.
Blob and collection listings use distinct in src/listing.cinch. It sorts the input, then
keeps the first of each group of equal strings. The integration test
uses two images, each linked from two records. The migration test checks for duplicate collection names after a new write.

## Browser consent and metadata

The consent page uses `text/html.html-escape` on all interpolated
values. The metadata client reuses the AppView socket deadlines and
bounded response parser. Passing an empty token now omits the
Authorization header. The HTTPS fixture checks the headers received
by the client server. Caddy terminates upstream TLS for the configured
client. This test does not establish the behaviour of a native Cinch
TLS client.

## ELF text relocations on Linux x86_64

With Cinch `afc1a8f94197e7930b1c14a82b44cc1e15d95964`, both the server
and pq executables set DT_TEXTREL. This small program reproduces it
without project modules or native objects.

```cinch
import data/list
import data/nat

main: [IO] Int
main = if length (map (\n -> n + 1) [1,2,3]) == 3 then 0 else 1
```

Save as `.work/textrel.cinch`. Run `mise exec -- cinch build
.work/textrel.cinch -o .work/textrel` and `readelf -d .work/textrel`.
The program exits successfully and readelf reports PIE and TEXTREL.
The pinned compiler's `seed/src/codegen.rs` documents absolute addresses
in ELF apply stubs for indirect tail calls. Its shared-library path
disables this optimisation. A compiler option for position-independent
executable stubs would help deployments that restrict text relocations.
We have not changed the compiler or relaxed host policy.

## Lookups and server loops

data/map is an unbalanced tree, so sorted keys degrade it to a list.
data/hash-map balances on the digest. src/blockset.cinch uses it to find
blocks by CID, through the Eq and Hash instances of `Cid`. Scanning a list
and rendering each CID took a 1,600-record read past five seconds.

Keeping the decoded repository in typed values also matters. An earlier
version held records and tree indexes as JSON and parsed each path and CID
again in every consumer. With 4,000 records that took 317 ms for a read and
1.05 s for a write. The typed version takes 97 ms and 280 ms.

text/http removes Host from the header map while parsing. Use `req-host`.
`req-header-values request "Host"` is always empty for a parsed request.

`http-serve-tls-listener-n` sets no socket timeouts, so one silent client
blocks it. src/server.cinch accepts sockets itself, sets both timeouts and
calls `http-serve-tls-with`. `net-read-timeout` restarts for each read.
Use `net-read-deadline` to bound a whole message.

A cold server build takes about four minutes on one core. `cinch check`
finds type errors without generating code.
