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
# Cinch runs `clang`, and conda-forge's package only has `clang-21`.
mkdir -p .work/bin
ln -sfn "$(mise where conda:clang-21)/bin/clang-21" .work/bin/clang
checkout .work/indigo bluesky-social/indigo 1d18feb3822471dc3d2185a29e79d88bc8d4ae92
checkout .work/cinch-sqlite benswift/cinch-sqlite "$(cat tools/cinch-sqlite-revision)"
checkout .work/atproto bluesky-social/atproto c359beb45a1565b88ccae524c5ba6215e45d2bff
(cd .work/indigo && go build -mod=readonly -o ../indigo-history ../../tools/indigo/history.go)
seed=.work/cinch/seed
stamp=$seed/target/release/podunk-stamp
archive=$seed/runtime/target/release/libcinchruntime.a
wanted="$(cat tools/cinch-revision) $(rustc --version)"
# A machine can keep one compiler of each revision for all its projects.
shared=$HOME/.cache/cinch-toolchains/$(cut -c1-12 tools/cinch-revision)
if [ -e "$shared/build/ready" ]; then
    # `ln` would put the link inside a folder that's there.
    [ -L .work/cinch ] || rm -rf .work/cinch
    ln -sfn "$shared" .work/cinch
    # Stage 3's links need lld, and this Clang uses it.
    lld=${shared%/*}/llvm/lto/clang
    [ ! -x "$lld" ] || ln -sfn "$lld" .work/bin/clang
else
    # Never build through the link, in the folder that others use.
    [ ! -L .work/cinch ] || rm .work/cinch
    checkout .work/cinch iand675/cinch "$(cat tools/cinch-revision)"
    if [ "$(cat "$stamp" 2>/dev/null || true)" = "$wanted" ]; then
        # The compiler rebuilds its runtime when a source file is newer, and a
        # restored cache is older than a fresh checkout.
        if [ -f "$archive" ]; then
            touch "$archive"
        fi
    else
        # The seed's own Cargo configuration allows one job.
        cargo build --release --locked -j "$(getconf _NPROCESSORS_ONLN)" --manifest-path "$seed/Cargo.toml" --bin cinch
        printf '%s\n' "$wanted" >"$stamp"
    fi
fi
# The library's tool, which tools/sql.sh runs
checker=$PWD/.work/check-sql
built="$(cat tools/cinch-sqlite-revision) $wanted"
if [ "$(cat "$checker-stamp" 2>/dev/null || true)" != "$built" ]; then
    SQLITE=$(sh tools/sqlite.sh) sh .work/cinch-sqlite/tools/module.sh build checker/main.cinch "$checker"
    printf '%s\n' "$built" >"$checker-stamp"
fi
npm ci --prefix tools/reference --ignore-scripts --no-audit --no-fund
