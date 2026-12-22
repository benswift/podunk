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
checkout .work/indigo bluesky-social/indigo 1d18feb3822471dc3d2185a29e79d88bc8d4ae92
if [ "${1:-}" = relay ]; then
    exit 0
fi
checkout .work/cinch iand675/cinch "$(cat tools/cinch-revision)"
checkout .work/atproto bluesky-social/atproto c359beb45a1565b88ccae524c5ba6215e45d2bff
(cd .work/indigo && go build -mod=readonly -o ../indigo-history ../../tools/indigo/history.go)
cargo build --locked --manifest-path .work/cinch/seed/Cargo.toml --bin cinch
npm ci --prefix tools/reference --ignore-scripts --no-audit --no-fund
