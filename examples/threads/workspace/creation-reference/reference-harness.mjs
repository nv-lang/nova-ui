// reference-harness.mjs — isolated reproduction of Canopus "new project" at one pinned commit.
//
// The real modules (projects-ui.js, projects-api.js and their imports) are read with `git show`
// into a temporary directory whose name contains a space and imported as ordinary ES modules.
// Nothing is copied by hand and nothing is evaluated from strings: no eval, no Function.
// The DOM is a small local fake; the network is a synthetic in-memory server that records every
// request and refuses anything a scenario did not plan.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const REFERENCE_SHA = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b'
export const REFERENCE_DIR = 'src/web'
const MODULES = ['projects-ui.js', 'projects-api.js', 'projects.js', 'dom.js', 'strings.js', 'ui-components.js']
const FULL_SHA = /^[0-9a-f]{40}$/

export class ReferenceLoadError extends Error {
  constructor(code, message, options) { super(message, options); this.name = 'ReferenceLoadError'; this.code = code }
}

/** `git -C <repo> show <sha>:path`, one file, without a shell. */
function showGit(canopus, sha, path) {
  const run = spawnSync('git', ['-C', canopus, 'show', `${sha}:${path}`], { encoding: 'buffer', timeout: 30000, maxBuffer: 8 << 20 })
  if (run.error || run.status !== 0) throw new ReferenceLoadError('REFERENCE_UNAVAILABLE', `cannot read ${path} at ${sha}`)
  return run.stdout
}

/** A private directory per load: `<tmp>/creation reference <random>/`; only its own load may remove it. */
function privateCopy(tmpBase) {
  const dir = mkdtempSync(join(tmpBase, 'creation reference '))
  const ref = {
    dir, removed: false,
    remove() { if (!ref.removed) { ref.removed = true; rmSync(dir, { recursive: true, force: true }) } },
  }
  return ref
}

/** Extract the pinned modules into a private temporary directory; nothing is left behind on any failure.
 * `tmpBase` defaults to the system temporary directory; process.env is never changed here. */
export function loadReference({ canopus = process.env.CANOPUS, sha = REFERENCE_SHA, tmpBase = tmpdir() } = {}) {
  if (!canopus) throw new ReferenceLoadError('CANOPUS_REQUIRED', 'CANOPUS is not set')
  if (!sha || !FULL_SHA.test(sha)) throw new ReferenceLoadError('SHA_REQUIRED', 'a full 40-hex commit SHA is required')
  const resolved = spawnSync('git', ['-C', canopus, 'rev-parse', '--verify', `${sha}^{commit}`], { encoding: 'utf8', timeout: 30000 })
  if (resolved.error || resolved.status !== 0 || resolved.stdout.trim() !== sha) {
    throw new ReferenceLoadError('CANOPUS_INVALID', `CANOPUS is not a git repository containing ${sha}`)
  }
  const ref = privateCopy(tmpBase)
  try {
    for (const name of MODULES) writeFileSync(join(ref.dir, name), showGit(canopus, sha, `${REFERENCE_DIR}/${name}`))
  } catch (error) { ref.remove(); throw error }
  const url = name => pathToFileURL(join(ref.dir, name)).href
  return { ...ref, url, canopus, sha }
}

export async function importReference({ tmpBase } = {}) {
  const ref = loadReference({ tmpBase })
  try {
    const [ui, api] = await Promise.all(['projects-ui.js', 'projects-api.js'].map(name => import(ref.url(name))))
    return { ...ref, createProjectsUi: ui.createProjectsUi, createProjectsApi: api.createProjectsApi }
  } catch (error) { ref.remove(); throw error }
}

export function removeReference(ref) { ref?.remove?.() }

/** The extracted tree of its own private load with exactly one anchor replaced in projects-ui.js, so a
 * control can prove that a test really depends on a particular line of the reference handler. */
