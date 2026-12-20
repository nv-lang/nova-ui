import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createStore} from './store.mjs'

// r → a, b; a → c, d; b → e. Preorder: r a c d b e.
const seed = [
  {id: 'r', parentId: null, title: 'Root', status: 'open'},
  {id: 'a', parentId: 'r', title: 'A', status: 'open'},
  {id: 'c', parentId: 'a', title: 'C', status: 'closed'},
  {id: 'd', parentId: 'a', title: 'D', status: 'open'},
  {id: 'b', parentId: 'r', title: 'B', status: 'open'},
  {id: 'e', parentId: 'b', title: 'E', status: 'open'}
]
const state = (extra = {}) => ({generation: 'g1', revision: 1, threads: seed, ...extra})
const fresh = () => createStore(state())
const order = store => store.snapshot().threads.map(thread => thread.id).join('')
const request = extra => ({threadId: 'a', parentId: 'b', beforeId: null, expectedRevision: 1, requestId: 'q1', ...extra})

test('the snapshot is a preorder copy at the initial revision', () => {
  const store = fresh()
  const first = store.snapshot()
  assert.deepEqual(first, state())
  assert.notEqual(first, store.snapshot())
  assert.notEqual(first.threads[0], store.snapshot().threads[0])
  assert.equal(createStore(state({revision: 0})).snapshot().revision, 0)
  assert.equal(createStore(state({revision: Number.MAX_SAFE_INTEGER})).snapshot().revision, Number.MAX_SAFE_INTEGER)
})

test('invalid initial states are rejected', () => {
  const bad = [
    null, [], {}, {threads: seed}, {generation: 'g1', threads: seed},
    state({generation: ''}), state({revision: -1}), state({revision: 1.5}),
    state({revision: Number.MAX_SAFE_INTEGER + 1}), state({revision: '1'}), state({threads: {}}),
    state({threads: [{id: 'a', parentId: null, title: 'A', status: 'open', extra: 1}]}),
    state({threads: [{id: '', parentId: null, title: 'A', status: 'open'}]}),
    state({threads: [{id: 'a', parentId: null, title: 1, status: 'open'}]}),
    state({threads: [{id: 'a', parentId: null, title: 'A', status: ''}]}),
    state({threads: [{id: 'a', parentId: 'ghost', title: 'A', status: 'open'}]}),
    state({threads: [{id: 'a', parentId: 'a', title: 'A', status: 'open'}]}),
    state({threads: [...seed, {id: 'a', parentId: null, title: 'A', status: 'open'}]})
  ]
  for (const initial of bad) assert.throws(() => createStore(initial), TypeError)
  assert.deepEqual(createStore(state({threads: []})).snapshot(), {generation: 'g1', revision: 1, threads: []})
})

test('malformed requests answer 400 and leave the store untouched', () => {
  const bad = [
    null, [], 'x', {},
    {...request({}), extra: 1},
    {...request({}), requestId: undefined},
    request({threadId: ''}),
    request({requestId: 7}),
    request({parentId: 5}),
    request({beforeId: 'x'}),
    request({expectedRevision: -1}),
    request({expectedRevision: 1.5}),
    request({expectedRevision: '1'})
  ]
  for (const move of bad) {
    const store = fresh()
    const result = store.move(move)
    assert.equal(result.code, 400)
    assert.equal(result.body.error.code, 400)
    assert.equal(order(store), 'racdbe')
    assert.equal(store.snapshot().revision, 1)
  }
})

test('unknown thread, parent, cycles and foreign beforeId answer 400', () => {
  const bad = [
    ['Unknown thread', request({threadId: 'ghost'})],
    ['Unknown parent', request({parentId: 'ghost'})],
    ['cycle', request({parentId: 'a'})],
    ['cycle', request({parentId: 'c'})],
    ['cycle', request({parentId: 'd', beforeId: 'c'})],
    ['beforeId', request({parentId: 'r', beforeId: 'c'})],
    ['beforeId', request({parentId: 'r', beforeId: 'r'})],
    ['beforeId', request({parentId: 'r', beforeId: 'a'})],
    ['beforeId', request({parentId: 'c', beforeId: 'd'})]
  ]
  for (const [name, move] of bad) {
    const store = fresh()
    const result = store.move(move)
    assert.equal(result.code, 400, name)
    assert.equal(result.body.error.code, 400)
    assert.deepEqual(result.body.snapshot, store.snapshot())
    assert.equal(order(store), 'racdbe')
  }
})

