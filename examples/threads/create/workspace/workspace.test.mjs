import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {inspect} from 'node:util'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const read = name => readFileSync(new URL(name, here), 'utf8')
const tree = JSON.parse(read('workspace.json'))
const label = tuple => tuple.join('/')
const value = name => JSON.stringify({$variant: 'Workspace', name})

const scopes = ['None', 'Local', 'Remote']
const folders = ['Absent', 'Git', 'Plain']
const reuses = ['Requested', 'Missing']
const trees = ['Default', 'Off', 'On']
const routes = ['Planning', 'Other']
const workspaces = ['Local', 'LocalTree', 'Reuse', 'ReuseTree', 'Checkout', 'RemoteTree']
const enums = {scope: scopes, folder: folders, reuse: reuses, tree: trees, route: routes}
const types = {scope: 'Scope', folder: 'Folder', reuse: 'Reuse', tree: 'Tree', route: 'Route'}
const contract = {Scope: scopes, Folder: folders, Reuse: reuses, Tree: trees, Route: routes, Workspace: workspaces}
const ends = {Local: 'EndLocal', LocalTree: 'EndLocalTree', Reuse: 'EndReuse', ReuseTree: 'EndReuseTree', Checkout: 'EndCheckout', RemoteTree: 'EndRemoteTree'}
const fields = Object.keys(types)
const table = [ // [condition, variant, environment_mode, worktree]
  [f => f.scope === 'None', 'Local', undefined, false],
  [f => f.reuse === 'Requested' && f.folder === 'Git' && f.tree !== 'Off', 'ReuseTree', 'reuse', true],
  [f => f.reuse === 'Requested', 'Reuse', 'reuse', false],
  [f => f.scope === 'Remote' && f.tree === 'On' && f.route !== 'Planning', 'RemoteTree', 'worktree', true],
  [f => f.scope === 'Remote', 'Checkout', 'checkout', false],
  [f => f.folder === 'Git' && f.tree !== 'Off', 'LocalTree', undefined, true],
  [() => true, 'Local', undefined, false]
]
const ruleOf = f => table.findIndex(([holds]) => holds(f))

// The pair of app.js (bcc6b5fb, lines 1079–1103) from the facts: a draft and the state of the UI.
// Every assignment of the source in its own order; Absent leaves draft.folder unset.
function reference(f) {
  const path = '/project/folder with space'
  const folderInfo = f.folder === 'Absent' ? undefined : {path, repo: f.folder === 'Git'}
  const project = f.scope === 'None' ? undefined : {id: 'p', folders: folderInfo ? [folderInfo] : []}
  const daemonId = f.scope === 'Remote' ? 'remote' : 'local'
  const draft = {
    ...(f.scope === 'None' ? {} : {projectId: 'p'}),
    ...(f.folder === 'Absent' ? {} : {folder: path}),
    worktree: {Default: undefined, Off: false, On: true}[f.tree],
    route: {Planning: 'planning', Other: 'code'}[f.route],
    ...(f.reuse === 'Requested' ? {environmentPath: '/existing'} : {})
  }
  const input = {name: 'n', agent: 'a', route: draft.route, worktree: draft.worktree !== false && !(folderInfo && folderInfo.repo === false)}
  input.worktree = Boolean(draft.projectId && draft.folder) && input.worktree
  const remote = Boolean(project && daemonId && daemonId !== 'local')
  if (draft.projectId && draft.environmentPath) {
    input.environment_mode = 'reuse'
    input.environment_path = draft.environmentPath
  } else if (remote) {
    input.worktree = draft.worktree === true && input.route !== 'planning'
    input.environment_mode = input.worktree ? 'worktree' : 'checkout'
  }
  return [input.environment_mode, Boolean(input.worktree)]
}

const cases = fields.reduce((rows, field) => rows.flatMap(row => enums[field].map(member => [...row, member])), [[]])
  .map(tuple => {
    const f = Object.fromEntries(fields.map((field, i) => [field, tuple[i]]))
    return [f, ...table[ruleOf(f)].slice(1)]
  })
const names = f => label(fields.map(field => f[field]))
const count = rows => rows.reduce((total, [, variant]) => ({...total, [variant]: (total[variant] ?? 0) + 1}), {})

