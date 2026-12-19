#!/usr/bin/env bash
# The lifecycle tests of the pair caller + callee (Alula 0.34.1) on the reference CLI.
#
#   ALULA_SRC=<checkout of alula v0.34.1> ALULA_CLI=<alula 0.34.1> tests/composition/lifecycle/run.sh
#
# From a clean checkout: the script takes caller, callee, their library and the tables of the host from
# $ALULA_SRC/examples (a path to that folder itself is accepted too) into a temporary folder (the repository holds no copy of them), runs the 18 reference tests
# `nested-call-*` of ALULA_SRC/tests, the 16 tests of this folder (15 of the norm and 1 characteristic of 0.34.1), and then two mutations of the taken callee:
# every mutation must make at least one lifecycle test differ.
set -euo pipefail
: "${ALULA_SRC:?the folder examples of alula v0.34.1}"
: "${ALULA_CLI:?the alula executable of version 0.34.1}"
[ -f "$ALULA_SRC/callee.alula.md" ] || ALULA_SRC="$ALULA_SRC/examples"
[ -f "$ALULA_SRC/callee.alula.md" ] || { echo "no callee.alula.md in $ALULA_SRC" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# a machine is looked for in the folder of its tests: two folders, each with its own copy of the pair
for root in reference lifecycle; do
  mkdir -p "$work/$root/libs"
  for f in caller.alula.md caller.alula.json callee.alula.md callee.alula.json registry.md journal.md; do
    cp "$ALULA_SRC/$f" "$work/$root/$f"
  done
  cp "$ALULA_SRC/libs/pause.alula.md" "$work/$root/libs/pause.alula.md"
done
cp "$here"/lifecycle-*.alula.test.json "$work/lifecycle/"
if ls "$ALULA_SRC"/tests/nested-call-*.alula.test.json >/dev/null 2>&1; then
  cp "$ALULA_SRC"/tests/nested-call-*.alula.test.json "$work/reference/"
else
  echo "no reference tests nested-call-* in $ALULA_SRC/tests" >&2; exit 2
fi
echo "version: $("$ALULA_CLI" version)"
expect_all() { # <folder> <how many>: every test passes
  local out; out=$("$ALULA_CLI" test "$1" -v) || { echo "$out" | cut -c1-600; return 1; }
  echo "$out" | tail -1 | grep -qx "$2 of $2 tests passed" || { echo "$out" | cut -c1-600; return 1; }
  echo "$out" | tail -1
}
expect_fail() { # <folder> <how many> <mutation>: at least one field differs, not a file that is not read
  local out; out=$("$ALULA_CLI" test "$1" -v) && { echo "the mutation $3 is NOT felt"; return 1; }
  local felt; felt=$(echo "$out" | grep -c 'expected .* got ')
  echo "  $3: fields that differ: $felt"
  echo "$out" | sed -n '/^  - /{s/expected .* got /=> /;p}' | sed -n "1,${4:-4}p"
  [ "$felt" -gt 0 ] || { echo "$out" | sed -n '1,12p'; return 1; }
  ! echo "$out" | grep -q 'is not in the schema\|cannot read\|no machine'
}
echo "== reference nested-call-* (caller + callee of $ALULA_SRC)"
expect_all "$work/reference" 18
echo "== lifecycle"
expect_all "$work/lifecycle" 16
echo "== mutations of the taken callee (the sources are not touched)"
# M1: the silence term of the agent of the child is 6000 ms: the boundary 4999/5000 moves
rm "$work/lifecycle/callee.alula.json"
sed -i 's/| ASK_TERM | число>=0 | 5000 |/| ASK_TERM | число>=0 | 6000 |/' "$work/lifecycle/callee.alula.md"
grep -q '| ASK_TERM | число>=0 | 6000 |' "$work/lifecycle/callee.alula.md"
expect_fail "$work/lifecycle" 16 M1-ASK_TERM-6000
cp "$ALULA_SRC/callee.alula.md" "$work/lifecycle/callee.alula.md"
# M2: the child answers with the count of the request plus one
sed -i 's/score: count })/score: count + 1 })/' "$work/lifecycle/callee.alula.md"
grep -q 'score: count + 1 })' "$work/lifecycle/callee.alula.md"
expect_fail "$work/lifecycle" 16 M2-score-plus-one 2
echo "lifecycle: all checks done"
