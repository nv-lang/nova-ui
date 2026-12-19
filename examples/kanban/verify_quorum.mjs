// Usage: node examples/kanban/verify_quorum.mjs ALULA_JS
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {Agent, request as httpRequest} from 'node:http'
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
// The global agent keeps sockets alive, and the host closes an idle one after five seconds.
const agent = new Agent({keepAlive: false})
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

function call(path, body) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(base + path, {
      agent,
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : {'Content-Type': 'application/json'},
      signal: AbortSignal.timeout(5000)
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => resolve({status: res.statusCode, raw: Buffer.concat(chunks).toString()}))
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

async function request(path, statuses, body) {
  const method = body === undefined ? 'GET' : 'POST'
  const {status: code, raw} = await call(path, body)
  assert.ok(statuses.includes(code),
    `${method} /approvals${path}: expected HTTP ${statuses.join(' or ')}, got ${code} ${raw}`)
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
  const {status, raw} = await call(path, {role, vote})
  assert.ok(statuses.includes(status),
    `POST /approvals${path} ${role}:${vote}: expected HTTP ${statuses.join(' or ')}, got ${status} ${raw}`)
  return JSON.parse(raw)
}

// The same request with its HTTP status kept next to the body.
async function castVoteCode(entry, role, vote, statuses) {
  const path = `/${entry.id}/vote`
  const {status, raw} = await call(path, {role, vote})
  assert.ok(statuses.includes(status),
    `POST /approvals${path} ${role}:${vote}: expected HTTP ${statuses.join(' or ')}, got ${status} ${raw}`)
  return {code: status, body: JSON.parse(raw)}
}

// A counted vote is reread against GET: the receipt carries the group, the queue carries the board once closed.
async function checkVote(result, entry, status, before, move = false) {
  const current = await view()
  assert.deepEqual(result, {id: entry.id, group: current.groups?.[entry.id], status}, 'vote receipt against GET')
  const record = {...entry, status}
  if (status !== 'pending') record.board = current.board
  assert.deepEqual(current.entries.find(item => item.id === entry.id), record, 'group in the queue')
  const board = current.board
  if (!move) {
    assert.deepEqual(board, before, 'board unchanged')
  } else {
    assert.equal(board.revision, before.revision + 1)
    assert.deepEqual(board.phases.map((phase, i) => i === entry.card || phase === before.phases[i]),
      board.phases.map(() => true), 'only the approved card moved')
  }
  return result
}

// The board is read before the vote, so the comparison never relies on an earlier state.
async function counted(entry, role, vote, status, statuses = [200], move = false) {
  const before = (await view()).board
  return checkVote(await castVote(entry, role, vote, statuses), entry, status, before, move)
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

async function revision() {
  return (await view()).board.revision
}

const initial = {
  revision: 0,
  phases: ['Todo', 'Todo', 'Todo', 'InProgress', 'InProgress', 'InProgress', 'Done', 'Done']
}

try {
  await startHost()
  assert.deepEqual((await view()).board, initial)

  // A proposal without mode stays single: it has no group and refuses votes.
  const single = await propose(0, 0, 'Start')
  assert.equal((await view()).groups?.[single.id], undefined, 'single proposal has no group')
  await request(`/${single.id}/vote`, [409], {role:'design', vote:'yes'})

  // All three roles are open at once; a group is never confirmed directly.
  const approved = await proposeGroup(0, 1, 'Start')
  expectGroup(await group(approved.id), {}, [], 'Pending')
  await request(`/${approved.id}/confirm`, [409], {})
  for (const body of [{role:'lead', vote:'yes'}, {role:'design', vote:'maybe'}, {role:'design', vote:'unknown'},
    {role:'design'}, {vote:'yes'}, {role:'design', vote:'yes', extra:1}]) {
    await request(`/${approved.id}/vote`, [400], body)
  }
  expectGroup(await group(approved.id), {}, [], 'Pending')

  // The first vote only counts; the same vote again returns the original receipt, a change is refused.
  const first = await counted(approved, 'design', 'yes', 'pending', [200])
  expectGroup(first.group, {design:'yes'}, [], 'Pending')
  assert.deepEqual(await castVote(approved, 'design', 'yes', [200]), first)
  await castVote(approved, 'design', 'no', [409])
  expectGroup(await group(approved.id), {design:'yes'}, [], 'Pending')

  // The second equal vote approves and closes the role that never answered.
  const second = await counted(approved, 'code', 'yes', 'approved', [200], true)
  expectGroup(second.group, {design:'yes', code:'yes'}, ['docs'], 'Approve')
  assert.equal(await revision(), 1)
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
  assert.equal(await revision(), 1)
  console.log('Single proposal unchanged, quorum approved by two votes, duplicates replayed across restart')

  // One yes and one no is still open; the third vote decides. The board keeps its revision.
  const rejected = await proposeGroup(await revision(), 2, 'Start')
  const rejectFirst = await counted(rejected, 'design', 'yes', 'pending', [200])
  await counted(rejected, 'code', 'no', 'pending', [200])
  expectGroup(await group(rejected.id), {design:'yes', code:'no'}, [], 'Pending')
  await stopHost()
  await startHost()
  expectGroup(await group(rejected.id), {design:'yes', code:'no'}, [], 'Pending')
  const rejectLast = await counted(rejected, 'docs', 'no', 'rejected', [200])
  expectGroup(rejectLast.group, {design:'yes', code:'no', docs:'no'}, [], 'Reject')
  await castVote(rejected, 'docs', 'yes', [409])
  await request(`/${rejected.id}/confirm`, [409], {})
  await request(`/${rejected.id}/cancel`, [409], {})
  await stopHost()
  await startHost()
  expectGroup(await group(rejected.id), {design:'yes', code:'no', docs:'no'}, [], 'Reject')
  assert.deepEqual(await castVote(rejected, 'design', 'yes', [200]), rejectFirst)
  assert.deepEqual(await castVote(rejected, 'docs', 'no', [200]), rejectLast)
  await request(`/${rejected.id}/cancel`, [409], {})
  assert.equal(await revision(), 1)
  console.log('Disagreement stayed open across restart, the third no rejected without a board change')

  // Two no votes reject on their own.
  const vetoed = await proposeGroup(await revision(), 2, 'Start')
  await counted(vetoed, 'code', 'no', 'pending', [200])
  await counted(vetoed, 'docs', 'no', 'rejected', [200])
  expectGroup(await group(vetoed.id), {code:'no', docs:'no'}, ['design'], 'Reject')
  await request(`/${vetoed.id}/cancel`, [409], {})
  assert.equal(await revision(), 1)
  console.log('Two no votes rejected and closed the role that did not vote')

  // Concurrent yes and no: either order is counted, both leave the group approved.
  const race = await proposeGroup(await revision(), 0, 'Start')
  const raceBoard = (await view()).board
  await castVote(race, 'design', 'yes', [200])
  // Each ballot records its HTTP status next to the body, because a late vote answers with an empty body.
  const order = {}
  const ballots = await Promise.all([['code', 'yes'], ['docs', 'no']].map(async ([role, vote]) => {
    const before = (await view()).board
    const ballot = await castVoteCode(race, role, vote, [200, 409])
    return order[role] = {role, ...ballot, before}
  }))
  const late = order.docs.code === 409
  assert.ok(late || order.docs.code === 200, `docs:no must be counted or late: ${JSON.stringify(ballots)}`)
  assert.equal(order.code.code, 200, 'code:yes is always counted')
  const deciding = await checkVote(order.code.body, race, 'approved', order.code.before, true)
  if (late) {
    expectGroup(deciding.group, {design:'yes', code:'yes'}, ['docs'], 'Approve')
  } else {
    assert.equal(order.docs.body.status, 'pending')
    expectGroup(deciding.group, {design:'yes', code:'yes', docs:'no'}, [], 'Approve')
    assert.equal(order.docs.before.revision, deciding.group && order.code.before.revision)
  }
  await castVote(race, 'code', 'yes', [200])
  await castVote(race, 'docs', 'no', late ? [409] : [200])
  console.log(late ? 'Concurrent votes: code:yes decided, docs:no was late'
    : 'Concurrent votes: docs:no counted, then code:yes decided')

  // The other order in slow motion: a counted no stays in the votes when yes decides.
  const sequenced = await proposeGroup(await revision(), 2, 'Start')
  await castVote(sequenced, 'design', 'yes', [200])
  expectGroup((await counted(sequenced, 'docs', 'no', 'pending')).group, {design:'yes', docs:'no'}, [], 'Pending')
  const decided = await counted(sequenced, 'code', 'yes', 'approved', [200], true)
  expectGroup(decided.group, {design:'yes', code:'yes', docs:'no'}, [], 'Approve')
  await castVote(sequenced, 'docs', 'no', [200])
  await castVote(sequenced, 'docs', 'yes', [409])
  console.log('Counted no kept in the votes, the later yes approved')

  const double = await proposeGroup(await revision(), 3, 'Complete')
  const doubleBoard = (await view()).board
  const twins = await Promise.all([1, 2].map(() => castVote(double, 'docs', 'no', [200])))
  assert.deepEqual(twins[0], twins[1])
  expectGroup((await checkVote(twins[0], double, 'pending', doubleBoard)).group, {docs:'no'}, [], 'Pending')
  const cancelled = await request(`/${double.id}/cancel`, [200], {})
  expectGroup(await group(double.id), {docs:'no'}, ['code', 'design'], 'Cancelled')
  await castVote(double, 'code', 'yes', [409])
  await request(`/${double.id}/confirm`, [409], {})
  await request(`/${double.id}/extend`, [409], {timer_rev:1, ttl_ms:5000})
  assert.equal(await revision(), doubleBoard.revision)
  console.log('Same-role race counted once, cancel kept the cast vote and closed the rest')

  // Two yes votes on a stale revision end the group as a board conflict.
  const stale = await revision()
  const blocker = await propose(stale, 3, 'Complete')
  checkSingle(await request(`/${blocker.id}/confirm`, [200], {}), blocker, 'approved')
  assert.equal(await revision(), stale + 1)
  const conflict = await proposeGroup(stale, 2, 'Start')
  const conflictBoard = (await view()).board
  await counted(conflict, 'design', 'yes', 'pending', [200])
  const clashed = await castVote(conflict, 'code', 'yes', [409])
  expectGroup((await checkVote(clashed, conflict, 'conflict', conflictBoard)).group, {design:'yes', code:'yes'}, ['docs'], 'Approve')
  await castVote(conflict, 'docs', 'no', [409])
  await request(`/${conflict.id}/confirm`, [409], {})
  await request(`/${conflict.id}/cancel`, [409], {})
  await stopHost()
  await startHost()
  assert.deepEqual(await castVote(conflict, 'code', 'yes', [409]), clashed)
  expectGroup(await group(conflict.id), {design:'yes', code:'yes'}, ['docs'], 'Approve')
  assert.equal(await revision(), stale + 1)
  console.log('Stale group kept both votes and ended as conflict across restart')

  // A directory at the destination prevents replacement of the snapshot: the vote is not counted.
  const rolled = await proposeGroup(await revision(), 2, 'Start')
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
  await counted(rolled, 'design', 'yes', 'pending', [200])
  const closed = await request(`/${rolled.id}/cancel`, [200], {})
  expectGroup(await group(rolled.id), {design:'yes'}, ['code', 'docs'], 'Cancelled')
  await castVote(rolled, 'code', 'yes', [409])
  await request(`/${rolled.id}/confirm`, [409], {})
  await request(`/${rolled.id}/extend`, [409], {timer_rev:1, ttl_ms:5000})
  await stopHost()
  await startHost()
  expectGroup(await group(rolled.id), {design:'yes'}, ['code', 'docs'], 'Cancelled')
  assert.deepEqual(await request(`/${rolled.id}/cancel`, [200], {}), closed)
  assert.equal(await revision(), stale + 1)
  console.log('Failed vote left no trace, cancel replayed after restart')

  // Lose the receipt after the server has committed, before the client reads it.
  const lost = await proposeGroup(await revision(), 2, 'Start')
  const lostBoard = (await view()).board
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
  assert.equal(saved.board.revision, stale + 1)
  assert.deepEqual(saved.groups[lost.id].votes, {docs:'no'})
  await startHost()
  const replayed = await castVote(lost, 'docs', 'no', [200])
  expectGroup((await checkVote(replayed, lost, 'pending', lostBoard)).group, {docs:'no'}, [], 'Pending')
  assert.equal(await readFile(snapshot, 'utf8'), committed)
  // Even a byte-identical commit would replace the file via rename.
  assert.equal((await stat(snapshot, {bigint: true})).ino, originalFile.ino)
  await castVote(lost, 'docs', 'yes', [409])
  await counted(lost, 'code', 'no', 'rejected', [200])
  expectGroup(await group(lost.id), {code:'no', docs:'no'}, ['design'], 'Reject')
  assert.deepEqual(await castVote(lost, 'docs', 'no', [200]), replayed)
  console.log('Lost vote receipt recovered after restart without changing the snapshot')

  // Expiry closes a group with and without votes; the deadline can be extended first.
  await stopHost()
  await startHost(700)
  const timed = await proposeGroup(await revision(), 2, 'Start')
  const partial = await proposeGroup(await revision(), 2, 'Start')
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
  assert.equal(await revision(), stale + 1)
  console.log('Group extended once, then expired with and without votes, unchanged across restart')
  console.log('Quorum votes, early outcomes, disagreement, conflict, rollback, cancel and restart OK')
} finally {
  await stopHost()
  await rm(dir, {recursive: true, force: true})
}
