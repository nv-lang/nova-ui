// Usage: node examples/kanban/verify_shared.mjs ALULA_JS
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {request as httpRequest} from 'node:http'
import {once} from 'node:events'
import {mkdir, mkdtemp, stat, readFile, writeFile, rename, rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

const alula = process.argv[2] ?? process.env.ALULA_JS
if (!alula) throw new Error('Usage: node examples/kanban/verify_shared.mjs ALULA_JS')

const host = '127.0.0.1'
const hostScript = fileURLToPath(new URL('./approval-host.mjs', import.meta.url))
const dir = await mkdtemp(join(tmpdir(), 'kanban-shared-'))
const snapshot = join(dir, 'approvals.json')
let server
let stopped
let base

async function startHost(ttl = 0) {
  const probe = createServer().listen(0, host)
  await once(probe, 'listening')
  const {port} = probe.address()
  const released = once(probe, 'close')
  probe.close()
  await released
  base = `http://${host}:${port}/approvals`
  server = spawn(process.execPath, [hostScript, resolve(alula), snapshot, String(port)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {...process.env, APPROVAL_TTL_MS: String(ttl)}
  })
  stopped = once(server, 'close')
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error('approval-host exited during startup')
    }
    try {
      const response = await fetch(base, {signal: AbortSignal.timeout(500)})
      await response.arrayBuffer()
      return
    } catch {
      await delay(50)
    }
  }
  throw new Error('Timed out waiting for approval-host')
}

async function stopHost() {
  if (!server) return
  server.kill('SIGKILL')
  await stopped
  server = undefined
}

async function request(path, statuses, body) {
  const method = body === undefined ? 'GET' : 'POST'
  const response = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  })
  const raw = await response.text()
  assert.ok(statuses.includes(response.status),
    `${method} /approvals${path}: expected HTTP ${statuses.join(' or ')}, got ${response.status} ${raw}`)
  return JSON.parse(raw)
}

async function propose(revision, card, event) {
  const entry = await request('', [201], {revision, card, event})
  assert.ok(Number.isSafeInteger(entry.id) && entry.id > 0, 'proposal must have a positive numeric ID')
  assert.deepEqual(entry, {id: entry.id, revision, card, event, status: 'pending'})
  return entry
}

function settle(entry, action, statuses = [200]) {
  return request(`/${entry.id}/${action}`, statuses, {})
}

function checkResult(result, entry, status) {
  const {board, ...record} = result
  assert.deepEqual(record, {...entry, status})
}

async function checkState(board, entries, persisted = true) {
  if (persisted) {
    const saved = JSON.parse(await readFile(snapshot, 'utf8'))
    assert.deepEqual(saved.board, board, 'board in snapshot on disk')
    assert.deepEqual(saved.entries.map(entry => entry.id), entries.map(entry => entry.id),
      'approval addresses in snapshot on disk')
  }
  const current = await request('', [200])
  assert.deepEqual(current.board, board, 'board from GET /approvals')
  assert.deepEqual(current.entries.map(({board, ...record}) => record), entries,
    'queue from GET /approvals')
}

const initial = {
  revision: 0,
  phases: ['Todo', 'Todo', 'Todo', 'InProgress', 'InProgress', 'InProgress', 'Done', 'Done']
}

