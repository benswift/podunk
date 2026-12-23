This program exits 139 (SIGSEGV) with the Rust seed. It should exit 0.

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

It also crashes if the `Some` arm calls a `#[noinline]` function that returns `Answer`. It works if `answer` is `#[noinline]`, if `Answer` is replaced with `Bool`, or if `Answer` has a constructor with a field.

`Answer` is an unboxed tag, but the generated code reads an object header through it. After inlining, [`case_of_case`](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/seed/src/simplify.rs#L4940-L4944) moves the outer `case` into each arm and [drops the class](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/seed/src/simplify.rs#L4807) of the `let` that held the value. [`scrut_class`](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/seed/src/rc.rs#L2155-L2165) can't classify the `if` that is left, so it assumes `Obj` from the constructor patterns.

When I bound the moved scrutinee in a `let` with its original class, this program and six variants that also crashed all exited 0. I haven't run your test suite with that change.

Linux x86-64, Rust seed [e5cec225](https://github.com/iand675/cinch/commit/e5cec2255531d9e3b21e5fb053213d3e2272aa79) and [afc1a8f9](https://github.com/iand675/cinch/commit/afc1a8f94197e7930b1c14a82b44cc1e15d95964). The [Stage 3 nightly for e5cec225](https://github.com/iand675/cinch/releases/tag/nightly-20261222-e5cec2255531-51054249989) exits 0 on a version of the program that defines its own type in place of `Option`.

_I used AI for the investigation and write-up._
