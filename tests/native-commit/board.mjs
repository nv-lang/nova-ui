import {spawn} from 'node:child_process'
import {request} from 'node:http'
import {createServer} from 'node:net'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const host = fileURLToPath(new URL('../../examples/kanban/approval-host.mjs', import.meta.url))
const TIMEOUT_MS = 60_000

function freePort() {
  return new Promise((ok, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const {port} = probe.address()
      probe.close(err => (err ? fail(err) : ok(port)))
    })
  })
}

async function call(base, method, path, body) {
  const response = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: body === undefined ? {} : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`)
  return response.json()
}

/** Test port to the unmodified kanban approval host: one board per approvals.json. */
export async function openBoard(alulaDir, dir) {
  const file = resolve(dir, 'approvals.json')
  const port = await freePort()
  const child = spawn(process.execPath, [host, resolve(alulaDir), file, String(port)], {
    env: {...process.env, APPROVAL_TTL_MS: '0'},
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let output = ''
  child.stderr.on('data', chunk => (output += chunk))
  const exited = new Promise(ok => child.once('close', ok))
  const base = `http://127.0.0.1:${port}`
  let stdout = ''
  await new Promise((ok, fail) => {
    // Any start problem only records the reason and kills; close reports it once the host is gone.
    let reason
    const abort = err => (reason ??= err, child.kill('SIGKILL'))
    const timer = setTimeout(() => abort(new Error('Approval host did not start: ' + output)), TIMEOUT_MS)
    child.on('error', abort)
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      fail(reason ?? new Error(`Approval host exited early (${code ?? signal}): ` + output))
    })
    // A ready line may be split across chunks, so match against everything read so far.
    const read = () => stdout.includes('Approval host ready') && (clearTimeout(timer), ok())
    child.stdout.on('data', chunk => (output += chunk, stdout += chunk, read()))
  })
  // Killing always waits for close, so no host outlives a stopped board.
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exited
  }

  return {
    propose: (card = 0, revision = 0, event = 'Start') =>
      call(base, 'POST', '/approvals', {revision, card, event}),
    // Sent as a raw request so the reply can be cut off between its headers and its body.
    confirm(id, lose = false) {
      return exchange(id, lose, [200]).then(settled => (lose ? undefined : settled.body))
    },
    // A concurrent confirm may lose to another card, so a conflict is an answer and not a failure.
    async settle(id, lose = false) {
      return exchange(id, lose, [200, 409])
    },
    state: () => call(base, 'GET', '/approvals'),
    stop,
  }

  function exchange(id, lose, codes) {
    return new Promise((ok, fail) => {
      const req = request(`${base}/approvals/${id}/confirm`, {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {'Content-Type': 'application/json'}
      }, res => {
        if (!codes.includes(res.statusCode)) return req.destroy(new Error(`confirm answered ${res.statusCode}`))
        if (lose) return res.destroy(), ok(undefined)
        let body = ''
        res.setEncoding('utf8')
        res.on('data', chunk => (body += chunk))
        res.on('error', fail)
        res.on('end', () => {
          try {
            ok({code: res.statusCode, body: JSON.parse(body)})
          } catch (err) { fail(err) }
        })
      })
      req.on('error', fail)
      req.end('{}')
    })
  }
}
