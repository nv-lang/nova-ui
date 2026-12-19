#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${STAGE:?use a fresh absolute scratch directory}" "${ALULA_SRC:?}" "${ALULA:?}" "${LAB:?}"
js=${ALULA_JS:-../../../alula-js}
[[ "$STAGE" = /* && ! -e "$STAGE" ]] || { echo 'Use a new absolute directory' >&2; exit 1; }
mkdir -p "$STAGE"
cp -R "$ALULA_SRC"/{src,libs,examples,spec,tools,nova.toml,nova.lock.toml} "$STAGE/"
cp "$LAB"/machines/{registry,journal}.md "$STAGE/"
cp "$js"/src/*.mjs "$js"/fixtures/kanban/task.alula.md ../../client/browser.js "$STAGE/"
cp "$js"/fixtures/move/{move.alula.md,move.alula.test.json} "$STAGE/"
cp interaction.alula.md index.html board.css "$STAGE/"
sed 's/^module ui\r*$/module alula.ui/' ../../src/ui.nv > "$STAGE/src/ui.nv"
cp board.nv "$STAGE/src/"
if [[ ${NOVA_PLAN300:-0} == 1 ]]; then
    python3 stage_plan300.py "$STAGE"
else
    cp app.mjs "$STAGE/"
fi
movefile=$(realpath "$js/fixtures/move/move.json")
test -f "$STAGE/session.mjs"
cmpfile=$(realpath "$js/fixtures/kanban/task.json")
cd "$STAGE"
"$ALULA" compile task.alula.md -o task.json --manifest task.manifest 2>notes || { cat notes; exit 1; }
cmp task.json "$cmpfile"
"$ALULA" compile move.alula.md -o move.json --manifest move.manifest 2>move.notes || { cat move.notes; exit 1; }
cmp move.json "$movefile"
"$ALULA" run move.json move.alula.test.json
"$ALULA" compile interaction.alula.md -o interaction.json --manifest interaction.manifest 2>interaction.notes || { cat interaction.notes; exit 1; }
awk '/manifest (contract|artifact) sha256:/ {print $NF}' notes >pins
test "$(wc -l <pins)" = 2
if [[ -n ${BOARD_PORT:-} ]]; then
    [[ $BOARD_PORT =~ ^[1-9][0-9]{3,4}$ && $BOARD_PORT -le 65535 ]] || exit 2
    sed -Ei "s/loopback\(1897[24]\)/loopback($BOARD_PORT)/;s/127\.0\.0\.1:1897[24]/127.0.0.1:$BOARD_PORT/" src/board.nv
fi
nova check src/board.nv
nova build --toolchain clang src/board.nv -o board
