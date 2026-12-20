#!/usr/bin/env node
// Reproducible check of an external consumer of the installed nova-ui-client and
// alula packages: a real Alula session in Node, the public mergeRowPage with
// negative controls on temporary copies, and a Chromium scenario against a
// fake recipient. Fails closed: a missing tool or input is an error, not a skip.
//
// usage: node tests/history-consumer/run.mjs --client DIR --python FILE --scratch NEW_DIR [--cli FILE]
//   --client  npm install root holding node_modules/nova-ui-client and node_modules/alula
//   --python  interpreter with Playwright and Chromium
//   --scratch new directory; nothing outside it and the sources is written
//   --cli     Alula 0.34.1; compiles delivery.alula.md and compares bytes with delivery.json
import {createRequire} from 'node:module'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createHash, randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {cp, lstat, mkdir, readFile, realpath, writeFile} from 'node:fs/promises'
import {existsSync as exists} from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const here = path.dirname(fileURLToPath(import.meta.url))
const types = {'.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8'}
const expected = {
  profile:'alula/session/1', machine:'ReplicaDelivery', revision:1, alula_version:'0.34',
  data:[{name:'attempt',type:'str'},{name:'replica',type:'str'}],
  initial:'Ready', ends:{result:'str'},
  states:[{name:'Ready',kind:'appeal'},{name:'Sending',kind:'appeal'},{name:'Uncertain',kind:'appeal'},
    {name:'Accepted',kind:'end'},{name:'Rejected',kind:'end'}],
  parties:[{name:'host',id:'host',kind:'free_input',signals:[
    {name:'submit',fields:[{name:'text',type:'str'}]},{name:'accepted',fields:[{name:'id',type:'str'}]},
    {name:'receipt',fields:[{name:'id',type:'str'}]},{name:'lost',fields:[]},{name:'rejected',fields:[]}]}]}

class UsageError extends Error {}

function parse(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i]
    if (!['--client', '--python', '--scratch', '--cli'].includes(name) || !argv[i + 1])
      throw new UsageError(`unknown or incomplete argument ${name}`)
    options[name.slice(2)] = argv[++i]
  }
  for (const name of ['client', 'python', 'scratch']) if (!options[name])
    throw new UsageError(`--${name} is required`)
  for (const name of ['client', 'scratch', ...(options.cli ? ['cli'] : [])])
    options[name] = path.resolve(options[name])
  return options
}

async function isFile(file) {
  try { return (await lstat(file)).isFile() } catch { return false }
}
function tool(file, name) {
  if (path.isAbsolute(file)) return file
  for (const dir of (process.env.PATH ?? '').split(path.delimiter))
    if (dir && exists(path.join(dir, file))) return path.join(dir, file)
  throw new UsageError(`${name} not found: ${file}`)
}

async function prepare({client, python, scratch, cli}) {
  if (!(await isFile(path.join(client, 'package.json'))))
    throw new UsageError(`--client is not an npm install root: ${client}`)
  client = await realpath(client)
  const pythonFile = tool(python, '--python')
  const probed = spawnSync(pythonFile, ['-B', '-c', 'import playwright.sync_api'],
    {encoding:'utf8', timeout:60000})
  if (probed.error || probed.status !== 0)
    throw new UsageError(`${pythonFile} has no Playwright: ${probed.error?.message ?? probed.stderr.trim()}`)
  let cliFile = null
  if (cli) {
    cliFile = tool(cli, '--cli')
    const version = spawnSync(cliFile, ['version'], {encoding:'utf8', timeout:60000})
    if (version.error || version.status !== 0 || !/(?:^|\s)0\.34\.1(?:\s|$)/.test(version.stdout))
      throw new UsageError(`--cli is not Alula 0.34.1: ${cliFile}`)
  }
  if (exists(scratch)) throw new UsageError(`--scratch already exists: ${scratch}`)
  const parent = await realpath(path.dirname(scratch))
  await mkdir(scratch)
  scratch = path.join(parent, path.basename(scratch))
  for (const dir of ['tmp', 'report', 'controls']) await mkdir(path.join(scratch, dir))
  return {client, python:pythonFile, scratch, cli:cliFile}
}

