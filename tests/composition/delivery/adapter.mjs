import {createHash} from 'node:crypto'
import {appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {engine} from '../../native-commit/engine.mjs'

const STATUSES = ['approved', 'conflict']
// `FailCode` of Alula 0.34.1, the codes a host may bring to an open request.
export const FAIL_CODES = ['NoResult', 'ModelRefused', 'ConnectionLost', 'FormNotFixed', 'Timeout', 'StoppedByHuman',
  'CeilingReached', 'Cancelled', 'MaxTokens', 'MaxTurnRequests']
// The only names that become a part of a path.
const ATOM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value)
const fingerprint = (kind, body) => createHash('sha256').update(`${kind}\n${body}`).digest('hex')

// A `Receipt` of Concurrent read from the text, or the reason it is not one: `type`, `field` or `status`.
export function readReceipt(text) {
  const no = reason => ({reason})
  let value
  try { value = JSON.parse(text) } catch { return no('type') }
  if (!plain(value)) return no('type')
  if (Object.keys(value).sort().join() !== 'operation,revision,status') return no('field')
  if (typeof value.operation !== 'string') return no('type')
  if (!STATUSES.includes(value.status)) return no('status')
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) return no('type')
  return {value}
}
export const receiptFault = text => readReceipt(text).reason ?? ''

// The return address of an open request, the way a nested machine is `<parent id>/<request id>`:
// the same request id in another instance or incarnation is another address.
export const key = to => `${to.instance}/${to.incarnation}/${to.request_id}`

const frameOf = snapshot => ({step: snapshot.step, state: snapshot.state.state, open_requests: snapshot.open_requests,
  final_kind: snapshot.final_kind, final_code: snapshot.final_code, final_text: snapshot.final_text})

/**
 * Delivery adapter between executors and Engine processes. The incarnation is the life of one
 * run of an instance: `start` sets it to 1, every step and every restore keep it. A new run
 * under the same name is not allowed yet, so another incarnation is a synthetic address. The open requests and the outcome are read from the checkpoint the
 * Engine wrote.
 * `events.jsonl` is the ledger of event ids with the whole route (instance, incarnation, request,
 * sender) and the hash of the text: a line `reserved` goes to disk before the step, `done` after
 * it, so a restored adapter never steps twice for one event id.
 * `boot(config, dir, instance)` returns the step function, by default the native worker.
 */
export function openAdapter({config, store, boot = engine}) {
  const hosts = join(store, 'hosts')
  const instances = join(store, 'instances')
  const ledger = join(store, 'events.jsonl')
  mkdirSync(hosts, {recursive: true})
  mkdirSync(instances, {recursive: true})

  const events = new Map()
  for (const line of existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n').filter(Boolean) : []) {
    const record = JSON.parse(line)
    events.set(record.event_id, {...events.get(record.event_id), ...record})
  }
  const record = line => {
    appendFileSync(ledger, JSON.stringify(line) + '\n')
    events.set(line.event_id, {...events.get(line.event_id), ...line})
  }

  const running = new Map()
  function host(name) {
    if (typeof name !== 'string' || !ATOM.test(name)) throw new Error(`unsafe instance name ${name}`)
    if (!running.has(name)) {
      const file = join(hosts, `${name}.json`)
      const dir = join(instances, name)
      mkdirSync(dir, {recursive: true})
      const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
      const h = {name, dir, file, step: boot(config && resolve(config), dir, name), incarnation: saved?.incarnation ?? 1,
        frame: {step: 0, state: 'Ready', open_requests: [], final_kind: '', final_code: '', final_text: ''}}
      if (saved) h.frame = frameOf(JSON.parse(JSON.parse(readFileSync(join(dir, 'checkpoint.json'), 'utf8')).snapshot))
      running.set(name, h)
    }
    return running.get(name)
  }
  const save = h => writeFileSync(h.file, JSON.stringify({incarnation: h.incarnation}))

  function run(h, action, now, request, answer) {
    const out = h.step(action, now, request, answer)
    Object.assign(h, {frame: frameOf(out.result)})
    save(h)
    return out
  }

  return {
    start(name, signal, now = 1000) {
      if (!ATOM.test(name)) throw new Error(`unsafe instance name ${name}`)
      if (existsSync(join(hosts, `${name}.json`))) throw new Error(`instance ${name} exists`)
      return run(host(name), 'start', now, '', signal)
    },
    pump(name, now) { return run(host(name), 'pump', now) },
    frame(name) { return structuredClone(host(name).frame) },
    // What the host hands to the executors: the return address and the party each request waits for.
    open(name) {
      const h = host(name)
      return h.frame.open_requests.map(r => ({to: {instance: name, incarnation: h.incarnation, request_id: r.id},
        from: r.party, waiting: r.waiting}))
    },
    ledger: () => events,

    /** One envelope. Nothing reaches the Engine unless every check passed. */
    deliver(message, now) {
      const {event_id, to, from, kind, body} = message ?? {}
      const atom = value => typeof value === 'string' && ATOM.test(value)
      if (typeof event_id !== 'string' || !event_id || !plain(to) || !atom(to.instance) ||
          !Number.isSafeInteger(to.incarnation) || !atom(to.request_id) || typeof from !== 'string' || !from ||
          !['answer', 'failure'].includes(kind) || typeof body !== 'string') {
        return {verdict: 'invalid', event_id}
      }
      // The stored outcome goes back only along the very route that brought the event.
      const route = {event_id, digest: fingerprint(kind, body), instance: to.instance, incarnation: to.incarnation,
        request_id: to.request_id, from}
      const known = events.get(event_id)
      if (known) {
        const same = Object.keys(route).every(field => known[field] === route[field])
        return same ? {verdict: 'duplicate', event_id, first: known.verdict, ...known.outcome}
          : {verdict: 'conflict', event_id}
      }

      const h = existsSync(join(hosts, `${to.instance}.json`)) ? host(to.instance) : undefined
      const request = h?.frame.open_requests.find(r => r.id === to.request_id)
      const misrouted = !h ? 'instance' : to.incarnation !== h.incarnation ? 'incarnation'
        : !request ? 'request' : from !== request.party ? 'sender' : ''
      if (misrouted) return {verdict: 'misrouted', reason: misrouted, event_id}

      // Refused here and recorded: the request stays open to its term, the corrected answer comes
      // under a new id. An empty or unknown text is a receipt off the type like any other.
      const read = kind === 'answer' ? readReceipt(body) : FAIL_CODES.includes(body) ? {} : {reason: 'code'}
      if (read.reason) {
        record({...route, phase: 'done', verdict: 'refused', outcome: {reason: read.reason}})
        return {verdict: 'refused', event_id, reason: read.reason}
      }
      // The codec of the Engine gets the receipt written again by JSON in a fixed order of fields,
      // never the raw text: `1.0`
      // and other spellings that JSON.parse takes are not for it. The fingerprint stays over the raw text.
      const text = kind === 'answer'
        ? JSON.stringify({operation: read.value.operation, status: read.value.status, revision: read.value.revision}) : body
      record({...route, phase: 'reserved', verdict: 'uncertain'})
      const out = run(h, kind, now, to.request_id, text)
      const outcome = {step: h.frame.step, state: h.frame.state, final_kind: h.frame.final_kind,
        final_code: h.frame.final_code, final_text: h.frame.final_text}
      record({...route, phase: 'done', verdict: 'delivered', outcome})
      return {verdict: 'delivered', event_id, events: out.events.map(e => e.event.code), ...outcome}
    }
  }
}
