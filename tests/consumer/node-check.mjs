// Import the two installed packages by bare specifier from inside a clean install and
// check the exports boundary. Nothing outside the install is read except the policy input.
// usage: node-check.mjs <install> <inputs>   (inputs: disclosure.json, move.json)
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {join, relative, resolve, sep} from 'node:path'

const [install, inputs] = process.argv.slice(2).map(p => resolve(p))
if (!install || !inputs) {
  console.error('usage: node-check.mjs <install> <inputs>')
  process.exit(2)
}
const fail = message => { console.error('FAIL ' + message); process.exit(1) }
const PACKAGES = ['alula', 'nova-ui-client']
const PUBLIC = ['alula', 'alula/session', 'nova-ui-client', 'nova-ui-client/diagram.css', 'nova-ui-client/message-blocks.css']
// Keep the expected API independent of the installed package's own source.
const REQUIRED_EXPORTS = ['bindComposer', 'fitTextarea', 'attachmentPreviews', 'bindAttachments', 'trackDrafts', 'updateTextStream', 'bind', 'keyedList', 'tree', 'nativeForest', 'nativeRows', 'keepViewport', 'actionOpening', 'blocks', 'directive', 'messageBlocks', 'diagram', 'validateDiagram', 'votePanel']
const PRIVATE = ['nova-ui-client/browser.js', 'alula/src/machine.mjs', 'nova-ui-client/threads-readonly.mjs']

// Runs with the install as its base URL, so bare specifiers resolve like in a real consumer.
const probe = `
const {createRequire} = await import('node:module')
const require = createRequire(import.meta.url)
const {readFileSync} = await import('node:fs')
const out = {resolved: {}, blocked: {}, api: {}, css: {}}
for (const spec of ${JSON.stringify([...PUBLIC, ...PRIVATE])}) {
  try { out.resolved[spec] = require.resolve(spec) } catch (error) { out.blocked[spec] = error.code }
}
for (const spec of ['alula', 'nova-ui-client']) {
  const module = await import(spec)
  out.api[spec] = Object.keys(module).filter(k => typeof module[k] === 'function')
}
for (const spec of ['nova-ui-client/diagram.css', 'nova-ui-client/message-blocks.css']) {
  out.css[spec] = readFileSync(out.resolved[spec], 'utf8').length
}
const sessionApi = await import('alula/session')
const {session, resume, loadSession, sessionProfile} = sessionApi
out.session = {functions: Object.keys(sessionApi).filter(k => typeof sessionApi[k] === 'function')}
out.session.profile = sessionProfile
const tree = JSON.parse(readFileSync(${JSON.stringify(join(inputs, 'move.json'))}, 'utf8'))
const run = session(tree)
out.session.fed = run.feed('drop', 'A')
const checkpoint = JSON.parse(JSON.stringify(run.checkpoint()))
const factory = loadSession(tree)
const restored = factory.resume(checkpoint)
out.session.resumed = restored.snapshot()
out.session.confirmed = restored.transition('confirm')
out.session.fresh = run.snapshot()
out.session.initial = factory.create().snapshot()
// The checkpoint profile check throws Unsupported, a TypeError subclass in alula.
out.session.rejected = (() => { try { resume(tree, {...checkpoint, profile: 'other'}); return false } catch (error) { return error instanceof TypeError } })()
const {loadDecision} = await import('alula')
const decide = loadDecision(JSON.parse(readFileSync(${JSON.stringify(join(inputs, 'disclosure.json'))}, 'utf8')))
const input = {panel: 'Closed', intent: 'Toggle'}
out.table = [
  decide(input).name,
  decide({panel: 'Open', intent: 'Toggle'}).name,
  decide({panel: 'Open', intent: 'Collapse'}).name,
  decide({panel: 'Closed', intent: 'Collapse'}).name,
]
out.inputKept = JSON.stringify(input) === '{"panel":"Closed","intent":"Toggle"}'
process.stdout.write(JSON.stringify(out))
`
const run = spawnSync(process.execPath, ['--input-type=module', '--eval', probe], {
  cwd: install, encoding: 'utf8', env: {...process.env, NODE_PATH: ''},
})
if (run.status !== 0) fail('probe failed: ' + run.stderr)
const out = JSON.parse(run.stdout)
const realInstall = realpathSync(install)

