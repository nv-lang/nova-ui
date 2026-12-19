import assert from 'node:assert/strict'
import {test} from 'node:test'
import {approvals} from './approvals.mjs'

function client() {
  const sessions = []
  const store = approvals((...args) => {
    assert.deepEqual(args, [])
    const calls = []
    sessions.push(calls)
    let current = {state: 'Ready', data: {move: ''}, answer: null}

    return {
      feed(...args) {
        const [signal, payload] = args
        calls.push(args)
        if (signal === 'drop') {
          assert.equal(current.state, 'Ready')
          assert.equal(typeof payload, 'string')
          current = {state: 'Waiting', data: {move: payload}, answer: null}
        } else {
          assert.equal(current.state, 'Waiting')
          assert.equal(args.length, 1)
          assert.ok(signal === 'confirm' || signal === 'cancel')
          current = signal === 'confirm'
            ? {state: 'Applied', data: current.data, answer: current.data.move}
            : {state: 'Ready', data: {move: ''}, answer: null}
        }
        return this.snapshot()
      },
      snapshot() {
        return structuredClone(current)
      }
    }
  })
  return {store, sessions}
}

test('propose сохраняет исходные данные и выдаёт последовательные ID с 1', () => {
  const {store, sessions} = client()
  assert.deepEqual(store.snapshot(), {entries: []})

  const first = {id: 1, revision: 12, card: 0, event: 'Doing', status: 'pending'}
  const second = {id: 2, revision: 12, card: 0, event: 'Done', status: 'pending'}

  assert.deepEqual(store.propose(12, 0, 'Doing'), first)
  assert.deepEqual(store.propose(12, 0, 'Done'), second)
  assert.deepEqual(store.snapshot(), {entries: [first, second]})
  assert.deepEqual(sessions, [
    [['drop', '[12,0,"Doing"]']],
    [['drop', '[12,0,"Done"]']]
  ])
})

test('confirm и cancel завершают только выбранное предложение', () => {
  const {store, sessions} = client()
  const first = store.propose(4, 2, 'Done')
  const second = store.propose(5, 3, 'Doing')
  const third = store.propose(6, 4, 'Backlog')
  const cancelled = {...second, status: 'cancelled'}
  const approved = {...first, status: 'approved'}

  assert.deepEqual(store.resolve(second.id, 'cancel'), cancelled)
  assert.deepEqual(store.snapshot(), {entries: [first, cancelled, third]})
  assert.deepEqual(store.resolve(first.id, 'confirm'), approved)

  for (const id of [first.id, second.id]) {
    assert.equal(store.resolve(id, 'confirm'), null)
    assert.equal(store.resolve(id, 'cancel'), null)
  }
  assert.deepEqual(store.snapshot(), {entries: [approved, cancelled, third]})
  assert.deepEqual(sessions.map(calls => calls.slice(1)), [
    [['confirm']],
    [['cancel']],
    []
  ])
})

test('другой клиент восстанавливает JSON-снимок и продолжает согласование', () => {
  const {store: source} = client()
  const first = source.propose(8, 0, 'Doing')
  const second = source.propose(8, 1, 'Done')
  const third = source.propose(8, 2, 'Backlog')
  const approved = source.resolve(first.id, 'confirm')
  const cancelled = source.resolve(second.id, 'cancel')
  const snapshot = JSON.parse(JSON.stringify(source.snapshot()))

  const {store: target, sessions} = client()
  for (let card = 0; card < 4; card++) target.propose(7, card, 'Old')
  target.restore(snapshot)

  assert.deepEqual(target.snapshot(), {entries: [approved, cancelled, third]})
  assert.equal(target.resolve(first.id, 'cancel'), null)
  assert.equal(target.resolve(second.id, 'confirm'), null)
  assert.deepEqual(target.resolve(third.id, 'confirm'), {...third, status: 'approved'})
  assert.ok(sessions.some(calls => (
    calls.length === 2 &&
    calls[0][0] === 'drop' &&
    calls[0][1] === '[8,2,"Backlog"]' &&
    calls[1][0] === 'confirm'
  )))

  const next = target.propose(9, 0, 'Done')
  assert.ok(Number.isInteger(next.id) && next.id > third.id)
  assert.deepEqual(source.snapshot(), snapshot)
})

test('restore пустого снимка очищает предложения клиента', () => {
  const {store} = client()
  store.propose(1, 0, 'Done')

  store.restore({entries: []})

  assert.deepEqual(store.snapshot(), {entries: []})
})
