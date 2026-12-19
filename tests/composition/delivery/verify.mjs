import assert from 'node:assert/strict'
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {engine} from '../../native-commit/engine.mjs'
import {key, openAdapter} from './adapter.mjs'

// The delivery adapter over the real Concurrent machine and the native Engine 0.34.1.
const [config] = process.argv.slice(2)
if (!config) throw new Error('Usage: node verify.mjs CONCURRENT_CONFIG')
const root = mkdtempSync(join(tmpdir(), 'alula-delivery-'))
const store = join(root, 'store')
const receipt = (operation, status = 'approved', revision = 1) => JSON.stringify({operation, status, revision})
const message = (event_id, to, body, from = 'executor', kind = 'answer') => ({event_id, to, from, kind, body})
const lines = file => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
const [A, B] = ['T-1', 'T-2']

// A private copy of one instance with the ledger: the same files a restore starts from.
function save(name) {
  const copy = mkdtempSync(join(root, 'copy-'))
  for (const file of [`hosts/${name}.json`, `instances/${name}/checkpoint.json`]) {
    mkdirSync(dirname(join(copy, file)), {recursive: true})
    copyFileSync(join(store, file), join(copy, file))
  }
  mkdirSync(join(copy, 'instances'), {recursive: true})
  // The ledger the instance has so far; a fresh instance has none yet.
  if (existsSync(join(store, 'events.jsonl'))) copyFileSync(join(store, 'events.jsonl'), join(copy, 'events.jsonl'))
  return copy
}

