#!/usr/bin/env bash
# Build the folder picker fragment on the real Oracle toolchain and compare
# the stdout with fragment.html. The repository is not changed: the package is
# copied to a new directory. `nova` and the Nova environment come from PATH:
# source setup-env.sh of the Oracle SDK in this shell first.
#
# The tests run first, before main is copied in: `nova test` runs the program
# instead of the tests while the package has a `main` (Oracle 0.1.19).
set -euo pipefail
cd "$(dirname "$0")/../.."
nova=nova
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/field/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/field/{nova.toml,nova.lock.toml} "$stage/examples/field/"
cp examples/field/src/*.nv "$stage/examples/field/src/"
rm "$stage/examples/field/src/field_main.nv"
(
    cd "$stage"
    git init -q .
    cd examples/field
    "$nova" test src
)
cp examples/field/src/field_main.nv "$stage/examples/field/src/"
(
    cd "$stage/examples/field"
    "$nova" check src
    "$nova" build --toolchain clang src/field.nv -o field
    ./field > stdout.html
)
cmp examples/field/fragment.html "$stage/examples/field/stdout.html"
echo "OK fragment matches: $stage/examples/field/stdout.html"
