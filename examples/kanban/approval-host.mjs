import {createServer} from 'node:http'
import {readFileSync, writeFileSync, renameSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {approvals} from './approvals.mjs'

const [alula, file, port = '18977'] = process.argv.slice(2)
if (!alula || !file) throw new Error('Usage: node approval-host.mjs ALULA_JS SNAPSHOT [PORT]')
const {load, start} = await import(pathToFileURL(resolve(alula, 'src/index.mjs')))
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
let receipts = {}
let deadlines = {}
const ttl = Number(process.env.APPROVAL_TTL_MS ?? 0)
if (!Number.isSafeInteger(ttl) || ttl < 0 || ttl > 86400000) throw new Error('Invalid approval TTL')
const assets = new Map([
  ['/', ['shared.html', 'text/html']],
  ['/shared.mjs', ['shared.mjs', 'text/javascript']],
  ['/board.css', ['board.css', 'text/css']]
])
function snapshot() {
  return {...store.snapshot(), board, receipts, deadlines}
}
try {
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  store.restore(saved)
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

createServer(async (req, res) => {
  const asset = req.method === 'GET' && assets.get(req.url)
  if (asset) {
    const [name, mime] = asset
    res.writeHead(200, {'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store'})
    return res.end(readFileSync(new URL(name, import.meta.url)))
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
    return send(res, 200, {
      ...view,
      entries: view.entries.map(entry => receipts[entry.id]?.body ?? entry)
    })
  }
  const route = /^\/approvals\/(\d+)\/(confirm|cancel)$/.exec(req.url)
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
    const answer = route ? settle(Number(route[1]), route[2]) : propose(input)
    scheduleExpiry()
    send(res, answer.code, answer.body)
  } catch (err) {
    send(res, err instanceof TypeError ? 400 : 503, {})
  }
}).listen(Number(port), '127.0.0.1', () => {
  scheduleExpiry()
  console.log('Approval host ready')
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
    board = before.board
    receipts = before.receipts
    deadlines = before.deadlines
    throw err
  }
}

function propose(input) {
  if (!Number.isSafeInteger(input.card) || !board.phases[input.card] ||
      !['Start','Complete','Return','Reopen'].includes(input.event)) return {code:400, body:{}}
  return commit(() => {
    const body = store.propose(input.revision, input.card, input.event)
    if (ttl) deadlines = {...deadlines, [body.id]: Date.now() + ttl}
    return {code:201, body}
  })
}

function settle(id, requested) {
  const prior = receipts[id]
  if (prior) {
    if (prior.signal === requested || prior.signal === 'expiry') return prior
    return {code:409, body:{}}
  }
  if (!Number.isSafeInteger(id) || id < 1 || store.snapshot().entries[id - 1]?.status !== 'pending') {
    return {code:409, body:{}}
  }
  const expired = deadlines[id] !== undefined && Date.now() >= deadlines[id]
  if (requested === 'expiry' && !expired) return {code:409, body:{}}
  return commit(() => {
    const signal = expired ? 'expiry' : requested
    let result = store.resolve(id, signal)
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
  })
}

let expiryTimer
function scheduleExpiry(backoff = 0) {
  clearTimeout(expiryTimer)
  let next
  const pending = new Set(store.snapshot().entries.filter(entry => entry.status === 'pending').map(entry => entry.id))
  for (const [key, deadline] of Object.entries(deadlines)) {
    if (!pending.has(Number(key)) || !Number.isSafeInteger(deadline)) continue
    if (!next || deadline < next.deadline) next = {id:Number(key), deadline}
  }
  if (!next) return
  expiryTimer = setTimeout(() => {
    try {
      settle(next.id, 'expiry')
      scheduleExpiry()
    } catch (err) {
      console.error('Approval expiry could not be saved:', err.message)
      scheduleExpiry(1000)
    }
  }, Math.min(2147483647, Math.max(backoff, next.deadline - Date.now())))
}
