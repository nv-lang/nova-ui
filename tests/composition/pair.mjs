import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {openBoard} from '../native-commit/board.mjs'

const [js, config] = process.argv.slice(2)
if (!js || !config) throw new Error('Usage: node pair.mjs ALULA_JS PAIR_CONFIG')
const root = mkdtempSync(join(tmpdir(), 'kanban-pair-'))

// Each call starts a new native process. Only snapshots, journal lines and
// the call address cross the process boundary. No parent answer is synthesized.
function pair(instance) {
  const cwd = mkdtempSync(join(root, 'pair-'))
  for (const name of ['approver.alula.json','commit.alula.json','registry.md','journal.md']) {
    copyFileSync(join(config, name), join(cwd, name))
  }
  const put = (name, data) => writeFileSync(join(cwd, name), String(data))
  const history = {P:[], C:[]}
  return (action, now, input = '', request = '') => {
    for (const [key, value] of Object.entries({instance, action, now, input, request})) put(key, value)
    if (['pump','answer','relay'].includes(action)) {
      const parent = JSON.parse(readFileSync(join(cwd,'P.snapshot'), 'utf8'))
      if (parent.final_kind === '') {
        assert.equal(parent.state.state, 'CALLING')
        assert.deepEqual(parent.open_requests.map(r => r.id), ['commit-1'])
      } else {
        assert.equal(action, 'relay')
        assert.deepEqual(parent.open_requests, [])
      }
    }
    const stdout = execFileSync(resolve(config,'worker'), {cwd, encoding:'utf8', timeout:10000})
    const rows = stdout.trimEnd().split('\n')
    const frames = {}
    for (const tag of ['P','C']) {
      const lines = kind => rows.filter(row => row.startsWith(tag + kind)).map(row => row.slice(2))
      const snapshots = lines('S')
      if (!snapshots.length) continue
      assert.equal(snapshots.length, 1)
      const state = JSON.parse(snapshots[0])
      const journal = lines('J')
      const before = history[tag]
      assert.deepEqual(journal.slice(0, before.length), before)
      const added = journal.slice(before.length).map(text => JSON.parse(text))
      assert.equal(added[0].event.code, before.length ? 'engine_resumed' : 'machine_started')
      assert.ok(added.every(e => e.trace === state.trace))
      history[tag] = journal
      put(tag + '.step', state.step)
      put(tag + '.snapshot', snapshots[0])
      put(tag + '.history', journal.join('\n'))
      const sent = lines('R').map(row => {
        const at = row.indexOf(' ')
        return {id:row.slice(0,at), body:JSON.parse(row.slice(at+1))}
      })
      if (tag === 'P' && sent.length) put('call', sent[0].id)
      frames[tag] = {state, sent, events:added.map(e => e.event.code)}
    }
    return frames
  }
}

function begin(operation) {
  const step = pair(operation)
  const {P} = step('start', 1000, JSON.stringify({operation}))
  assert.equal(P.state.state.state, 'WAITING')
  assert.equal(P.state.state.data.fields.operation_id, operation)
  assert.deepEqual(P.sent, [])
  return step
}

