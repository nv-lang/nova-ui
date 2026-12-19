// The native Commit worker over the real Nova-Alula Engine: the contract of
// tests/executor-boundary/commit.alula.md. Usage:
//
//   node tests/native-commit/worker/verify.mjs <configDir>
//
// `configDir` is made by build.sh beside this file (worker, tree.json, registry.md,
// journal.md, contract, artifact). Every call runs the worker once in a private
// directory with the files it reads (action, now, request, answer, instance, and the
// snapshot, step and history of the previous call) and carries the printed snapshot,
// step and journal forward.
import {spawnSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import assert from 'node:assert/strict'

const config = resolve(process.argv[2] ?? '')
const worker = join(config, 'worker')
const stage = mkdtempSync(join(tmpdir(), 'commit-worker-'))
// Only the directory made here is removed, on success and on a failed assertion alike.
process.on('exit', () => rmSync(stage, {recursive: true, force: true}))

function call(n, {action, now, request = '', answer = ''}, carried) {
  const dir = join(stage, String(n))
  mkdirSync(dir)
  for (const name of ['tree.json', 'registry.md', 'journal.md', 'contract', 'artifact']) {
    copyFileSync(join(config, name), join(dir, name))
  }
  const put = (name, text) => writeFileSync(join(dir, name), text)
  put('instance', 'i-1')
  put('action', action)
  put('now', String(now))
  put('request', request)
  put('answer', answer)
  put('snapshot', carried.snapshot)
  put('step', carried.step)
  put('history', carried.history.join('\n'))
  const r = spawnSync(worker, [], {cwd: dir, encoding: 'utf8', timeout: 10000})
  assert.equal(r.status, 0, `worker exit ${r.status}: ${r.stderr}`)
  assert.equal(r.stderr, '', 'the worker writes nothing to stderr')
  const lines = r.stdout.split('\n').filter(line => line !== '')
  const tagged = line => line.startsWith('R') || line.startsWith('J')
  const step = lines.shift()
  const snapshot = lines.shift()
  const rest = lines.filter(line => tagged(line))
  assert.equal(rest.length, lines.length, `only R and J lines after the snapshot, got: ${lines.filter(line => !tagged(line))}`)
  const sent = lines.filter(line => line.startsWith('R')).map(line => {
    const [id, ...input] = line.slice(1).split(' ')
    return {id, input: JSON.parse(input.join(' '))}
  })
  const printed = lines.filter(line => line.startsWith('J')).map(line => line.slice(1))
  // After a resume the whole journal is printed again: the history, then the new lines.
  assert.deepEqual(printed.slice(0, carried.history.length), carried.history, 'the journal prefix is kept')
  const journal = printed.slice(carried.history.length)
  const data = JSON.parse(snapshot)
  const next = {snapshot, step, history: printed, data, sent, journal}
  carried.snapshot = snapshot
  carried.step = step
  carried.history = next.history
  return next
}

const fresh = () => ({snapshot: '', step: '', history: []})
const field = (data, name) => data.state.data.fields[name]
const stateName = data => data.state.state
const codes = journal => journal.map(line => JSON.parse(line).event.code)
const payload = {expected_revision: 0, operation: 'T-1'}

const state = fresh()

// A real start at 1000: the executor is asked once, with the real payload.
const start = call(0, {action: 'start', now: 1000}, state)
assert.equal(start.step, '2')
assert.equal(stateName(start.data), 'Writing')
assert.equal(start.data.trace, 't1000-i-1')
assert.deepEqual(start.sent, [{id: 'executor-1', input: {'$record': 'Request', fields: payload}}])
assert.equal(start.data.open_requests.map(r => r.id).join(), 'executor-1')
assert.equal(field(start.data, 'transfer_id'), 'T-1')
assert.equal(field(start.data, 'executor_attempt'), 1)

// One ms before the idle term: nothing is due, the first request is not asked again (the
// restart is a step of its own, it sends nothing).
const early = call(1, {action: 'pump', now: 5999}, state)
assert.equal(early.step, '3')
assert.deepEqual(early.sent, [])
assert.deepEqual(codes(early.journal), ['engine_resumed'])
assert.equal(stateName(early.data), 'Writing')
assert.deepEqual(early.data.open_requests, start.data.open_requests)
assert.deepEqual(early.data.state.data, start.data.state.data)

// On the term (sent + 5000 <= now): the executor is asked again, the same transfer and revision.
const again = call(2, {action: 'pump', now: 6000}, state)
assert.equal(again.step, '5')
assert.equal(stateName(again.data), 'Writing')
assert.equal(field(again.data, 'executor_attempt'), 2)
assert.equal(field(again.data, 'revision'), 0)
assert.equal(field(again.data, 'transfer_id'), 'T-1')
assert.deepEqual(again.sent.map(r => r.id), ['executor-2'])
assert.deepEqual(again.sent[0].input.fields, payload)
assert.deepEqual(codes(again.journal), [
  'engine_resumed', 'event_accepted', 'request_closed', 'cancel_ordered', 'asked_again',
  'request_ordered', 'snapshot_ordered', 'request_sent', 'cancel_sent'
])
assert.deepEqual(again.journal.map(line => JSON.parse(line)).find(e => e.event.code === 'request_closed').event.params, {how: 'expired'})
assert.ok(again.data.closed.includes('executor-1'))
assert.equal(again.data.open_requests.map(r => r.id).join(), 'executor-2')

// The answer to the closed first request is ignored: still Writing, revision 0.
const late = call(3, {action: 'answer', now: 6100, request: 'executor-1', answer: 'ok'}, state)
assert.equal(stateName(late.data), 'Writing')
assert.equal(field(late.data, 'revision'), 0)
assert.deepEqual(late.sent, [])
assert.ok(codes(late.journal).includes('reply_discarded'))
assert.ok(!codes(late.journal).includes('written_once'))
assert.equal(late.data.open_requests.map(r => r.id).join(), 'executor-2')

// The answer to the open second request is applied once.
const applied = call(4, {action: 'answer', now: 6200, request: 'executor-2', answer: 'ok'}, state)
assert.equal(stateName(applied.data), 'Applied')
assert.equal(field(applied.data, 'revision'), 1)
assert.equal(applied.data.final_kind, 'answer')
assert.equal(applied.data.final_text, 'T-1')
assert.equal(applied.data.open_requests.length, 0)
const written = applied.journal.map(line => JSON.parse(line)).filter(e => e.event.code === 'written_once')
assert.deepEqual(written.map(e => e.event.params), [{operation: 'T-1'}])

// A repeated answer after the end: no second Applied. The resume is step 10 and the
// discarded reply step 11; the outcome and the data of the machine are as they were.
const repeated = call(5, {action: 'answer', now: 6300, request: 'executor-2', answer: 'ok'}, state)
assert.equal(stateName(repeated.data), 'Applied')
assert.equal(repeated.step, '11')
assert.deepEqual(codes(repeated.journal), ['engine_resumed', 'event_accepted', 'reply_discarded'])
assert.equal(JSON.parse(repeated.journal[2]).event.params.reason, 'closed_request')
assert.deepEqual(repeated.sent, [])
assert.deepEqual(repeated.data.state, applied.data.state)
assert.equal(repeated.data.final_kind, 'answer')
assert.equal(repeated.data.final_text, 'T-1')
assert.equal(repeated.data.final_step, applied.data.final_step)

// The journal never shrinks and every line is kept once.
assert.equal(state.history.length, new Set(state.history).size)

console.log('native Commit worker: ok')
console.log(JSON.stringify({stage, events: state.history.map(line => JSON.parse(line).event.code)}))