// Public files of the two packages: each import-map target must be a string
// export of its package; the served set is that entry plus its static relative
// imports. Nothing may be a symbolic link or leave its package directory.
async function publicFiles(client) {
  const require = createRequire(path.join(client, 'package.json'))
  const html = await readFile(path.join(here, 'app.html'), 'utf8')
  const map = JSON.parse(html.match(/<script type="importmap">\s*(\{.*\})\s*<\/script>/s)[1]).imports
  const files = new Map([['/', path.join(here, 'app.html')], ['/app.css', path.join(here, 'app.css')],
    ['/app.mjs', path.join(here, 'app.mjs')], ['/delivery.json', path.join(here, 'delivery.json')]])
  const entries = {}
  for (const [spec, url] of Object.entries(map)) {
    const cut = spec.indexOf('/')
    const name = cut < 0 ? spec : spec.slice(0, cut)
    const subpath = cut < 0 ? '.' : './' + spec.slice(cut + 1)
    let resolved
    try { resolved = require.resolve(spec) } catch (error) { throw new UsageError(`cannot resolve ${spec}: ${error.message}`) }
    const root = path.join(client, 'node_modules', name)
    // The manifest is not an export; the consumer reads the installed file next to the entry.
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
    const target = manifest.exports?.[subpath]
    if (typeof target !== 'string' || path.join(root, target) !== resolved || url !== `/pkg/${name}/${path.posix.normalize(target)}`)
      throw new UsageError(`${spec} is not a public export target of the installed ${name}`)
    if (await realpath(resolved) !== resolved) throw new UsageError(`${name} is reached through a symbolic link: ${resolved}`)
    entries[spec] = resolved
    const queue = [resolved]
    const seen = new Set()
    while (queue.length) {
      const file = queue.pop()
      if (seen.has(file)) continue
      seen.add(file)
      const stat = await lstat(file)
      if (!stat.isFile() || await realpath(file) !== file) throw new UsageError(`symbolic link or non-file in ${name}: ${file}`)
      files.set(`/pkg/${name}/${path.relative(root, file).split(path.sep).join('/')}`, file)
      for (const [, relative] of (await readFile(file, 'utf8')).matchAll(/(?:from\s*|import\s*)['"](\.\.?\/[^'"]+)['"]/g)) {
        const next = path.resolve(path.dirname(file), relative)
        if (!next.startsWith(root + path.sep)) throw new UsageError(`${name} imports outside its package: ${relative}`)
        queue.push(next)
      }
    }
  }
  return {files, entries}
}

// The same pages for mergeRowPage in Node and in the browser scenario.
const note = (revision, text) => ({id:'note', revision, position:1, value:{kind:'note', text}})
const replica = (id, revision, extra, previousId) => ({id, revision, position:3,
  ...(previousId ? {previousId} : {}), value:{kind:'replica', attemptId:'attempt-1', text:'свой текст',
    attachment:{name:'frame.png', type:'image/png', size:900, sha256:'ab'}, ...extra}})
const decoy = (revision, extra) => ({id:'replica-decoy', revision, position:4,
  value:{kind:'replica', attemptId:'attempt-2', text:'свой текст', attachment:null, ...extra}})
function rowScenario(merge) {
  const live = snapshot => snapshot.rows.filter(row => !row.deleted).map(row => row.id)
  let snapshot = merge(null, [note(1, 'старый текст'), replica('replica-001', 1, {}, 'local-attempt-1'), decoy(1, {})])
  assert.deepEqual(live(snapshot), ['note', 'replica-001', 'replica-decoy'],
    'page 1: the temporary id is replaced by the permanent id')
  assert.deepEqual(snapshot.aliases, [['local-attempt-1', 'replica-001']], 'page 1: the alias is kept')
  snapshot = merge(snapshot, [note(2, 'новый текст'), replica('replica-001', 2, {note:'исправлено'}), {...decoy(2), deleted:true}])
  assert.deepEqual(live(snapshot), ['note', 'replica-001'], 'page 2: the tombstone removes the row from the live rows')
  assert.equal(snapshot.rows.find(row => row.id === 'replica-001').revision, 2, 'page 2: the higher revision wins')
  snapshot = merge(snapshot, [note(1, 'старый текст'), replica('replica-001', 1, {}, 'local-attempt-1'), decoy(1, {})])
  assert.ok(!live(snapshot).includes('replica-decoy'), 'stale page: the deleted row does not return')
  assert.equal(snapshot.rows.find(row => row.id === 'note').value.text, 'новый текст',
    'stale page: the older revision does not replace the current one')
  snapshot = merge(snapshot, [{...replica('local-attempt-1', 9, {})}])
  assert.ok(!live(snapshot).includes('local-attempt-1'), 'old tab: the record under the temporary id is not a row')
}