export async function importMutant(anchor, replacement, { tmpBase } = {}) {
  const ref = loadReference({ tmpBase })
  try {
    const target = join(ref.dir, 'projects-ui.js')
    const source = readFileSync(target, 'utf8')
    const count = source.split(anchor).length - 1
    if (count !== 1) throw new ReferenceLoadError('ANCHOR_MISMATCH', `anchor found ${count} times, expected 1: ${anchor}`)
    writeFileSync(target, source.replace(anchor, replacement))
    const [ui, api] = await Promise.all(['projects-ui.js', 'projects-api.js'].map(name => import(ref.url(name))))
    return { ...ref, createProjectsUi: ui.createProjectsUi, createProjectsApi: api.createProjectsApi }
  } catch (error) {
    ref.remove()
    if (error.code === 'ANCHOR_MISMATCH') throw error
    throw new ReferenceLoadError('IMPORT_FAILED', 'the mutant does not load', { cause: error })
  }
}

/** Resolve when `ready()` is true; bounded spin over setImmediate, never a timer sleep. */
export async function until(ready, label = 'condition', limit = 5000) {
  for (let tick = 0; !ready(); tick++) {
    if (tick >= limit) throw new Error(`timeout waiting for ${label}`)
    await new Promise(resolve => setImmediate(resolve))
  }
}

// ---------------------------------------------------------------- fake DOM

class Event_ {
  constructor(type, target, extra = {}) { this.type = type; this.target = target; Object.assign(this, extra); this.defaultPrevented = false; this.propagationStopped = false }
  preventDefault() { this.defaultPrevented = true }
  stopPropagation() { this.propagationStopped = true }
}

/** Tag, class, id, attribute, `:not(...)`, `:disabled` and the descendant combinator. */
function matches(node, selector) {
  const chain = selector.trim().split(/\s+/)
  if (!matchesOne(node, chain.pop())) return false
  for (let at = node.parentNode; at && chain.length; at = at.parentNode) if (matchesOne(at, chain[chain.length - 1])) chain.pop()
  return chain.length === 0
}

function matchesOne(node, selector) {
  const excluded = []
  const simple = selector.replace(/:not\(([^)]*)\)/g, (_, inner) => { excluded.push(inner.trim()); return '' })
    .replace(/:disabled/g, () => { excluded.push('[disabled]'); return '' })
  const tag = /^[a-zA-Z][\w-]*/.exec(simple)?.[0]
  if (tag && node.tagName !== tag.toUpperCase()) return false
  for (const [, cls] of simple.matchAll(/\.([\w-]+)/g)) if (!node.className.split(/\s+/).includes(cls)) return false
  const id = /#([\w-]+)/.exec(simple)
  if (id && node.id !== id[1]) return false
  for (const [, name, , quote, value] of simple.matchAll(/\[([\w-]+)(?:(=)(["']?)([^"\]]*)\3)?\]/g)) {
    if (quote !== undefined ? node.getAttribute(name) !== value : !node.hasAttribute(name)) return false
  }
  return excluded.every(condition => !matches(node, condition))
}

