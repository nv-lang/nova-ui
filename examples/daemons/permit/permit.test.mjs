import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {inspect} from 'node:util'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
// LF whatever the line endings of the checkout are: the CRLF copies are made from it.
const source = readFileSync(new URL('permit.alula.md', here), 'utf8').replace(/\r\n/g, '\n')
const tree = JSON.parse(readFileSync(new URL('permit.json', here), 'utf8'))
// The contract: field, JSON type, cases.
const INPUT = [
  ['visibility', 'Vidimost', ['Show', 'Hide']],
  ['permit', 'Dopusk', ['Allowed', 'Denied', 'Unknown']],
  ['facts', 'Fakty', ['Known', 'Incomplete']],
  ['subject', 'Tsel', ['Current', 'Changed']],
  ['request', 'Request', ['Free', 'Pending', 'Unknown']]
]
const OUTCOMES = ['Hidden', 'Unavailable', 'Check', 'Stale', 'Busy', 'Ready']
// The reference: first matching row, its outcome and end.
const ROWS = [
  [i => i.visibility === 'Hide', 'Hidden', 'EndHidden'],
  [i => i.permit !== 'Allowed', 'Unavailable', 'EndUnavailable'],
  [i => i.request === 'Unknown', 'Check', 'EndCheck'],
  [i => i.facts === 'Incomplete', 'Unavailable', 'EndUnavailable'],
  [i => i.subject === 'Changed', 'Stale', 'EndStale'],
  [i => i.request === 'Pending', 'Busy', 'EndBusy'],
  [() => true, 'Ready', 'EndReady']
]
const expected = i => { const k = ROWS.findIndex(([ok]) => ok(i)); return [ROWS[k][1], k + 1, ROWS[k][2]] }
const product = lists => lists.reduce((all, list) => all.flatMap(a => list.map(x => [...a, x])), [[]])
// All 72 inputs of the full product, built once and never repeated.
const inputs = product(INPUT.map(([, , cases]) => cases))
  .map(values => Object.fromEntries(INPUT.map(([key], n) => [key, values[n]])))
const typed = (name, value) => ({$variant: name, name: value})
const codec = i => Object.fromEntries(INPUT.map(([key, type]) => [key, typed(type, i[key])]))
const outcome = name => typed('Permission', name)
const good = inputs.find(i => expected(i)[0] === 'Ready')

const js = process.env.ALULA_JS
const cli = process.env.ALULA_CLI
const jsOptions = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const cliOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}
const loader = js && pathToFileURL(join(js, 'src', 'index.mjs')).href
const loadDecision = loader ? (await import(loader)).loadDecision : null

test('the JSON names are exactly the contract', () => {
  const cases = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'CommandPermit')
  assert.equal(tree.revision, 1)
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), INPUT.map(([k, t]) => [k, t]))
  assert.deepEqual(tree.types.variants.map(type => type.name), [...INPUT.map(([, t]) => t), 'Permission'])
  for (const [key, type, names] of INPUT) assert.deepEqual(cases(type), names, key)
  assert.deepEqual(cases('Permission'), OUTCOMES)
  assert.deepEqual(tree.data.map(datum => [datum.name, datum.type, datum.initial]),
    INPUT.map(([key, type]) => [key, type, {from_input: key}]))
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]),
    ['Vybor', ...new Set(ROWS.map(([,, end]) => end))].map(name => [name, name === 'Vybor' ? 'fork' : 'end']))
  assert.equal(tree.initial, 'Vybor')
  assert.deepEqual(tree.states[0].rows.map(row => [row.n, row.to]), ROWS.map(([,, to], n) => [n + 1, to]))
  assert.equal(tree.states[0].rows.at(-1).else, true)
  const ends = [...new Set(ROWS.map(([,, end]) => end))]
  assert.deepEqual(tree.ends.rows.map(row => [row.state, row.answer.value.name]), ends.map(end => {
    const n = ROWS.findIndex(([,, to]) => to === end); return [end, ROWS[n][1]] }))
})

test('72 inputs: every full-product input gives its outcome, type, row and end', jsOptions, t => {
  assert.equal(inputs.length, 72)
  assert.equal(new Set(inputs.map(i => JSON.stringify(i))).size, 72)
  const decide = loadDecision(tree)
  const seen = new Set()
  for (const i of [...inputs].reverse()) {
    const [name, row, end] = expected(i)
    const label = Object.values(i).join(' + ')
    assert.deepEqual(decide(i), outcome(name), label)
    assert.deepEqual(decide.explain(i), {fork: 'Vybor', row, end, result: outcome(name)}, label)
    assert.deepEqual(decide(Object.freeze({...i})), outcome(name), label)
    seen.add(`${row}:${name}`)
  }
  assert.deepEqual([...seen].sort(), [...new Set(ROWS.map(([, name], n) => `${n + 1}:${name}`))].sort())
  t.diagnostic(`${inputs.length} of 72 inputs agree with the table`)
})