async function nodeChecks(entries, tree) {
  const {loadSession} = await import(pathToFileURL(entries['alula/session']))
  const {assertContract} = await import(pathToFileURL(entries['alula/contract']))
  const {mergeRowPage} = await import(pathToFileURL(entries['nova-ui-client']))
  const factory = assertContract(loadSession(tree), expected)
  assert.throws(() => assertContract(factory, {...expected, data:[expected.data[0]]}),
    error => error instanceof TypeError && error.message.includes('$.data'), 'incomplete session data contract')
  assert.throws(() => assertContract(factory, {...expected, initial:'Sending'}),
    error => error instanceof TypeError && error.message.includes('$.initial'), 'the contract names the mismatch')
  const run = factory.create()
  const applied = (session, name, argument) => session.transition(name, argument).status
  assert.equal(applied(run, 'lost'), 'ignored', 'a loss before any submit is ignored')
  assert.equal(applied(run, 'submit', 'attempt-1'), 'applied', 'the first submit starts the attempt')
  assert.equal(applied(run, 'submit', 'attempt-1'), 'ignored', 'a repeat submit is not sent')
  assert.equal(applied(run, 'lost'), 'applied', 'the lost acknowledgement moves the attempt to Uncertain')
  const saved = JSON.parse(JSON.stringify(run.checkpoint()))
  let resumed = factory.resume(saved)
  assert.equal(resumed.snapshot().state, 'Uncertain', 'the checkpoint restores Uncertain')
  assert.equal(applied(resumed, 'submit', 'свой текст'), 'ignored', 'no second submit after the reload')
  assert.equal(applied(resumed, 'lost'), 'applied', 'a repeated loss stays in Uncertain')
  resumed = factory.resume(JSON.parse(JSON.stringify(resumed.checkpoint())))
  assert.equal(applied(resumed, 'receipt', 'replica-001'), 'applied', 'the repeated receipt confirms')
  assert.equal(resumed.snapshot().answer, 'replica-001', 'the answer is the permanent id')
  for (const name of ['accepted', 'receipt'])
    assert.equal(applied(resumed, name, 'replica-002'), 'ignored', `a late ${name} does not count again`)
  assert.equal(resumed.snapshot().answer, 'replica-001', 'the answer keeps the first permanent id')
  assert.equal(factory.resume(JSON.parse(JSON.stringify(resumed.checkpoint()))).snapshot().state, 'Accepted',
    'the terminal state restores')
  assert.throws(() => factory.resume({...saved, profile:'other'}),
    error => error instanceof TypeError && error.message.includes('checkpoint profile'), 'a foreign profile is refused')
  rowScenario(mergeRowPage)
  return {loadSession, assertContract, mergeRowPage}
}

async function negativeControls(scratch, client, mergeRowPage) {
  const results = []
  const source = path.join(client, 'node_modules', 'nova-ui-client')
  const cases = [
    // The tombstone is dropped from the saved snapshot; an older page then revives the row.
    ['lost-tombstone', 'rows:[...entries.values()].sort(order)',
      'rows:[...entries.values()].filter(row => !row.deleted).sort(order)',
      'stale page: the deleted row does not return'],
    ['reissued-tombstone', 'if (row.deleted) return {id:name, revision, position, deleted:true}',
      "if (row.deleted) return {id:name, revision, position, value:{kind:'note', text:'removed'}}",
      'page 2: the tombstone removes the row from the live rows']]
  for (const [name, from, to, message] of cases) {
    const dir = path.join(scratch, 'controls', name, 'nova-ui-client')
    await cp(source, dir, {recursive:true, dereference:false})
    const file = path.join(dir, 'row-page.js')
    const text = await readFile(file, 'utf8')
    if (text.split(from).length !== 2) throw new Error(`control ${name}: anchor is not unique`)
    await writeFile(file, text.replace(from, to))
    const copy = await import(pathToFileURL(path.join(dir, 'index.js')))
    assert.equal(typeof copy.mergeRowPage, 'function', `control ${name}: the copy imports`)
    assert.notEqual(copy.mergeRowPage, mergeRowPage, `control ${name}: the copy is another module`)
    let failed
    try { rowScenario(copy.mergeRowPage) } catch (error) { failed = error }
    assert.ok(failed instanceof assert.AssertionError, `control ${name}: ${failed}`)
    assert.equal(failed.message.split('\n')[0], message, `control ${name}: fails on the named assertion`)
    results.push({control:name, assertion:message})
  }
  return results
}

