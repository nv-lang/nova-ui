#!/usr/bin/env bash
# Build the composer fragment on the real Oracle toolchain and compare the stdout
# with fragment.html. The repository is not changed: the package is copied to
# a new directory. `nova` and the Nova environment come from PATH: source
# setup-env.sh of the Oracle SDK in this shell first.
# The tests run first, before main is copied in: `nova test` runs the program
# instead of the tests while the package has a `main` (Oracle 0.1.19). The
# log of the verbose run is checked against the declared blocks and their
# expected number (4).
set -euo pipefail
root=$PWD
cd "$(dirname "$0")/../.."
nova=nova
check="$root/examples/check-nova-tests.sh"
stage=${1:?use a new absolute scratch directory}
[[ "$stage" = /* && ! -e "$stage" ]] || { echo 'Use a new absolute path' >&2; exit 1; }
mkdir -p "$stage/examples/textarea/src" "$stage/src"
cp nova.toml "$stage/"
cp src/ui.nv "$stage/src/"
cp examples/textarea/{nova.toml,nova.lock.toml} "$stage/examples/textarea/"
cp examples/textarea/src/*.nv "$stage/examples/textarea/src/"
rm "$stage/examples/textarea/src/textarea_main.nv"
(
    cd "$stage"
    git init -q .
    cd examples/textarea
    NO_COLOR=1 "$nova" test -v src > test.log 2>&1 || { cat test.log; exit 1; }
)
bash "$check" examples/textarea/src/textarea_test.nv 4 "$stage/examples/textarea/test.log"
cp examples/textarea/src/textarea_main.nv "$stage/examples/textarea/src/"
(
    cd "$stage/examples/textarea"
    "$nova" check src
    "$nova" build --toolchain clang src/textarea.nv -o textarea
    ./textarea > stdout.html
)
cmp examples/textarea/fragment.html "$stage/examples/textarea/stdout.html"
echo "OK fragment matches: $stage/examples/textarea/stdout.html"
