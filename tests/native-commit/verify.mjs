import assert from 'node:assert/strict'
import {engine} from './engine.mjs'
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {openBoard} from './board.mjs'

const [js, config] = process.argv.slice(2)
if (!js || !config) throw new Error('Usage: node verify.mjs ALULA_JS COMMIT_CONFIG')
const dir = mkdtempSync(join(tmpdir(), 'kanban-commit-'))
const disk = join(dir, 'approvals.json')
const step = engine(config, dir, 'commit-1')
const read = path => readFileSync(path, 'utf8')

function writing(frame, attempt, send) {
  const {result, sent} = frame
  const id = 'executor-' + attempt
  assert.equal(result.state.state, 'Writing')
  assert.equal(result.state.data.fields.executor_attempt, attempt)
  assert.equal(result.state.data.fields.revision, 0)
  assert.deepEqual(result.open_requests.map(r => r.id), [id])
  const open = result.open_requests[0]
  assert.deepEqual(open.waiting, {sent:attempt === 1 ? 1000 : 6000, term:5000})
  assert.equal(open.attempt, attempt)
  if (send) {
    assert.deepEqual(JSON.parse(open.input), sent[0].payload)
    assert.ok(frame.events.some(e => e.request === id && e.event.code === 'request_sent' &&
      Number(e.event.params.attempt) === attempt))
  }
  assert.deepEqual(sent.map(r => r.id), send ? [id] : [])
  if (send && attempt === 2) {
    assert.deepEqual(frame.events.filter(e => e.event.code === 'asked_again')
      .map(e => e.event.params.operation), ['T-1'])
  }
  return sent[0]
}

let host
try {
  host = await openBoard(resolve(js), dir)
  const proposal = await host.propose()
  assert.deepEqual(proposal, {id:1, revision:0, card:0, event:'Start', status:'pending'})
  assert.equal((await host.state()).board.revision, 0)
  // An operation addresses the persisted proposal, independent of attempt IDs.
  async function dispatch(data, lose) {
    const {entries} = await host.state()
    const entry = entries.find(item => 'T-' + item.id === data.operation)
    if (!entry) throw new Error('unknown transfer')
    if (data.expected_revision !== entry.revision) throw new Error('key mismatch')
    return host.confirm(entry.id, lose)
  }
  const first = writing(step('start', 1000), 1, true)
  assert.deepEqual(first.payload, {$record:'Request', fields:{operation:'T-1', expected_revision:0}})
  assert.equal(await dispatch(first.payload.fields, true), undefined)
  await host.stop()
  host = undefined
  const before = read(disk)
  const saved = JSON.parse(before)
  assert.deepEqual(Object.keys(saved.receipts), [String(proposal.id)])
  assert.equal(saved.receipts[proposal.id].signal, 'confirm')
  assert.equal(saved.receipts[proposal.id].code, 200)
  if (process.env.ALULA_NATIVE_MOVE) {
    const move = saved.native[proposal.id]
    assert.equal(move.state, 'Applied')
    assert.ok(move.journal.some(line => JSON.parse(line).event.code === 'machine_finished'))
  }
  const inode = statSync(disk, {bigint:true}).ino
  assert.equal(saved.board.revision, 1)
  assert.equal(saved.board.phases[0], 'InProgress')
  writing(step('pump', 5999), 1, false)
  const retry = writing(step('pump', 6000), 2, true)
  assert.deepEqual(retry.payload, first.payload)
  const late = step('answer', 6001, first.id, 'late')
  writing(late, 2, false)
  assert.ok(late.events.some(e => e.request === first.id && e.event.code === 'reply_discarded' &&
    e.event.params.reason === 'closed_request'))
  host = await openBoard(resolve(js), dir)
  await assert.rejects(dispatch({...retry.payload.fields, operation:'T-2'}), /unknown transfer/)
  await assert.rejects(dispatch({...retry.payload.fields, expected_revision:1}), /key mismatch/)
  const receipt = await dispatch(retry.payload.fields, false)
  assert.deepEqual(receipt, saved.receipts[proposal.id].body)
  assert.equal(receipt.status, 'approved')
  assert.equal(receipt.id, proposal.id)
  assert.deepEqual(receipt.board, saved.board)
  assert.deepEqual((await host.state()).board, saved.board)
  assert.equal(read(disk), before)
  assert.equal(statSync(disk, {bigint:true}).ino, inode)
  const end = step('answer', 6002, retry.id, JSON.stringify(receipt))
  assert.deepEqual(end.sent, [])
  assert.deepEqual(end.result.open_requests, [])
  assert.equal(end.result.state.state, 'Applied')
  assert.equal(end.result.state.data.fields.revision, 1)
  assert.equal(end.result.final_text, 'T-1')
  assert.deepEqual(end.events.filter(e => e.event.code === 'written_once')
    .map(e => e.event.params.operation), ['T-1'])
  assert.ok(end.events.some(e => e.event.code === 'machine_finished'))
  const after = step('answer', 6003, first.id, 'late')
  assert.deepEqual(after.sent, [])
  assert.deepEqual(after.result.open_requests, [])
  assert.deepEqual(after.result.state, end.result.state)
  assert.equal(after.result.final_text, 'T-1')
  assert.ok(!after.events.some(e => ['written_once','machine_finished'].includes(e.event.code)))
  console.log(JSON.stringify({first, retry, revision:saved.board.revision, state:end.result.state.state}))
} finally {
  await host?.stop()
  rmSync(dir, {recursive:true, force:true})
}
