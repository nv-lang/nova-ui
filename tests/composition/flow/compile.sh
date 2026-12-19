#!/bin/sh
# Compile the pair of tests/composition/flow with the Alula CLI into <out>/:
#   <out>/commit.alula.json, <out>/approver.alula.json, <out>/registry.md,
#   <out>/journal.md and the tests of the folder.
# The host data goes first: the check of a compiled tree reads the journal codes
# from the journal beside the file or from --journal. A second run on the same
# <out> overwrites with --force. The last step runs the tests of the compiled
# folder: the JSON trees, not the sources, are what runs. Nothing is written
# into the repository.
#   sh tests/composition/flow/compile.sh <path to alula> <out folder>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ "$#" -eq 2 ] || { echo "usage: $0 <alula> <out folder>" >&2; exit 2; }
alula=$1
out=$2
mkdir -p "$out"
out=$(cd "$out" && pwd)
"$alula" version
for f in registry.md journal.md; do
    cp "$here/$f" "$out/$f"
done
cp "$here"/*.alula.test.json "$out"/
for m in commit approver; do
    "$alula" compile "$here/$m.alula.md" -o "$out/$m.alula.json" --force
    [ -s "$out/$m.alula.json" ] || { echo "no $out/$m.alula.json" >&2; exit 1; }
    "$alula" check "$out/$m.alula.json" --registry "$out/registry.md" --journal "$out/journal.md"
done
"$alula" test "$out" --registry "$out/registry.md" --journal "$out/journal.md"
echo "compiled and tested: $out"
