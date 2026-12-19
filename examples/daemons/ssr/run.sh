#!/usr/bin/env bash
# Build the daemon list on the real Oracle toolchain and compare the stdout
# with fragment.html. The repository is not changed: the package is copied to
# a new directory. `nova` and the Nova environment come from PATH: source
# setup-env.sh of the Oracle SDK in this shell first.
set -euo pipefail
cd "$(dirname "$0")/../../.."
nova=nova
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/daemons/ssr/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/daemons/ssr/{nova.toml,nova.lock.toml} "$stage/examples/daemons/ssr/"
cp examples/daemons/ssr/*.nv "$stage/examples/daemons/ssr/src/"
(
    cd "$stage"
    git init -q .
    cd examples/daemons/ssr
    "$nova" check src
    "$nova" test src
    "$nova" build --toolchain clang src/daemons.nv -o daemons
    ./daemons > stdout.html
)
cmp examples/daemons/ssr/fragment.html "$stage/examples/daemons/ssr/stdout.html"
echo "OK fragment matches: $stage/examples/daemons/ssr/stdout.html"
