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
const tree = JSON.parse(readFileSync(resolve(alula, 'fixtures/move/move.json'), 'utf8'))
const config = process.env.ALULA_NATIVE_MOVE
let createMove = () => session(tree)
if (config) {
  const {nativeSession} = await import('./native-approval.mjs')
  let nextInstance = 0
  createMove = () => nativeSession(resolve(config), 'move-' + ++nextInstance)
}
const store = approvals(createMove)
let board = {revision: 0, phases: ['Todo','Todo','Todo','InProgress','InProgress','InProgress','Done','Done']}
let receipts = {}
function snapshot() {
  const {entries} = store.snapshot()
  return {entries, board, receipts}
}
try {
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  store.restore(saved)
  if (saved.board) board = saved.board
  if (saved.receipts) receipts = saved.receipts
} catch (err) {
  if (err.code !== 'ENOENT') throw err
}

function send(res, code, body) {
  res.writeHead(code, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
  res.end(JSON.stringify(body))
}

createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/approvals') {
    const view = snapshot()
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

  // No await between checking the address, applying the step and replacing the file.
  const before = snapshot()
  try {
    const id = route && Number(route[1])
    const signal = route && route[2]
    const prior = id && receipts[id]
    if (prior) {
      return prior.signal === signal ? send(res, prior.code, prior.body) : send(res, 409, {})
    }
    let result
    let code = route ? 200 : 201
    if (!route) {
      if (!Number.isSafeInteger(input.card) || !board.phases[input.card] ||
          !['Start','Complete','Return','Reopen'].includes(input.event)) return send(res, 400, {})
      result = store.propose(input.revision, input.card, input.event)
    } else {
      result = store.resolve(id, signal)
      if (!result) return send(res, 409, {})
      if (result.status === 'approved') {
        const target = task(start(board.phases[result.card], result.event)).name
        if (result.revision === board.revision && target !== 'Deny') {
          const phases = board.phases.slice()
          phases[result.card] = target
          board = {revision: board.revision + 1, phases}
        } else {
          result = {...result, status: 'conflict'}
          code = 409
        }
      }
      result = {...result, board}
      receipts = {...receipts, [id]: {signal, code, body: result}}
    }
    writeFileSync(file + '.tmp', JSON.stringify(snapshot()))
    renameSync(file + '.tmp', file)
    send(res, code, result)
  } catch (err) {
    store.restore(before)
    board = before.board
    receipts = before.receipts
    send(res, err instanceof TypeError ? 400 : 503, {})
  }
}).listen(Number(port), '127.0.0.1', () => console.log('Approval host ready'))
