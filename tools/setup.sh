#!/bin/sh
set -eu
checkout() {
    if [ ! -d "$1/.git" ]; then
        git init -q "$1"
        git -C "$1" fetch --depth=1 "https://github.com/$2.git" "$3"
        git -C "$1" checkout -q --detach FETCH_HEAD
    fi
    test "$(git -C "$1" rev-parse HEAD)" = "$3"
}
checkout .work/cinch iand675/cinch 44e0b091473d7a3303a4c1af2d6a868d49d09a18
checkout .work/atproto bluesky-social/atproto c359beb45a1565b88ccae524c5ba6215e45d2bff
cargo build --locked --manifest-path .work/cinch/seed/Cargo.toml --bin cinch
npm ci --prefix tools/reference --ignore-scripts --no-audit --no-fund
