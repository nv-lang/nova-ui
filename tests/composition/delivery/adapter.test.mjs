import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {key, openAdapter, receiptFault} from './adapter.mjs'

const receipt = (operation, status = 'approved', revision = 1) => JSON.stringify({operation, status, revision})

// The smallest Concurrent over the checkpoint format of the native worker: enough
// to check the adapter here. The real Engine is in verify.mjs.
function fake(config, dir, operation) {
  mkdirSync(dir, {recursive: true})
  const file = join(dir, 'checkpoint.json')
  fake.got = ''
  return (action, now, request = '', answer = '') => {
    const s = existsSync(file) ? JSON.parse(JSON.parse(readFileSync(file, 'utf8')).snapshot)
      : {step: 0, state: {state: 'Ready'}, open_requests: [], final_kind: '', final_code: '', final_text: ''}
    const events = [], sent = [], live = s.open_requests[0]
    const open = r => ({id: r.id, party: 'executor', attempt: r.attempt, waiting: r.waiting, input: '{}'})
    const end = (state, kind, code, text, code_) => Object.assign(s, {state: {state}, final_kind: kind,
      final_code: code, final_text: text}) || events.push({event: {code: code_}})
    fake.got = answer
    s.step++
    if (action === 'start') {
      Object.assign(s, {state: {state: 'Writing'}, open_requests: [open({id: 'executor-1', attempt: 1, waiting: {sent: now, term: 5000}})]})
      sent.push({id: 'executor-1'})
    } else {
      events.push({event: {code: 'engine_resumed', params: {snapshot_step: String(s.step - 1)}}})
      const own = s.open_requests.find(r => r.id === request)
      const deadline = live && live.waiting.sent + live.waiting.term
      if (action === 'pump' && live && now >= deadline) {
        s.open_requests = [open({...live, id: `executor-${live.attempt + 1}`, attempt: live.attempt + 1, waiting: {sent: now, term: 5000}})]
        sent.push(s.open_requests[0])
        events.push({event: {code: 'asked_again'}})
      } else if (!own) {
        events.push({event: {code: 'reply_discarded', params: {reason: 'closed_request'}}})
      } else if (action === 'failure') {
        s.open_requests = []
        if (answer === 'FormNotFixed') end('InvalidReceipt', 'refusal', 'FormNotFixed', `invalid receipt: ${operation}`, 'receipt_invalid')
        else end('ExecutorFailed', 'refusal', 'NoResult', `executor failed: ${operation}`, 'executor_failed')
      } else if (receiptFault(answer)) {
        s.open_requests = []
        events.push({event: {code: 'request_closed'}}, {event: {code: 'event_malformed'}})
      } else {
        s.open_requests = []
        const r = JSON.parse(answer)
        if (r.operation !== operation) end('Mismatch', 'refusal', 'NoResult', `receipt mismatch: ${operation}`, 'receipt_mismatch')
        else if (r.status === 'approved') end('Applied', 'answer', '', `applied:${operation}`, 'written_once')
        else end('Conflict', 'answer', '', `conflict:${operation}`, 'revision_conflict')
      }
    }
    writeFileSync(file, JSON.stringify({step: s.step, snapshot: JSON.stringify(s), history: ''}))
    return {result: s, sent, events}
  }
}

const open = store => openAdapter({store, boot: fake})
const message = (event_id, to, body, from = 'executor', kind = 'answer') => ({event_id, to, from, kind, body})

test('an address is the instance, its incarnation and the request; the same request id is another address', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    for (const name of ['T-1', 'T-2']) host.start(name, name)
    const [a, b] = [host.open('T-1')[0], host.open('T-2')[0]]
    assert.deepEqual(a, {to: {instance: 'T-1', incarnation: 1, request_id: 'executor-1'}, from: 'executor', waiting: {sent: 1000, term: 5000}})
    assert.equal(a.to.request_id, b.to.request_id)
    assert.notEqual(key(a.to), key(b.to))
    assert.equal(key(a.to), 'T-1/1/executor-1')
  } finally { rmSync(dir, {recursive: true, force: true}) }
})

test('the form of the receipt', () => {
  assert.equal(receiptFault(receipt('T-1', 'conflict', 0)), '')
  for (const text of ['"approved"', '[]', receipt('T-1', 'approved', '1'), receipt('T-1', 'approved', -1), '{']) {
    assert.equal(receiptFault(text), 'type')
  }
  assert.equal(receiptFault(JSON.stringify({operation: 'T-1', status: 'approved', revision: 1, extra: true})), 'field')
  for (const text of ['{"operation":"T-1","status":"approved"}', '{}']) assert.equal(receiptFault(text), 'field')
  assert.equal(receiptFault(receipt('T-1', 'done')), 'status')
})

