`cinch check` accepts this program at [e5cec225](https://github.com/iand675/cinch/commit/e5cec2255531d9e3b21e5fb053213d3e2272aa79), but `cinch build` exits 1.

```cinch
import data/bytes
import text/sha512

main: Int
main = if bytes-len (sha512-sum (bytes-from-list [])) == 64 then 0 else 1
```

```text
cinch: text/sha512.blocks-loop: text/sha512.sha512-rounds.sp16 takes words, and is passed an `I128`/`U128` value (design/wide-scalars.md, phase 1)
```

`sha384-sum` fails the same way. The failure reduces to two mutually recursive functions, one of which takes a `U128`.

```cinch
import data/bytes
import data/machine
import data/wide

outer: Bytes -> I64 -> I64
outer input n =
  if n <= 0 then bytes-len-i64 input else inner input n 1

#[diverges]
inner: Bytes -> I64 -> U128 -> I64
inner input n x =
  if bytes-len-i64 input == 0 then outer input (wrapping-sub-i64 n 1)
  else inner input n (wrapping-add-u128 x x)

#[diverges]
main: Int
main = if outer (bytes-from-list []) 3 == 0 then 0 else 1
```

Both programs build and exit 0 at [afc1a8f9](https://github.com/iand675/cinch/commit/afc1a8f94197e7930b1c14a82b44cc1e15d95964). [271be41f](https://github.com/iand675/cinch/commit/271be41f76c5366551694082045e2e1b581797b8) broke them by setting [`lend_prims = true`](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/seed/src/rc.rs#L576).

`outer` now borrows its `Bytes`, so it gets a word-typed worker. [This loop](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/seed/src/codegen.rs#L3234-L3241) then gives one to every member of the recursive group, including `inner`, whose `U128` can't cross it. When I made the loop skip groups with a member in `wide_units`, both programs built and ran, and SHA-384 and SHA-512 digests of three messages matched Python's `hashlib`. Restoring `boundary.closed` also makes both build. I haven't run your test suite with either change.

Linux x86-64, Rust seed. I haven't tried Stage 3.

_I used AI for the investigation and write-up._