test('a stale revision answers 409 with the current snapshot', () => {
  const store = fresh()
  assert.equal(store.move(request({})).code, 200)
  const result = store.move(request({requestId: 'q2', expectedRevision: 1}))
  assert.equal(result.code, 409)
  assert.equal(result.body.error.code, 409)
  assert.equal(result.body.snapshot.revision, 2)
  assert.equal(order(store), 'rbeacd')
})

test('a revision that cannot grow answers 409 and writes nothing', () => {
  const store = createStore(state({revision: Number.MAX_SAFE_INTEGER}))
  const result = store.move(request({expectedRevision: Number.MAX_SAFE_INTEGER}))
  assert.equal(result.code, 409)
  assert.equal(result.body.snapshot.revision, Number.MAX_SAFE_INTEGER)
  assert.equal(order(store), 'racdbe')
})

test('a move to the end of new siblings carries the whole subtree', () => {
  const store = fresh()
  const result = store.move(request({}))
  assert.equal(result.code, 200)
  assert.equal(result.body.error, undefined)
  assert.equal(result.body.snapshot.revision, 2)
  assert.equal(order(store), 'rbeacd')
  const threads = store.snapshot().threads
  assert.equal(threads.find(thread => thread.id === 'a').parentId, 'b')
  // The children keep their parent and order.
  assert.deepEqual(threads.filter(thread => thread.parentId === 'a').map(thread => thread.id), ['c', 'd'])
})

test('siblings are ordered before the named sibling and beforeId null appends', () => {
  const store = fresh()
  assert.equal(store.move(request({threadId: 'e', parentId: 'r', beforeId: 'a', requestId: 's1'})).code, 200)
  assert.equal(order(store), 'reacdb')
  assert.equal(store.move({threadId: 'e', parentId: 'r', beforeId: null, expectedRevision: 2, requestId: 's2'}).code, 200)
  assert.equal(order(store), 'racdbe')
  assert.equal(store.move({threadId: 'e', parentId: 'r', beforeId: 'b', expectedRevision: 3, requestId: 's3'}).code, 200)
  assert.equal(order(store), 'racdeb')
})

test('a root sibling can be addressed and a thread can become a root', () => {
  const store = fresh()
  assert.equal(store.move(request({threadId: 'c', parentId: null, beforeId: 'r', requestId: 't1'})).code, 200)
  assert.equal(order(store), 'cradbe')
  assert.equal(store.move({threadId: 'd', parentId: null, beforeId: null, expectedRevision: 2, requestId: 't2'}).code, 200)
  assert.equal(order(store), 'crabed')
})

test('a move before a sibling of the subtree keeps that sibling after the subtree', () => {
  const store = fresh()
  assert.equal(store.move(request({threadId: 'a', parentId: 'r', beforeId: 'b', requestId: 'u1'})).code, 200)
  assert.equal(order(store), 'racdbe')
  assert.equal(store.move({threadId: 'c', parentId: 'a', beforeId: 'd', expectedRevision: 2, requestId: 'u2'}).code, 200)
  assert.equal(order(store), 'racdbe')
})

test('an exact replay returns the original answer, snapshot included, before any version check', () => {
  const store = fresh()
  const first = store.move(request({}))
  store.move({threadId: 'e', parentId: 'a', beforeId: null, expectedRevision: 2, requestId: 'q9'})
  assert.equal(store.snapshot().revision, 3)
  const again = store.move(request({}))
  assert.deepEqual(again, first)
  assert.notEqual(again, first)
  assert.equal(again.body.snapshot.revision, 2)
  assert.equal(store.snapshot().revision, 3)
})

test('an exact replay of a rejected answer returns that answer again', () => {
  const store = fresh()
  const first = store.move(request({parentId: 'a'}))
  assert.equal(first.code, 400)
  assert.deepEqual(store.move(request({parentId: 'a'})), first)
  assert.equal(store.snapshot().revision, 1)
})

test('a repeated key with another body answers 409 and writes nothing', () => {
  const store = fresh()
  store.move(request({}))
  const other = store.move(request({beforeId: 'e'}))
  assert.equal(other.code, 409)
  assert.equal(other.body.error.code, 409)
  assert.equal(other.body.snapshot.revision, 2)
  assert.equal(store.snapshot().revision, 2)
  assert.equal(order(store), 'rbeacd')
})

test('a rejected key answers 409 when its body changes', () => {
  const store = fresh()
  assert.equal(store.move(request({parentId: 'a'})).code, 400)
  const other = store.move(request({}))
  assert.equal(other.code, 409)
  assert.equal(store.snapshot().revision, 1)
})

