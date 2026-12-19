#!/usr/bin/env bash
# Characterize the 0.34.1 static/runtime gap on a journal argument.
set -euo pipefail
: "${ALULA_CLI:?}" "${ALULA_SRC:?}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/libs"
cp "$ALULA_SRC"/examples/{callee.alula.md,registry.md,journal.md} "$work/"
cp "$ALULA_SRC/examples/libs/pause.alula.md" "$work/libs/"
cat > "$work/start.alula.test.json" <<'JSON'
{"kind":"test","machine":"fan","name":"start a single call","start_at":1000,"steps":[
  {"do":"feed","event":{"kind":"start","request":"up-1","input":{"order":["a"]}},
   "expect":{"state":"Lenses","open":["a-1"],"journal":[{"code":"lens_lost","params":{"party":"1"}}]}}
]}
JSON
for argument in 'длина(order)' order; do
  sed "s/to_send = order |/to_send = order<br>журнал(\"lens_lost\", party: строка($argument)) |/" \
    "$ALULA_SRC/examples/fan.alula.md" > "$work/fan.alula.md"
  grep -Fq "party: строка($argument)" "$work/fan.alula.md"
  timeout 30 "$ALULA_CLI" check "$work/fan.alula.md"
  if [[ $argument == order ]]; then
    rc=0
    timeout 30 "$ALULA_CLI" test "$work" > "$work/report" 2>&1 || rc=$?
    [[ $rc == 1 ]]
    grep -F 'machine_defect(kind=type_mismatch' "$work/report" | grep -F 'got list'
  else
    timeout 30 "$ALULA_CLI" test "$work"
  fi
done