class Node_ {
  constructor(doc, tag) {
    this.ownerDocument = doc; this.tagName = tag.toUpperCase(); this.childNodes = []; this.parentNode = null
    this.attrs = new Map(); this.listeners = new Map(); this.style = {}; this._text = ''; this._value = null
  }
  get children() { return this.childNodes }
  setAttribute(name, value) { this.attrs.set(name, String(value)) }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null }
  hasAttribute(name) { return this.attrs.has(name) }
  removeAttribute(name) { this.attrs.delete(name) }
  get className() { return this.getAttribute('class') || '' }
  set className(value) { this.attrs.set('class', value) }
  get id() { return this.getAttribute('id') || '' }
  get name() { return this.getAttribute('name') || '' }
  get type() { return this.getAttribute('type') || '' }
  get hidden() { return this.hasAttribute('hidden') }
  set hidden(value) { value ? this.setAttribute('hidden', '') : this.removeAttribute('hidden') }
  get disabled() { return this.hasAttribute('disabled') }
  set disabled(value) { value ? this.setAttribute('disabled', '') : this.removeAttribute('disabled') }
  get required() { return this.hasAttribute('required') }
  set required(value) { value ? this.setAttribute('required', '') : this.removeAttribute('required') }
  get checked() { return this.hasAttribute('checked') }
  set checked(value) { value ? this.setAttribute('checked', '') : this.removeAttribute('checked') }
  get options() { return this.childNodes.filter(node => node.tagName === 'OPTION') }
  get value() {
    if (this.tagName === 'SELECT') return (this.options.find(option => option._selected) || this.options[0] || { value: '' }).value
    if (this._value !== null) return this._value
    return this.getAttribute('value') || ''
  }
  set value(value) {
    if (this.tagName === 'SELECT') { for (const option of this.options) option._selected = option.value === String(value); return }
    this._value = String(value)
  }
  get textContent() { return this._text + this.childNodes.map(node => node.textContent).join('') }
  set textContent(value) { for (const child of this.childNodes) child.parentNode = null; this.childNodes = []; this._text = String(value) }
  get label() { return this.name || this.type || this.tagName.toLowerCase() }
  append(...nodes) { for (const node of nodes.flat()) this.appendNode(node) }
  appendChild(node) { return this.appendNode(node) }
  appendNode(node) { node.remove(); node.parentNode = this; this.childNodes.push(node); return node }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
    this.append(...nodes)
  }
  remove() {
    if (!this.parentNode) return
    this.parentNode.childNodes = this.parentNode.childNodes.filter(node => node !== this)
    if (this.ownerDocument.activeElement === this || this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body
    this.parentNode = null
  }
  contains(node) { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false }
  *walk() { for (const child of this.childNodes) { yield child; yield* child.walk() } }
  querySelectorAll(selector) { return [...this.walk()].filter(node => selector.split(',').some(part => matches(node, part))) }
  closest(selector) { for (let at = this; at; at = at.parentNode) if (at.tagName && selector.split(',').some(part => matches(at, part))) return at; return null }
  // A rejected promise from an async listener is reported on the document instead of killing the process.
  addEventListener(type, listener) {
    const guarded = event => {
      const outcome = listener.call(this, event)
      return outcome && typeof outcome.then === 'function' ? outcome.catch(reason => { this.ownerDocument.crashes.push(reason) }) : outcome
    }
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(guarded)
  }
  dispatch(type, extra = {}) {
    const event = new Event_(type, this, extra)
    for (const listener of [...(this.listeners.get(type) || [])]) listener.call(this, event)
    return event
  }
  click() { if (!this.disabled) this.dispatch('click') }
  focus() { if (!this.disabled && this.ownerDocument) this.ownerDocument.setFocus(this) }
  select() { this.selected = true }
}

export function createDocument() {
  const doc = new Node_(null, '#document')
  doc.createElement = tag => new Node_(doc, tag)
  doc.createElementNS = (_, tag) => doc.createElement(tag)
  doc.addEventListener = doc.addEventListener.bind(doc)
  doc.dispatch = doc.dispatch.bind(doc)
  doc.activeElement = null
  doc.crashes = []
  doc.focusLog = []
  doc.setFocus = node => { doc.activeElement = node; doc.focusLog.push(node.label) }
  doc.body = doc.createElement('body')
  doc.append(doc.body)
  return doc
}

// ---------------------------------------------------------------- synthetic service

const ROUTES = [
  ['check', 'GET', /^\/api\/daemons\/([^/]+)\/checkout$/],
  ['folders', 'GET', /^\/api\/daemons\/([^/]+)\/folders$/],
  ['fsList', 'GET', /^\/api\/fs\/list$/],
  ['create', 'POST', /^\/api\/projects$/],
  ['bind', 'PUT', /^\/api\/projects\/([^/]+)\/daemons\/([^/]+)\/checkout$/],
  ['remove', 'DELETE', /^\/api\/projects\/([^/]+)$/],
]

/**
 * Independent observable state of a synthetic service: the projects and bindings it really accepted.
 * `steps` plans each route in call order, one entry per call; anything else is unplanned and refused:
 * 'ok' | 'reject' (not applied, 500) | 'throw' (never reached the service, fetch rejects)
 * | 'lost' (applied, answer lost, fetch rejects) | a hold from `hold(name, then)`
 * A change (create, bind, remove) without a plan is unplanned as well.
 * | { status, apply, body, bodyBroken } — a reply with that status; `apply: true` records the change first,
 *   `body` replaces the service answer, `bodyBroken` makes the body unreadable (json() rejects).
 */
