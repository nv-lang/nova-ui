import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import util from 'node:util'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const tree = JSON.parse(readFileSync(new URL('controls.json', here), 'utf8'))
const cases = {
  action: ['Reissue', 'Update', 'Policy', 'Revoke'],
  status: ['Online', 'Pending', 'Expired', 'Refused', 'Revoked', 'Other'],
  phase: ['Pending', 'Active', 'Other'],
  updater: ['HubBinary', 'Hub', 'Other'],
  target: ['Different', 'AbsentOrSame'],
  progress: ['Busy', 'Free'],
  contract: ['Supported', 'Missing']
}
const fields = Object.keys(cases)
const type = field => field[0].toUpperCase() + field.slice(1)
const actions = cases.action
// The full product of the enum cases: 1728 named inputs.
const inputs = fields.reduce((rows, field) => rows.flatMap(row => cases[field].map(value => ({...row, [field]: value}))), [{}])
// An independent transcription of the reference screen (bcc6b5f, render): the first true
// predicate gives the row of the machine; 7 is its «иначе». Reissue is three rows with one end.
const oracle = input => {
  const {action, status, phase, updater, target, progress, contract} = input
  if (action === 'Reissue' && status === 'Pending') return 1
  if (action === 'Reissue' && status === 'Expired') return 2
  if (action === 'Reissue' && status === 'Refused' && phase === 'Pending') return 3
  if (action === 'Update' && status === 'Online' && updater === 'Hub' && target === 'Different' && progress === 'Free') return 4
  if (action === 'Policy' && contract === 'Supported' && phase === 'Active' && updater !== 'HubBinary') return 5
  if (action === 'Revoke' && status !== 'Revoked' && updater !== 'HubBinary') return 6
  return 7
}
const expected = input => {
  const row = oracle(input)
  const name = row === 7 ? 'Hide' : 'Show'
  return {row, end: `End${name}`, name}
}
const good = {action: 'Update', status: 'Online', phase: 'Active', updater: 'Hub', target: 'Different', progress: 'Free', contract: 'Supported'}

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const decide = loadDecision ? loadDecision(tree) : null

test('the JSON names are exactly the contract of the table', () => {
  const variants = name => tree.types.variants.find(item => item.name === name).cases.map(item => item.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'DaemonControls')
  assert.equal(tree.alula_version, '0.34')
  assert.equal(tree.initial, 'Vybor')
  assert.equal(tree.ends.result, 'Visibility')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(variants('Visibility'), ['Show', 'Hide'])
  assert.deepEqual(tree.types.variants.map(item => item.name), [...fields.map(type), 'Visibility'])
  for (const field of fields) assert.deepEqual(variants(type(field)), cases[field], field)
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), fields.map(field => [field, type(field)]))
  assert.deepEqual(tree.data.map(datum => [datum.name, datum.type, datum.initial]),
    fields.map(field => [field, type(field), {from_input: field}]))
  assert.deepEqual(tree.states.map(state => state.name), ['Vybor', 'EndShow', 'EndHide'])
  assert.deepEqual(tree.states[0].rows.map(row => [row.n, row.to]),
    [[1, 'EndShow'], [2, 'EndShow'], [3, 'EndShow'], [4, 'EndShow'], [5, 'EndShow'], [6, 'EndShow'], [7, 'EndHide']])
})

test('1728 inputs: a typed outcome and an explanation agree with the oracle', options, t => {
  assert.equal(inputs.length, 1728)
  assert.equal(new Set(inputs.map(input => JSON.stringify(input))).size, 1728)
  const hit = new Set()
  for (const input of inputs) {
    const want = expected(input)
    const answer = {$variant: 'Visibility', name: want.name}
    assert.deepEqual(decide(input), answer, JSON.stringify(input))
    assert.deepEqual(decide.explain(input), {fork: 'Vybor', row: want.row, end: want.end, result: answer}, JSON.stringify(input))
    hit.add(want.row)
  }
  assert.deepEqual([...hit].sort(), [1, 2, 3, 4, 5, 6, 7], 'every row is chosen by some input')
  t.diagnostic(`${inputs.length} of ${inputs.length} inputs agree with the oracle`)
})

