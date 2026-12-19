import {createServer} from 'node:http'
import {readFileSync, writeFileSync, renameSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {quorum} from './quorum/decision.mjs'
import {approvals} from './approvals.mjs'

const [alula, file, port = '18977'] = process.argv.slice(2)
if (!alula || !file) throw new Error('Usage: node approval-host.mjs ALULA_JS SNAPSHOT [PORT]')
const {load, start, loadDecision} = await import(pathToFileURL(resolve(alula, 'src/index.mjs')))
const decide = quorum(load, undefined, loadDecision)
const roles = ['design', 'code', 'docs']
const task = load(JSON.parse(readFileSync(resolve(alula, 'fixtures/kanban/task.json'), 'utf8')))
const {session} = await import(pathToFileURL(resolve(alula, 'src/session.mjs')))
const tree = JSON.parse(readFileSync(new URL('./native-move/expiry.json', import.meta.url), 'utf8'))
const config = process.env.ALULA_NATIVE_MOVE
let createMove = () => session(tree)
if (config) {
  const {nativeSession} = await import('./native-approval.mjs')
  let nextInstance = 0
  createMove = saved => {
    if (saved) {
      nextInstance = Math.max(nextInstance, Number(saved.instance.replace(/^move-/, '')))
      return nativeSession(resolve(config), saved.instance, saved)
    }
    return nativeSession(resolve(config), 'move-' + ++nextInstance)
  }
}
const store = approvals(createMove)
let board = {revision: 0, phases: ['Todo','Todo','Todo','InProgress','InProgress','InProgress','Done','Done']}
let groups = {}
let ballots = {}
let receipts = {}
let deadlines = {}
const ttl = Number(process.env.APPROVAL_TTL_MS ?? 0)
if (!Number.isSafeInteger(ttl) || ttl < 0 || ttl > 86400000) throw new Error('Invalid approval TTL')
const assets = new Map([
  ['/', ['shared.html', 'text/html']],
  ['/vote-panel.js', ['../../client/vote-panel.js', 'text/javascript']],
  ['/shared.mjs', ['shared.mjs', 'text/javascript']],
  ['/board.css', ['board.css', 'text/css']]
])
function snapshot() {
  return {...store.snapshot(), board, receipts, deadlines, groups, ballots}
}
try {
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  store.restore(saved)
  groups = saved.groups ?? {}
  ballots = saved.ballots ?? {}
  if (saved.board) board = saved.board
  if (saved.receipts) receipts = saved.receipts
  if (saved.deadlines) deadlines = saved.deadlines
} catch (err) {
  if (err.code !== 'ENOENT') throw err
}

function send(res, code, body) {
  res.writeHead(code, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
  res.end(JSON.stringify(body))
}

const server = createServer(async (req, res) => {
  const asset = req.method === 'GET' && assets.get(req.url)
  if (asset) {
    const [name, mime] = asset
    let data
    try {
      data = readFileSync(new URL(name, import.meta.url))
    } catch (err) {
      return send(res, err.code === 'ENOENT' ? 404 : 503, {})
    }
    res.writeHead(200, {'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store'})
    return res.end(data)
  }
  if (req.method === 'GET' && req.url === '/options') {
    const options = board.phases.map((phase, card) => ({
      card,
      moves: ['Start','Complete','Return','Reopen']
        .map(event => ({event, target: task(start(phase, event)).name}))
        .filter(move => move.target !== 'Deny')
    }))
    return send(res, 200, {revision: board.revision, options})
  }
  if (req.method === 'GET' && req.url === '/approvals') {
    const view = {...snapshot()}
    delete view.native
    delete view.ballots
    return send(res, 200, {
      ...view,
      entries: view.entries.map(entry => receipts[entry.id]?.body ?? entry)
    })
  }
  const route = /^\/approvals\/(\d+)\/(confirm|cancel|extend|vote)$/.exec(req.url)
  if (req.method !== 'POST' || !(route || req.url === '/approvals')) return send(res, 404, {})
  if (req.headers['content-type'] !== 'application/json') return send(res, 415, {})
  let input
  try {
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 4096) return send(res, 413, {})
    }
    input = JSON.parse(body)
    if (!input || typeof input !== 'object' || Array.isArray(input)) return send(res, 400, {})
  } catch {
    return send(res, 400, {})
  }

  try {
    const answer = !route ? propose(input)
      : route[2] === 'vote' ? vote(Number(route[1]), input)
      : route[2] === 'extend' ? extend(Number(route[1]), input)
      : settle(Number(route[1]), route[2])
    scheduleExpiry()
    send(res, answer.code, answer.body)
  } catch (err) {
    send(res, err instanceof TypeError ? 400 : 503, {})
  }
}).listen(Number(port), '127.0.0.1', () => {
  scheduleExpiry()
  console.log('Approval host ready', server.address().port)
})

function commit(change) {
  const before = snapshot()
  try {
    const result = change()
    writeFileSync(file + '.tmp', JSON.stringify(snapshot()))
    renameSync(file + '.tmp', file)
    return result
  } catch (err) {
    store.restore(before)
    groups = before.groups
    ballots = before.ballots
    board = before.board
    receipts = before.receipts
    deadlines = before.deadlines
    throw err
  }
}

function propose(input) {
  if (input.mode !== undefined && input.mode !== 'quorum') return {code:400, body:{}}
  if (!Number.isSafeInteger(input.card) || !board.phases[input.card] ||
      !['Start','Complete','Return','Reopen'].includes(input.event)) return {code:400, body:{}}
  return commit(() => {
    const body = store.propose(input.revision, input.card, input.event)
    if (input.mode === 'quorum') {
      groups = {...groups, [body.id]: {votes:{}, closed:[], decision:'Pending'}}
    }
    if (ttl) deadlines = {...deadlines, [body.id]: {deadline:Date.now() + ttl, timer_rev:1}}
    return {code:201, body}
  })
}

