import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createStore} from './store.mjs'
import {recovery} from './recovery.mjs'

// A storage shared by every "page load" of one test.
function storage() {
  const items = new Map()
  return {
    getItem: key => items.has(key) ? items.get(key) : null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key)
  }
}

const seed = [{id: 'r', parentId: null, title: 'Root', status: 'open'}, {id: 'a', parentId: 'r', title: 'A', status: 'open'}]
const state = () => ({generation: 'g1', revision: 1, threads: seed})
const request = extra => ({threadId: 'a', parentId: null, beforeId: null, expectedRevision: 1, requestId: 'q1', ...extra})
const bad = reason => error => error.reason === reason
const other = {code: 409, body: {snapshot: {generation: 'g2', revision: 1, threads: []}}}

function host() {
  const store = createStore(state())
  return {
    store,
    send: async command => store.move(command),
    lookup: async requestId => store.lookup(requestId)
  }
}

test('a confirmed answer clears the pending command', async () => {
  const {send, lookup} = host()
  const client = recovery(storage(), send, lookup)
  assert.equal(client.pending(), null)
  const answer = await client.start(request({}), 'g1')
  assert.equal(answer.code, 200)
  assert.equal(client.pending(), null)
})

test('a reload with the same storage retries the receipt instead of sending again', async () => {
  const disk = storage()
  const {store, send, lookup} = host()
  let sent = 0
  const counting = async command => {
    sent += 1
    return send(command)
  }
  await assert.rejects(recovery(disk, async () => { throw new Error('offline') }, lookup).start(request({requestId: 'q2'}), 'g1'))
  // A fresh client on the same storage refuses to overwrite the unknown q2.
  let sent2 = 0
  const refused = recovery(disk, async command => { sent2 += 1; return send(command) }, lookup)
  await assert.rejects(refused.start(request({requestId: 'q5'}), 'g1'), bad('pending'))
  assert.deepEqual(refused.pending(), {command: request({requestId: 'q2'}), generation: 'g1'})
  assert.equal(sent2, 0)
  assert.deepEqual(recovery(disk, send, lookup).pending(), {command: request({requestId: 'q2'}), generation: 'g1'})
  // The store never saw q2: lookup is null and it is sent under the same id.
  assert.equal((await recovery(disk, counting, lookup).retry()).code, 200)
  assert.equal(sent, 1)
  assert.equal(store.snapshot().revision, 2)
  assert.equal(recovery(disk, send, lookup).pending(), null)
  await assert.rejects(recovery(disk, send, lookup).retry(), bad('empty'))
})

test('a lost ACK after the commit is resolved by the receipt', async () => {
  const disk = storage()
  const {store, send, lookup} = host()
  const dropping = async command => {
    send(command)
    throw new Error('connection lost')
  }
  const client = recovery(disk, dropping, lookup)
  await assert.rejects(client.start(request({}), 'g1'), /connection lost/)
  assert.deepEqual(client.pending(), {command: request({}), generation: 'g1'})
  assert.equal(store.snapshot().revision, 2)
  // The receipt already exists: nothing is sent a second time.
  const after = recovery(disk, async () => { throw new Error('must not send') }, lookup)
  assert.equal((await after.retry()).code, 200)
  assert.equal(after.pending(), null)
  assert.equal(store.snapshot().revision, 2)
})

test('a confirmed refusal is returned as well', async () => {
  const {send, lookup} = host()
  const client = recovery(storage(), send, lookup)
  assert.equal((await client.start(request({expectedRevision: 5}), 'g1')).code, 409)
  assert.equal(client.pending(), null)
  const disk = storage()
  const refused = {code: 409, body: {snapshot: {generation: 'g1', revision: 1, threads: []}}}
  // A refusal that arrives by receipt resolves retry() the same way.
  await assert.rejects(recovery(disk, async () => { throw new Error('offline') }, async () => refused).start(request({requestId: 'q3', expectedRevision: 5}), 'g1'))
  assert.equal((await recovery(disk, send, async () => refused).retry()).code, 409)
  assert.equal(recovery(disk, send, async () => refused).pending(), null)
})

test('a crash before send leaves the command for retry', async () => {
  const disk = storage()
  const {send, lookup} = host()
  await assert.rejects(recovery(disk, async () => { throw new Error('offline') }, lookup).start(request({}), 'g1'))
  assert.deepEqual(recovery(disk, send, lookup).pending(), {command: request({}), generation: 'g1'})
  assert.equal((await recovery(disk, send, lookup).retry()).code, 200)
})

test('404 on the receipt resends the same command with the same id', async () => {
  const disk = storage()
  const {send} = host()
  let sent = 0
  const seen = []
  const counting = async command => {
    sent += 1
    seen.push(command.requestId)
    return send(command)
  }
  const offline = recovery(disk, async () => { throw new Error('offline') }, async () => null)
  await offline.start(request({}), 'g1').catch(() => {})
  const client = recovery(disk, counting, async () => null)
  assert.equal((await client.retry()).code, 200)
  assert.deepEqual(seen, ['q1'])
  assert.equal(sent, 1)
})

test('a foreign generation keeps the command pending', async () => {
  const {lookup} = host()
  const disk = storage()
  const client = recovery(disk, async () => other, lookup)
  await assert.rejects(client.start(request({}), 'g1'), bad('unconfirmed'))
  assert.deepEqual(client.pending(), {command: request({}), generation: 'g1'})
  await assert.rejects(recovery(disk, async () => other, lookup).retry(), bad('unconfirmed'))
  assert.deepEqual(recovery(disk, async () => other, lookup).pending(), {command: request({}), generation: 'g1'})
  // A receipt from a foreign generation blocks just the same.
  const foreign = recovery(disk, async () => { throw new Error('offline') }, async () => other)
  await assert.rejects(foreign.retry(), bad('unconfirmed'))
  assert.ok(foreign.pending())
})

