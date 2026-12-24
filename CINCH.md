# Cinch field notes

These notes cover the compiler revision in tools/cinch-revision, built from
its Rust seed. Run a small program before relying on anything here with
another revision.

## Style

The source follows [design/coding-style.md](https://github.com/iand675/cinch/blob/afc1a8f94197e7930b1c14a82b44cc1e15d95964/design/coding-style.md)
in the pinned compiler repository. Its samples use an older spelling. The
pinned compiler uses `:` for signatures and lower-case module paths such
as `data/char`.

- Parse input into a type once and pass that type on. `Value`, `RepoPath`,
  `TreeKey`, `Cid`, `Did` and `Tid` never go back through JSON.
- Give a value with rules its own type: a refinement, or a `data` type with
  one constructor that stays private to the module that checks the rules.
  There is no `newtype`.
- Use a data type for a mode or an outcome. Status codes from C become
  constructors in the module that declares the foreign import.
- Define one error type per subsystem and map it to a response or an exit
  code in one function. src/handlers.cinch, src/oauth.cinch and
  src/server.cinch hold those functions.
- Use `<-?` for early exit from `Option`, `Result` and either of them under
  `[IO]`. `ensure` and `expect` in src/check.cinch turn a condition into a step.
- Match every constructor of a small type. Use `_` only where a new
  constructor should take the same branch.
- Keep decisions in pure functions and give the effects a thin function
  around them.
- Start a module with a comment that says what it holds, then the imports,
  then an explicit export list.
- Import types by name and qualify functions that are common words, as in
  `import repository (VerifiedRepo)` with `import repository as repo` for
  `repo/head-cid`. The compiler does not report unused imports.

### Worked examples

| To see | Read |
| --- | --- |
| a type that only its parser can make | `Nsid` in src/identifiers.cinch |
| a length or a limit proved in a type | `slice` in src/buffer.cinch, `ClockId` in src/identifiers.cinch |
| a type parameter that exists only for the checker | `Table` in src/tickets.cinch |
| JSON instances, derived and written by hand | `Grant` in src/grants.cinch, `Did` in src/identifiers.cinch |
| a linear resource that every path releases | `Lease` in src/signer.cinch |
| a pure check inside a small effectful function | `record-ok` in src/lexicon.cinch |
| early exit with one error type | `write-records` in src/writes.cinch |
| results from C turned into constructors | `save` in src/storage.cinch |
| a type that ties a result to an argument | `Next` in src/replay.cinch |
| a position that lets a parser recurse | `read-frame` in src/car.cinch |
| recursion that the termination checker accepts | `visit` in src/restore.cinch |
| one table from requests to a type | `parse-route` in src/routes.cinch |

## Syntax that differs from the guides

- `proof`, `handle`, `handler`, `resume`, `signature`, `component`, `own` and
  `meta` are keywords. The error often names the next token. A top-level
  function cannot be called `snapshot`.
- `Name` and `Query` are taken. Defining `Name` gives a clear error.
  Exporting your own `Query` reports that it is not in scope.
- `(..)` is valid in an export list only. An import list names each
  constructor beside the types and functions. A type and a constructor with
  the same name come in together. A plain import brings in everything
  exported.
- Build a record inside a constructor with its type name, as in
  `Err (Failure { code = 1 })`. The contextual form `Err { code = 1 }` fails.
- Character literals work in expressions and not in patterns. Bind the
  character and compare it.
- In a `do` block an `else` in the same column as its `if` starts a new
  statement. Indent it further.
- A `let` in a `do` block takes no type annotation and must be pure. Bind
  the result of an effectful block with `name <- (do …)`.
- `_` as a placeholder works in an operator section such as `(x : _)`. In a
  tuple it gives "typed holes are not supported in the bootstrap slice".
- `<-?` binds a name or a tuple. It rejects a pattern with a constructor
  inside, even one that always matches. Bind the record, then take it apart
  with `let`.
- `x : xs` infers the element type before it checks a refinement. Use
  `Cons x xs` for a list such as `List (InRange 0 255 Nat)`.
- A local module named `text` hides standard library modules such as
  `text/scan`, though `text/show` still resolves. The shared string helpers
  are in src/strings.cinch.
- A parameter of type `[IO] a` can run at most once. Take `Unit -> [IO] a` to
  run it again, as `times` in src/live/harness.cinch does.
- Matching on a borrowed value gives references to its fields. Use `copyOut`
  to read a machine word through `Ref r a`.

## Types and evidence

- A refined result does not always fit where the plain type is wanted, as in
  `Option { b: Bytes | … }` for `Option Bytes`. Bind the value with `<-?` and
  wrap it again.
- Binding a tuple with `<-?` loses its refinements for the termination checker.
  Use `case`, as `read-sections` in src/car.cinch does.
- Subtraction on `Nat` needs a fact that the result is not negative. An `if`
  or a guard supplies one. `ensure` does not, because it returns an ordinary
  `Option`.
- `deriving` covers `Eq`, `ToJSON` and `FromJSON`. There is no `Ord` or `Hash`.
  A derived record encodes its fields in declaration order, with the same
  bytes as `print-json`. Decoding fails if a field is missing.
- An instance can live in any module of the package. Ours sit beside their
  types.
- `map`, `filter`, `any`, `traverse`, `maybe` and the folds take pure
  functions. With an effectful one the compiler reports "effect rows do not
  match". Write a short recursive function instead, as `blobs-valid` in
  src/blobs.cinch does.
- Only the defining module can read the fields of a type it exports without
  `(..)`. Export a function for each field that others need.
- `Bytes` is mutable. A type that depends on its contents has to copy them
  on the way in and out, as `Cid` and `Block` do.
- `length` returns `Int` and `list-length` returns `Nat`.
- A constant without arguments is computed again at each use. The server
  parses the Lexicon catalogue once at startup and passes it along.
- A foreign import has to declare an effect, even for a pure calculation.

## Termination

`#[diverges]` does not spread to callers. Only loops that run until a peer
or the operator stops them need it. That is the accept loops, the
subscription loop and the socket readers. Lexicon references can recurse, so
src/lexicon.cinch passes a depth that decreases on every nested call.

The checker accepts recursion through `map`, `concat-map` and `traverse`
when the list is part of the argument, with a named function or a lambda.
`to-json` in src/model.cinch and `blobs-in` in src/blobs.cinch work this way.
It rejects recursion over the result of `sort-by`, so `encode` in
src/cbor.cinch encodes map entries before it sorts them. It cannot see that
the remainder from `break` is shorter. Match on the list instead.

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
from that revision runs an equivalent program correctly. See
[issue 2](https://github.com/benswift/podunk/issues/2).

To avoid the crash, put `#[noinline]` on the function that returns the enum.
We compiled the server and pq with a copy of the pinned compiler that reports
each place where it assumes a pointer in this way, and it reported none. The
type checker cannot find the bug. Run `mise run test:integration` after
changing a function that returns an enum.

## SHA-512 on later revisions

The upstream revision after the pin, [e5cec225](https://github.com/iand675/cinch/commit/e5cec2255531d9e3b21e5fb053213d3e2272aa79),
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
See [issue 1](https://github.com/benswift/podunk/issues/1).

## ELF text relocations on Linux x86_64

The four executables set DT_TEXTREL. This small program reproduces it
without project modules or native objects.

```cinch
import data/list
import data/nat

main: [IO] Int
main = if length (map (\n -> n + 1) [1,2,3]) == 3 then 0 else 1
```

Save it as `.work/textrel.cinch`. Run `mise exec -- cinch build
.work/textrel.cinch -o .work/textrel` and `readelf -d .work/textrel`.
The program exits successfully and readelf reports PIE and TEXTREL.
seed/src/codegen.rs documents absolute addresses in ELF apply stubs for
indirect tail calls. Its shared-library path disables this optimisation.
Linking with `-no-pie` avoids the relocations and gives the executable a
fixed address. See [issue 4](https://github.com/benswift/podunk/issues/4).

## Building

`mise run setup` builds the Rust seed at the pinned revision with Cargo.
Rust 1.100.1 emits warnings in upstream code. The
[nightly](https://github.com/iand675/cinch/releases/tag/nightly-20261222-e5cec2255531-51054249989)
is the self-hosted compiler. It has a different interface and ships without
the standard library. With `--interfaces` it can read the base library that
the seed caches, but it cannot check most of this project. Given the
interfaces of our own modules as well, it passed `cbor` and failed on
`base58`, `syntax`, `main` and `server`. Its fast backend crashed on a small
list program. The build times in the author's blog posts are for that
compiler, so they don't apply here yet.

Use Clang 21. Clang 18 rejects the LLVM return attribute
`range(i64 -1, 2)` in base.ll. The compiler keeps its cache outside the
project. The first `cinch check` on a cold cache compiles the base library.

Setup builds the seed in release mode. A debug seed produces the same LLVM IR
and takes four to six times as long. These are times in seconds on the
development host with a warm base library.

| Program | Check | Clean build | Build after editing its entry file |
| --- | ---: | ---: | ---: |
| server | 30 | 54 | 10 |
| live | 23 | 46 | 10 |
| offline | 11 | 24 | 5 |

`cinch check` finds type errors only, so build before trusting a change. The
seed has no formatter.

## Testing

`effect/test` runs a list of named cases in one process and reports the first
failed check of each. A case is a pure function, so src/live runs its scenario
first and reports the result as a case. Its checks throw with `effect/throw`,
and `try-result` catches the message after the servers have stopped. A crash
ends the whole run.

`effect/test/property` generates and shrinks inputs for pure properties. For an
effectful one, `trials` in src/offline/properties.cinch draws values with
`gen-run-live`, without shrinking. `#[compile_fail(type)]` marks a declaration
that must not type check, as `forged` in src/offline/spellings.cinch does.

`process-spawn` has no read timeout, so the mise tasks set
one.

## Standard library

The [source tree](https://github.com/iand675/cinch/tree/afc1a8f94197e7930b1c14a82b44cc1e15d95964/packages/stdlib)
is the reference. It has two HTTP stacks. The server uses
`effect/http/server` for ordinary requests and `effect/net` sockets for
subscriptions. `mise run probes` exercises the library separately from the
server. It needs SQLite development headers and a static archive. Set
SQLITE_INCLUDE and SQLITE_ARCHIVE for a local unpacked development package.

### HTTP and sockets

- The default configuration keeps a connection open and serves one at a
  time. Node opens a second socket while the first is idle and then waits
  for ever. Limit each connection to one request.
- `http-serve-tls-listener-n` sets no socket timeouts, so one silent client
  blocks it. src/server.cinch accepts sockets itself, sets both timeouts and
  calls `http-serve-tls-with`.
- `net-read-timeout` restarts for each read. Use `net-read-deadline` to
  bound a whole message.
- `text/http` removes Host from the header map while parsing. Use `req-host`.
  `req-header-values request "Host"` is always empty for a parsed request.
- `net/http/web-socket/frame` supplies the handshake, opcodes and close codes
  that src/wire.cinch uses. Its frame parser works on raw addresses.
- The TLS listener accepts a curve list. With `[CurveX25519MlKem768]` alone
  it negotiated TLS 1.3 with OpenSSL and rejected a client that offered only
  X25519.

### Data

- `nub` in `data/list` removes repeats of the first element only, so
  `nub ["a","b","b"]` has three elements ([issue 3](https://github.com/benswift/podunk/issues/3)).
  `distinct` in src/strings.cinch sorts the input, then keeps the first of
  each group of equal strings.
- `data/map` is an unbalanced tree, so sorted keys turn it into a list.
  `data/hash-map` balances on the digest. src/blockset.cinch uses it to find
  blocks by CID.
- `parse-json` rejects duplicate keys and trailing text, and keeps
  9007199254740993 as an integer. `canonical-json` prints both 1.0 and 1e0
  as 1e0. `text/json` holds a fraction as F64.
- `parse-uint` in base 10 accepts digits only. It rejects signs, underscores,
  spaces and empty text, and allows leading zeros.
- `string-contains` and the other searches in `text/scan` take the needle
  first. The searches in `data/bytes/view` take it second. The compiler cannot
  catch a swap.
- The Base64 decoders skip newlines and ignore unused bits. JWT parts need one
  exact spelling, so src/strings.cinch encodes the result again and compares.
- `text/time/iso` caps fractions at nine digits and accepts extra offset
  forms. src/formats.cinch checks the zone and the fraction itself.
- `text/uri` parses relative references too, so check for a scheme.
- `text/html-template` finds its errors at run time. The consent page uses
  `html-escape` on each value instead.
- `text/json` cannot run at compile time. The evaluator stops at
  `bytesLoadU128`, so a `meta rule` cannot check the bundled Lexicons with
  src/lexicon.cinch. The server parses them at startup instead.
- Strings count bytes. Lexicon `maxGraphemes` needs Unicode grapheme
  boundaries, which native/graphemes.c takes from ICU. The results depend on
  the installed ICU version.

### Cryptography

- `sha256-bytes` uses the Cinch runtime's own implementation. It agrees with
  OpenSSL at the padding boundaries. We have no audit of it.
- ML-DSA functions take the message before the context. `mldsa-sign-with`
  also takes 32 random bytes. OpenSSL 3.5 verified Cinch signatures and
  Cinch verified OpenSSL's, both with a context string.
- src/signer.cinch wraps an OpenSSL key in a linear `Lease` and releases it
  after signing. The checker rejects a missing release. Whether the address
  is still valid depends on the C adapter.

## Calling C

A `Bytes` buffer is passed by address, so it has to outlive the call.
`hold` in src/buffer.cinch keeps it alive. The compiler must not inline it.

native/accept.c calls the pinned runtime's `cinch_net_tcp_accept` on a
pthread to wait for one socket while a subscriber is connected. Check that
symbol and the positive handle convention when moving the pin.

## Concurrency

The server runs on one thread. probes/workers.cinch uses two scoped workers
with a common listener, and probes/stall.cinch shows that they accept in
parallel. These rules matter for moving the server to that design.

- The entry point needs `forall r. [Async r, Cancel r, IO]`. With only
  `[IO]` it reports an effect row mismatch at the scope.
- Passing an opaque callback to both workers needs a `Concurrent` effect row.
- A callback cannot capture a `PublicKey`, which holds mutable `Bytes`. Pass
  the multikey string and parse it inside the callback.
- The compiler rejects running the whole HTTP handler inside `spawn`. A
  cancellation checkpoint at the top of the loop does not cover nested calls
  to `#[diverges]` functions that never poll.
- A loop over `net-accept` and `sender-send-or-cancel` needs a call to
  `poll-cancel`, because the checker does not count the send as a checkpoint.
  With that call the loop passes in a small TLS program. It still fails in
  the full server, where the diagnostic names `cbor.encode`. The loop does
  not call that function, and the cause is unknown.