test('432 rows: nine sets of visible actions, in any order of the four calls', options, t => {
  // 1728 inputs are 432 rows × 4 actions. The facts of a row are frozen once.
  const rows = [...new Set(inputs.map(input => JSON.stringify(Object.fromEntries(Object.entries(input).filter(([field]) => field !== 'action')))))]
    .map(row => Object.freeze(JSON.parse(row)))
  assert.equal(rows.length, 432)
  const SETS = {
    '': 128, Reissue: 56, Revoke: 99, Policy: 8, 'Reissue,Revoke': 96, 'Policy,Revoke': 23,
    'Update,Revoke': 5, 'Reissue,Policy,Revoke': 16, 'Update,Policy,Revoke': 1
  }
  const counts = new Map()
  const byAction = (a, b) => actions.indexOf(a) - actions.indexOf(b)
  const shown = row => actions.filter(action => decide({...row, action}).name === 'Show').sort(byAction).join()
  for (const row of rows) {
    const set = shown(row)
    counts.set(set, (counts.get(set) ?? 0) + 1)
    assert.throws(() => { row.status = 'Online' }, TypeError, 'the facts are frozen')
  }
  assert.deepEqual(Object.fromEntries(counts), SETS)
  assert.equal([...counts.values()].reduce((sum, n) => sum + n, 0), 432)
  // Other orders of the four calls on the same frozen facts give the same set.
  const orders = [[3, 2, 1, 0], [1, 3, 0, 2], [2, 0, 3, 1]]
  for (const row of rows) {
    for (const order of orders) {
      assert.equal(order.map(i => actions[i]).filter(action => decide({...row, action}).name === 'Show').sort(byAction).join(), shown(row), JSON.stringify(row))
    }
    if (shown(row).includes('Update')) assert.ok(!shown(row).includes('Reissue') && shown(row).includes('Revoke'), 'Update excludes Reissue and comes with Revoke')
    if (shown(row).includes('Policy') && row.status !== 'Revoked') assert.ok(shown(row).includes('Revoke'), 'Policy comes with Revoke unless Revoked')
  }
  // The only row with Update, Policy and Revoke together.
  const triple = rows.filter(row => shown(row) === 'Update,Policy,Revoke')
  assert.deepEqual(triple, [{status: 'Online', phase: 'Active', updater: 'Hub', target: 'Different', progress: 'Free', contract: 'Supported'}])
  assert.deepEqual(actions.map(action => decide({...triple[0], action}).name), ['Hide', 'Show', 'Show', 'Show'])
  t.diagnostic(`432 rows, ${counts.size} sets, 4 orders of the calls, the triple is visible on ${triple.length} row`)
})

test('a value outside the enums and a wrong shape are rejected', options, t => {
  const wrong = [undefined, null, 'Online', 42, true, [], [good], {}, new Map(Object.entries(good)), {...good, extra: 'Show'}]
  for (const field of fields) {
    const rest = Object.fromEntries(Object.entries(good).filter(([key]) => key !== field))
    for (const value of [undefined, null, '', 'online', 'show', 0, ['Online'], {$variant: 'Status', name: 'Online'}]) wrong.push({...good, [field]: value})
    wrong.push(rest, {...rest, [field.toUpperCase()]: good[field]})
  }
  assert.equal(new Set(wrong.map(value => util.inspect(value))).size, wrong.length, 'no input is listed twice')
  for (const value of wrong) {
    assert.throws(() => decide(value), TypeError, util.inspect(value))
    assert.throws(() => decide.explain(value), TypeError, util.inspect(value))
  }
  const passed = Object.freeze({...good})
  const saved = structuredClone(passed)
  assert.deepEqual(decide(passed), {$variant: 'Visibility', name: 'Show'}, 'the refused calls changed nothing')
  assert.deepEqual(decide.explain(passed).row, 4)
  assert.deepEqual(passed, saved, 'the passed input is not changed')
  t.diagnostic(`${wrong.length} wrong inputs rejected by decide and explain`)
})

test('a mutant with a wrong condition loads but decides wrongly', options, t => {
  // Row 4 of the tree compares progress with Busy instead of Free; the rest of the tree is the same.
  const mutant = structuredClone(tree)
  const compared = mutant.states[0].rows[3].cond.right.right
  assert.deepEqual(compared, {op: 'variant', type: 'Progress', name: 'Free'})
  compared.name = 'Busy'
  assert.notDeepEqual(mutant, tree)
  const broken = loadDecision(mutant)
  // The mutant shows Update when Busy instead of Free: the inputs of row 4 and their Busy twins differ.
  const differs = inputs.filter(input => broken(input).name !== expected(input).name)
  assert.equal(differs.length, 12, '3 phases × 2 contracts × Free and Busy: the row fixes the other fields')
  assert.ok(differs.every(input => input.action === 'Update' && input.status === 'Online' && input.updater === 'Hub' && input.target === 'Different'))
  assert.deepEqual(differs.filter(input => input.progress === 'Busy').length, 6)
  assert.deepEqual(differs.filter(input => input.progress === 'Busy').map(input => [broken(input).name, expected(input).name]).sort(),
    Array.from({length: 6}, () => ['Show', 'Hide']))
  assert.deepEqual(differs.map(input => [broken(input).name, expected(input).name]).sort(),
    Array.from({length: 6}, () => ['Hide', 'Show']).concat(Array.from({length: 6}, () => ['Show', 'Hide'])).sort())
  assert.deepEqual(decide(differs[0]).name, expected(differs[0]).name, 'the shared tree is not changed')
  t.diagnostic(`the mutant loads and is wrong on ${differs.length} of ${inputs.length} inputs`)
})