export function createSyntheticService(steps = {}) {
  const queues = Object.fromEntries(Object.entries(steps).map(([key, value]) => [key, [...value]]))
  const state = { projects: new Map(), bindings: new Map(), issued: 0 }
  const log = []
  let inFlight = 0
  const snapshot = () => ({
    projects: [...state.projects.values()],
    bindings: [...state.bindings].map(([key, path]) => { const [projectId, daemonId] = key.split('|'); return { projectId, daemonId, path } }),
  })

  function route(method, url) {
    return ROUTES.find(([, verb, pattern]) => verb === method && pattern.test(url.pathname))
  }

  /** Apply a planned request to the service state; returns the reply the service would send. */
  function accept(key, args, url, body, entry) {
    const reply = { status: 200, body: {} }
    if (key === 'create') {
      const id = `p${++state.issued}`
      state.projects.set(id, { id, name: body.name, folders: body.folders })
      Object.assign(reply, { status: 201, body: { id } })
      entry.issued = id
    } else if (key === 'bind') {
      state.bindings.set(`${args[0]}|${args[1]}`, body.path)
      reply.body = { path: body.path }
    } else if (key === 'remove') {
      state.projects.delete(args[0])
      for (const binding of [...state.bindings.keys()]) if (binding.startsWith(`${args[0]}|`)) state.bindings.delete(binding)
    } else if (key === 'check') reply.body = { path: url.searchParams.get('path') }
    else {
      const path = url.searchParams.get('path') || ''
      reply.body = {
        path,
        parent: path.includes('/') && path !== '/' ? path.slice(0, path.lastIndexOf('/')) || '/' : null,
        entries: path ? [] : [{ name: 'srv', dir: true }], last: '', recent: [],
      }
    }
    return reply
  }

  const rejectedBody = async () => { throw new SyntaxError('Unexpected end of JSON input') }

  async function fetch(url, init = {}) {
    inFlight++
    const parsed = new URL(url, 'http://synthetic.invalid')
    const body = init.body === undefined ? undefined : JSON.parse(init.body)
    const entry = { kind: 'request', method: init.method || 'GET', url: parsed.pathname + parsed.search, body }
    log.push(entry)
    try {
      const found = route(entry.method, parsed)
      const queue = found && queues[found[0]]
      // A change is applied only when a scenario planned it; reads succeed by default.
      const mutation = found && found[0] !== 'check' && found[0] !== 'folders' && found[0] !== 'fsList'
      const outcome = !found || (mutation && !queue) ? 'unplanned' : queue ? (queue.length ? queue.shift() : 'unplanned') : 'ok'
      const plan = typeof outcome === 'string' ? { then: outcome } : (outcome && typeof outcome === 'object' ? outcome : { then: 'unplanned' })
      const kind = plan.then || 'reply'
      entry.step = found?.[0]
      entry.outcome = plan.name || kind
      // Only a planned outcome is ever applied; an unknown shape or an exhausted queue is refused untouched.
      const known = found && ['ok', 'reject', 'lost', 'throw', 'reply'].includes(kind) && (kind !== 'reply' || Number.isInteger(plan.status))
      if (!known || kind === 'unplanned') { entry.unplanned = true; return { ok: false, status: 500, json: async () => ({ error: 'unplanned request' }) } }
      const applied = ['ok', 'lost'].includes(kind) || (kind === 'reply' && plan.apply === true)
      const refused = { status: 500, body: { error: `${entry.step} refused` } }
      const reply = applied ? accept(found[0], found[2].exec(parsed.pathname).slice(1), parsed, body, entry) : refused
      if (kind === 'reply') {
        reply.status = plan.status
        reply.body = plan.status >= 400 ? (plan.body ?? {}) : (plan.body ?? reply.body)
      }
      entry.applied = applied
      if (plan.promise) { log.push({ kind: 'hold', step: plan.name }); await plan.promise; log.push({ kind: 'released', step: plan.name }) }
      if (kind === 'lost' || kind === 'throw') throw new TypeError('fetch failed')
      entry.status = reply.status
      return { ok: reply.status < 400, status: reply.status, json: plan.bodyBroken ? rejectedBody : async () => reply.body }
    } finally { inFlight-- }
  }

  return { fetch, log, snapshot, idle: () => inFlight === 0, state }
}

/** A planned pause: the service has already applied the request and the test decides when to answer. */
export function hold(name, then = 'ok') {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { name, promise, resolve, then }
}