test('a receipt off the type is refused before the answer; the request and its term stay as they were', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const [a] = host.open('T-1')
    const before = host.frame('T-1')
    for (const [i, reason] of ['type', 'field', 'status'].entries()) {
      const body = [receipt('T-1', 'approved', '1'), receipt('T-1', 'approved', 1).replace('1}', '1,"extra":0}'), receipt('T-1', 'done')][i]
      assert.deepEqual(host.deliver(message(`bad-${i}`, a.to, body), 3000), {verdict: 'refused', event_id: `bad-${i}`, reason})
      assert.deepEqual(host.frame('T-1'), before)
    }
    assert.equal(host.open('T-1')[0].to.incarnation, 1)
  } finally { rmSync(dir, {recursive: true, force: true}) }
})

test('a foreign address, a foreign sender and an old incarnation are misrouted and not recorded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const [a] = host.open('T-1')
    const before = host.frame('T-1')
    for (const [i, [to, from, reason]] of [
      [{...a.to, instance: 'T-9'}, 'executor', 'instance'],
      [{...a.to, incarnation: 0}, 'executor', 'incarnation'],
      [{...a.to, request_id: 'executor-9'}, 'executor', 'request'],
      [a.to, 'board', 'sender']
    ].entries()) {
      assert.deepEqual(host.deliver(message(`stray-${i}`, to, receipt('T-1'), from), 3000), {verdict: 'misrouted', reason, event_id: `stray-${i}`})
      assert.deepEqual(host.frame('T-1'), before)
    }
    assert.deepEqual(host.deliver({to: a.to}, 3000), {verdict: 'invalid', event_id: undefined})
    assert.deepEqual([...host.ledger().keys()], [])
  } finally { rmSync(dir, {recursive: true, force: true}) }
})

