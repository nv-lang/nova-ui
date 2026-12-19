import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {openBoard} from '../native-commit/board.mjs'

const alulaDir = process.env.ALULA_JS

/** Everything that identifies the snapshot on disk: content, inode and exact modification time. */
function onDisk(file) {
  const {ino, mtimeNs, size} = statSync(file, {bigint: true})
  return {content: readFileSync(file, 'utf8'), ino: String(ino), mtimeNs: String(mtimeNs), size: String(size)}
}

/** Two cards settle against the same revision; whichever confirm the host takes first wins. */
async function race(t, lose) {
  const dir = mkdtempSync(join(tmpdir(), 'concurrent-commit-board-'))
  const file = resolve(dir, 'approvals.json')
  let board
  // The removal runs after the body, so the finally below has stopped any host first.
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  try {
    board = await openBoard(alulaDir, dir)
    const first = await board.propose(0)
    const second = await board.propose(1)
    assert.deepEqual(first, {id:1, revision:0, card:0, event:'Start', status:'pending'})
    assert.deepEqual(second, {id:2, revision:0, card:1, event:'Start', status:'pending'})
    assert.equal((await board.state()).board.revision, 0)

    // Both confirmations race; the loser is answered with a conflict instead of moving the board.
    const answers = await Promise.all([board.settle(first.id, lose), board.settle(second.id, lose)])
    if (lose) assert.deepEqual(answers, [undefined, undefined])
    const settled = onDisk(file)
    const receipts = JSON.parse(settled.content).receipts
    assert.deepEqual(Object.keys(receipts).sort(), ['1', '2'])
    const winner = receipts[1].code === 200 ? 0 : 1
    const loser = 1 - winner
    if (!lose) {
      assert.equal(answers[winner].code, 200)
      assert.equal(answers[loser].code, 409)
    }
    for (const [id, answer] of [[first.id, answers[0]], [second.id, answers[1]]]) {
      const receipt = receipts[id]
      assert.equal(receipt.signal, 'confirm')
      if (answer) assert.deepEqual(answer, {code: receipt.code, body: receipt.body})
    }
    const won = receipts[winner + 1]
    assert.equal(won.code, 200)
    assert.equal(won.body.status, 'approved')
    assert.equal(won.body.board.revision, 1)
    assert.equal(won.body.board.phases[winner], 'InProgress')
    assert.equal(won.body.board.phases[loser], 'Todo')
    const lost = receipts[loser + 1]
    assert.equal(lost.code, 409)
    assert.equal(lost.body.status, 'conflict')
    assert.deepEqual(lost.body.board, won.body.board)
    await board.stop()
    board = undefined

    // A restart on the same directory replays both stored receipts instead of writing again.
    board = await openBoard(alulaDir, dir)
    const replay = await Promise.all([board.settle(first.id), board.settle(second.id)])
    assert.deepEqual(replay, [
      {code: won.code, body: won.body},
      {code: lost.code, body: lost.body}
    ])
    assert.deepEqual(await board.confirm(winner + 1), won.body)
    await assert.rejects(board.confirm(loser + 1), /confirm answered 409/)
    const state = await board.state()
    assert.deepEqual(state.board, won.body.board)
    assert.deepEqual(state.entries.map(entry => entry.status), winner === 0 ? ['approved', 'conflict'] : ['conflict', 'approved'])
    assert.deepEqual(onDisk(file), settled)
  } finally {
    await board?.stop()
  }
}

test('two cards settle concurrently and both receipts replay after a restart', {
  skip: !alulaDir && 'set ALULA_JS',
  timeout: 120_000
}, async t => race(t, false))

test('two lost concurrent receipts replay from disk after a restart', {
  skip: !alulaDir && 'set ALULA_JS',
  timeout: 120_000
}, async t => race(t, true))
