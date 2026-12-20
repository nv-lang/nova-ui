// scenario-driver.mjs — mounts the reference modules over the fake DOM and the synthetic service.

import assert from 'node:assert/strict'

// Every helper only drives local assignments and events; the handler under test is the original one.

import { createDocument, createSyntheticService, until } from './reference-harness.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))

export function mount(mods, { steps = {}, daemons, daemon = '', names = [] } = {}) {
  const doc = createDocument()
  // A plain success plan for both changes; a scenario replaces a plan or sets it to an empty list to refuse it.
  const service = createSyntheticService({ create: ['ok'], bind: ['ok'], ...steps })
  const { log } = service
  const api = mods.createProjectsApi(() => service.fetch, 'Нет связи с сервисом')
  const ui = mods.createProjectsUi(doc, {
    api,
    onChanged: () => { log.push({ kind: 'callback', name: 'onChanged' }) },
    onNotice: (text, tone) => { log.push({ kind: 'callback', name: 'onNotice', text, tone }) },
  })
  const opener = doc.createElement('button')
  doc.body.append(opener)
  opener.focus()
  ui.createProject({ names, daemons, daemon }).then(value => { log.push({ kind: 'layer', value }) })
  const overlays = () => doc.body.childNodes.filter(node => node.className.includes('overlay'))
  // A second independent form on the same page, as a second call of the same UI module would do.
  const openMore = options => { ui.createProject(options).then(value => { log.push({ kind: 'layer', value }) }) }
  return { doc, service, log, overlays, openMore, crashed: () => doc.crashes.length }
}

export const dialog = (page, at = 0) => page.overlays()[at]?.childNodes[0]
export const control = (page, selector, at = 0) => dialog(page, at)?.querySelectorAll(selector)[0]
export const text = (page, selector, at = 0) => control(page, selector, at)?.textContent

/** Type a path the way a user leaves the field: input, then change. */
export async function enterPath(page, path = '/srv/app', at = 0) {
  const input = control(page, 'input[name=path]', at)
  input.value = path
  input.dispatch('input')
  input.dispatch('change')
  await settle(page)
}

export const alertsIn = (page, at = 0) => (dialog(page, at)?.querySelectorAll('[role=alert]') || []).filter(node => !node.hidden).map(node => node.textContent)

export function setName(page, value, at = 0) {
  const input = control(page, 'input[name=name]', at)
  input.value = value
  input.dispatch('input')
}

export function pickDaemon(page, id, at = 0) {
  const select = control(page, 'select[name=daemon]', at)
  select.value = id
  select.dispatch('change')
}

/** Dispatch submit while the service is deliberately holding an answer: flush what already started. */
export async function submitHeld(page, at = 0) {
  control(page, 'form', at).dispatch('submit')
  for (let i = 0; i < 20; i++) await tick()
}

export async function submit(page, at = 0) {
  control(page, 'form', at).dispatch('submit')
  await settle(page)
}

export const escape = page => page.doc.dispatch('keydown', { key: 'Escape' })
export async function scrim(page, at = 0) {
  const root = page.overlays()[at]
  root.dispatch('mousedown')
}

/** Wait until no request is in flight, nothing new happens for a few ticks, and no handler crashed. */
export async function settle(page) {
  for (let round = 0; round < 400; round++) {
    await until(() => page.service.idle() || page.crashed(), 'service idle')
    const before = page.log.length
    for (let i = 0; i < 5 && page.service.idle() && !page.crashed(); i++) await tick()
    if (page.log.length === before && (page.service.idle() || page.crashed())) return
  }
  throw new Error('the page never became quiet')
}

/** Everything observed for one form: requests in order, callbacks, shown text, focus, service state. */
export function observe(page, at = 0) {
  const requests = page.log.filter(entry => entry.kind === 'request')
    .map(({ method, url, body, outcome, applied, status, step, unplanned, issued }) => ({ method, url, body, outcome, applied, status, step, unplanned, issued }))
  return {
    requests,
    events: page.log.filter(entry => entry.kind === 'callback' || entry.kind === 'layer'),
    alerts: alertsIn(page, at),
    progress: control(page, 'form', at)?.querySelectorAll('[role=status]').pop()?.textContent,
    open: page.overlays().length,
    active: page.doc.activeElement?.label,
    focusLog: [...page.doc.focusLog],
    server: page.service.snapshot(),
    crashes: [...page.doc.crashes].map(error => ({ name: error.name, message: error.message })),
  }
}

/** Compact request trace: `METHOD url [outcome]` plus the body when there is one. */
export const trace = obs => obs.requests.map(r => [r.method, r.url, r.body, r.outcome, r.applied])
export const bind = (id, daemon) => `/api/projects/${id}/daemons/${daemon}/checkout`
export const E = encodeURIComponent

// Shared assertions: the negative controls run the same functions against mutated copies.
/** The id the service issued for the one recorded creation; never taken from a request address. */
export function issuedId(obs) {
  const { strictEqual: eq, ok } = assert
  const created = obs.requests.filter(r => r.step === 'create' && r.applied)
  eq(created.length, 1, 'exactly one recorded creation is expected')
  ok(typeof created[0].issued === 'string' && created[0].issued, 'the service must have issued an id')
  return created[0].issued
}

/** After a lost binding answer the next request is DELETE of the project the service created — by its journal. */
export function assertDeleteFollowsLostBind(obs, { daemon }) {
  const { strictEqual: eq, ok } = assert
  const id = issuedId(obs)
  const at = obs.requests.findIndex(r => r.step === 'bind' && r.outcome === 'lost')
  ok(at >= 0, 'a lost binding answer is expected before the cleanup DELETE')
  eq(obs.requests[at].url, bind(id, daemon), 'the lost binding must target the id the service issued')
  const next = obs.requests[at + 1]
  ok(next, `DELETE /api/projects/${id} must follow the lost binding answer`)
  eq(next.method, 'DELETE', 'the request after a lost binding answer must be DELETE')
  eq(next.url, `/api/projects/${id}`, 'DELETE must target the id issued for the just-created project')
}

/** The binding PUT must carry the id the service issued; the issued id is compared by value, not assumed. */
export function assertBindUsesIssuedId(obs, { daemon, path }) {
  const { strictEqual: eq, ok } = assert
  const put = obs.requests.filter(r => r.step === 'bind').at(-1)
  ok(put, 'the binding PUT is expected')
  eq(put.url, bind(issuedId(obs), daemon), 'the binding must target the id the service issued')
  eq(put.body.path, path, 'the binding must carry the checked folder')
}

export function assertBindTarget(obs, { id, daemon, path }) {
  const { strictEqual: eq, ok } = assert
  const put = obs.requests.filter(r => r.step === 'bind').at(-1)
  ok(put, 'the binding PUT is expected')
  eq(put.method, 'PUT')
  eq(put.url, bind(id, daemon), 'the binding must go to the daemon selected in the form')
  eq(put.body.path, path, 'the binding must carry the checked folder')
}