const js = process.env.ALULA_JS
const loadDecision = js ? (await import(pathToFileURL(resolve(js, 'src', 'index.mjs')).href)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}
const spawn = (...args) => spawnSync(cli, args, {cwd: folder, timeout: 120000, encoding: 'utf8'})

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name)?.cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'WorkspaceChoice')
  assert.equal(tree.revision, 1)
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), Object.entries(types))
  assert.deepEqual(tree.types.variants.map(type => type.name), Object.keys(contract))
  for (const [type, members] of Object.entries(contract)) assert.deepEqual(casesOf(type), members)
  assert.equal(tree.ends.result, 'Workspace')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data, Object.entries(types).map(([name, type]) => ({name, type, initial: {from_input: name}})))
  assert.equal(tree.initial, 'Vybor')
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]),
    [['Vybor', 'fork'], ...Object.values(ends).map(end => [end, 'end'])])
  // The constructor of every answer is the result type.
  assert.deepEqual(tree.ends.rows.map(row => [row.state, row.answer.value.type, row.answer.value.name]),
    Object.entries(ends).map(([variant, end]) => [end, 'Workspace', variant]))
})

test('the cases are the full product of the five enums', () => {
  assert.equal(cases.length, 108)
  assert.equal(new Set(cases.map(([f]) => names(f))).size, 108)
  assert.deepEqual(count(cases), {Local: 50, Reuse: 28, ReuseTree: 8, Checkout: 15, LocalTree: 4, RemoteTree: 3})
  assert.deepEqual(new Set(cases.map(([f]) => ruleOf(f))), new Set([0, 1, 2, 3, 4, 5, 6]))
})

test('108 cases: the machine gives the table, and app.js gives the same pair', options, t => {
  const decide = loadDecision(tree)
  const pairs = new Set()
  for (const [f, variant, mode, worktree] of cases) {
    assert.deepEqual(decide(f), {$variant: 'Workspace', name: variant}, names(f))
    assert.deepEqual(reference(f), [mode, worktree], names(f))
    pairs.add(String(mode) + '/' + worktree)
  }
  // Local and LocalTree leave environment_mode unset.
  assert.deepEqual([...pairs].sort(), ['checkout/false', 'reuse/false', 'reuse/true', 'undefined/false', 'undefined/true', 'worktree/true'])
  t.diagnostic(`${cases.length} of ${cases.length} cases follow the table and app.js`)
})

test('explain names the row, the end and the result of every rule', options, () => {
  const decide = loadDecision(tree)
  const seen = new Set()
  for (const [f, variant] of cases) {
    const row = ruleOf(f) + 1
    assert.deepEqual(decide.explain(f), {fork: 'Vybor', row, end: ends[variant], result: {$variant: 'Workspace', name: variant}}, names(f))
    seen.add(row)
  }
  assert.equal(seen.size, 7)
  // The row of the remote tree wins over a plain or an absent folder.
  for (const folder of folders) {
    assert.equal(decide({scope: 'Remote', folder, reuse: 'Missing', tree: 'On', route: 'Other'}).name, 'RemoteTree')
  }
})

test('a mutant that lets the remote rules win over reuse is caught', options, () => {
  const decide = loadDecision(tree)
  const mutant = structuredClone(tree)
  const rows = mutant.states[0].rows
  const remote = rows.splice(3, 2) // the two remote rows go above the two reuse rows
  rows.splice(1, 0, ...remote)
  rows.forEach((row, i) => { row.n = i + 1 })
  const mutated = loadDecision(mutant)
  const changed = cases.map(([f]) => decide(f).name !== mutated(f).name)
  assert.ok(changed.every((yes, i) => yes === (cases[i][0].reuse === 'Requested' && cases[i][0].scope === 'Remote')), 'only the 18 remote reuse cases change')
  assert.equal(changed.filter(Boolean).length, 18)
  // The asked case is the one the mutant turns into RemoteTree.
  for (const [folder, row, variant] of [['Git', 2, 'ReuseTree'], ['Plain', 3, 'Reuse']]) {
    const asked = {scope: 'Remote', folder, reuse: 'Requested', tree: 'On', route: 'Other'}
    const result = {$variant: 'Workspace', name: variant}
    assert.deepEqual(decide.explain(asked), {fork: 'Vybor', row, end: ends[variant], result})
    assert.deepEqual(mutated.explain(asked).result, {$variant: 'Workspace', name: 'RemoteTree'})
  }
})