// A fake recipient without a live network. It stores the first submit, issues
// one receipt and repeats it. Every answer and every break is commanded.
const INTRO = 'Запись, появившаяся позже остальных. '.repeat(14)
const OLD = 'Старый текст первого сообщения ленты. '.repeat(40)
const OUTRO = 'Последняя запись ленты, она приходит второй страницей. '.repeat(14)
function recipient(token) {
  const runs = new Map()
  const state = id => {
    if (!runs.has(id)) runs.set(id, {phase:'fresh', submits:[], stored:null, seq:0, stale:null,
      pending:{submit:[], receipt:[], history:[]}, answered:{receipt:[], history:[]}, broken:[]})
    return runs.get(id)
  }
  function rows(s) {
    const edited = s.phase === 'edited'
    const out = []
    if (edited) out.push({id:'seed-0', revision:1, position:0, value:note(1, INTRO).value})
    out.push({id:'seed-1', revision:1, position:1, value:note(1, OLD).value})
    if (s.stored) {
      const {replica, tempId, attemptId, text, attachment} = s.stored
      out.push({id:replica, revision:edited ? 2 : 1, position:3, previousId:tempId,
        value:{kind:'replica', attemptId, text, attachment, ...(edited ? {note:'Исправлено получателем'} : {})}})
      out.push(edited ? {id:'replica-decoy', revision:2, position:4, deleted:true}
        : {id:'replica-decoy', revision:1, position:4,
          value:{kind:'replica', attemptId:'attempt-other', text, attachment:null}})
    }
    if (edited) out.push({id:'seed-3', revision:1, position:5, value:note(1, OUTRO).value})
    return out
  }
  // index is the server's order of the pages: the host keeps the furthest cursor it has seen.
  const page = (s, cursor) => cursor === 'c2' ? {cursor, index:3, next:'end', rows:[]} :
    cursor === 'c1' ? {cursor, index:2, next:'c2', rows:rows(s)} :
    {cursor, index:1, next:'c1', rows:rows(s).filter(row => row.position >= 1 && row.position <= 4)}
  const summary = s => ({phase:s.phase, stored:s.stored, submits:s.submits,
    pending:Object.fromEntries(Object.entries(s.pending).map(([kind, list]) =>
      [kind, list.map(({tab, cursor, attemptId}) => kind === 'submit' ? {tab} : {tab, cursor, attemptId})])),
    answered:s.answered, broken:s.broken})
  const body = request => new Promise((ok, no) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => ok(Buffer.concat(chunks)))
    request.on('error', no)
  })
  const json = (response, status, value) => {
    if (response.destroyed) return
    response.writeHead(status, {'content-type':types['.json'], 'cache-control':'no-store'})
    response.end(JSON.stringify(value))
  }
  const last = (list, match) => {
    for (let i = list.length - 1; i >= 0; i--) if (match(list[i])) return list.splice(i, 1)[0]
  }
  async function handle(request, response) {
    const url = new URL(request.url, 'http://127.0.0.1')
    let s = state(request.headers['x-run'] ?? 'default')
    const tab = request.headers['x-tab'] ?? ''
    const hold = (kind, entry) => {
      const pending = {kind, tab, request, response, ...entry}
      s.pending[kind].push(pending)
      response.on('close', () => last(s.pending[kind], item => item === pending))
    }
    if (url.pathname === '/api/attempt' && request.method === 'POST') {
      const sent = JSON.parse((await body(request)).toString('utf8'))
      const bytes = Buffer.from(sent.attachment?.bytes ?? '', 'base64')
      s.submits.push({tab, attemptId:sent.attemptId, tempId:sent.tempId, text:sent.text,
        attachment:{name:sent.attachment?.name, type:sent.attachment?.type, size:bytes.length,
          sha256:createHash('sha256').update(bytes).digest('hex')}})
      s.stored = {replica:'replica-' + String(++s.seq).padStart(3, '0'), ...s.submits.at(-1), text:sent.text}
      hold('submit', {})
    } else if (url.pathname === '/api/receipt' && request.method === 'GET') {
      hold('receipt', {attemptId:url.searchParams.get('attemptId')})
    } else if (url.pathname === '/api/history' && request.method === 'GET') {
      hold('history', {cursor:url.searchParams.get('cursor')})
    } else if (url.pathname === '/control' && request.method === 'POST') {
      if (request.headers['x-control-token'] !== token) return json(response, 403, {error:'token'})
      const command = JSON.parse((await body(request)).toString('utf8'))
      s = state(command.run ?? 'default')
      const target = s.pending[command.kind]
      const pick = item => item.tab === command.tab && (command.cursor === undefined || item.cursor === command.cursor)
      if (command.op === 'break') {
        const entry = target && last(target, pick)
        if (!entry) return json(response, 404, {error:'nothing to break'})
        s.broken.push(command.kind)
        // The answer starts and the connection dies: a clean close before any byte
        // would let Chromium retry the request on another connection.
        entry.response.writeHead(200, {'content-type':types['.json']})
        entry.response.write('{"broken":', () => entry.request.socket.destroy())
      } else if (command.op === 'answer' && command.kind === 'submit') {
        const entry = last(target, pick)
        if (!entry) return json(response, 404, {error:'nothing to answer'})
        json(entry.response, 200, command.view === 'incomplete' ? {} :
          {attemptId:s.stored.attemptId, replica:s.stored.replica})
      } else if (command.op === 'answer' && command.kind === 'receipt') {
        const entry = last(target, pick)
        if (!entry) return json(response, 404, {error:'nothing to answer'})
        s.answered.receipt.push({tab:entry.tab, attemptId:entry.attemptId})
        json(entry.response, s.stored?.attemptId === entry.attemptId ? 200 : 404,
          s.stored?.attemptId === entry.attemptId ? {attemptId:s.stored.attemptId, replica:s.stored.replica} : {error:'unknown'})
      } else if (command.op === 'answer' && command.kind === 'history') {
        const entry = last(target, pick)
        if (!entry) return json(response, 404, {error:'nothing to answer'})
        // A stale answer: the old text and the old next cursor, echoed to whichever cursor was asked.
        const view = page(s, entry.cursor)
        if (command.view === 'stale') {
          if (!s.stale) return json(response, 409, {error:'no stale page'})
          Object.assign(view, s.stale, {cursor:entry.cursor})
        }
        if (command.view === 'late') view.rows = s.stale.rows
        if (command.view === 'loop') view.next = 'c1'
        if (command.view === 'temporary') view.rows = [replica(s.stored.tempId, 9, {attemptId:s.stored.attemptId})]
        if (command.view === 'no-next') delete view.next
        if (command.view === 'wrong-index') view.index++
        if (command.view === 'decoy') view.rows.at(-1).value.attemptId = s.stored.attemptId
        s.answered.history.push({tab:entry.tab, cursor:entry.cursor, view:command.view ?? 'current'})
        json(entry.response, 200, view)
      } else if (command.op === 'mutate') {
        if (s.phase !== 'fresh') return json(response, 409, {error:'already edited'})
        s.stale = structuredClone(page(s, 'start'))
        s.phase = 'edited'
      } else if (command.op !== 'state') return json(response, 404, {error:'unknown op'})
      json(response, 200, summary(s))
    }
  }
  return {handle, summary, state}
}