try {
  await startHost()
  await checkState(initial, [], false)
  const move = await propose(0, 0, 'Start')
  const stale = await propose(0, 1, 'Start')
  const abandoned = await propose(0, 2, 'Start')
  assert.equal(new Set([move.id, stale.id, abandoned.id]).size, 3)
  await checkState(initial, [move, stale, abandoned])

  // Recover pending approvals from the same file before another client acts.
  await stopHost()
  await startHost()
  await checkState(initial, [move, stale, abandoned])
  const cancelled = await settle(abandoned, 'cancel')
  checkResult(cancelled, abandoned, 'cancelled')
  await checkState(initial, [move, stale, {...abandoned, status: 'cancelled'}])

  // A directory at the destination prevents replacement of the snapshot.
  const backup = snapshot + '.saved'
  await rename(snapshot, backup)
  try {
    await mkdir(snapshot)
    await settle(move, 'confirm', [500, 503])
  } finally {
    await rm(snapshot, {recursive: true, force: true})
    await rename(backup, snapshot)
  }
  await checkState(initial, [move, stale, {...abandoned, status: 'cancelled'}])

  // Lose the receipt after the server has committed, before the client reads it.
  const firstAttempt = httpRequest(base + '/' + move.id + '/confirm', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    signal: AbortSignal.timeout(5000)
  })
  const response = once(firstAttempt, 'response')
  firstAttempt.end('{}')
  const [unread] = await response
  unread.destroy()
  assert.equal(unread.statusCode, 200)
  await stopHost()
  const committed = await readFile(snapshot, 'utf8')
  const originalFile = await stat(snapshot, {bigint:true})
  const saved = JSON.parse(committed)
  assert.equal(saved.board.revision, 1)
  assert.equal(saved.receipts[move.id].signal, 'confirm')
  await startHost()
  const approved = await settle(move, 'confirm')
  assert.deepEqual(approved, saved.receipts[move.id].body)
  assert.equal(await readFile(snapshot, 'utf8'), committed)
  // Even a byte-identical commit would replace the file via rename.
  assert.equal((await stat(snapshot, {bigint:true})).ino, originalFile.ino)
  console.log('Lost confirmation body recovered after restart without changing the snapshot')
  checkResult(approved, move, 'approved')
  const moved = {revision: 1, phases: ['InProgress', ...initial.phases.slice(1)]}
  await checkState(moved, [{...move, status: 'approved'}, stale, {...abandoned, status: 'cancelled'}])

  const conflict = await settle(stale, 'confirm', [409])
  checkResult(conflict, stale, 'conflict')
  const history = [
    {...move, status: 'approved'},
    {...stale, status: 'conflict'},
    {...abandoned, status: 'cancelled'}
  ]
  assert.deepEqual(await settle(move, 'confirm'), approved)
  await checkState(moved, history)

  await stopHost()
  await startHost()
  await checkState(moved, history)
  assert.deepEqual(await settle(stale, 'confirm', [409]), conflict)

  const next = await propose(1, 0, 'Complete')
  const completed = await settle(next, 'confirm')
  checkResult(completed, next, 'approved')
  assert.deepEqual(await settle(move, 'confirm'), approved)
  await checkState({revision: 2, phases: ['Done', ...initial.phases.slice(1)]},
    [...history, {...next, status: 'approved'}])

  async function expired(entry) {
    const end = Date.now() + 6000
    while (Date.now() < end) {
      const view = await request('', [200])
      if (view.entries.find(item => item.id === entry.id)?.status === 'expired') {
        assert.equal(view.receipts[entry.id].signal, 'expiry')
        assert.equal(view.board.revision, 2)
        return view.receipts[entry.id].body
      }
      await delay(50)
    }
    assert.fail('The host did not expire the proposal on its own')
  }

  await stopHost()
  await startHost(700)
  const timed = await propose(2, 1, 'Start')
  const receipt = await expired(timed)
  assert.deepEqual(await settle(timed, 'confirm', [409]), receipt)

  await stopHost()
  await startHost(60000)
  const interrupted = await propose(2, 2, 'Start')
  await stopHost()
  const disk = JSON.parse(await readFile(snapshot, 'utf8'))
  const previousDeadline = disk.deadlines[interrupted.id]
  disk.deadlines[interrupted.id] = typeof previousDeadline === 'number' ? Date.now() - 1
    : {...previousDeadline, deadline: Date.now() - 1}
  await writeFile(snapshot, JSON.stringify(disk))
  await startHost()
  const recovered = await expired(interrupted)
  assert.deepEqual(await settle(interrupted, 'confirm', [409]), recovered)
  if (process.env.ALULA_NATIVE_MOVE) {
    const final = JSON.parse(await readFile(snapshot, 'utf8'))
    const waiting = disk.native[interrupted.id]
    const ended = final.native[interrupted.id]
    assert.equal(waiting.state, 'Waiting')
    assert.equal(ended.state, 'Expired')
    assert.equal(ended.answer, 'expired')
    assert.deepEqual(ended.journal.slice(0, waiting.journal.length), waiting.journal)
    const newEvents = ended.journal.slice(waiting.journal.length).map(line => JSON.parse(line).event.code)
    assert.ok(newEvents.includes('engine_resumed'))
    assert.ok(newEvents.includes('machine_finished'))
    await stopHost()
    await startHost()
    assert.deepEqual(await settle(interrupted, 'confirm', [409]), recovered)
    const reread = JSON.parse(await readFile(snapshot, 'utf8'))
    assert.deepEqual(reread.native[interrupted.id], ended)
    console.log('Native waiting snapshot, expiry journal and terminal receipt survived restart')
  }
  await stopHost()
  await startHost(1500)
  const extended = await propose(2, 1, 'Start')
  const path = `/${extended.id}/extend`
  const original = await request('', [200])
  const first = original.deadlines[extended.id]
  assert.equal(first.timer_rev, 1)
  const beforeExtend = JSON.parse(await readFile(snapshot, 'utf8'))
  await request(path, [400], {timer_rev:first.timer_rev, ttl_ms:0})
  await request(path, [409], {timer_rev:first.timer_rev, ttl_ms:1})
  const competitors = await Promise.all([1, 2].map(() =>
    request(path, [200, 409], {timer_rev:first.timer_rev, ttl_ms:5000})))
  assert.equal(competitors.filter(result => result.timer_rev === 2).length, 1)
  const afterExtend = JSON.parse(await readFile(snapshot, 'utf8'))
  const nextDeadline = afterExtend.deadlines[extended.id]
  assert.equal(nextDeadline.timer_rev, 2)
  assert.ok(nextDeadline.deadline > first.deadline)
  assert.deepEqual(afterExtend.entries, beforeExtend.entries)
  assert.deepEqual(afterExtend.native, beforeExtend.native)
  assert.deepEqual(afterExtend.board, beforeExtend.board)
  await request(path, [409], {timer_rev: first.timer_rev, ttl_ms:10000})
  await delay(Math.max(0, first.deadline - Date.now()) + 100)
  const between = await request('', [200])
  assert.equal(between.entries.find(entry => entry.id === extended.id).status, 'pending')
  assert.deepEqual(between.deadlines[extended.id], nextDeadline)

  await stopHost()
  await startHost()
  const restored = await request('', [200])
  assert.deepEqual(restored.deadlines[extended.id], nextDeadline)
  const finalReceipt = await expired(extended)
  assert.deepEqual(await settle(extended, 'confirm', [409]), finalReceipt)
  assert.deepEqual(await request(path, [409], {timer_rev: nextDeadline.timer_rev, ttl_ms:10000}), finalReceipt)
  console.log('Same approval extended, stale revision rejected, new deadline survived restart')
  console.log('Background expiry and expired deadline recovery OK')
  console.log('Shared approvals, moves, conflicts, cancellation, rollback and restart OK')
} finally {
  await stopHost()
  await rm(dir, {recursive: true, force: true})
}
