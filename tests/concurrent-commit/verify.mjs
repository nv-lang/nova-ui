import assert from 'node:assert/strict'
import {copyFileSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {engine} from '../native-commit/engine.mjs'
import {openBoard} from '../native-commit/board.mjs'

const [js, config] = process.argv.slice(2)
if (!js || !config) throw new Error('Usage: node verify.mjs ALULA_JS CONCURRENT_CONFIG')

function order(frame, operation, attempt) {
  const id = 'executor-' + attempt
  assert.deepEqual(frame.sent.map(r => r.id), [id])
  assert.deepEqual(frame.result.open_requests.map(r => r.id), [id])
  if (attempt === 2) assert.deepEqual(frame.events.filter(e => e.event.code === 'asked_again')
    .map(e => e.event.params.operation), [operation])
  const payload = frame.sent[0].payload
  assert.deepEqual(payload, {$record:'Request', fields:{operation, expected_revision:0}})
  return {id, ...payload.fields}
}

function finish(frame, expected, operation) {
  const {result, events} = frame
  const [code, text, event] = {
    Applied: ['', 'applied:', 'written_once'],
    Conflict: ['', 'conflict:', 'revision_conflict'],
    InvalidReceipt: ['FormNotFixed', 'invalid receipt: ', 'receipt_invalid'],
    Mismatch: ['NoResult', 'receipt mismatch: ', 'receipt_mismatch']
  }[expected]
  assert.equal(result.final_kind, code ? 'refusal' : 'answer')
  assert.equal(result.final_code, code)
  assert.equal(result.final_text, text + operation)
  assert.equal(result.state.data.fields.revision, expected === 'Applied' ? 1 : 0)
  assert.deepEqual(events.filter(e => e.event.code === event).map(e => e.event.params.operation), [operation])
  assert.equal(frame.result.state.state, expected)
  assert.deepEqual(frame.result.open_requests, [])
  assert.deepEqual(frame.sent, [])
  assert.equal(frame.events.filter(e => e.event.code === 'machine_finished').length, 1)
}

// Reject malformed transport data before it consumes a live request as an answer.
// Semantic checks of the operation and revision belong to Concurrent.Check.
function deliverReceipt(step, request, receipt) {
  if (typeof receipt?.operation !== 'string' || !['approved','conflict'].includes(receipt.status) ||
      Object.keys(receipt).length !== 3 || !Number.isSafeInteger(receipt.revision) || receipt.revision < 0) {
    return step('failure', 6002, request, 'FormNotFixed')
  }
  return step('answer', 6002, request, JSON.stringify(receipt))
}

async function race(reverse) {
  const root = mkdtempSync(join(tmpdir(), 'alula-race-'))
  const file = join(root, 'approvals.json')
  let board
  try {
    board = await openBoard(resolve(js), root)
    const proposals = [await board.propose(0), await board.propose(1)]
    const runs = proposals.map(entry => {
      const operation = 'T-' + entry.id
      const dir = mkdtempSync(join(root, 'instance-'))
      const step = engine(config, dir, operation)
      const start = step('start', 1000, '', operation)
      const first = order(start, operation, 1)
      return {dir, operation, step, first, trace:start.result.trace}
    })
    assert.notEqual(runs[0].trace, runs[1].trace)
    assert.equal(runs[0].first.id, runs[1].first.id)
    if (reverse) runs.reverse()

    async function deliver(orders, lose) {
      const {entries} = await board.state()
      return Promise.all(orders.map(item => {
        const entry = entries.find(e => 'T-' + e.id === item.operation)
        assert.ok(entry)
        assert.equal(entry.revision, item.expected_revision)
        return board.settle(entry.id, lose)
      }))
    }
    assert.deepEqual(await deliver(runs.map(r => r.first), true), [undefined, undefined])
    await board.stop()
    board = undefined
    const bytes = readFileSync(file, 'utf8')
    const saved = JSON.parse(bytes)
    const inode = statSync(file, {bigint:true}).ino
    assert.equal(saved.board.revision, 1)
    assert.deepEqual(Object.keys(saved.receipts), ['1','2'])
    assert.deepEqual(saved.board.phases.slice(0,2).sort(), ['InProgress','Todo'])
    if (process.env.ALULA_NATIVE_MOVE) {
      assert.equal(new Set(proposals.map(p => saved.native[p.id].instance)).size, 2)
      for (const p of proposals) assert.equal(saved.native[p.id].state, 'Applied')
    }
    const retries = runs.map(({step, operation, trace}) => {
      const early = step('pump', 5999)
      assert.deepEqual(early.sent, [])
      assert.equal(early.result.trace, trace)
      const retry = order(step('pump', 6000), operation, 2)
      const late = step('answer', 6001, 'executor-1', 'late')
      assert.ok(late.events.some(e => e.event.code === 'reply_discarded' && e.request === 'executor-1'))
      assert.deepEqual(late.result.open_requests.map(r => r.id), [retry.id])
      return retry
    })
    board = await openBoard(resolve(js), root)
    const replies = await deliver(retries, false)
    assert.deepEqual(replies.map(r => r.code).sort(), [200,409])
    const inputs = replies.map(({code, body}, i) => {
      const {id, card, status} = body
      assert.equal('T-' + id, runs[i].operation)
      assert.equal(card, proposals.find(p => p.id === id).card)
      assert.equal(status, code === 200 ? 'approved' : 'conflict')
      assert.equal(saved.board.phases[card], code === 200 ? 'InProgress' : 'Todo')
      assert.deepEqual(body.board, saved.board)
      assert.deepEqual(saved.receipts[id], {code, body, signal:'confirm'})
      return {operation:'T-' + id, status, revision:body.board.revision}
    })
    for (const [i, run] of runs.entries()) {
      // Replay bad answers on private copies of the same live checkpoint.
      const answer = (step, data) => deliverReceipt(step, retries[i].id, data)
      function fork() {
        const copy = mkdtempSync(join(root, 'negative-'))
        copyFileSync(join(run.dir, 'checkpoint.json'), join(copy, 'checkpoint.json'))
        return engine(config, copy, run.operation)
      }
      for (const invalid of [inputs[1-i], {...inputs[i], revision:2}]) {
        const rejected = answer(fork(), invalid)
        finish(rejected, 'Mismatch', run.operation)
        assert.equal(rejected.events.find(e => e.event.code === 'receipt_mismatch').event.params.reason,
          invalid.operation === run.operation ? 'revision' : 'operation')
      }
      // Characterize Engine 0.34.1 on a deliberately malformed wire reply.
      // This isolated branch must never replace the real operation's snapshot.
      const probe = fork()
      const broken = {...inputs[i], status:'other'}
      for (const bad of [broken, {...inputs[i], extra:true}, {...inputs[i], revision:-1},
        {status:'approved', revision:1}]) {
        const refused = answer(fork(), bad)
        finish(refused, 'InvalidReceipt', run.operation)
        assert.ok(!refused.events.some(e => e.event.code === 'event_malformed'))
      }
      const malformed = probe('answer', 6002, retries[i].id, JSON.stringify(broken))
      const codes = malformed.events.map(e => e.event.code)
      assert.ok(codes.includes('request_closed'))
      assert.ok(codes.indexOf('event_malformed') > codes.indexOf('request_closed'))
      const corrected = probe('answer', 6003, retries[i].id, JSON.stringify(inputs[i]))
      assert.ok(corrected.events.some(e => e.event.code === 'reply_discarded'))
      const expired = probe('pump', 12000)
      for (const frame of [malformed, corrected, expired]) {
        assert.equal(frame.result.state.state, 'Writing')
        assert.deepEqual(frame.result.open_requests, [])
        assert.deepEqual(frame.sent, [])
      }
      // A well-formed lie about the outcome passes the machine's shape and identity checks.
      // This control demonstrates why the HTTP executor must be authoritative.
      const changed = {...inputs[i], status:inputs[1-i].status}
      finish(answer(fork(), changed), changed.status === 'approved' ? 'Applied' : 'Conflict', run.operation)
      const failed = fork()('failure', 6002, retries[i].id, 'ConnectionLost')
      assert.equal(failed.result.state.state, 'ExecutorFailed')
      assert.equal(failed.result.final_kind, 'refusal')
      assert.equal(failed.result.final_code, 'NoResult')
      assert.deepEqual(failed.result.open_requests, [])
      const result = answer(run.step, inputs[i])
      finish(result, replies[i].code === 200 ? 'Applied' : 'Conflict', run.operation)
      const replay = answer(run.step, inputs[1-i])
      assert.deepEqual(replay.result.state, result.result.state)
      assert.equal(replay.result.final_text, result.result.final_text)
      assert.equal(readFileSync(file, 'utf8'), bytes)
      assert.ok(replay.events.some(e => e.event.code === 'reply_discarded'))
    }
    assert.deepEqual((await board.state()).board, saved.board)
    assert.equal(readFileSync(file, 'utf8'), bytes)
    assert.equal(statSync(file, {bigint:true}).ino, inode)
    console.log(JSON.stringify(inputs))
  } finally {
    await board?.stop()
    rmSync(root, {recursive:true, force:true})
  }
}

await race(false)
await race(true)