test('lookup returns the same answer as a copy or null', () => {
  const store = fresh()
  assert.equal(store.lookup('q1'), null)
  const result = store.move(request({}))
  assert.deepEqual(store.lookup('q1'), result)
  assert.notEqual(store.lookup('q1'), result)
  assert.equal(store.lookup('q2'), null)
  const conflict = store.move(request({requestId: 'q3', expectedRevision: 9}))
  assert.equal(conflict.code, 409)
  assert.deepEqual(store.lookup('q3'), conflict)
  assert.equal(store.lookup(7), null)
  // A later write does not rewrite what the first key answered.
  assert.equal(store.move({threadId: 'c', parentId: 'b', beforeId: null, expectedRevision: 2, requestId: 'q4'}).code, 200)
  assert.equal(order(store), 'rbeadc')
  assert.deepEqual(store.lookup('q1'), result)
  assert.equal(result.body.snapshot.revision, 2)
  assert.equal(store.snapshot().revision, 3)
})

test('two competitors on one revision: the first wins and the second gets 409', () => {
  const store = fresh()
  const first = store.move(request({threadId: 'a', parentId: 'r', beforeId: 'b', requestId: 'x1'}))
  const second = store.move({threadId: 'e', parentId: 'r', beforeId: 'a', expectedRevision: 1, requestId: 'x2'})
  assert.equal(first.code, 200)
  assert.equal(second.code, 409)
  assert.equal(order(store), 'racdbe')
  assert.equal(store.snapshot().revision, 2)
})

test('two competitors on one revision: the other order wins the same way', () => {
  const store = fresh()
  assert.equal(store.move({threadId: 'e', parentId: 'r', beforeId: 'a', expectedRevision: 1, requestId: 'y1'}).code, 200)
  const second = store.move(request({threadId: 'a', parentId: 'r', beforeId: 'b', requestId: 'y2'}))
  assert.equal(second.code, 409)
  assert.equal(order(store), 'reacdb')
  assert.equal(store.snapshot().revision, 2)
})

test('a loser rebases with a new key, while the old key stays bound to its 409', () => {
  const store = fresh()
  store.move(request({}))
  const stale = store.move(request({requestId: 'z1', expectedRevision: 7}))
  assert.equal(stale.code, 409)
  assert.equal(store.move(request({requestId: 'z1', expectedRevision: 2})).code, 409)
  const rebased = store.move({threadId: 'e', parentId: 'a', beforeId: 'c', expectedRevision: 2, requestId: 'z2'})
  assert.equal(rebased.code, 200)
  assert.equal(order(store), 'rbaecd')
  assert.deepEqual(store.lookup('z1'), stale)
})

test('answers and snapshots cannot change the store', () => {
  const store = fresh()
  const taken = store.snapshot()
  const result = store.move(request({}))
  const lookup = store.lookup('q1')
  const replay = store.move(request({}))
  const conflict = store.move(request({requestId: 'q2', expectedRevision: 9}))
  const rejected = store.move(request({threadId: 'ghost', expectedRevision: 2, requestId: 'q3'}))
  const spoil = answer => {
    answer.code = 'hacked'
    answer.body.snapshot.threads.pop()
    answer.body.error = 'hacked'
  }
  const spoilSnapshot = snap => {
    snap.generation = 'hacked'
    snap.threads.pop()
  }
  ;[result, lookup, replay, conflict, rejected].forEach(spoil)
  spoilSnapshot(taken)
  assert.equal(order(store), 'rbeacd')
  assert.equal(store.lookup('q1').code, 200)
  assert.equal(store.lookup('q2').code, 409)
  assert.deepEqual(store.lookup('q2').body.error, {code: 409, message: 'Revision conflict'})
  assert.equal(store.lookup('q3').code, 400)
  assert.equal(store.move(request({})).code, 200)
})

test('the store keeps no reference to the caller objects', () => {
  const input = {generation: 'g1', revision: 1, threads: seed.map(thread => ({...thread}))}
  const seeded = createStore(input)
  input.threads[0].title = 'hacked'
  input.revision = 99
  assert.equal(seeded.snapshot().threads[0].title, 'Root')
  assert.equal(seeded.snapshot().revision, 1)

  const store = fresh()
  const move = request({})
  assert.equal(store.move(move).code, 200)
  move.threadId = 'hacked'
  move.beforeId = 'e'
  assert.equal(store.move(move).code, 409)
  assert.equal(order(store), 'rbeacd')
})
