#!/bin/sh
set -eu
checkout() {
    if [ ! -d "$1/.git" ]; then
        git init -q "$1"
    fi
    if [ "$(git -C "$1" rev-parse --verify HEAD 2>/dev/null || true)" != "$3" ]; then
        if git -C "$1" rev-parse --verify HEAD >/dev/null 2>&1; then
            if git -C "$1" symbolic-ref -q HEAD >/dev/null || [ -n "$(git -C "$1" status --porcelain)" ]; then
                echo "Expected a clean detached checkout in $1" >&2
                exit 1
            fi
        fi
        git -C "$1" fetch --depth=1 "https://github.com/$2.git" "$3"
        git -C "$1" checkout -q --detach FETCH_HEAD
    fi
    test "$(git -C "$1" rev-parse HEAD)" = "$3"
}
checkout .work/cinch iand675/cinch "$(cat tools/cinch-revision)"
checkout .work/atproto bluesky-social/atproto c359beb45a1565b88ccae524c5ba6215e45d2bff
cargo build --locked --manifest-path .work/cinch/seed/Cargo.toml --bin cinch
npm ci --prefix tools/reference --ignore-scripts --no-audit --no-fund