async function main() {
  const options = await prepare(parse(process.argv.slice(2)))
  const {client, scratch} = options
  const report = {client, cli:'absent: delivery.json is loaded as is, not recompiled', node:[], controls:[], scenarios:[]}
  const compiled = path.join(scratch, 'delivery.json')
  if (options.cli) {
    const result = spawnSync(options.cli, ['compile', path.join(here, 'delivery.alula.md'), '-o', compiled],
      {encoding:'utf8', timeout:120000})
    if (result.error || result.status !== 0)
      throw new Error(`compile failed: ${result.error?.message ?? result.stderr.trim()}`)
    if (!(await readFile(compiled)).equals(await readFile(path.join(here, 'delivery.json'))))
      throw new Error('delivery.json differs from the output of the Alula CLI')
    report.cli = 'delivery.json equals the output of Alula 0.34.1'
  }
  const {files, entries} = await publicFiles(client)
  const {loadSession, mergeRowPage} = await nodeChecks(entries, JSON.parse(await readFile(path.join(here, 'delivery.json'))))
  report.node.push('session, contract and mergeRowPage')
  report.controls = await negativeControls(scratch, client, mergeRowPage)
  const token = randomBytes(16).toString('hex')
  const fake = recipient(token)
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (request.method === 'GET' && files.has(url.pathname)) {
        response.writeHead(200, {'content-type':types[path.extname(url.pathname)] ?? types['.html'], 'cache-control':'no-store'})
        response.end(await readFile(files.get(url.pathname)))
      } else if (request.method === 'GET' && url.pathname === '/control') {
        response.writeHead(200, {['content-type']:types['.json']})
        response.end(JSON.stringify(fake.summary(fake.state(url.searchParams.get('run') ?? 'default'))))
      } else if (url.pathname.startsWith('/api/') || url.pathname === '/control') await fake.handle(request, response)
      else { response.writeHead(404); response.end() }
    } catch (error) { response.writeHead(500); response.end(String(error)) }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const png = path.join(scratch, 'frame.png')
  try {
    // Asynchronous: the fake recipient must answer the browser while the scenario runs.
    const result = await new Promise(ok => {
      const child = spawn(options.python, ['-B', path.join(here, 'browser_check.py'), '--origin', origin,
        '--token', token, '--png', png, '--report', path.join(scratch, 'report')],
        {env:{...process.env, PYTHONUTF8:'1', TEMP:path.join(scratch,'tmp'), TMP:path.join(scratch,'tmp'),
          TMPDIR:path.join(scratch, 'tmp')}})
      const out = [], err = []
      const timer = setTimeout(() => child.kill('SIGKILL'), 600000)
      child.on('error', error => err.push(Buffer.from(error.message)))
      child.stdout.on('data', chunk => out.push(chunk))
      child.stderr.on('data', chunk => err.push(chunk))
      child.on('close', (code, signal) => { clearTimeout(timer); ok({code, signal, stdout:Buffer.concat(out).toString(),
        stderr:Buffer.concat(err).toString()}) })
    })
    if (result.code !== 0)
      throw new Error(`browser scenario failed (${result.code ?? result.signal}): ${result.stderr.trim()}`)
    const browser = JSON.parse(result.stdout.trim().split('\n').at(-1))
    for (const item of browser.scenarios) {
      const s = fake.state(item.run)
      assert.equal(s.submits.length, 1, `${item.name}: the recipient received one submit`)
      assert.equal(s.submits[0].tab, item.tab, `${item.name}: the main tab sent it`)
      assert.equal(s.answered.receipt.filter(entry => entry.tab === item.tab).length, 1, `${item.name}: one receipt answered`)
      assert.deepEqual(s.broken.sort(), ['history', 'submit'], `${item.name}: both breaks happened`)
      const sent = s.submits[0]
      assert.deepEqual({name:sent.attachment.name, size:sent.attachment.size, sha256:sent.attachment.sha256, text:sent.text},
        item.stored, `${item.name}: the recipient stored the file, its bytes and the text`)
      assert.equal(s.stored.replica, item.replica, `${item.name}: one permanent id`)
      report.scenarios.push({name:item.name, order:item.order, width:item.width, checks:item.checks})
    }
    report.interruptions = browser.interruptions
    for (const name of ['race','direct','incomplete','rollback'])
      assert.equal(fake.state(name).submits.length, 1, name + ': one submit at recipient')
    assert.equal(fake.state('cursor').submits.length, 0)
    report.firstScreen = browser.firstScreen
  } finally {
    server.closeAllConnections()
    await new Promise(ok => server.close(ok))
  }
  await writeFile(path.join(scratch, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
  console.log(`OK history consumer: ${origin.replace(/:\d+$/, '')} cli=${report.cli} scratch=${scratch}`)
}

main().catch(error => {
  console.error(`run.mjs: ${error instanceof UsageError ? error.message : error.stack ?? error}`)
  process.exit(2)
})
