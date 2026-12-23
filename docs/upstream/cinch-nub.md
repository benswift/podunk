`nub` in `data/list` only removes repeats of the first element. This program should exit 0, but exits 1.

```cinch
import data/list

main: Int
main = if nub [1, 2, 2] == [1, 2] then 0 else 1
```

[`nub-skip`](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/packages/stdlib/data/list.cinch#L617-L625) drops the elements equal to its first argument and copies the others, so the others are never compared with each other. [`list_intersperse_intercalate_and_nub`](https://github.com/iand675/cinch/blob/e5cec2255531d9e3b21e5fb053213d3e2272aa79/seed/tests/cinch/lib_list/list_intersperse_intercalate_and_nub.cinch#L35-L36) covers this case. When I ran that program with its helpers it exited 64, which means that check 7 failed.

Both programs exit 0 with the version below. Its recursion is still structural. I haven't run your test suite with it.

```cinch
nub: forall a. (eq: Eq a) => List a -> List a
nub xs = nub-unseen Nil xs

-- Private: the elements that are not in `seen`, without repeats.
nub-unseen: forall a. (eq: Eq a) => List a -> List a -> List a
nub-unseen seen xs = case xs of
  Nil -> Nil
  Cons y ys ->
    if elem y seen then nub-unseen seen ys
    else Cons y (nub-unseen (Cons y seen) ys)
```

Linux x86-64, Rust seed [e5cec225](https://github.com/iand675/cinch/commit/e5cec2255531d9e3b21e5fb053213d3e2272aa79). I haven't tried Stage 3.

_I used AI for the investigation and write-up._