function settle(id, requested) {
  if (groups[id] && (requested === 'confirm' || (requested === 'cancel' && groups[id].decision === 'Reject'))) return {code:409, body:{}}
  const prior = receipts[id]
  if (prior) {
    if (prior.signal === requested || prior.signal === 'expiry') return prior
    return {code:409, body:{}}
  }
  if (!Number.isSafeInteger(id) || id < 1 || store.snapshot().entries[id - 1]?.status !== 'pending') {
    return {code:409, body:{}}
  }
  const expired = isExpired(id)
  if (requested === 'expiry' && !expired) return {code:409, body:{}}
  return commit(() => {
    const signal = expired ? 'expiry' : requested
    const group = groups[id]
    if (group) closeGroup(id, group.votes, expired ? 'Expired' : 'Cancelled')
    return finish(id, signal)
  })
}

function closeGroup(id, votes, decision) {
  const closed = roles.filter(role => !Object.hasOwn(votes, role))
  groups = {...groups, [id]: {votes, closed, decision}}
}

function vote(id, input) {
  const {role, vote} = input
  if (Object.keys(input).length !== 2 || !roles.includes(role) || !['yes','no'].includes(vote)) {
    return {code:400, body:{}}
  }
  const group = groups[id]
  if (!group) return {code:409, body:{}}
  const key = id + '/' + role
  // Replay the original response, even if another role has since closed the group.
  if (ballots[key]) return group.votes[role] === vote ? ballots[key] : {code:409, body:{}}
  if (group.decision !== 'Pending') return {code:409, body:{}}
  if (isExpired(id)) return settle(id, 'expiry')
  return commit(() => {
    const votes = {...group.votes, [role]:vote}
    const values = Object.values(votes)
    const yes = values.filter(v => v === 'yes').length
    const decision = decide(yes, values.length - yes)
    let code = 200
    let status = 'pending'
    if (decision === 'Pending') {
      groups = {...groups, [id]: {...group, votes}}
    } else {
      if (!['Approve','Reject'].includes(decision)) throw new Error('Invalid quorum result')
      closeGroup(id, votes, decision)
      const final = finish(id, decision === 'Approve' ? 'confirm' : 'cancel')
      code = final.code
      status = final.body.status
    }
    const receipt = {code, body:{id, group:groups[id], status}}
    ballots = {...ballots, [key]:receipt}
    return receipt
  })
}

// Run inside the caller's commit so a vote and its board effect share one rename.
function finish(id, signal) {
  const expired = signal === 'expiry'
  let result = store.resolve(id, signal)
  if (groups[id]?.decision === 'Reject') result = {...result, status:'rejected'}
  let code = 200
  if (expired) {
    result = {...result, status:'expired'}
    code = 409
  } else if (result.status === 'approved') {
    const target = task(start(board.phases[result.card], result.event)).name
    if (result.revision === board.revision && target !== 'Deny') {
      const phases = board.phases.slice()
      phases[result.card] = target
      board = {revision: board.revision + 1, phases}
    } else {
      result = {...result, status:'conflict'}
      code = 409
    }
  }
  const body = {...result, board}
  receipts = {...receipts, [id]: {signal, code, body}}
  return receipts[id]
}

function extend(id, input) {
  if (!Number.isSafeInteger(input.ttl_ms) || input.ttl_ms <= 0 || input.ttl_ms > 86400000) return {code:400, body:{}}
  if (receipts[id]?.signal === 'expiry') return receipts[id]
  const limit = terms(id)
  if (!Number.isSafeInteger(id) || id < 1 || !limit ||
      store.snapshot().entries[id - 1]?.status !== 'pending') return {code:409, body:{}}
  // One clock reading: an approval already past its deadline expires here instead of extending.
  const now = Date.now()
  if (now >= limit.deadline) return settle(id, 'expiry')
  const deadline = now + input.ttl_ms
  // An extension only ever moves the deadline later, and the revision must stay exact.
  if (input.timer_rev !== limit.timer_rev ||
      deadline <= limit.deadline || limit.timer_rev >= Number.MAX_SAFE_INTEGER) return {code:409, body:{}}
  return commit(() => {
    const extended = {deadline, timer_rev:limit.timer_rev + 1}
    deadlines = {...deadlines, [id]: extended}
    return {code:200, body:{id, ...extended}}
  })
}

// A legacy deadline number is revision 1.
function terms(id) {
  const deadline = deadlines[id]
  return Number.isSafeInteger(deadline) ? {deadline, timer_rev:1} : deadline
}

function isExpired(id) {
  const limit = terms(id)
  return limit !== undefined && Date.now() >= limit.deadline
}

let expiryTimer
function scheduleExpiry(backoff = 0) {
  clearTimeout(expiryTimer)
  let next
  const pending = new Set(store.snapshot().entries.filter(entry => entry.status === 'pending').map(entry => entry.id))
  for (const key of Object.keys(deadlines)) {
    const limit = terms(Number(key))
    if (!pending.has(Number(key)) || !Number.isSafeInteger(limit?.deadline)) continue
    if (!next || limit.deadline < next.deadline) next = {id:Number(key), ...limit}
  }
  if (!next) return
  expiryTimer = setTimeout(() => {
    try {
      // A delivery captured before an extension must not expire the approval.
      if (terms(next.id)?.timer_rev === next.timer_rev) settle(next.id, 'expiry')
      scheduleExpiry()
    } catch (err) {
      console.error('Approval expiry could not be saved:', err.message)
      scheduleExpiry(1000)
    }
  }, Math.min(2147483647, Math.max(backoff, next.deadline - Date.now())))
}
