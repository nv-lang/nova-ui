import assert from 'node:assert/strict'
import {readFileSync, statSync} from 'node:fs'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {openBoard} from './board.mjs'

const alulaDir = process.env.ALULA_JS

/** Everything that identifies the snapshot on disk: content, inode and exact modification time. */
function onDisk(file) {
  const {ino, mtimeNs, size} = statSync(file, {bigint: true})
  return {content: readFileSync(file, 'utf8'), ino: String(ino), mtimeNs: String(mtimeNs), size: String(size)}
}

test('lost confirm receipt is replayed from disk after a restart', {
  skip: !alulaDir && 'set ALULA_JS',
  timeout: 120_000
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'native-commit-board-'))
  const file = resolve(dir, 'approvals.json')
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  let board = await openBoard(alulaDir, dir)
  t.after(() => board.stop())
  const proposal = await board.propose()
  assert.equal(proposal.id, 1)
  assert.equal(proposal.status, 'pending')
  assert.equal((await board.state()).board.revision, 0)

  // The confirm reaches the host, but the reply is dropped before its body is read.
  assert.equal(await board.confirm(proposal.id, true), undefined)
  const settled = onDisk(file)
  const receipt = JSON.parse(settled.content).receipts[proposal.id]
  assert.equal(receipt.signal, 'confirm')
  assert.equal(receipt.code, 200)
  assert.equal(receipt.body.status, 'approved')
  assert.equal(receipt.body.board.revision, 1)
  await board.stop()

  // A restart on the same directory replays the stored receipt instead of writing again.
  board = await openBoard(alulaDir, dir)
  assert.deepEqual(await board.confirm(proposal.id), receipt.body)
  const state = await board.state()
  assert.equal(state.board.revision, 1)
  assert.equal(state.entries[0].status, 'approved')
  assert.deepEqual(onDisk(file), settled)
  await assert.rejects(board.confirm(proposal.id + 1, true), /confirm answered 409/)
  await assert.rejects(board.confirm(proposal.id + 1), /confirm answered 409/)
  await board.stop()
})

test('a host that cannot start rejects openBoard', {
  skip: !alulaDir && 'set ALULA_JS'
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'native-commit-board-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  let board
  // A host that starts against the odds must not outlive the assertion.
  t.after(() => board?.stop())
  await assert.rejects(async () => (board = await openBoard(resolve(dir, 'missing-alula'), dir)), /exited early \(1\): [\s\S]*ERR_MODULE_NOT_FOUND/)
})
