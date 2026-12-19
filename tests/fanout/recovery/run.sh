#!/usr/bin/env bash
# The shell runner of the fixtures of recovery: copies the reference machines fan + callee from
# $ALULA_SRC/examples into a private mktemp folder, puts the fixtures beside them and runs
# `alula test` there. The sources are not kept in git: they are taken from the checkout.
#
#   tests/fanout/recovery/run.sh              # the fixtures on the reference
#   tests/fanout/recovery/run.sh --mutate     # the reference first (it must be green), then the
#                                             # fixed mutation of the scratch copy of fan; the run
#                                             # must differ on a concrete field
#
# Environment (both required):
#   ALULA_CLI   the program `alula`
#   ALULA_SRC   the checkout of the package alula (examples/ with fan, callee, libs, registry, journal)
#   TMPDIR      the folder of the private mktemp folder (default: ~/.bb-scratch)
#   KEEP=1      keep the scratch folders (their paths are printed) instead of removing them
#   TIMEOUT     seconds per run (default: 120)
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)

for name in ALULA_CLI ALULA_SRC; do
  [[ -n "${!name:-}" ]] || { echo "run.sh: $name is not set" >&2; exit 2; }
done
src=$ALULA_SRC/examples
for f in "$ALULA_CLI" "$src/fan.alula.md" "$src/callee.alula.md" "$src/registry.md" "$src/journal.md"; do
  [[ -e "$f" ]] || { echo "run.sh: not found: $f" >&2; exit 2; }
done
[[ -d "$src/libs" ]] || { echo "run.sh: not found: $src/libs" >&2; exit 2; }
[[ -x "$ALULA_CLI" ]] || { echo "run.sh: not executable: $ALULA_CLI" >&2; exit 2; }
mode=reference
[[ "${1:-}" == "--mutate" ]] && mode=mutation

TMPDIR=${TMPDIR:-$HOME/.bb-scratch}
mkdir -p "$TMPDIR"
export TMPDIR
work=()
cleanup() { if [[ "${KEEP:-0}" != 1 ]]; then rm -rf "${work[@]}"; fi; }
trap cleanup EXIT

# The fixed mutation: the JOIN of the fan ends it after one result instead of all; the machine
# still compiles, so a difference can only come from the run of the fixtures.
mutate() {
  local from='длина(answered) + длина(lost) >= длина(order)' to='длина(answered) + длина(lost) >= 1'
  local dir=$1
  [[ $(grep -cF "$from" "$dir/fan.alula.md") -eq 1 ]] || { echo "run.sh: the mutation does not apply to fan of $ALULA_SRC" >&2; exit 2; }
  python3 -I - "$dir/fan.alula.md" "$from" "$to" <<'EOF'
import sys
path, old, new = sys.argv[1:4]
text = open(path, encoding="utf-8").read()
open(path, "w", encoding="utf-8", newline="\n").write(text.replace(old, new))
EOF
}

# Makes a scratch folder with the reference machines and the fixtures; prints its path
# (the folder is a child of TMPDIR; the caller adds it to the list of the removal).
make_dir() {
  local dir
  dir=$(mktemp -d "$TMPDIR/alula-fanout.XXXXXX")
  cp "$src/fan.alula.md" "$src/callee.alula.md" "$src/registry.md" "$src/journal.md" "$dir/"
  cp -r "$src/libs" "$dir/libs"
  cp "$here"/*.alula.test.json "$dir/"
  echo "$dir"
}

# Runs the fixtures in the folder; the output goes to the file $2; exit code 3 = a start failure or a timeout.
run_dir() {
  # Called with `set +e`: the code of the run is the code of the function.
  local dir=$1 out=$2 rc
  timeout "${TIMEOUT:-120}" "$ALULA_CLI" test "$dir" --lib "$dir/libs" >"$out" 2>&1
  rc=$?
  if [[ $rc -eq 124 || $rc -eq 127 ]]; then return 3; fi
  grep -qE '^  no machine |^[^ ].*:[0-9]+:[0-9]+: |^[^ ]*: test: ' "$out" && return 3
  return $rc
}

echo "alula: $("$ALULA_CLI" version)"
base=$(make_dir); work+=("$base")
base_out=$(mktemp "$TMPDIR/alula-fanout.out.XXXXXX"); work+=("$base_out")
set +e
run_dir "$base" "$base_out"
rc=$?
summary=0
tail -n 1 "$base_out" | grep -qE '^[0-9]+ of [0-9]+ tests passed$' || summary=1
set -e
if [[ $rc -eq 0 && $summary -eq 0 ]]; then
  echo "reference: ok ($(tail -n 1 "$base_out"))"
else
  cat "$base_out"
  if [[ $rc -eq 3 || $summary -ne 0 ]]; then
    echo "run.sh: FAIL: the reference did not start, did not load or timed out" >&2
  else
    echo "run.sh: FAIL: the reference is red" >&2
  fi
  exit 1
fi
[[ "$mode" == reference ]] && exit 0

mut_dir=$(make_dir); work+=("$mut_dir")
mut_out=$(mktemp "$TMPDIR/alula-fanout.out.XXXXXX"); work+=("$mut_out")
mutate "$mut_dir"
set +e
run_dir "$mut_dir" "$mut_out"
rc=$?
set -e
cat "$mut_out"
if [[ $rc -eq 0 ]]; then
  echo "run.sh: FAIL: the mutation passed, the fixtures do not see it" >&2; exit 1
elif [[ $rc -eq 3 ]]; then
  echo "run.sh: FAIL: the mutated run did not start, did not load or timed out (not a mutation PASS)" >&2; exit 1
elif ! grep -qE '^  - .*: expected .* got ' "$mut_out"; then
  echo "run.sh: FAIL: the mutated run failed without a field difference (not a mutation PASS)" >&2; exit 1
fi
echo "mutation: rejected on $(grep -cE '^  - .*: expected .* got ' "$mut_out") field differences ($(tail -n 1 "$mut_out"))"