test('the refusal is on disk; after the restore its duplicate returns the refusal, the same id with another text is a conflict', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const a = host.open('T-1')[0]
    assert.equal(host.deliver(message('bad', a.to, receipt('T-1', 'done')), 3000).verdict, 'refused')
    const restored = open(dir)
    assert.deepEqual(restored.open('T-1'), [a])
    const before = restored.frame('T-1')
    assert.deepEqual(restored.deliver(message('bad', a.to, receipt('T-1', 'done')), 3100),
      {verdict: 'duplicate', event_id: 'bad', first: 'refused', reason: 'status'})
    assert.deepEqual(restored.deliver(message('bad', a.to, receipt('T-1')), 3100), {verdict: 'conflict', event_id: 'bad'})
    assert.deepEqual(restored.frame('T-1'), before)
    const fixed = restored.deliver(message('fix', a.to, receipt('T-1')), 4000)
    assert.equal(fixed.verdict, 'delivered')
    assert.equal(fixed.state, 'Applied')
    assert.equal(fixed.final_text, 'applied:T-1')
    // The step of the delivered answer passed a new process; the request is closed now.
    assert.equal(restored.open('T-1').length, 0)
    assert.equal(restored.deliver(message('late', a.to, receipt('T-1')), 4100).reason, 'request')
    assert.deepEqual(restored.deliver(message('fix', a.to, receipt('T-1')), 4200), {verdict: 'duplicate', event_id: 'fix', first: 'delivered', step: fixed.step, state: 'Applied',
      final_kind: 'answer', final_code: '', final_text: 'applied:T-1'})
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('the address outlives a pump and a restore: the correct answer before the original term is taken by the old address', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    let host = open(dir)
    host.start('T-2', 'T-2')
    const first = host.open('T-2')[0]
    host.pump('T-2', 3000)
    host.pump('T-2', 5999)
    assert.deepEqual(host.open('T-2'), [first])
    assert.equal(host.deliver(message('old', {...first.to, incarnation: 2}, receipt('T-2')), 4000).reason, 'incarnation')
    host = open(dir)
    assert.deepEqual(host.open('T-2'), [first])
    assert.equal(host.deliver(message('good', first.to, receipt('T-2')), 5999).state, 'Applied')
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('after the timeout the corrected late answer of the first request does not touch the second one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const first = host.open('T-1')[0]
    host.pump('T-1', 6000)
    const second = host.open('T-1')[0]
    assert.equal(second.to.request_id, 'executor-2')
    const before = host.frame('T-1')
    for (const to of [first.to, {...second.to, request_id: 'executor-1'}]) {
      assert.deepEqual(host.deliver(message('late', to, receipt('T-1')), 6001), {verdict: 'misrouted', reason: 'request', event_id: 'late'})
      assert.deepEqual(host.frame('T-1'), before)
    }
    assert.equal(host.deliver(message('good', second.to, receipt('T-1')), 6003).state, 'Applied')
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('a known event id is answered only to the same instance, incarnation, request, sender and text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    host.start('T-2', 'T-2')
    const [a] = host.open('T-1')
    const [b] = host.open('T-2')
    assert.equal(host.deliver(message('same', a.to, receipt('T-1', 'done')), 3000).reason, 'status')
    const before = [host.frame('T-1'), host.frame('T-2')]
    // Another instance with the same request id, another sender, another incarnation: the same id and text.
    for (const [i, m] of [message('same', b.to, receipt('T-1', 'done')), message('same', a.to, receipt('T-1', 'done'), 'board'),
      message('same', {...a.to, incarnation: 2}, receipt('T-1', 'done'))].entries()) {
      assert.deepEqual(host.deliver(m, 3100), {verdict: 'conflict', event_id: 'same'})
    }
    // The refusal itself is not routable to T-2 even when the id is new.
    assert.deepEqual(host.deliver(message('fresh', b.to, receipt('T-2', 'done'), 'board'), 3100), {verdict: 'misrouted', reason: 'sender', event_id: 'fresh'})
    assert.deepEqual([host.frame('T-1'), host.frame('T-2')], before)
    assert.deepEqual(host.deliver(message('same', a.to, receipt('T-1', 'done')), 3100), {verdict: 'duplicate', event_id: 'same', first: 'refused', reason: 'status'})
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('an empty answer, a receipt without fields and a failure code outside FailCode are refused and recorded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const [a] = host.open('T-1')
    for (const [i, m] of [message('empty', a.to, ''), message('bare', a.to, '{}'),
      message('code', a.to, 'NoSuchCode', 'executor', 'failure')].entries()) {
      assert.equal(host.deliver(m, 3000).verdict, 'refused')
      assert.deepEqual(host.deliver(m, 3001), {verdict: 'duplicate', event_id: m.event_id, first: 'refused', reason: i === 2 ? 'code' : i === 1 ? 'field' : 'type'})
    }
    assert.equal(host.open('T-1').length, 1)
    assert.equal(host.deliver(message('lost', a.to, 'ConnectionLost', 'executor', 'failure'), 3002).state, 'ExecutorFailed')
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('an instance name that is not a plain atom never becomes a path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const [a] = host.open('T-1')
    for (const name of ['../escape', '..', 'a/b', '.hidden', '']) {
      assert.throws(() => host.start(name, 'x'), /unsafe instance name/)
      assert.throws(() => host.frame(name), /unsafe instance name/)
      assert.deepEqual(host.deliver({event_id: 'path', to: {...a.to, instance: name}, from: 'executor', kind: 'answer', body: '{}'}, 3000),
        {verdict: 'invalid', event_id: 'path'})
    }
    assert.deepEqual(readdirSync(join(dir, 'hosts')), ['T-1.json'])
    assert.deepEqual(readdirSync(join(dir, 'instances')), ['T-1'])
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('an explicit refusal is one step; its duplicate after the restore is not a second step', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    host.pump('T-1', 6000)
    const [second] = host.open('T-1')
    const refused = host.deliver(message('refusal', second.to, 'FormNotFixed', 'executor', 'failure'), 6001)
    assert.equal(refused.state, 'InvalidReceipt')
    assert.equal(refused.final_code, 'FormNotFixed')
    const restored = open(dir)
    const before = restored.frame('T-1')
    const lines = readFileSync(join(dir, 'events.jsonl'), 'utf8')
    assert.deepEqual(restored.deliver(message('refusal', second.to, 'FormNotFixed', 'executor', 'failure'), 6002),
      {verdict: 'duplicate', event_id: 'refusal', first: 'delivered', step: refused.step, state: 'InvalidReceipt',
      final_kind: 'refusal', final_code: 'FormNotFixed', final_text: 'invalid receipt: T-1'})
    assert.deepEqual(restored.deliver(message('refusal', second.to, 'ConnectionLost', 'executor', 'failure'), 6002),
      {verdict: 'conflict', event_id: 'refusal'})
    assert.deepEqual(restored.frame('T-1'), before)
    assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8'), lines)
    assert.deepEqual([...restored.ledger().values()].map(r => [r.event_id, r.verdict]), [['refusal', 'delivered']])
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('a reserved event without a done line is never stepped again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const a = host.open('T-1')[0]
    const broken = openAdapter({store: dir, boot: () => () => { throw new Error('process lost') }})
    assert.throws(() => broken.deliver(message('lost', a.to, receipt('T-1')), 4000), /process lost/)
    const restored = open(dir)
    assert.equal(restored.frame('T-1').state, 'Writing')
    assert.equal(restored.deliver(message('lost', a.to, receipt('T-1')), 4100).first, 'uncertain')
    assert.equal(restored.deliver(message('again', a.to, receipt('T-1')), 4200).state, 'Applied')
  } finally { rmSync(dir, {recursive: true, force: true})}
})

test('the Engine gets the receipt written again by JSON; the fingerprint is over the raw text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-unit-'))
  try {
    const host = open(dir)
    host.start('T-1', 'T-1')
    const [a] = host.open('T-1')
    const raw = '{ "revision" : 1.0 , "status":"approved" , "operation" : "T-1" }'
    assert.equal(receiptFault(raw), '')
    assert.equal(host.deliver(message('one', a.to, raw), 4000).state, 'Applied')
    assert.equal(fake.got, '{"operation":"T-1","status":"approved","revision":1}')
    for (const other of ['{"operation":"T-1","status":"approved","revision":1}', '{"operation":"T-1","status":"approved","revision":1e0}']) {
      assert.deepEqual(host.deliver(message('one', a.to, other), 4100), {verdict: 'conflict', event_id: 'one'})
    }
  } finally { rmSync(dir, {recursive: true, force: true})}
})