const raw = []
try {
  const checkpoint = (base, name) => join(base, 'instances', name, 'checkpoint.json')
  const journal = (base, name) => JSON.parse(readFileSync(checkpoint(base, name), 'utf8')).history.split('\n').map(line => JSON.parse(line))
  const snapshot = (base, name) => JSON.parse(JSON.parse(readFileSync(checkpoint(base, name), 'utf8')).snapshot)
  // The checkpoint as it is on disk, the Engine processes the instance has booted and the frame the adapter holds.
  const watch = (host, base, name) => ({bytes: readFileSync(checkpoint(base, name), 'utf8'), ino: statSync(checkpoint(base, name), {bigint: true}).ino,
    boots: readdirSync(join(base, 'instances', name)).filter(entry => entry.startsWith('engine-')).length, frame: host.frame(name)})
  // Nothing reached the Engine: the same bytes and inode of the checkpoint, no new process, the same frame.
  function untouched(host, base, name, before) {
    assert.equal(readFileSync(checkpoint(base, name), 'utf8'), before.bytes)
    assert.equal(statSync(checkpoint(base, name), {bigint: true}).ino, before.ino)
    assert.equal(readdirSync(join(base, 'instances', name)).filter(entry => entry.startsWith('engine-')).length, before.boots)
    assert.deepEqual(host.frame(name), before.frame)
  }
  let host = openAdapter({config: resolve(config), store})

  // Two instances: the same local name of the request, two addresses.
  const started = [A, B].map(name => host.start(name, name))
  const [a, b] = [A, B].map(name => host.open(name)[0])
  for (const [i, name] of [A, B].entries()) {
    const {result, sent, events} = started[i]
    assert.equal(result.state.state, 'Writing')
    assert.deepEqual(sent.map(r => r.id), ['executor-1'])
    assert.ok(events.some(e => e.event.code === 'request_sent' && e.request === 'executor-1'))
    assert.deepEqual(host.open(name), [{to: {instance: name, incarnation: 1, request_id: 'executor-1'}, from: 'executor',
      waiting: {sent: 1000, term: 5000}}])
  }
  assert.notEqual(started[0].result.trace, started[1].result.trace)
  assert.equal(a.to.request_id, b.to.request_id)
  assert.equal(key(a.to), 'T-1/1/executor-1')
  assert.notEqual(key(a.to), key(b.to))
  const copies = {cross: save(B), timeout: save(A), refuse: save(A)}
  const S = store

  // The receipt of T-1 in the form of the type goes to T-2: the adapter passes it, the machine refuses.
  {
    const other = openAdapter({config: resolve(config), store: copies.cross})
    const to = other.open(B)[0]
    assert.deepEqual(to, b)
    const out = other.deliver(message('cross-1', to.to, receipt(A)), 3000)
    assert.equal(out.verdict, 'delivered')
    assert.equal(out.state, 'Mismatch')
    assert.equal(out.final_kind, 'refusal')
    assert.equal(out.final_code, 'NoResult')
    assert.equal(out.final_text, `receipt mismatch: ${B}`)
    assert.deepEqual(journal(copies.cross, B).filter(e => e.event.code === 'receipt_mismatch').map(e => e.event.params),
      [{reason: 'operation', operation: B}])
    assert.equal(snapshot(copies.cross, B).state.data.fields.revision, 0)
  }

  // Off the type: refused before any answer, the request and its term are as they were, no Engine process.
  const bad = [
    ['type', '"approved"'], ['type', '[{"operation":"T-1","status":"approved","revision":1}]'],
    ['type', receipt(A, 'approved', '1')], ['type', ''], ['type', '{'],
    ['field', JSON.stringify({operation: A, status: 'approved', revision: 1, extra: true})],
    ['field', '{"operation":"T-1","status":"approved"}'],
    ['status', receipt(A, 'done')]
  ]
  const before = watch(host, S, A)
  for (const [i, [reason, body]] of bad.entries()) {
    assert.deepEqual(host.deliver(message(`bad-${i}`, a.to, body), 3000), {verdict: 'refused', event_id: `bad-${i}`, reason})
    untouched(host, S, A, before)
  }
  for (const [i, [to, from, reason]] of [
    [{...a.to, instance: 'T-9'}, 'executor', 'instance'],
    [{...a.to, incarnation: 2}, 'executor', 'incarnation'],
    [{...a.to, request_id: 'executor-9'}, 'executor', 'request'],
    [a.to, 'board', 'sender']
  ].entries()) {
    assert.deepEqual(host.deliver(message(`stray-${i}`, to, receipt(A), from), 3000), {verdict: 'misrouted', reason, event_id: `stray-${i}`})
    untouched(host, S, A, before)
  }
  assert.deepEqual(host.deliver({to: a.to}, 3000), {verdict: 'invalid', event_id: undefined})
  assert.deepEqual(host.deliver(message('path', {...a.to, instance: '../escape'}, receipt(A)), 3000), {verdict: 'invalid', event_id: 'path'})
  assert.deepEqual(host.deliver(message('code', a.to, 'NoSuchCode', 'executor', 'failure'), 3000), {verdict: 'refused', event_id: 'code', reason: 'code'})
  untouched(host, S, A, before)
  const refused = lines(join(store, 'events.jsonl')).filter(line => line.verdict === 'refused')
  assert.deepEqual(refused.map(line => [line.event_id, line.outcome.reason]), [...bad.map(([reason], i) => [`bad-${i}`, reason]), ['code', 'code']])
  assert.ok(refused.every(line => line.phase === 'done' && line.instance === A && line.request_id === 'executor-1' && line.from === 'executor'))

  // The refusal is on disk; a new adapter from the same files answers its duplicate with the refusal.
  host = openAdapter({config: resolve(config), store})
  assert.deepEqual(host.open(A), [a])
  untouched(host, S, A, before)
  for (const [i, [, body]] of bad.entries()) {
    const reason = bad[i][0]
    assert.deepEqual(host.deliver(message(`bad-${i}`, a.to, body), 3100), {verdict: 'duplicate', event_id: `bad-${i}`, first: 'refused', reason})
    untouched(host, S, A, before)
    // The same id with another text, sender or instance: a conflict, nothing is told and nothing is stepped.
    for (const m of [message(`bad-${i}`, a.to, receipt(A)), message(`bad-${i}`, a.to, body, 'board'),
      message(`bad-${i}`, b.to, body)]) {
      assert.deepEqual(host.deliver(m, 3100), {verdict: 'conflict', event_id: m.event_id})
    }
    untouched(host, S, A, before)
  }
  // The corrected answer: a new id for the same request, through a restart of the Engine process.
  const step = before.frame.step
  // The raw text with `1.0` and other spaces passes the adapter; the Engine gets it written again by JSON.
  const rawFixed = '{ "revision" : 1.0 , "status":"approved" , "operation" : "T-1" }'
  const fixed = host.deliver(message('fix-1', a.to, rawFixed), 4000)
  assert.equal(fixed.verdict, 'delivered')
  assert.equal(fixed.state, 'Applied')
  assert.equal(fixed.final_kind, 'answer')
  assert.equal(fixed.final_text, `applied:${A}`)
  const kept = JSON.parse(before.bytes).history.split('\n').length
  const done = journal(S, A)
  const fresh_lines = done.slice(kept)
  assert.deepEqual(fresh_lines.map(e => [e.request, e.event.code]), [['', 'engine_resumed'], ['executor-1', 'event_accepted'],
    ['executor-1', 'request_closed'], ['', 'written_once'], ['', 'machine_finished'], ['', 'snapshot_ordered']])
  assert.deepEqual(fresh_lines[0].event.params, {snapshot_step: String(step), open: '1', not_sent: '0', ignored_lines: '0'})
  assert.deepEqual(fresh_lines[3].event.params, {operation: A})
  assert.ok(!done.some(e => ['event_malformed', 'receipt_invalid'].includes(e.event.code)))
  assert.deepEqual(done.filter(e => e.event.code === 'request_closed').map(e => e.event.params), [{how: 'answered'}])
  assert.equal(fresh_lines[1].event.params.input, receipt(A))
  const applied = snapshot(S, A)
  assert.equal(applied.step, fixed.step)
  assert.deepEqual(applied.open_requests, [])
  assert.deepEqual(applied.closed, ['executor-1'])
  assert.deepEqual(applied.state.data.fields, {executor_attempt: 1, got_id: A, got_revision: 1, got_status: 'approved', operation_id: A, revision: 1})
  assert.equal(applied.pins.contract_id, readFileSync(join(config, 'pins'), 'utf8').match(/manifest contract (sha256:[a-f0-9]{64})/)[1])
  const after = watch(host, S, A)
  assert.deepEqual(host.open(A), [])
  assert.deepEqual(host.deliver(message('fix-2', a.to, receipt(A)), 4100), {verdict: 'misrouted', reason: 'request', event_id: 'fix-2'})
  assert.deepEqual(host.deliver(message('fix-1', a.to, rawFixed), 4100), {verdict: 'duplicate', event_id: 'fix-1', first: 'delivered',
    step: fixed.step, state: 'Applied', final_kind: 'answer', final_code: '', final_text: `applied:${A}`})
  // The fingerprint is over the raw text: the same receipt in another spelling is a conflict too.
  for (const body of [receipt(A), receipt(A, 'conflict')]) {
    assert.deepEqual(host.deliver(message('fix-1', a.to, body), 4100), {verdict: 'conflict', event_id: 'fix-1'})
  }
  untouched(host, S, A, after)

  // A restart before the original term: the address of executor-1 is the same, the correct answer is taken.
  host.pump(B, 3000)
  host.pump(B, 5999)
  assert.deepEqual(host.open(B), [b])
  const waiting = watch(host, S, B)
  assert.deepEqual(journal(S, B).slice(-2).map(e => [e.event.code, e.event.params.snapshot_step]), [['engine_resumed', '2'], ['engine_resumed', '3']])
  assert.deepEqual(host.deliver(message('stale', {...b.to, incarnation: 2}, receipt(B)), 4000), {verdict: 'misrouted', reason: 'incarnation', event_id: 'stale'})
  untouched(host, S, B, waiting)
  assert.deepEqual(host.frame(B).open_requests[0].waiting, {sent: 1000, term: 5000})
  copies.restored = save(B)
  for (const [dir, event, now] of [[copies.restored, 'restored-1', 4000], [store, 'main-1', 5999]]) {
    const h = dir === store ? host : openAdapter({config: resolve(config), store: dir})
    if (dir !== store) {
      // The same restart on the saved files: the request is open and the address is the published one.
      assert.deepEqual(h.open(B), [b])
      assert.equal(h.frame(B).state, 'Writing')
    }
    const out = h.deliver(message(event, b.to, receipt(B)), now)
    assert.equal(out.state, 'Applied')
    assert.equal(out.final_text, `applied:${B}`)
    assert.ok(out.events.includes('engine_resumed'))
    assert.equal(snapshot(dir, B).state.data.fields.revision, 1)
    assert.deepEqual(h.open(B), [])
  }

  // The control of the integrator: after the timeout executor-2 is open, the corrected late answer
  // of executor-1 does not close it. A separate branch from the start of T-1.
  const late = openAdapter({config: resolve(config), store: copies.timeout})
  late.pump(A, 5999)
  assert.deepEqual(late.open(A), [a])
  assert.deepEqual(late.frame(A).open_requests[0].waiting, {sent: 1000, term: 5000})
  late.pump(A, 6000)
  const second = late.open(A)[0]
  assert.deepEqual(second.to, {instance: A, incarnation: 1, request_id: 'executor-2'})
  assert.deepEqual(second.waiting, {sent: 6000, term: 5000})
  assert.deepEqual(journal(copies.timeout, A).filter(e => e.event.code === 'asked_again').map(e => e.event.params.operation), [A])
  const open2 = watch(late, copies.timeout, A)
  for (const to of [a.to, {...second.to, request_id: 'executor-1'}]) {
    assert.deepEqual(late.deliver(message('late-1', to, receipt(A)), 6001), {verdict: 'misrouted', reason: 'request', event_id: 'late-1'})
    untouched(late, copies.timeout, A, open2)
  }
  assert.deepEqual(late.deliver(message('bad-2', second.to, receipt(A, 'done')), 6002), {verdict: 'refused', event_id: 'bad-2', reason: 'status'})
  untouched(late, copies.timeout, A, open2)
  assert.equal(late.deliver(message('fix-2', second.to, receipt(A)), 6003).state, 'Applied')
  assert.deepEqual(snapshot(copies.timeout, A).closed.sort(), ['executor-1', 'executor-2'])

  // The same branch with a refusal of the executor: one step, then its duplicate is not a second one.
  const refusal = openAdapter({config: resolve(config), store: copies.refuse})
  refusal.pump(A, 6000)
  const target = refusal.open(A)[0]
  const invalid = refusal.deliver(message('refuse-1', target.to, 'FormNotFixed', 'executor', 'failure'), 6001)
  assert.equal(invalid.verdict, 'delivered')
  assert.equal(invalid.state, 'InvalidReceipt')
  assert.equal(invalid.final_kind, 'refusal')
  assert.equal(invalid.final_code, 'FormNotFixed')
  assert.equal(invalid.final_text, `invalid receipt: ${A}`)
  assert.deepEqual(refusal.open(A), [])
  const closed = watch(refusal, copies.refuse, A)
  assert.deepEqual(journal(copies.refuse, A).slice(-5).map(e => [e.request, e.event.code, e.event.params]), [
    ['executor-2', 'event_accepted', {kind: 'refused', name: 'failure', input: 'FormNotFixed'}],
    ['executor-2', 'request_closed', {how: 'refused', code: 'form_not_fixed'}],
    ['', 'receipt_invalid', {operation: A}],
    ['', 'machine_finished', {outcome: 'refusal', code: 'form_not_fixed'}],
    ['', 'snapshot_ordered', {step: String(closed.frame.step)}]])
  const again = openAdapter({config: resolve(config), store: copies.refuse})
  assert.deepEqual(again.deliver(message('refuse-1', target.to, 'FormNotFixed', 'executor', 'failure'), 6002),
    {verdict: 'duplicate', event_id: 'refuse-1', first: 'delivered', step: invalid.step, state: 'InvalidReceipt',
      final_kind: 'refusal', final_code: 'FormNotFixed', final_text: `invalid receipt: ${A}`})
  assert.deepEqual(again.deliver(message('refuse-1', target.to, 'ConnectionLost', 'executor', 'failure'), 6002), {verdict: 'conflict', event_id: 'refuse-1'})
  assert.deepEqual(again.deliver(message('refuse-1', {...target.to, request_id: 'executor-1'}, 'FormNotFixed', 'executor', 'failure'), 6002),
    {verdict: 'conflict', event_id: 'refuse-1'})
  untouched(again, copies.refuse, A, closed)
  assert.equal(journal(copies.refuse, A).filter(e => e.event.code === 'receipt_invalid').length, 1)
  assert.deepEqual(lines(join(copies.refuse, 'events.jsonl')).filter(line => line.event_id === 'refuse-1').map(line => [line.phase, line.verdict]),
    [['reserved', 'uncertain'], ['done', 'delivered']])

  // What the Engine does by itself, without the adapter: a raw run of the same steps.
  for (const [tag, steps] of [
    ['late', [6000, ['answer', 6001, 'executor-1', receipt(A)], ['answer', 6003, 'executor-2', receipt(A)]]],
    ['malformed', [6000, ['answer', 6002, 'executor-2', receipt(A, 'done')], ['pump', 12000]]],
    ['refusal', [6000, ['failure', 6001, 'executor-2', 'FormNotFixed'], ['failure', 6002, 'executor-2', 'FormNotFixed']]]
  ]) {
    const dir = mkdtempSync(join(root, `raw-${tag}-`))
    const step = engine(resolve(config), dir, A)
    step('start', 1000, '', A)
    const [term, ...rest] = steps
    const retry = step('pump', term)
    const base = retry.result.step
    assert.deepEqual(retry.result.open_requests.map(r => r.id), ['executor-2'])
    const frames = rest.map(args => step(...args))
    const dirs = readdirSync(dir).filter(entry => entry.startsWith('engine-')).length
    raw.push({tag, steps: frames.map((f, i) => f.result.step - (frames[i - 1]?.result.step ?? base)), final_step: frames.at(-1).result.step,
      state: frames.at(-1).result.state.state, open: frames.at(-1).result.open_requests.map(r => [r.id, r.waiting.sent + r.waiting.term]),
      events: frames.map(f => f.events.filter(e => e.event.code !== 'engine_resumed').map(e => e.event.code)), dirs})
  }
  // Every raw delivery is one more Engine process and one more step, also when nothing is taken.
  assert.deepEqual(raw.map(r => [r.tag, r.steps, r.dirs, r.final_step, r.state, r.open, r.events.flat()]), [
    ['late', [2, 2], 4, 8, 'Applied', [], ['event_accepted', 'reply_discarded', 'event_accepted', 'request_closed',
      'written_once', 'machine_finished', 'snapshot_ordered']],
    ['malformed', [2, 1], 4, 7, 'Writing', [], ['event_accepted', 'request_closed', 'event_malformed']],
    ['refusal', [2, 2], 4, 8, 'InvalidReceipt', [], ['event_accepted', 'request_closed', 'receipt_invalid',
      'machine_finished', 'snapshot_ordered', 'event_accepted', 'reply_discarded']]
  ])
  assert.deepEqual(raw.map(r => r.events[1]), [['event_accepted', 'request_closed', 'written_once', 'machine_finished', 'snapshot_ordered'],
    [], ['event_accepted', 'reply_discarded']])
  // The ledger on disk: an event id has one decision, either a refusal in one line or a
  // `reserved` line closed by `done`, and every line carries the whole route.
  for (const dir of [store, ...Object.values(copies)]) {
    const byId = new Map()
    for (const line of lines(join(dir, 'events.jsonl'))) byId.set(line.event_id, [...(byId.get(line.event_id) ?? []), line])
    assert.ok(dir === store ? byId.size === bad.length + 3 : byId.size >= 1)
    for (const [id, records] of byId) {
      assert.ok(records.every(r => r.event_id === id && r.digest && r.instance === records[0].instance && [A, B].includes(r.instance) && r.from && r.request_id.startsWith('executor-')))
      assert.deepEqual(records.map(r => [r.phase, r.verdict]), records[0].verdict === 'refused' ? [['done', 'refused']]
        : [['reserved', 'uncertain'], ['done', 'delivered']])
    }
  }
  console.log(JSON.stringify({addresses: [key(a.to), key(b.to)], refused: bad.length + 1, raw}))
} finally {
  rmSync(root, {recursive: true, force: true})
}
