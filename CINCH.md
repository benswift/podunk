# Cinch field notes

These notes cover the compiler revision in tools/cinch-revision, built from its
Rust seed. Run a small program before relying on anything here with another
revision.

## Style

Follow upstream's
[coding style guide](https://github.com/iand675/cinch/blob/main/design/coding-style.md),
which is in .work/cinch/design/coding-style.md at the pinned revision. Where
podunk differs from it, change podunk. It gives a few module names in an older
spelling, such as `Data.NonZero` for `data/non-zero`.

These points add to the guide or say how podunk applies it.

- Parse input into a type once and pass that type on. `Value`, `RepoPath`,
  `TreeKey`, `Cid`, `Did` and `Tid` never go back through JSON.
- Give a value with rules its own type: a refinement, or a `data` type with one
  constructor that stays private to the module that checks the rules. The seed
  has no `newtype`.
- An exported function that changes something and can fail returns a `Result`.
  The compiler rejects an ignored `Result`, even after `_ <-`, and lets an
  ignored `Option` or `Bool` pass.
- A check that allows something returns a value that only it can make, and the
  function that acts on the check takes that value.
- Name the parameters in a signature when a reader could swap two of the same
  type, as in `inverts: (before: Cid) -> (after: Cid) -> …`.
- Give something that must be closed exactly once a linear type (`data %1`). A
  function that uses it gives it back while it is still open. Keep the
  constructor private, because matching on it takes the plain handle out.
- Status codes from C become constructors in the module that declares the
  foreign import.
- Map each subsystem's error type to a response or an exit code in one function.
  src/handlers.cinch, src/oauth.cinch and src/server.cinch hold those functions.
- Use `<-?` for early exit from `Option`, `Result` and either of them under
  `[IO]`. `ensure` and `expect` in src/check.cinch turn a condition into a step.
- Start a module with a comment that says what it holds, then the imports, then
  an explicit export list.
- Import the library qualified, with the last part of the path as the alias, as
  in `import data/bytes as bytes`. If two aliases would clash, use the last two
  parts, as in `crypto-tls` and `effect-tls`. Podunk's own modules can be
  imported whole. Two that export the same name need an alias, and a local
  definition wins over an imported one.

### Worked examples

| To see                                            | Read                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------------------- |
| a type that only its parser can make              | `Nsid` in src/identifiers.cinch                                        |
| a check that gives its caller evidence            | `operator` in src/credentials.cinch, `set-status` in src/account.cinch |
| a length or a limit proved in a type              | `slice` in src/buffer.cinch, `ClockId` in src/identifiers.cinch        |
| a type parameter that exists only for the checker | `Table` in src/tickets.cinch                                           |
| JSON instances, derived and written by hand       | `Grant` in src/grants.cinch, `Did` in src/identifiers.cinch            |
| a linear resource that every path releases        | `Lease` in src/signer.cinch                                            |
| linear resources in a list                        | `attend` in src/subscribers.cinch                                      |
| a pure check inside a small effectful function    | `record-ok` in src/lexicon.cinch                                       |
| early exit with one error type                    | `write-records` in src/writes.cinch                                    |
| results from C turned into constructors           | `verify` in src/signatures.cinch                                       |
| SQL with typed parameters and columns             | src/sql/statements.sql and `load-entry` in src/replay.cinch            |
| changes to a database that happen together        | `change` in src/database.cinch                                         |
| a type that ties a result to an argument          | `Next` in src/replay.cinch                                             |
| facts that must agree, all made from one value    | `Address` in src/address.cinch                                         |
| a position that lets a parser recurse             | `read-frame` in src/car.cinch                                          |
| recursion that the termination checker accepts    | `take-all` in src/restore.cinch                                        |
| one table from requests to a type                 | `parse-route` in src/routes.cinch                                      |

## Syntax that differs from the guides

- `proof`, `handle`, `handler`, `resume`, `signature`, `component`, `own` and
  `meta` are keywords. The error often names the next token. A top-level
  function cannot be called `snapshot`.
- `Name`, `Query` and `Secret` are taken. Defining `Name` gives a clear error.
  Exporting your own `Query` or `Secret` reports that it is not in scope.
- `(..)` is valid in an export list only. An import list names each constructor
  beside the types and functions. A type and a constructor with the same name
  come in together. A plain import brings in everything exported.
- Build a record inside a constructor with its type name, as in
  `Err (Failure { code = 1 })`. The contextual form `Err { code = 1 }` fails.
- Character literals work in expressions and not in patterns. Bind the character
  and compare it.
- In a `do` block an `else` in the same column as its `if` starts a new
  statement. Indent it further.
- A `let` in a `do` block must be pure. Bind the result of an effectful block
  with `name <- (do …)`. A type goes on a line of its own in the `let`, as
  `n: Int` above `n = 0`.
- `_` as a placeholder works in an operator section such as `(x : _)` and in a
  call such as `(add _ 1)`. In a tuple it gives "typed holes are not supported
  in the bootstrap slice".
- `<-?` binds a name, or a pattern that always matches. A pattern that can fail,
  such as `Some a <-? …`, gives "non-exhaustive patterns".
- `x : xs` infers the element type before it checks a refinement, and rejects a
  linear value. Use `Cons x xs` for a list such as `List (InRange 0 255 Nat)` or
  `List Subscriber`.
- A local module named `text` hides standard library modules such as
  `text/scan`, though `text/show` still resolves. The shared string helpers are
  in src/strings.cinch.
- A parameter of type `[IO] a` can run at most once. Take `Unit -> [IO] a` to
  run it again, as `times` in src/live/harness.cinch does.
- Matching on a borrowed value gives references to its fields. Use `copyOut` to
  read a machine word through `Ref r a`, or a type made of them. A type that
  holds a `String` gives "no Copy evidence".

## Types and evidence

- A refined result does not always fit where the plain type is wanted, as in
  `Option { b: Bytes | … }` for `Option Bytes`. Bind the value with `<-?` and
  wrap it again.
- Binding a tuple with `<-?` loses its refinements for the termination checker.
  Use `case`, as `read-sections` in src/car.cinch does.
- Subtraction on `Nat` needs a fact that the result is not negative. An `if` or
  a guard supplies one. `ensure` does not, because it returns an ordinary
  `Option`.
- `deriving` covers `Eq`, `Show`, `ToJSON` and `FromJSON`. There is no `Ord` or
  `Hash`. A derived record encodes its fields in declaration order, with the
  same bytes as `json/print`. Decoding fails if a field is missing.
- An instance can live in any module of the package. Ours sit beside their
  types.
- `map`, `filter`, `any`, `traverse`, `maybe` and the folds take pure functions.
  With an effectful one the compiler reports "effect rows do not match". Write a
  short recursive function instead, as `check-stored` in src/blobs.cinch does.
- Only the defining module can read the fields of a type it exports without
  `(..)`. Export a function for each field that others need.
- `Bytes` is mutable. A type that depends on its contents has to copy them on
  the way in and out, as `Cid` and `Block` do.
- `length` returns `Int` and `length-nat` returns `Nat`.
- A constant without arguments is computed again at each use. The server parses
  the Lexicon catalogue once at startup and passes it along.
- A foreign import has to declare an effect, even for a pure calculation.

## Error messages that mislead

- "type mismatch: expected X, got Y" has the types the wrong way round. X is the
  type of the code, and Y is the type that its place needs.
- For a constructor missing from a `case`, the compiler suggests a final `_`
  row. Add the constructor by name, so that the compiler also reports the next
  one that someone adds to the type.
- For a constructor that its module keeps private, the compiler suggests
  exporting it. Call the function that checks a value and makes the type.
- For a bound that it cannot prove, the compiler suggests a test at that place.
  Check first that the number is the right one.

## Termination

`#[diverges]` does not spread to callers. Only loops that run until a peer or
the operator stops them need it. That is the accept loops, the subscription loop
and the socket readers. Lexicon references can recurse, so src/lexicon.cinch
passes a depth that decreases on every nested call.

The checker accepts recursion through `map` and `concat-map` when the list is
part of the argument, with a named function or a lambda. `to-json` in
src/model.cinch and `references` in src/blobs.cinch work this way. It rejects
recursion through `traverse` and over the result of `sort-by`, so `encode` in
src/cbor.cinch encodes map entries before it sorts them. It cannot see that the
remainder from `break` is shorter. Match on the list instead.

## Enum results in nested cases

A type whose constructors all lack fields is an unboxed tag at run time. When
one `case` chooses such a value and another matches on it, the pinned compiler
can read the tag as a pointer. This program passes `cinch check`, builds, and
exits with SIGSEGV on x86_64 Linux.

```cinch
data Answer
  | Yes
  | No

answer: Option Int -> Answer
answer found = case found of
  Some n -> if n == 1 then Yes else No
  None -> No

#[inline(never)]
code: Option Int -> Int
code found = case answer found of
  Yes -> 0
  No -> 3

main: Int
main = code (Some 1)
```

The compiler inlines `answer` into `code`. `case_of_case` in
seed/src/simplify.rs then moves the outer `case` into each branch of the inner
one and loses the fact that the value is a tag. A branch that gives a bare
constructor still works. A branch that gets its result from an `if` or a call
crashes. `Bool` is unaffected, and so is a type where any constructor has a
field. See [issue 2](https://github.com/benswift/podunk/issues/2).

To avoid the crash, put `#[inline(never)]` on the function that returns the
enum. The type checker cannot find the bug. Run `mise run test:integration`
after changing a function that returns an enum.

## Operands that can throw

The seed runs an operand that uses `Throw` before the operands to its left. In
this example `say 1` never runs, because `fail` throws first.

```cinch
sum: [IO, Throw String] Nat
sum = say 1 + fail
```

The same happens to function arguments and tuples. Operands that only use `IO`
run from left to right. Bind each effect with `<-` when another part of the
expression can throw. The server, the bot, `plc` and `pq` don't use `Throw`.

## ELF text relocations on Linux x86_64

The four executables set DT_TEXTREL. This small program reproduces it without
project modules or native objects.

```cinch
import data/list
import data/nat

main: [IO] Int
main = if length (map (\n -> n + 1) [1,2,3]) == 3 then 0 else 1
```

Save it as `.work/textrel.cinch`. Run
`mise exec -- cinch build .work/textrel.cinch -o .work/textrel` and
`readelf -d .work/textrel`. The program exits successfully and readelf reports
PIE and TEXTREL. seed/src/codegen.rs documents absolute addresses in ELF apply
stubs for indirect tail calls. Its shared-library path disables this
optimisation. The self-hosted compiler builds this program without the
relocations. Programs that use more of the library can still get them, from its
compiled code. Linking with `-no-pie` avoids them and gives the executable a
fixed address. See [issue 4](https://github.com/benswift/podunk/issues/4).

## Building

`mise run setup` builds the Rust seed at the pinned revision with Cargo. The
self-hosted compiler can't build podunk yet, for the reasons in
[decision 001](docs/decisions/001-toolchain.md). The build times in the author's
blog posts are for that compiler.

mise installs Clang 21. Clang 18 rejects the LLVM return attribute
`range(i64 -1, 2)` in base.ll. The compiler keeps its cache outside the project.
The first `cinch check` on a cold cache compiles the base library.

The seed links a precompiled standard library. When it makes a program its own
copy of a library function that builds a closure, that copy can name a function
which the precompiled object doesn't export. Clang then reports
`use of undefined value '@category/foldable.any.lam0@OO.app'`. An unrelated
import can bring this on or make it go away. With `CINCH_BASE_ARTIFACT=0` the
seed compiles the library into the program, which takes as long.
tools/build-native.sh does that for the live tests.

Build at the default optimisation level. With `--opt-level 1` or higher, the
seed can free a value twice. If a function calls only the precompiled library,
the seed tells LLVM that it has no side effects, and LLVM then merges two calls
that should each return a value of their own. A program that looks up two
characters in the `alphabet` of src/base58.cinch gets a wrong answer this way.
`CINCH_BASE_ARTIFACT=0` avoids it at any level. With that setting,
`--opt-level 3` and `--no-specialise-arguments`, a write to a small account
takes 2.8 ms instead of 4.1 to 4.7, and the server builds in 122 seconds instead
of 71. But it also lets a program crash when it updates a record that was made
of constants alone. Try these settings again once the pin has fixes for these
bugs.

Every build has `--no-specialise-arguments`. Without it the seed can read a
closure with the wrong layout. At the default level that happens when a record
holds the function, as each statement in src/sql does.
[Pull request 400](https://github.com/iand675/cinch/pull/400) fixes it.

With `CINCH_RC_DEBUG=1` in its environment, a program overwrites the memory that
it frees, and keeps it. A later use of that memory ends the program with status
71 or a crash, or gives a wrong result. The live tests set this for every
program they start, except when they measure memory.

Setup builds the seed in release mode, because a debug seed is several times
slower. These are times in seconds on the development host with a warm base
library. The six checks and builds ran at the same time.

| Program | Check | Clean build | Build after editing its entry file |
| ------- | ----: | ----------: | ---------------------------------: |
| server  |    39 |          66 |                                 12 |
| live    |    34 |          62 |                                 13 |
| offline |    28 |          51 |                                  7 |

A program reserves 1 GiB for its stack. On a Linux machine with less memory and
swap than that, it ends with `cinch: exhausted: threads` before its first line. Set
`CINCH_STACK_SIZE` there, as deploy/podunk.service does. See
[issue 13](https://github.com/benswift/podunk/issues/13).

`cinch check` finds type errors only, so build before trusting a change. For the
formatter, see [the development guide](docs/development.md#format-the-source).

## Testing

`effect/test` runs a list of named cases in one process and reports the first
failed check of each. A case is a pure function, so src/live runs its scenario
first and reports the result as a case. Its checks throw with `effect/throw`,
and `try-result` catches the message after the servers have stopped. A crash
ends the whole run.

`effect/test/property` generates and shrinks inputs for pure properties. For an
effectful one, `trials` in src/offline/properties.cinch draws values with
`gen-run-live`, without shrinking. A property that fails prints a list of
choices, and `gen-run-replay` makes the input again from that list and the
property's generator.

`#[compile_fail(type)]` marks a declaration that must not type check. For each
one the compiler checks the whole program again, which adds six to ten seconds
to a check of src/offline.cinch, so podunk has none. src/offline/exports.cinch
reads the export lists and fails if a checked type's constructor is exported.
Add a new checked type to its list.

`process/spawn` has no read timeout, so the mise tasks set one.

## Standard library

The [source tree](https://github.com/iand675/cinch/tree/main/packages/stdlib) is
the reference. It has two HTTP stacks. The server uses `effect/http/server` for
ordinary requests and `effect/net` sockets for subscriptions. `mise run probes`
exercises the library separately from the server. It needs SQLite development
headers and a static archive. Set SQLITE_INCLUDE and SQLITE_ARCHIVE for a local
unpacked development package.

### HTTP and sockets

- The default configuration keeps a connection open and serves one at a time.
  Node opens a second socket while the first is idle and then waits for ever.
  Limit each connection to one request.
- `serve-tls-listener-n` in `effect/http/server` sets no socket timeouts, so one
  silent client blocks it. src/server.cinch accepts sockets itself, sets both
  timeouts and calls `serve-tls-with`.
- The second argument of `net/read-timeout` is the most bytes to read. The time
  limit comes from `net/set-read-timeout`, and without it the read can wait for
  ever. The limit restarts for each read. Use `net/read-deadline` to bound a
  whole message.
- `net/write` and `net/write-deadline` send the whole buffer or fail. A failure
  does not say how much went out, so close the socket after one.
- `text/http` removes Host from the header map while parsing. Use `req-host`.
  `req-header-values request "Host"` is always empty for a parsed request.
- `net/http/web-socket/frame` supplies the handshake, opcodes and close codes
  that src/wire.cinch uses. Its frame parser works on raw addresses.
- The TLS listener accepts a curve list. With `[CurveX25519MlKem768]` alone it
  negotiated TLS 1.3 with OpenSSL and rejected a client that offered only
  X25519.

### Data

- `data/map` is an unbalanced tree, so sorted keys turn it into a list.
  `data/hash-map` balances on the digest. src/blockset.cinch uses it to find
  blocks by CID.
- `parse-json` rejects duplicate keys and trailing text, and keeps
  9007199254740993 as an integer. `json/canonical` prints both 1.0 and 1e0 as
  1e0. `text/json` holds a fraction as F64.
- `parse-uint` in base 10 accepts digits only. It rejects signs, underscores,
  spaces and empty text, and allows leading zeros.
- `string-contains` and the other searches in `text/scan` take the needle first.
  The searches in `data/bytes/view` take it second. The compiler cannot catch a
  swap.
- The decoders in `text/base64/encoding` skip newlines and ignore unused bits.
  JWT parts need one exact spelling, so src/strings.cinch encodes the result
  again and compares. `decode` in `text/base64` rejects newlines.
- `text/time/iso` caps fractions at nine digits and accepts extra offset forms.
  src/formats.cinch checks the zone and the fraction itself.
- `text/uri` parses relative references too, so check for a scheme.
- `text/html-template` finds its errors at run time. The consent page uses
  `html/escape` on each value instead.
- `text/json` cannot run at compile time. The evaluator stops at
  `bytesLoadU128`, so a `meta rule` cannot check the bundled Lexicons with
  src/lexicon.cinch. The server parses them at startup instead.
- `string/length` counts Unicode scalars, and `string/byte-length` bytes.
  Lexicon `maxGraphemes` needs grapheme boundaries, which native/graphemes.c
  takes from ICU. The results depend on the installed ICU version.

### Cryptography

- `sha256-bytes` uses the Cinch runtime's own implementation. It agrees with
  OpenSSL at the padding boundaries. We have no audit of it.
- ML-DSA functions take the message before the context. `mldsa-sign-with` also
  takes 32 random bytes. OpenSSL 3.5 verified Cinch signatures and Cinch
  verified OpenSSL's, both with a context string.
- src/signer.cinch wraps an OpenSSL key in a linear `Lease` and releases it
  after signing. The checker rejects a missing release. Whether the address is
  still valid depends on the C adapter.

## Calling C

A `Bytes` buffer is passed by address, so it has to outlive the call. Wrap the
call in `with-alive` from `foreign/managed`.

`net/accept` has no time limit. While a subscriber is connected, native/accept.c
calls the pinned runtime's `cinch_net_tcp_accept` on a pthread, so that the
server can stop waiting for it. Check that symbol and the positive handle
convention when moving the pin.

## Concurrency

The server runs on one thread. probes/workers.cinch uses two scoped workers with
a common listener, and probes/stall.cinch shows that they accept in parallel.
These rules matter for moving the server to that design.

- The entry point needs `forall r. [Async r, Cancel r, IO]`. With only `[IO]` it
  reports an effect row mismatch at the scope.
- Passing an opaque callback to both workers needs a `Concurrent` effect row.
- A callback cannot capture a `PublicKey`, which holds mutable `Bytes`. Pass the
  multikey string and parse it inside the callback.
- The compiler rejects running the whole HTTP handler inside `spawn`. A
  cancellation checkpoint at the top of the loop does not cover nested calls to
  `#[diverges]` functions that never poll.
- A loop over `net/accept` and `sender-send-or-cancel` needs
  `_ <- poll-cancel ()`, because the checker does not count the send as a
  checkpoint. A bare `poll-cancel` compiles and does nothing. With that call the
  loop passes in a small TLS program. It still fails in the full server, where
  the diagnostic names `cbor.encode`. The loop does not call that function, and
  the cause is unknown.
