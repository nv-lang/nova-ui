// Standalone consumer of the composer: the SSR textarea and button are hydrated in place through
// the public imports of the two installed packages. There is no transport: one send opens one
// SendAttempt session from the compiled tree and feeds it exactly one submit.
import {bindComposer, fitTextarea, bindAttachments} from 'nova-ui-client'
import {loadSession} from 'alula/session'

const root = document.querySelector('[data-nova="Composer"]')
const input = root.querySelector('[data-ref="input"]')
const button = root.querySelector('[data-ref="submit"]')
const pick = document.querySelector('#attach')
const drop = document.querySelector('#drop')
const factory = loadSession(JSON.parse(document.querySelector('#attempt').textContent))
const stats = {edits: 0, syncs: 0, shortcuts: 0, adds: [], attempts: []}
let editor, files

// One command per send: a fresh attempt that keeps the text it was opened with.
function send(text) {
  const session = factory.create()
  const attempt = {text, session, trace: []}
  attempt.trace.push(session.transition('submit'))
  stats.attempts.push(attempt)
}

export function attach() {
  editor = bindComposer(input, {
    button, send,
    edit() { stats.edits++ },
    resize(input) { fitTextarea(input); stats.syncs++ },
    shortcut() { stats.shortcuts++ },
  })
  editor.sync()
  files = bindAttachments(input, {
    button: pick, drop, add(list) { stats.adds.push(list.map(file => file.name)) },
  })
}

export function detach() {
  editor.destroy()
  files.destroy()
}

// A receipt of the host: one signal goes to one attempt.
export function signal(index, name) {
  return stats.attempts[index].session.transition(name)
}

// The attempt is stored as JSON and restored from it; `patch` damages the stored record.
export function restart(index, patch = value => value) {
  const attempt = stats.attempts[index]
  const stored = JSON.parse(JSON.stringify(patch(attempt.session.checkpoint())))
  const resumed = factory.resume(stored)
  const snapshot = resumed.snapshot()
  attempt.session = resumed
  return {stored, snapshot}
}

// Sessions are not serializable, their traces are.
export function view() {
  return JSON.parse(JSON.stringify({...stats, attempts: stats.attempts.map(a => ({text: a.text, trace: a.trace}))}))
}

attach()
window.__composer = {attach, detach, signal, restart, view, composing: () => editor.composing}