const runOptions = process.env.ALULA_CLI ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}
const cli = (args, cwd) => spawnSync(process.env.ALULA_CLI ?? '', args, {cwd, encoding: 'utf8', timeout: 120000})
const crlf = text => text.replace(/\r\n/g, '\n')

const encoded = input => Object.fromEntries(fields.map(field => [field, {$variant: type(field), name: input[field]}]))
// A folder of CLI tests, one test per input; the expectation comes from the oracle.
function suite(t, name, expect = expected) {
  const dir = join(mktmp(t), name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'DaemonControls.alula.json'), readFileSync(new URL('controls.json', here)))
  inputs.forEach((input, i) => {
    const want = expect(input, i)
    writeFileSync(join(dir, `input-${i}.alula.test.json`), JSON.stringify({kind: 'test', machine: 'DaemonControls', name: `input-${i}`,
      start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: encoded(input)}, expect: {state: want.end, outcome: `answer:${JSON.stringify({$variant: 'Visibility', name: want.name})}`}}]}) + '\n')
  })
  return dir
}

test('the CLI is 0.34.1 and compiles the source to the committed tree', runOptions, t => {
  const out = join(mktmp(t), 'compiled tree')
  mkdirSync(out)
  assert.match(crlf(cli(['version'], folder).stdout), /^alula 0\.34\.1/)
  const compiled = cli(['compile', 'controls.alula.md', '-o', join(out, 'fresh.json')], folder)
  assert.equal(compiled.status, 0, compiled.stderr)
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'), readFileSync(new URL('controls.json', here), 'utf8'),
    'the JSON is the output of the CLI')
})

test('one CLI test run: 1728 of 1728 inputs end with the typed state and outcome', runOptions, t => {
  const dir = suite(t, 'cli suite')
  assert.equal(readdirSync(dir).filter(name => name.endsWith('.alula.test.json')).length, 1728)
  const run = cli(['test', dir], folder)
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.match(crlf(run.stdout), /1728 of 1728 tests passed/)
  assert.doesNotMatch(crlf(run.stdout), /FAIL|difference/)
})

// One CLI test file for the first input; the expectation comes from the oracle unless changed.
function oneTest(t, name, change = want => want) {
  const dir = join(mktmp(t), name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'DaemonControls.alula.json'), readFileSync(new URL('controls.json', here)))
  const input = inputs[0]
  const want = change(expected(input))
  writeFileSync(join(dir, 'input-0.alula.test.json'), JSON.stringify({kind: 'test', machine: 'DaemonControls', name: 'input-0',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: encoded(input)},
      expect: {state: want.end, outcome: `answer:${JSON.stringify({$variant: 'Visibility', name: want.name})}`}}]}) + '\n')
  return dir
}

test('CLI control: a wrong expectation is a report with code 1, not a start failure', runOptions, t => {
  // The first input is Reissue of an online daemon: EndHide. Each probe is one file with one wrong check.
  const probes = [
    ['right', want => want, 0, /^ok/],
    ['state', want => ({...want, end: 'EndShow'}), 1, /state: expected EndShow, got EndHide/],
    ['outcome', want => ({...want, name: 'Show'}), 1, /outcome: expected answer:\{"\$variant":"Visibility","name":"Show"\}, got answer:\{"\$variant":"Visibility","name":"Hide"\}/]
  ]
  for (const [name, change, code, report] of probes) {
    const dir = oneTest(t, name, change)
    const run = cli(['run', join(dir, 'DaemonControls.alula.json'), join(dir, 'input-0.alula.test.json')], folder)
    assert.equal(run.status, code, run.stdout + run.stderr)
    assert.match(crlf(run.stdout), report)
  }
  const dir = oneTest(t, 'absent')
  const broken = cli(['run', join(dir, 'DaemonControls.alula.json'), join(dir, 'absent.alula.test.json')], folder)
  assert.equal(broken.status, 2, 'a file that cannot be read gives code 2')
  assert.equal(crlf(broken.stdout), '', 'a start failure prints no report')
  assert.match(crlf(broken.stderr), /absent\.alula\.test\.json/)
})

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'controls-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
