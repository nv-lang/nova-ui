#!/usr/bin/env bash
# Build the thread list on the real Oracle toolchain and compare the stdout
# with fragment.html. The repository is not changed: the package is copied to
# a new directory. `nova` and the Nova environment come from PATH: source
# setup-env.sh of the Oracle SDK in this shell first.
#
# The tests run first, before main is copied in: `nova test` runs the program
# instead of the tests while the package has a `main` (Oracle 0.1.19). The
# log of the verbose run is checked against the declared blocks and their
# expected number (3).
set -euo pipefail
root=$PWD
cd "$(dirname "$0")/../../.."
nova=nova
check="$root/examples/check-nova-tests.sh"
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/threads/ssr/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/threads/ssr/{nova.toml,nova.lock.toml} "$stage/examples/threads/ssr/"
cp examples/threads/ssr/*.nv "$stage/examples/threads/ssr/src/"
rm "$stage/examples/threads/ssr/src/threads_main.nv"
(
    cd "$stage"
    git init -q .
    cd examples/threads/ssr
    NO_COLOR=1 "$nova" test -v src > test.log 2>&1 || { cat test.log; exit 1; }
)
bash "$check" examples/threads/ssr/threads_test.nv 3 "$stage/examples/threads/ssr/test.log"
cp examples/threads/ssr/threads_main.nv "$stage/examples/threads/ssr/src/"
(
    cd "$stage/examples/threads/ssr"
    "$nova" check src
    "$nova" build --toolchain clang src/threads.nv -o threads
    ./threads > stdout.html
)
cmp examples/threads/ssr/fragment.html "$stage/examples/threads/ssr/stdout.html"
echo "OK fragment matches: $stage/examples/threads/ssr/stdout.html"
