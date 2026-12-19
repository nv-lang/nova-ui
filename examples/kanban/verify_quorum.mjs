// Usage: node examples/kanban/verify_quorum.mjs ALULA_JS
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {request as httpRequest} from 'node:http'
import {once} from 'node:events'
import {mkdir, mkdtemp, readFile, rename, rm, stat} from 'node:fs/promises'
import {createServer} from 'node:net'
import {homedir} from 'node:os'
import {join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

const alula = process.argv[2] ?? process.env.ALULA_JS
if (!alula) throw new Error('Usage: node examples/kanban/verify_quorum.mjs ALULA_JS')

const host = '127.0.0.1'
const hostScript = fileURLToPath(new URL('./approval-host.mjs', import.meta.url))
const scratch = join(homedir(), '.bb-scratch')
const dir = await mkdtemp(join(scratch, 'kanban-quorum-'))
const snapshot = join(dir, 'approvals.json')
const roles = ['code', 'design', 'docs']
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

async function view() {
  return request('', [200])
}

async function propose(revision, card, event, mode) {
  const entry = await request('', [201], mode ? {revision, card, event, mode} : {revision, card, event})
  assert.ok(Number.isSafeInteger(entry.id) && entry.id > 0, 'proposal must have a positive numeric ID')
  assert.deepEqual(entry, {id: entry.id, revision, card, event, status: 'pending'})
  const current = await view()
  assert.deepEqual(current.entries.find(item => item.id === entry.id), entry, 'proposal in GET /approvals')
  return entry
}

function proposeGroup(revision, card, event) {
  return propose(revision, card, event, 'quorum')
}

async function group(id) {
  const {votes, closed, decision} = (await view()).groups[id]
  assert.ok(votes && decision, `group ${id} in GET /approvals`)
  return {votes, closed: [...closed].sort(), decision}
}

function expectGroup(actual, votes, closed, decision) {
  assert.deepEqual(actual, {votes, closed: [...closed].sort(), decision})
}

async function castVote(entry, role, vote, statuses) {
  const path = `/${entry.id}/vote`
  const response = await fetch(base + path, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({role, vote}), signal: AbortSignal.timeout(5000)
  })
  const raw = await response.text()
  assert.ok(statuses.includes(response.status),
    `POST /approvals${path} ${role}:${vote}: expected HTTP ${statuses.join(' or ')}, got ${response.status} ${raw}`)
  return JSON.parse(raw)
}

// A counted vote is reread: the board moves only on approval, the rest of the group is closed.
async function checkVote(result, entry, status, revision, phases) {
  const current = await view()
  assert.deepEqual(result, {id: entry.id, group: current.groups?.[entry.id], status}, 'vote receipt against GET')
  assert.deepEqual(current.entries.find(item => item.id === entry.id), {...entry, status}, 'group in the queue')
  assert.equal(current.board.revision, revision)
  if (phases) assert.deepEqual(current.board, {revision, phases})
  return result
}

function checkSingle(result, entry, status) {
  const {board, ...record} = result
  assert.deepEqual(record, {...entry, status})
}

async function expired(entry) {
  const end = Date.now() + 6000
  while (Date.now() < end) {
    const current = await view()
    if (current.entries.find(item => item.id === entry.id)?.status === 'expired') return current
    await delay(50)
  }
  assert.fail('The host did not expire the group on its own')
}

const initial = {
  revision: 0,
  phases: ['Todo', 'Todo', 'Todo', 'InProgress', 'InProgress', 'InProgress', 'Done', 'Done']
}
const started = card => ({revision: 1, phases: initial.phases.map((phase, i) => i === card ? 'InProgress' : phase)})