test('a rows permutation 2 and 3 is loaded and differs: permit wins over request Unknown', jsOptions, () => {
  const mutant = structuredClone(tree)
  const rows = mutant.states[0].rows
  // Rows 2 and 3 trade places; the numbers and the else row stay.
  for (const key of ['cond', 'to']) { [rows[1][key], rows[2][key]] = [rows[2][key], rows[1][key]] }
  assert.notDeepEqual(mutant, tree)
  const decide = loadDecision(mutant)
  assert.deepEqual(loadDecision(tree).explain({...good, permit: 'Denied', request: 'Unknown'}),
    {fork: 'Vybor', row: 2, end: 'EndUnavailable', result: outcome('Unavailable')})
  assert.deepEqual(decide.explain({...good, permit: 'Denied', request: 'Unknown'}),
    {fork: 'Vybor', row: 2, end: 'EndCheck', result: outcome('Check')})
  const caught = inputs.filter(i => JSON.stringify(decide(i)) !== JSON.stringify(outcome(expected(i)[0])))
  // Show × {Denied, Unknown} × {Known, Incomplete} × {Current, Changed} × Unknown.
  assert.deepEqual(caught, inputs.filter(i => i.visibility === 'Show' && i.permit !== 'Allowed' &&
    i.request === 'Unknown'))
})

test('wrong and incomplete inputs give TypeError, never Ready', jsOptions, t => {
  const decide = loadDecision(tree)
  const wrong = [undefined, null, 'Ready', 42, true, [], Object.values(good), new Map(Object.entries(good))]
  const missing = key => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key))
  for (const [n, [key]] of INPUT.entries()) {
    // A case of the next field's enum is not a case of this one.
    for (const value of [undefined, null, '', 'ready', 0, false, [], {}, typed('Permission', 'Ready')]) {
      wrong.push({...good, [key]: value})
    }
    wrong.push(missing(key), {...good, [key]: INPUT[(n + 1) % INPUT.length][2][0]})
  }
  wrong.push({...good, extra: 'Ready'})
  assert.equal(new Set(wrong.map(inspect)).size, wrong.length, 'the wrong inputs are distinct')
  for (const value of wrong) assert.throws(() => decide(value), TypeError, inspect(value))
  for (const value of wrong) assert.throws(() => decide.explain(value), TypeError)
  assert.deepEqual(decide(good), outcome('Ready'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected`)
})

function spaced(t) {
  const dir = mkdtempSync(join(tmpdir(), 'per mit-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}

const run = (args, options = {}) => spawnSync(cli, args, {timeout: 30000, encoding: 'utf8', ...options})

test('the CLI is 0.34.1 and compiles LF and CRLF sources to the committed tree', cliOptions, t => {
  const dir = spaced(t)
  assert.match(run(['version']).stdout, /^alula 0\.34\.1/)
  let n = 0
  const compiled = file => {
    const out = join(dir, `fresh-${n++}.json`)
    const r = run(['compile', file, '-o', out])
    assert.equal(r.status, 0, r.stderr)
    return readFileSync(out, 'utf8')
  }
  const committed = readFileSync(new URL('permit.json', here), 'utf8')
  const lf = join(dir, 'permit.alula.md')
  const crlf = join(dir, 'crlf.alula.md')
  writeFileSync(lf, source)
  writeFileSync(crlf, source.replace(/\n/g, '\r\n'))
  assert.equal(source.includes('\r'), false, 'the CRLF copy holds no CRCRLF')
  assert.equal(compiled(fileURLToPath(new URL('permit.alula.md', here))), committed)
  assert.equal(compiled(lf), committed)
  assert.equal(compiled(crlf), committed)
})

test('CLI: one alula test of 72 steps passes by folder', cliOptions, t => {
  const dir = spaced(t)
  writeFileSync(join(dir, 'permit.alula.md'), source.replace(/\n/g, '\r\n'))
  const steps = inputs.map(i => {
    const [name, , end] = expected(i)
    return {do: 'feed', event: {kind: 'start', input: codec(i)}, expect: {state: end, outcome: `answer:${JSON.stringify(outcome(name))}`}}
  })
  // A second `start` in one test file does not restart the ended machine, so one file per input.
  steps.forEach((step, k) => writeFileSync(join(dir, `case-${k}.alula.test.json`),
    JSON.stringify({kind: 'test', machine: 'CommandPermit', name: Object.values(inputs[k]).join(' '), start_at: 1000, steps: [step]}) + '\n'))
  const r = run(['test', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /72 of 72 tests passed/)
})

test('CLI control: a wrong expectation exits 1 with the real outcome', cliOptions, t => {
  const dir = spaced(t)
  writeFileSync(join(dir, 'permit.alula.md'), source)
  const i = {...good, visibility: 'Hide'}
  const wrong = {do: 'feed', event: {kind: 'start', input: codec(i)}, expect: {state: 'EndReady', outcome: `answer:${JSON.stringify(outcome('Ready'))}`}}
  writeFileSync(join(dir, 'permit.alula.test.json'), JSON.stringify({kind: 'test', machine: 'CommandPermit', name: 'wrong', start_at: 1000, steps: [wrong]}) + '\n')
  const r = run(['test', dir])
  assert.equal(r.status, 1)
  assert.match(r.stdout, /state: expected EndReady, got EndHidden/)
  assert.match(r.stdout, /outcome: expected answer:.*Permission","name":"Ready".*got answer:.*Permission","name":"Hidden"/)
})