let board
try {
  const cancelled = begin('cancelled')('cancel', 1100)
  assert.equal(cancelled.P.state.state.state, 'CANCELLED')
  assert.equal(cancelled.P.state.final_code, 'Cancelled')
  assert.deepEqual(cancelled.P.sent, [])
  assert.equal(cancelled.C, undefined)

  // The child must reject an answer for another operation. The parent must see a refusal.
  const foreign = begin('T-control')
  const active = foreign('confirm', 1100)
  const rejected = foreign('answer', 1200,
    JSON.stringify({operation:'T-other', status:'approved', revision:1}), active.C.sent[0].id)
  assert.equal(rejected.C.state.state.state, 'MISMATCH')
  const failed = foreign('relay', 1300)
  assert.equal(failed.P.state.state.state, 'CHILD_FAILED')
  assert.equal(failed.P.state.final_kind, 'refusal')
  assert.equal(failed.P.state.final_code, 'NoResult')
  assert.deepEqual(failed.P.state.open_requests, [])

  board = await openBoard(resolve(js), root)
  const entries = [await board.propose(0), await board.propose(1)]
  const jobs = entries.map(entry => {
    const operation = 'T-' + entry.id
    const step = begin(operation)
    const {P,C} = step('confirm', 1100)
    assert.equal(P.state.state.state, 'CALLING')
    assert.deepEqual(P.sent.map(r => r.id), ['commit-1'])
    assert.equal(C.state.trace, P.state.trace + '/commit-1')
    assert.equal(C.state.state.data.fields.operation_id, operation)
    assert.deepEqual(C.sent.map(r => r.id), ['executor-1'])
    assert.deepEqual(C.sent[0].body.fields, {operation, expected_revision:entry.revision})
    return {operation, step, entry, initial:C.sent[0].body}
  })
  assert.deepEqual(await Promise.all(jobs.map(j => board.settle(j.entry.id, true))), [undefined,undefined])
  await board.stop()
  board = undefined
  const disk = join(root, 'approvals.json')
  const bytes = readFileSync(disk, 'utf8')
  const saved = JSON.parse(bytes)
  assert.equal(saved.board.revision, 1)
  board = await openBoard(resolve(js), root)
  const outcomes = []
  for (const {step, operation, initial, entry} of jobs) {
    assert.deepEqual(step('pump', 6099).C.sent, [])
    const retry = step('pump', 6100).C
    assert.deepEqual(retry.sent, [{id:'executor-2', body:initial}])
    const late = step('answer', 6101, 'late', 'executor-1').C
    assert.ok(late.events.includes('reply_discarded'))
    assert.deepEqual(late.state.open_requests.map(r => r.id), ['executor-2'])
    const {code, body} = await board.settle(entry.id)
    assert.deepEqual(saved.receipts[entry.id], {signal:'confirm', code, body})
    assert.equal(body.id, entry.id)
    assert.equal(body.status, code === 200 ? 'approved' : 'conflict')
    const receipt = {operation:'T-' + body.id, status:body.status, revision:body.board.revision}
    const done = step('answer', 6200, JSON.stringify(receipt), retry.sent[0].id)
    assert.equal(done.P, undefined)
    assert.equal(done.C.state.state.state, code === 200 ? 'APPLIED' : 'CONFLICT')
    assert.deepEqual(done.C.state.open_requests, [])
    // Recover the finished child in a fresh process, then relay its actual outcome.
    const {P,C} = step('relay', 6300)
    assert.deepEqual(C.sent, [])
    assert.deepEqual(C.state.state, done.C.state.state)
    assert.equal(C.state.final_text, done.C.state.final_text)
    assert.equal(P.state.state.state, code === 200 ? 'APPROVED' : 'CONFLICT')
    assert.equal(P.state.final_text, body.status + ':' + operation + (code === 409 ? ':1' : ''))
    assert.equal(P.state.state.data.fields.child_revision, 1)
    assert.equal(P.state.final_kind, 'answer')
    assert.deepEqual(P.state.open_requests, [])
    assert.deepEqual(P.sent, [])
    assert.ok(P.events.includes('machine_finished'))
    const duplicate = step('relay', 6400)
    assert.deepEqual(duplicate.P.state.state, P.state.state)
    assert.equal(duplicate.P.state.final_text, P.state.final_text)
    assert.deepEqual(duplicate.P.sent, [])
    assert.deepEqual(duplicate.C.sent, [])
    assert.ok(!duplicate.P.events.includes('machine_finished'))
    outcomes.push(body.status)
  }
  assert.deepEqual(outcomes.sort(), ['approved','conflict'])
  assert.equal(readFileSync(disk, 'utf8'), bytes)
  console.log('Nested calls, lost replies, recovery, replay and cancellation passed')
} finally {
  await board?.stop()
  rmSync(root, {recursive:true, force:true})
}
