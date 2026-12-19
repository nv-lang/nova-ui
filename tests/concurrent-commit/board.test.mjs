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

/**
 * Two cards settle against the same revision; whichever confirm the host takes first wins.
 * `reverse` sends the confirmations in the opposite order, so either card can be the one sent first.
 */
async function race(t, lose, reverse) {
  const dir = mkdtempSync(join(tmpdir(), 'concurrent-commit-board-'))
  const file = resolve(dir, 'approvals.json')
  let board
  // The removal runs after the body, so the finally below has stopped any host first.
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  try {
    board = await openBoard(alulaDir, dir)
    const cards = [0, 1]
    const proposals = [await board.propose(0), await board.propose(1)]
    assert.deepEqual(proposals, cards.map(card => ({id: card + 1, revision: 0, card, event: 'Start', status: 'pending'})))
    assert.equal((await board.state()).board.revision, 0)

    // Promise.all answers in launch order, whichever card that is; each answer is matched by proposal id.
    const launch = reverse ? proposals.slice().reverse() : proposals

    // Both confirmations race; the loser is answered with a conflict instead of moving the board.
    const answers = await Promise.all(launch.map(({id}) => board.settle(id, lose)))
    if (lose) assert.deepEqual(answers, [undefined, undefined])
    const settled = onDisk(file)
    const receipts = JSON.parse(settled.content).receipts
    assert.deepEqual(Object.keys(receipts).sort(), ['1', '2'])
    const winner = receipts[1].code === 200 ? 1 : 2
    const loser = 3 - winner
    t.diagnostic(`${reverse ? 'reverse' : 'forward'} launch, lost=${lose}: card ${winner - 1} won`)
    launch.forEach(({id}, at) => {
      const receipt = receipts[id]
      assert.equal(receipt.signal, 'confirm')
      // Every receipt answers the proposal it was stored for.
      assert.equal(receipt.body.id, id)
      assert.equal(receipt.body.card, id - 1)
      if (answers[at]) assert.deepEqual(answers[at], {code: receipt.code, body: receipt.body})
    })
    const won = receipts[winner]
    assert.equal(won.code, 200)
    assert.equal(won.body.status, 'approved')
    assert.equal(won.body.board.revision, 1)
    assert.equal(won.body.board.phases[winner - 1], 'InProgress')
    assert.equal(won.body.board.phases[loser - 1], 'Todo')
    const lost = receipts[loser]
    assert.equal(lost.code, 409)
    assert.equal(lost.body.status, 'conflict')
    assert.deepEqual(lost.body.board, won.body.board)
    await board.stop()
    board = undefined

    // A restart on the same directory replays both stored receipts instead of writing again.
    board = await openBoard(alulaDir, dir)
    const replay = await Promise.all(launch.map(({id}) => board.settle(id)))
    launch.forEach(({id}, at) => assert.deepEqual(replay[at], {code: receipts[id].code, body: receipts[id].body}))
    assert.deepEqual(await board.confirm(winner), won.body)
    await assert.rejects(board.confirm(loser), /confirm answered 409/)
    const state = await board.state()
    assert.deepEqual(state.board, won.body.board)
    assert.deepEqual(state.entries.map(entry => entry.status), proposals.map(({id}) => receipts[id].body.status))
    assert.deepEqual(onDisk(file), settled)
  } finally {
    await board?.stop()
  }
}

for (const lose of [false, true]) {
  for (const reverse of [false, true]) {
    test(`${lose ? 'lost' : 'read'} concurrent receipts replay after a restart (${reverse ? 'reverse' : 'forward'} launch)`, {
      skip: !alulaDir && 'set ALULA_JS',
      timeout: 120_000
    }, async t => race(t, lose, reverse))
  }
}

