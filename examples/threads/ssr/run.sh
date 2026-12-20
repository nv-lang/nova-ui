#!/usr/bin/env bash
# Build the thread list on the real Oracle toolchain and compare the stdout
# with fragment.html. The repository is not changed: the package is copied to
# a new directory. `nova` and the Nova environment come from PATH: source
# setup-env.sh of the Oracle SDK in this shell first.
set -euo pipefail
cd "$(dirname "$0")/../../.."
nova=nova
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/threads/ssr/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/threads/ssr/{nova.toml,nova.lock.toml} "$stage/examples/threads/ssr/"
cp examples/threads/ssr/*.nv "$stage/examples/threads/ssr/src/"
(
    cd "$stage"
    git init -q .
    cd examples/threads/ssr
    "$nova" check src
    "$nova" test src
    "$nova" build --toolchain clang src/threads.nv -o threads
    ./threads > stdout.html
)
cmp examples/threads/ssr/fragment.html "$stage/examples/threads/ssr/stdout.html"
echo "OK fragment matches: $stage/examples/threads/ssr/stdout.html"
