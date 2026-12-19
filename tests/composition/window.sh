#!/bin/sh
# Default: characterize 0.34.1. With --strict: require zero sends after cancellation.
set -eu
: "${ALULA_SRC:?set ALULA_SRC to the Nova-Alula source directory}"
here=$(cd "$(dirname "$0")" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$ALULA_SRC/src" "$ALULA_SRC/nova.toml" "$stage/"
if [ -f "$ALULA_SRC/nova.lock.toml" ]; then cp "$ALULA_SRC/nova.lock.toml" "$stage/"; fi
cp "$here/window.nv" "$stage/src/"
for f in caller.alula.json registry.md journal.md; do cp "$ALULA_SRC/examples/$f" "$stage/"; done
cd "$stage"
nova build --toolchain clang src/window.nv -o "$stage/worker"
for mode in direct resume sent sent-resume; do
    printf '%s' "$mode" >mode
    ./worker >"$mode.log"
done
node --input-type=module - "${1:-baseline}" <<'NODE'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const strict = process.argv[2] === '--strict'
const observations = {}
for (const mode of ['direct','resume','sent','sent-resume']) {
  const [snapshot, ...rows] = readFileSync(mode+'.log','utf8').trimEnd().split('\n')
  assert.equal(JSON.parse(snapshot).final_code, 'Cancelled')
  assert.deepEqual(JSON.parse(snapshot).open_requests, [])
  const events = rows.filter(r => r.startsWith('{')).map(r => JSON.parse(r))
  const ids = prefix => rows.filter(r => r.startsWith(prefix)).map(r => r.slice(1))
  const sent = ids('S')
  const cancelled = ids('C')
  const journal = events.filter(e => e.request === 'callee-1').map(e => e.event.code)
  assert.deepEqual(cancelled, ['callee-1'])
  assert.equal(journal.filter(c => c === 'cancel_sent').length, 1)
  assert.equal(journal.filter(c => c === 'request_sent').length, sent.length)
  if (mode.startsWith('sent')) {
    assert.deepEqual(sent, ['callee-1'])
    assert.ok(journal.indexOf('request_sent') < journal.indexOf('request_closed'))
  }
  if (mode === 'direct' && sent.length) {
    assert.ok(journal.includes('request_closed'))
    assert.ok(journal.indexOf('request_closed') < journal.indexOf('request_sent'))
  }
  observations[mode] = {sent,cancelled}
  console.log(mode, JSON.stringify(observations[mode]))
}
assert.deepEqual(observations.sent, observations['sent-resume'])
assert.deepEqual(observations.resume.sent, [])
if (strict) assert.deepEqual(observations.direct, observations.resume)
else assert.deepEqual(observations.direct.sent, ['callee-1'])
NODE