test('wrong and incomplete inputs are rejected with TypeError', options, t => {
  const decide = loadDecision(tree)
  const good = {scope: 'Remote', folder: 'Plain', reuse: 'Missing', tree: 'On', route: 'Other'}
  const others = type => workspaces.filter(member => !contract[type].includes(member))
  const wrong = [
    undefined, null, 'Remote', 42, true, [], {}, new Map(Object.entries(good)),
    ...fields.map(field => Object.fromEntries(Object.entries(good).filter(([key]) => key !== field))),
    ...fields.map(field => ({...good, [field]: undefined})),
    {...good, extra: 'Git'}, {...good, state: 'Local'}, {...good, Workspace: 'Local'},
    ...fields.flatMap(field => ['local', 'git', '', 'Tree'].map(member => ({...good, [field]: member}))),
    ...fields.flatMap(field => others(types[field]).map(member => ({...good, [field]: member}))),
    ...fields.map(field => ({...good, [field]: {$variant: types[field], name: good[field]}})),
    {...good, folder: null}, {...good, tree: 0}, {...good, route: ['Other']}
  ]
  const key = v => inspect(v,{sorted:true})
  const distinct = [...new Set(wrong.map(key))]
  assert.equal(distinct.length, wrong.length, 'the wrong inputs are distinct')
  assert.equal(wrong.length,78)
  for (const v of wrong) for(const fn of [decide,decide.explain])
    assert.throws(() => fn(v), TypeError, 'accepted: ' + key(v))
  assert.deepEqual(decide(good), {$variant: 'Workspace', name: 'RemoteTree'}, 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected`)
})

test('the CLI is 0.34.1 and compiles the source to the committed tree', runOptions, t => {
  const out = mktmp(t)
  assert.match(spawn('version').stdout, /0\.34\.1/)
  const fresh = join(out, 'fresh.json')
  const compiled = spawn('compile', 'workspace.alula.md', '-o', fresh)
  assert.equal(compiled.status, 0, compiled.stderr)
  assert.equal(readFileSync(fresh, 'utf8'), read('workspace.json'), 'the JSON is the output of the CLI')
  // A path with a space in it is passed as one argument.
  const spaced = join(out, 'scratch dir')
  mkdirSync(spaced)
  writeFileSync(join(spaced, 'one.alula.test.json'), JSON.stringify(testFile(cases[0])) + '\n')
  const run = spawnSync(cli, ['run', join(folder, 'workspace.json'), join(spaced, 'one.alula.test.json')], {timeout: 20000, encoding: 'utf8'})
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /^ok/)
})

test('alula test: 108 separate scenarios pass in one run', runOptions, t => {
  const out = mktmp(t)
  for (const row of cases) writeFileSync(join(out, `${names(row[0]).replace(/\//g, '-')}.alula.test.json`), JSON.stringify(testFile(row)) + '\n')
  writeFileSync(join(out, 'workspace.alula.json'), read('workspace.json'))
  const run = spawn('test', out)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(summary(run.stdout), '108 of 108 tests passed')
})

test('CLI control: a wrong end and a wrong answer fail with the code 1', runOptions, t => {
  const out = mktmp(t)
  const treeFile = join(folder, 'workspace.json')
  const run = file => spawnSync(cli, ['run', treeFile, file], {timeout: 20000, encoding: 'utf8'})
  // The last case (Remote/Plain/Missing/On/Other) ends in EndRemoteTree with RemoteTree.
  const [f] = cases.at(-1)
  const endFile = join(out, 'end.alula.test.json')
  writeFileSync(endFile, JSON.stringify(testFile([f, 'Checkout'])) + '\n')
  const end = run(endFile)
  assert.equal(end.status, 1)
  assert.equal(end.stderr, '', 'the report goes to the standard output')
  assert.match(end.stdout, /expected EndCheckout, got EndRemoteTree/)
  assert.match(end.stdout, /expected answer:.*Checkout.*got answer:.*RemoteTree/)
  // The end is right, the answer alone is wrong.
  const answerFile = join(out, 'answer.alula.test.json')
  const answer = testFile([f, 'RemoteTree'])
  answer.steps[0].expect.outcome = `answer:${value('Checkout')}`
  writeFileSync(answerFile, JSON.stringify(answer) + '\n')
  const wrong = run(answerFile)
  assert.equal(wrong.status, 1)
  assert.match(wrong.stdout, /expected answer:.*Checkout.*got answer:.*RemoteTree/)
  const absent = run(join(out, 'absent.alula.test.json'))
  assert.equal(absent.status, 2)
})

// One scenario of the Alula test format: the start with the facts and the expected end and answer.
function testFile([f, variant]) {
  const input = Object.fromEntries(fields.map(field => [field, {$variant: types[field], name: f[field]}]))
  return {kind: 'test', machine: 'WorkspaceChoice', name: names(f), start_at: 1000, steps: [
    {do: 'feed', event: {kind: 'start', input}, expect: {state: ends[variant], outcome: `answer:${value(variant)}`}}
  ]}
}

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workspace-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}

const summary = text => text.trimEnd().split(/\r?\n/).at(-1)
test('only an exact final CLI count is proof of the 108 scenarios', () => {
  const ok = '108 of 108 tests passed'
  for (const report of [ok, 'ok a\r\n' + ok + '\r\n\r\n']) assert.equal(summary(report), ok)
  for (const report of ['1' + ok, ' ' + ok, ok + ' and more', ok + '\nok', ok + '\n1 of 108 differs'])
    assert.notEqual(summary(report), ok)
})