try {
  await startHost()
  assert.deepEqual((await view()).board, initial)

  // A proposal without mode stays single: confirm settles it, the queue has no group for it.
  const single = await propose(0, 0, 'Start')
  assert.equal((await view()).groups?.[single.id], undefined, 'single proposal has no group')
  const current = await view()
  assert.equal(current.entries.find(item => item.id === single.id).status, 'pending')

  // All three roles are open at once.
  const approved = await proposeGroup(0, 1, 'Start')
  expectGroup(await group(approved.id), {}, [], 'Pending')
  await request(`/${approved.id}/confirm`, [409], {})
  for (const body of [{role:'lead', vote:'yes'}, {role:'design', vote:'maybe'}, {role:'design', vote:'unknown'},
    {role:'design'}, {vote:'yes'}, {role:'design', vote:'yes', extra:1}]) {
    await request(`/${approved.id}/vote`, [400, 413], body)
  }
  expectGroup(await group(approved.id), {}, [], 'Pending')

  // The first vote only counts; the same vote again returns the original receipt, a change is refused.
  const first = await checkVote(await castVote(approved, 'design', 'yes', [200]), approved, 'pending', 0)
  expectGroup(first.group, {design:'yes'}, [], 'Pending')
  assert.deepEqual(await castVote(approved, 'design', 'yes', [200]), first)
  await castVote(approved, 'design', 'no', [409])
  expectGroup(await group(approved.id), {design:'yes'}, [], 'Pending')

  // The second equal vote approves and closes the role that never answered.
  const second = await checkVote(await castVote(approved, 'code', 'yes', [200]), approved, 'approved', 1,
    started(1).phases)
  expectGroup(second.group, {design:'yes', code:'yes'}, ['docs'], 'Approve')
  assert.deepEqual(await castVote(approved, 'design', 'yes', [200]), first)
  assert.deepEqual(await castVote(approved, 'code', 'yes', [200]), second)
  await castVote(approved, 'docs', 'yes', [409])
  await castVote(approved, 'docs', 'no', [409])
  await request(`/${approved.id}/confirm`, [409], {})
  await request(`/${approved.id}/cancel`, [409], {})
  checkSingle(await request(`/${single.id}/confirm`, [409], {}), single, 'conflict')

  // Votes and receipts survive SIGKILL.
  await stopHost()
  await startHost()
  expectGroup(await group(approved.id), {design:'yes', code:'yes'}, ['docs'], 'Approve')
  assert.deepEqual(await castVote(approved, 'design', 'yes', [200]), first)
  assert.deepEqual(await castVote(approved, 'code', 'yes', [200]), second)
  assert.deepEqual((await view()).board, started(1))
  console.log('Single proposal unchanged, quorum approved by two votes, duplicates replayed across restart')

  // One yes and one no reject.
  const rejected = await proposeGroup(1, 2, 'Start')
  const rejectFirst = await checkVote(await castVote(rejected, 'design', 'yes', [200]), rejected, 'pending', 1)
  await checkVote(await castVote(rejected, 'code', 'no', [200]), rejected, 'pending', 1)
  await castVote(rejected, 'docs', 'no', [200])
  expectGroup(await group(rejected.id), {design:'yes', code:'no', docs:'no'}, [], 'Reject')
  await stopHost()
  await startHost()
  expectGroup(await group(rejected.id), {design:'yes', code:'no', docs:'no'}, [], 'Reject')
  assert.deepEqual(await castVote(rejected, 'design', 'yes', [200]), rejectFirst)
  assert.deepEqual((await view()).board, started(1))
  console.log('Disagreement kept every vote and the third vote closed the group as Reject')

  // Concurrent yes and no: exactly one is counted and decides, the other is late.
  const race = await proposeGroup(2, 3, 'Start')
  await castVote(race, 'design', 'yes', [200])
  const options = [['code', 'yes', 'approved', 'Approve', 'docs'], ['docs', 'no', 'rejected', 'Reject', 'code']]
  const ballots = await Promise.all(options.map(([role, vote]) => castVote(race, role, vote, [200, 409])))
  assert.equal(ballots.filter(ballot => ballot.status !== 409).length, 1)
  const winner = ballots[0].status === 'approved' ? 0 : ballots[1].status === 'rejected' ? 1 : -1
  assert.ok(winner >= 0, `one deciding vote, got ${JSON.stringify(ballots)}`)
  const [role, vote, status, decision, closed] = options[winner]
  expectGroup(await checkVote(ballots[winner], race, status, winner === 0 ? 3 : 2,
    winner === 0 ? started(3).phases : undefined).group, {design:'yes', [role]:vote}, [closed], decision)
  await castVote(race, options[1 - winner][0], options[1 - winner][1], [409])
  console.log(`Concurrent votes: ${role}:${vote} decided, ${closed} closed`)

  // The same role twice at once is one vote with one receipt.
  const double = await proposeGroup(3, 4, 'Start')
  const twins = await Promise.all([1, 2].map(() => castVote(double, 'docs', 'no', [200])))
  assert.deepEqual(twins[0], twins[1])
  expectGroup(await checkVote(twins[0], double, 'pending', 3).group, {docs:'no'}, [], 'Pending')

  // Two yes votes on a stale revision end the group as a board conflict.
  await request(`/${double.id}/cancel`, [200], {})
  expectGroup(await group(double.id), {docs:'no'}, ['code', 'design'], 'Cancelled')
  const blocker = await propose(3, 5, 'Start')
  checkSingle(await request(`/${blocker.id}/confirm`, [200], {}), blocker, 'approved')
  const conflict = await proposeGroup(4, 6, 'Start')
  await checkVote(await castVote(conflict, 'design', 'yes', [200]), conflict, 'pending', 4)
  const clashed = await castVote(conflict, 'code', 'yes', [409])
  expectGroup(await checkVote(clashed, conflict, 'conflict', 4).group, {design:'yes', code:'yes'}, ['docs'], 'Approve')
  await castVote(conflict, 'docs', 'no', [409])
  await stopHost()
  await startHost()
  assert.deepEqual(await castVote(conflict, 'code', 'yes', [409]), clashed)
  expectGroup(await group(conflict.id), {design:'yes', code:'yes'}, ['docs'], 'Approve')
  assert.equal((await view()).board.revision, 5)
  console.log('Same-role race counted once, stale group kept both votes and ended as conflict')

  // A directory at the destination prevents replacement of the snapshot: the vote is not counted.
  const rolled = await proposeGroup(5, 1, 'Return')
  const backup = snapshot + '.saved'
  await rename(snapshot, backup)
  try {
    await mkdir(snapshot)
    await castVote(rolled, 'design', 'yes', [500, 503])
  } finally {
    await rm(snapshot, {recursive: true, force: true})
    await rename(backup, snapshot)
  }
  expectGroup(await group(rolled.id), {}, [], 'Pending')
  await checkVote(await castVote(rolled, 'design', 'yes', [200]), rolled, 'pending', 5)
  await request(`/${rolled.id}/cancel`, [200], {})
  expectGroup(await group(rolled.id), {design:'yes'}, ['code', 'docs'], 'Cancelled')
  await castVote(rolled, 'code', 'yes', [409])
  await request(`/${rolled.id}/confirm`, [409], {})
  await request(`/${rolled.id}/extend`, [409], {timer_rev:1, ttl_ms:5000})
  await stopHost()
  await startHost()
  expectGroup(await group(rolled.id), {design:'yes'}, ['code', 'docs'], 'Cancelled')
  assert.equal((await view()).board.revision, 5)
  console.log('Failed vote left no trace, cancel kept the cast vote and closed the rest across restart')

  // Lose the receipt after the server has committed, before the client reads it.
  const lost = await proposeGroup(5, 7, 'Reopen')
  const attempt = httpRequest(base + '/' + lost.id + '/vote', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(5000)
  })
  const response = once(attempt, 'response')
  attempt.end(JSON.stringify({role:'docs', vote:'no'}))
  const [unread] = await response
  unread.destroy()
  assert.equal(unread.statusCode, 200)
  await stopHost()
  const committed = await readFile(snapshot, 'utf8')
  const originalFile = await stat(snapshot, {bigint: true})
  const saved = JSON.parse(committed)
  assert.equal(saved.board.revision, 5)
  assert.deepEqual(saved.groups?.[lost.id]?.votes, {docs:'no'})
  await startHost()
  const replayed = await castVote(lost, 'docs', 'no', [200])
  expectGroup(await checkVote(replayed, lost, 'pending', 5).group, {docs:'no'}, [], 'Pending')
  assert.equal(await readFile(snapshot, 'utf8'), committed)
  // Even a byte-identical commit would replace the file via rename.
  assert.equal((await stat(snapshot, {bigint: true})).ino, originalFile.ino)
  await castVote(lost, 'docs', 'yes', [409])
  await checkVote(await castVote(lost, 'code', 'no', [200]), lost, 'rejected', 5)
  expectGroup(await group(lost.id), {code:'no', docs:'no'}, ['design'], 'Reject')
  assert.deepEqual(await castVote(lost, 'docs', 'no', [200]), replayed)
  console.log('Lost vote receipt recovered after restart without changing the snapshot')

  // Expiry closes a group with and without votes; the deadline can be extended first.
  await stopHost()
  await startHost(700)
  const timed = await proposeGroup(5, 1, 'Return')
  const partial = await proposeGroup(5, 2, 'Return')
  await castVote(partial, 'code', 'yes', [200])
  const path = `/${timed.id}/extend`
  const original = (await view()).deadlines[timed.id]
  assert.equal(original.timer_rev, 1)
  await request(path, [400], {timer_rev: original.timer_rev, ttl_ms: 0})
  await request(path, [409], {timer_rev: original.timer_rev, ttl_ms: 1})
  await request(path, [200], {timer_rev: original.timer_rev, ttl_ms: 5000})
  const nextDeadline = (await view()).deadlines[timed.id]
  assert.equal(nextDeadline.timer_rev, 2)
  assert.ok(nextDeadline.deadline > original.deadline)
  await request(path, [409], {timer_rev: original.timer_rev, ttl_ms: 10000})
  await expired(partial)
  expectGroup(await group(partial.id), {code:'yes'}, ['design', 'docs'], 'Expired')
  await castVote(partial, 'design', 'yes', [409])
  await request(`/${partial.id}/extend`, [409], {timer_rev: 1, ttl_ms: 10000})
  await delay(Math.max(0, nextDeadline.deadline - Date.now()) + 150)
  await expired(timed)
  expectGroup(await group(timed.id), {}, ['code', 'design', 'docs'], 'Expired')
  await castVote(timed, 'design', 'no', [409])
  await stopHost()
  await startHost(60000)
  expectGroup(await group(timed.id), {}, ['code', 'design', 'docs'], 'Expired')
  expectGroup(await group(partial.id), {code:'yes'}, ['design', 'docs'], 'Expired')
  assert.equal((await view()).board.revision, 5)
  console.log('Group extended once, then expired with and without votes, unchanged across restart')
  console.log('Quorum votes, early outcomes, disagreement, conflict, rollback, cancel and restart OK')
} finally {
  await stopHost()
  await rm(dir, {recursive: true, force: true})
}
