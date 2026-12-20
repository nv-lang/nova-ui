#!/usr/bin/env bash
# Build the daemon list on the real Oracle toolchain and compare the stdout
# with fragment.html. The repository is not changed: the package is copied to
# a new directory. `nova` and the Nova environment come from PATH: source
# setup-env.sh of the Oracle SDK in this shell first.
#
# The tests run first, before main is copied in: `nova test` runs the program
# instead of the tests while the package has a `main` (Oracle 0.1.19). The
# log of the verbose run is checked against the declared blocks and their
# expected number (5).
set -euo pipefail
root=$PWD
cd "$(dirname "$0")/../../.."
nova=nova
check="$root/examples/check-nova-tests.sh"
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/daemons/ssr/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/daemons/ssr/{nova.toml,nova.lock.toml} "$stage/examples/daemons/ssr/"
cp examples/daemons/ssr/*.nv "$stage/examples/daemons/ssr/src/"
rm "$stage/examples/daemons/ssr/src/daemons_main.nv"
(
    cd "$stage"
    git init -q .
    cd examples/daemons/ssr
    NO_COLOR=1 "$nova" test -v src > test.log 2>&1 || { cat test.log; exit 1; }
)
bash "$check" examples/daemons/ssr/daemons_test.nv 5 "$stage/examples/daemons/ssr/test.log"
cp examples/daemons/ssr/daemons_main.nv "$stage/examples/daemons/ssr/src/"
(
    cd "$stage/examples/daemons/ssr"
    "$nova" check src
    "$nova" build --toolchain clang src/daemons.nv -o daemons
    ./daemons > stdout.html
)
cmp examples/daemons/ssr/fragment.html "$stage/examples/daemons/ssr/stdout.html"
echo "OK fragment matches: $stage/examples/daemons/ssr/stdout.html"
