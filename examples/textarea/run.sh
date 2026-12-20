#!/usr/bin/env bash
# Build the composer fragment on the real Oracle toolchain and compare the stdout
# with fragment.html. The repository is not changed: the package is copied to
# a new directory. `nova` and the Nova environment come from PATH: source
# setup-env.sh of the Oracle SDK in this shell first.
set -euo pipefail
cd "$(dirname "$0")/../.."
nova=nova
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/textarea/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/textarea/{nova.toml,nova.lock.toml} "$stage/examples/textarea/"
cp examples/textarea/src/*.nv "$stage/examples/textarea/src/"
(
    cd "$stage"
    git init -q .
    cd examples/textarea
    "$nova" check src
    "$nova" test src
    "$nova" build --toolchain clang src/textarea.nv -o textarea
    ./textarea > stdout.html
)
cmp examples/textarea/fragment.html "$stage/examples/textarea/stdout.html"
echo "OK fragment matches: $stage/examples/textarea/stdout.html"
