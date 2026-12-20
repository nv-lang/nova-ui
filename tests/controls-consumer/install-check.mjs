// Read one clean install the way Node resolves it: from the real package roots through `exports`.
// Reports what resolved, what the exports close over, and a digest of each installed package.
// usage: node install-check.mjs <install>
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {join, relative, resolve, sep} from 'node:path'

const install = resolve(process.argv[2] ?? '')
if (!process.argv[2]) { console.error('usage: install-check.mjs <install>'); process.exit(2) }
const fail = message => { console.error('FAIL ' + message); process.exit(1) }
const PUBLIC = ['nova-ui-client', 'alula', 'alula/contract', 'alula/session']
const PRIVATE = ['nova-ui-client/combobox.js', 'nova-ui-client/dialog.js', 'nova-ui-client/choice-form.js',
  'nova-ui-client/draft-form.js', 'nova-ui-client/package.json', 'alula/src/machine.mjs', 'alula/package.json']
const REQUIRED = ['bindCombobox', 'bindDialog', 'choiceForm', 'bindDraftForm']

// The probe runs with the install as its base URL, so bare specifiers resolve as in a real consumer.
const probe = `
const {createRequire} = await import('node:module')
const require = createRequire(import.meta.url)
const out = {resolved: {}, blocked: {}, api: {}}
for (const spec of ${JSON.stringify([...PUBLIC, ...PRIVATE])}) {
  try { out.resolved[spec] = require.resolve(spec) } catch (error) { out.blocked[spec] = error.code }
}
for (const spec of ${JSON.stringify(PUBLIC)}) out.api[spec] = Object.keys(await import(spec)).sort()
process.stdout.write(JSON.stringify(out))
`
const run = spawn(process.execPath, ['--input-type=module', '--eval', probe], install)
const out = JSON.parse(run)
const real = realpathSync(install)

// Every path component below the install must be a real directory: no symlink anywhere.
function inside(path) {
  if (realpathSync(path) !== path || !path.startsWith(real + sep)) fail('resolved outside the install: ' + path)
  let current = install
  for (const part of relative(install, path).split(sep)) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) fail('symlink on the install path: ' + current)
  }
}
const exportsOf = {}
for (const name of ['nova-ui-client', 'alula']) {
  const manifest = JSON.parse(readFileSync(join(install, 'node_modules', name, 'package.json'), 'utf8'))
  if (manifest.name !== name || manifest.private !== true || !manifest.exports?.['.']) fail(name + ': unexpected installed manifest')
  exportsOf[name] = manifest.exports
}
for (const spec of PUBLIC) {
  if (!(spec in out.resolved)) fail('public specifier does not resolve: ' + spec + ' ' + out.blocked[spec])
  inside(out.resolved[spec])
  // The resolved file is the exports target of the package root, compared after resolution.
  const [name, ...rest] = spec.split('/')
  const target = rest.length ? exportsOf[name]['./' + rest.join('/')] : exportsOf[name]['.']
  if (!target || realpathSync(join(install, 'node_modules', name, target)) !== out.resolved[spec])
    fail(spec + ' resolved to ' + out.resolved[spec] + ', exports say ' + target)
}
for (const spec of PRIVATE) {
  if (spec in out.resolved) fail('non-public file resolves through exports: ' + spec)
  if (out.blocked[spec] !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') fail('unexpected failure for ' + spec + ': ' + out.blocked[spec])
}
for (const name of REQUIRED) if (!out.api['nova-ui-client'].includes(name)) fail('nova-ui-client does not export ' + name)
for (const [spec, name] of [['alula', 'loadDecision'], ['alula/contract', 'assertContract'], ['alula/session', 'loadSession']]) {
  if (!out.api[spec].includes(name)) fail(spec + ' does not export ' + name)
}

// No symlink anywhere in node_modules; a digest of the files of each installed package.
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
for (const name of Object.keys(exportsOf)) {
  const list = []
  walk(join(install, 'node_modules', name), list)
  digest[name] = createHash('sha256').update(list.sort().join('\n')).digest('hex')
}
if (links) fail(links + ' symlink(s) in node_modules')
console.log(JSON.stringify({install: real, exports: exportsOf, resolved: out.resolved, blocked: out.blocked, api: out.api, digest}))

function spawn(node, args, cwd) {
  const result = spawnSync(node, args, {cwd, encoding: 'utf8', env: {...process.env, NODE_PATH: ''}, timeout: 60000})
  if (result.error || result.status !== 0) fail('probe failed: ' + (result.error ?? result.stderr))
  return result.stdout
}