function inside(path) {
  const real = realpathSync(path)
  if (real !== path || !real.startsWith(realInstall + sep)) fail('resolved outside the install or through a symlink: ' + path)
  let current = install
  for (const part of relative(install, path).split(sep)) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) fail('symlink on the install path: ' + current)
  }
  return real
}

for (const spec of PUBLIC) {
  if (!(spec in out.resolved)) fail('public specifier does not resolve: ' + spec + ' ' + out.blocked[spec])
  inside(out.resolved[spec])
}
for (const spec of PRIVATE) {
  if (spec in out.resolved) fail('non-public file resolves through exports: ' + spec)
  if (out.blocked[spec] !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') fail('unexpected failure for ' + spec + ': ' + out.blocked[spec])
}
const declared = out.api['nova-ui-client']
for (const name of REQUIRED_EXPORTS) {
  if (!declared.includes(name)) fail('nova-ui-client does not export ' + name)
}
const sess = out.session
if (sess.profile !== 'alula/session/1' || !['session', 'resume', 'loadSession'].every(name => sess.functions.includes(name)) ||
    sess.rejected !== true) fail('alula/session API: ' + JSON.stringify(sess))
if (sess.initial.state !== 'Ready' || sess.initial.data.pending !== '' || sess.initial.answer !== null)
  fail('factory has shared mutable state')
const fed = sess.fed
if (!fed || fed.state !== 'Waiting' || fed.data?.pending !== 'A' || fed.answer !== null)
  fail('session after drop(A): ' + JSON.stringify(fed))
if (JSON.stringify(fed) !== JSON.stringify(sess.resumed) || JSON.stringify(fed) !== JSON.stringify(sess.fresh))
  fail('resumed session differs: ' + JSON.stringify(sess))
const confirmed = sess.confirmed
if (confirmed.status !== 'applied' || confirmed.from !== 'Waiting' || confirmed.row !== 1 ||
    confirmed.snapshot.state !== 'Applied' || confirmed.snapshot.answer !== 'A')
  fail('confirm after resume: ' + JSON.stringify(confirmed))
for (const name of ['load', 'loadDecision']) {
  if (!out.api.alula.includes(name)) fail('alula does not export ' + name)
}
for (const [spec, size] of Object.entries(out.css)) if (!(size > 0)) fail('empty stylesheet ' + spec)
if (out.table.join() !== 'Show,Hide,Hide,Keep' || !out.inputKept) fail('decision table: ' + out.table)

// No symlink anywhere in node_modules; digest of each installed package tree.
let links = 0
const digest = {}
function walk(dir, list) {
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) { links++; continue }
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, list)
    else list.push(relative(install, path).split(sep).join('/') + '\0' + createHash('sha256').update(readFileSync(path)).digest('hex'))
  }
}
walk(join(install, 'node_modules'), [])
for (const name of PACKAGES) {
  const list = []
  walk(join(install, 'node_modules', name), list)
  digest[name] = createHash('sha256').update(list.sort().join('\n')).digest('hex')
}
if (links) fail(links + ' symlink(s) in node_modules')
for (const name of PACKAGES) {
  const manifest = JSON.parse(readFileSync(join(install, 'node_modules', name, 'package.json'), 'utf8'))
  if (manifest.private !== true) fail(name + ' is not private in the installed manifest')
}
console.log(JSON.stringify({install, resolved: out.resolved, blocked: out.blocked, css: out.css, session: out.session, declared, digest}))