test('a server error or a broken answer keeps the command pending', async () => {
  const disk = storage()
  const answers = [
    undefined, null, 42, 'x', {}, {code: 500, body: {snapshot: {generation: 'g1'}}},
    {code: 503, body: {}}, {code: 200}, {code: 200, body: {}},
    {code: 200, body: {snapshot: {}}}, null,
    {code: 204, body: {snapshot: {generation: 'g1'}}}, {code: 409, body: {snapshot: {}}}
  ]
  for (const answer of answers) {
    const client = recovery(storage(), async () => answer, async () => answer)
    await assert.rejects(client.start(request({}), 'g1'), bad('unconfirmed'))
    assert.deepEqual(client.pending(), {command: request({}), generation: 'g1'})
    await assert.rejects(client.retry(), bad('unconfirmed'))
    assert.deepEqual(client.pending(), {command: request({}), generation: 'g1'})
  }
  const disk2 = storage()
  const throwing = recovery(disk2, async () => { throw new Error('socket hang up') }, async () => { throw new Error('socket hang up') })
  await assert.rejects(throwing.start(request({}), 'g1'), /socket/)
  await assert.rejects(throwing.retry(), /socket/)
  assert.deepEqual(throwing.pending(), {command: request({}), generation: 'g1'})
})

test('concurrent calls are refused', async () => {
  const disk = storage()
  const {send} = host()
  let release
  const gate = new Promise(resolve => { release = resolve })
  const slow = recovery(disk, async command => {
    await gate
    return send(command)
  }, async () => null)
  const running = slow.start(request({}), 'g1')
  await assert.rejects(slow.start(request({requestId: 'q9'}), 'g1'), bad('busy'))
  await assert.rejects(slow.retry(), bad('busy'))
  assert.equal(slow.pending().command.requestId, 'q1')
  release()
  assert.equal((await running).code, 200)
  assert.equal(slow.pending(), null)
})

test('start never overwrites a saved command whose outcome is unknown', async () => {
  const {send, lookup} = host()
  const disk = storage()
  const first = recovery(disk, async () => other, lookup)
  await assert.rejects(first.start(request({}), 'g1'), bad('unconfirmed'))
  // Same instance and a new one on the same storage both stop before send.
  let sent = 0
  const counting = async command => {
    sent += 1
    return send(command)
  }
  for (const client of [first, recovery(disk, counting, lookup)]) {
    await assert.rejects(client.start(request({requestId: 'q6'}), 'g1'), bad('pending'))
    assert.deepEqual(client.pending(), {command: request({}), generation: 'g1'})
  }
  assert.equal(sent, 0)
  // Another generation does not make the overwrite acceptable either.
  await assert.rejects(recovery(disk, counting, lookup).start(request({}), 'g2'), bad('pending'))
  assert.equal(sent, 0)
})

test('the stored command is a copy made at start', async () => {
  const disk = storage()
  const {send, lookup} = host()
  const seen = []
  const recording = async command => {
    seen.push(command)
    return send(command)
  }
  const client = recovery(disk, recording, lookup)
  const command = request({})
  const running = client.start(command, 'g1')
  command.requestId = 'hijack'
  command.threadId = 'hijack'
  assert.equal((await running).code, 200)
  assert.equal(seen[0].requestId, 'q1')
  assert.equal(seen[0].threadId, 'a')

  const kept = recovery(disk, async () => other, lookup)
  const held = request({requestId: 'q7'})
  const saving = kept.start(held, 'g1')
  held.requestId = 'hijack'
  held.parentId = 'hijack'
  await assert.rejects(saving, bad('unconfirmed'))
  assert.deepEqual(kept.pending(), {command: request({requestId: 'q7'}), generation: 'g1'})
  assert.deepEqual(recovery(disk, send, lookup).pending(), {command: request({requestId: 'q7'}), generation: 'g1'})
})

test('a bad command is not stored and storage failures do not start a send', async () => {
  const {send} = host()
  let sent = 0
  const counting = async command => {
    sent += 1
    return send(command)
  }
  const disk = storage()
  const client = recovery(disk, counting, async () => null)
  for (const command of [null, {}, {requestId: ''}, {requestId: 7}]) {
    await assert.rejects(client.start(command, 'g1'), TypeError)
  }
  await assert.rejects(client.start(request({}), ''), TypeError)
  assert.equal(client.pending(), null)
  const broken = {
    getItem: () => null, removeItem: () => {},
    setItem: () => { throw new Error('QuotaExceededError') }
  }
  const stuck = recovery(broken, counting, async () => null)
  await assert.rejects(stuck.start(request({}), 'g1'), /Quota/)
  assert.equal(stuck.pending(), null)
  assert.equal(sent, 0)
  assert.equal((await client.start(request({}), 'g1')).code, 200)
})

test('pending is a copy and a corrupt record is reported', async () => {
  const disk = storage()
  const client = recovery(disk, async () => other, async () => other)
  await assert.rejects(client.start(request({}), 'g1'), bad('unconfirmed'))
  const pending = client.pending()
  pending.command.requestId = 'hijack'
  assert.equal(client.pending().command.requestId, 'q1')
  for (const raw of ['', 'x', 'null', '[]', '{}', '{"command":null,"generation":"g1"}', '{"command":{"requestId":"q"},"generation":""}']) {
    disk.setItem('nova.threads.pending', raw)
    const broken = recovery(disk, async () => other, async () => other)
    assert.throws(() => broken.pending(), bad('corrupt'))
    await assert.rejects(broken.retry(), bad('corrupt'))
    assert.equal(disk.getItem('nova.threads.pending'), raw)
  }
})
