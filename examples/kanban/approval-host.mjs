import {createServer} from 'node:http'
import {readFileSync, writeFileSync, renameSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {approvals} from './approvals.mjs'

const [alula, file, port = '18977'] = process.argv.slice(2)
if (!alula || !file) throw new Error('Usage: node approval-host.mjs ALULA_JS SNAPSHOT [PORT]')
const {session} = await import(pathToFileURL(resolve(alula, 'src/session.mjs')))
const tree = JSON.parse(readFileSync(resolve(alula, 'fixtures/move/move.json'), 'utf8'))
const store = approvals(() => session(tree))
try {
  store.restore(JSON.parse(readFileSync(file, 'utf8')))
} catch (err) {
  if (err.code !== 'ENOENT') throw err
}

function send(res, code, body) {
  res.writeHead(code, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
  res.end(JSON.stringify(body))
}

createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/approvals') return send(res, 200, store.snapshot())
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
  const before = store.snapshot()
  try {
    const result = route ? store.resolve(Number(route[1]), route[2])
      : store.propose(input.revision, input.card, input.event)
    if (!result) return send(res, 409, {})
    writeFileSync(file + '.tmp', JSON.stringify(store.snapshot()))
    renameSync(file + '.tmp', file)
    send(res, route ? 200 : 201, result)
  } catch (err) {
    store.restore(before)
    send(res, err instanceof TypeError ? 400 : 503, {})
  }
}).listen(Number(port), '127.0.0.1', () => console.log('Approval host ready'))
