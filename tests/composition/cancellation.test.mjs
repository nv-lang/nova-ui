// Host contract experiment. The real board and the coordinator have independent commits.
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openBoard} from '../native-commit/board.mjs'

const js = process.env.ALULA_JS

// One row per opening. The same conditional UPDATE fixes the outcome and queues stop.
function coordinator(path) {
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS calls(
    id TEXT PRIMARY KEY, proposal INTEGER NOT NULL,
    outcome TEXT NOT NULL DEFAULT 'open',
    stop TEXT NOT NULL DEFAULT 'none', evidence TEXT
  )`)
  const get = id => db.prepare('SELECT * FROM calls WHERE id=?').get(id)
  return {
    close: () => db.close(),
    open(id, proposal) {
      db.prepare('INSERT INTO calls(id,proposal) VALUES (?,?)').run(id, proposal)
    },
    get,
    cancel(id) {
      db.prepare("UPDATE calls SET outcome='cancelled', stop='pending' WHERE id=? AND outcome='open'").run(id)
      return get(id).outcome
    },
    pending() {
      return db.prepare("SELECT id FROM calls WHERE stop='pending'").all().map(row => row.id)
    },
    acknowledge(id) {
      db.prepare("UPDATE calls SET stop='acked' WHERE id=? AND stop='pending'").run(id)
    },
    result(id, receipt) {
      assert.equal(receipt.id, get(id).proposal, 'wrong proposal')
      assert.ok(['approved', 'conflict'].includes(receipt.status))
      const evidence = JSON.stringify(receipt)
      db.prepare(`UPDATE calls SET evidence=?,
        outcome=CASE WHEN outcome='open' THEN ? ELSE outcome END
        WHERE id=? AND evidence IS NULL`).run(evidence, receipt.status, id)
      const saved = get(id)
      if (saved.evidence !== evidence) throw new Error('conflicting receipt')
      return saved.outcome
    }
  }
}

for (const cancelFirst of [true, false]) {
  test(cancelFirst ? 'cancel wins after the effect' : 'result wins before cancellation',
    {skip: !js && 'set ALULA_JS', timeout:30000}, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'kanban-stop-'))
      const path = join(dir, 'calls.db')
      let writer, rival, board, endpoint
      try {
        writer = coordinator(path)
        rival = coordinator(path)
        board = await openBoard(js, dir)
        const proposal = await board.propose(0)
        const id = 'board-A/1/child-1'
        writer.open(id, proposal.id)
        // The operation completed on the server but the caller never received the body.
        assert.equal(await board.settle(proposal.id, true), undefined)
        await board.stop()
        board = undefined
        if (cancelFirst) {
          assert.equal(rival.cancel(id), 'cancelled')
          writer.close()
          rival.close()
          writer = coordinator(path)
          rival = coordinator(path)
          assert.deepEqual(writer.pending(), [id])
          assert.equal(writer.get(id).evidence, null)
          // A separate receiver remembers a stop even if its ACK is lost.
          endpoint = new DatabaseSync(join(dir, 'endpoint.db'))
          endpoint.exec('CREATE TABLE stopped(id TEXT PRIMARY KEY)')
          const stop = key => endpoint.prepare('INSERT OR IGNORE INTO stopped VALUES (?)').run(key).changes
          assert.equal(stop(writer.pending()[0]), 1)
          writer.close()
          writer = coordinator(path)
          assert.equal(stop(writer.pending()[0]), 0)
          writer.acknowledge(id)
          assert.equal(writer.get(id).stop, 'acked')
          assert.equal(writer.get(id).evidence, null)
        }

        board = await openBoard(js, dir)
        const newer = await board.propose(1, 1)
        const next = 'board-A/2/child-1'
        writer.open(next, newer.id)
        // Reconcile by reading the receipt, never by resubmitting the lost command.
        const state = await board.state()
        const receipt = state.receipts[proposal.id].body
        assert.equal(receipt.status, 'approved')
        assert.equal(state.board.revision, 1)
        assert.equal(state.board.phases[0], 'InProgress')
        assert.throws(() => writer.result(next, receipt), /wrong proposal/)
        const expected = cancelFirst ? 'cancelled' : 'approved'
        assert.equal(writer.result(id, receipt), expected)
        assert.equal(rival.cancel(id), expected)
        assert.equal(rival.result(id, receipt), expected)
        assert.throws(() => rival.result(id, {...receipt, status:'conflict'}), /conflicting receipt/)
        assert.deepEqual(JSON.parse(writer.get(id).evidence), receipt)
        assert.deepEqual(writer.pending(), [])
        assert.equal(writer.get(id).stop, cancelFirst ? 'acked' : 'none')
        assert.equal(writer.get(next).outcome, 'open')
        assert.equal(writer.get(next).evidence, null)
        assert.deepEqual((await board.state()).board, state.board)
      } finally {
        await board?.stop()
        writer?.close()
        rival?.close()
        endpoint?.close()
        rmSync(dir, {recursive:true, force:true})
      }
    })
}
