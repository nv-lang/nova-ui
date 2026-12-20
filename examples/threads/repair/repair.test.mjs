import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const tree = JSON.parse(readFileSync(new URL('repair.json', here), 'utf8'))
const label = tuple => tuple.join('/')
const result = name => ({$variant: 'LayoutDecision', name})

const receipts = ['Rejected', 'Applied', 'Unknown']
const scopes = ['Current', 'Replaced', 'Unavailable']
const traits = ['Same', 'Changed']
const permits = ['Allowed', 'Denied', 'Unavailable']
const enums = {Receipt: receipts, Scope: scopes, Trait: traits, Permit: permits}
const types = {receipt: 'Receipt', scope: 'Scope', pin: 'Trait', section: 'Trait', permit: 'Permit'}
const fields = Object.keys(types)

// Независимый оракул: приоритет правил по убыванию; срабатывает первое подошедшее.
function expected(input) {
  if (input.scope !== 'Current') return 'Preserve'
  if (input.receipt === 'Unknown') return 'Wait'
  if (input.receipt === 'Applied') return 'Keep'
  if (input.pin !== 'Same' || input.section !== 'Same' || input.permit !== 'Allowed') return 'Preserve'
  return 'Restore'
}
// Вся таблица примера: 108 пятёрок, каждая с исходом.
const cases = receipts.flatMap(receipt => scopes.flatMap(scope => traits.flatMap(pin =>
  traits.flatMap(section => permits.map(permit => {
    const input = {receipt, scope, pin, section, permit}
    return [input, expected(input)]
  })))))
const names = input => label(Object.values(input))
const typed = input => Object.fromEntries(fields.map(field => [field, {$variant: types[field], name: input[field]}]))

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

const decide = loadDecision ? loadDecision(tree) : null
const outcomes = machine => cases.map(([input]) => machine(input).name)

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'Repair')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), Object.entries(types))
  for (const [type, members] of Object.entries(enums)) assert.deepEqual(casesOf(type), members)
  assert.deepEqual(casesOf('LayoutDecision'), ['Preserve', 'Wait', 'Keep', 'Restore'])
  assert.equal(tree.ends.result, 'LayoutDecision')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data, Object.entries(types).map(([name, type]) => ({name, type, initial: {from_input: name}})))
  assert.equal(tree.initial, 'Assess')
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]), [
    ['Assess', 'fork'], ['EndPreserve', 'end'], ['EndWait', 'end'], ['EndKeep', 'end'], ['EndRestore', 'end']
  ])
  // Одна развилка, семь строк, последняя — «иначе».
  const fork = tree.states[0]
  assert.deepEqual(fork.rows.map(row => row.to), [
    'EndPreserve', 'EndWait', 'EndKeep', 'EndPreserve', 'EndPreserve', 'EndPreserve', 'EndRestore'])
  assert.ok(fork.rows.slice(0, 6).every(row => row.cond !== undefined && row.else === undefined))
  assert.equal(fork.rows[6].else, true)
})

test('the cases are the full product of the five enums', () => {
  const keys = new Set(cases.map(([input]) => names(input)))
  assert.equal(cases.length, receipts.length * scopes.length * traits.length ** 2 * permits.length)
  assert.equal(keys.size, 108)
  const counted = {}
  for (const [, name] of cases) counted[name] = (counted[name] ?? 0) + 1
  assert.deepEqual(counted, {Preserve: 83, Wait: 12, Keep: 12, Restore: 1})
})

test('108 cases: the outcome and the row agree with the oracle, also through explain', options, t => {
  for (const [input, name] of cases) {
    assert.deepEqual(decide(input), result(name), names(input))
    const {fork, row, end, result: shown} = decide.explain(input)
    assert.equal(fork, 'Assess')
    assert.deepEqual(shown, result(name), names(input))
    assert.equal(end, `End${name}`, names(input))
    assert.equal(row, tree.states[0].rows.findIndex(r => r.to === `End${name}` && (
      r.else || [input.scope !== 'Current', input.receipt === 'Unknown', input.receipt === 'Applied',
        input.pin !== 'Same', input.section !== 'Same', input.permit !== 'Allowed'][tree.states[0].rows.indexOf(r)])) + 1, names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('a mutation of the receipt rule changes the decision', options, t => {
  const base = outcomes(decide)
  const mutant = structuredClone(tree)
  // Строка Keep спрашивает Rejected вместо Applied.
  mutant.states[0].rows[2].cond.right.name = 'Rejected'
  const changed = outcomes(loadDecision(mutant)).filter((name, i) => name !== base[i]).length
  // 12 Applied уходят из Keep в Preserve и Restore, 12 Rejected приходят в Keep.
  assert.equal(changed, 24, 'the mutation is caught')
  t.diagnostic(`${changed} of 108 outcomes differ under the mutation`)
  assert.deepEqual(outcomes(decide), base, 'the shared tree is not changed')
})

// Moves a fork row in a copy of the tree and renumbers the rows. The outcome and the explained
// row are compared apart: some moves change both, some only the row.
const moved = (m, from, to) => {
  const rows = m.states[0].rows
  const [row] = rows.splice(from, 1)
  rows.splice(to, 0, row)
  rows.forEach((r, i) => { r.n = i + 1 })
}
const rowsOf = machine => cases.map(([input]) => machine.explain(input).row)

test('Six row moves change the outcome or the explained row', options, t => {
  const base = outcomes(decide)
  const baseRows = rowsOf(decide)
  // Current + Rejected + Same + Same + Allowed is the only Restore.
  const at = patch => ({receipt: 'Rejected', scope: 'Current', pin: 'Same', section: 'Same', permit: 'Allowed', ...patch})
  // Each move: name, row from and to, an example input, and what the example gives before and
  // after: outcome, explained row, and over the 108 cases the outcomes that differ and the
  // explained rows that differ.
  const moves = [
    {name: 'the scope rule below the unknown receipt', from: 0, to: 1,
      example: at({scope: 'Replaced', receipt: 'Unknown'}), before: ['Preserve', 1], after: ['Wait', 1], outcomes: 24, rows: 60},
    {name: 'the applied rule above the scope rule', from: 2, to: 0,
      example: at({scope: 'Replaced', receipt: 'Applied'}), before: ['Preserve', 1], after: ['Keep', 1], outcomes: 24, rows: 72},
    {name: 'the pin rule above the applied rule', from: 3, to: 2,
      example: at({receipt: 'Applied', pin: 'Changed'}), before: ['Keep', 3], after: ['Preserve', 3], outcomes: 6, rows: 12},
    {name: 'the pin rule above the scope rule', from: 3, to: 0,
      example: at({receipt: 'Unknown', pin: 'Changed'}), before: ['Wait', 2], after: ['Preserve', 1], outcomes: 12, rows: 66},
    {name: 'the section rule above the pin rule', from: 4, to: 3,
      example: at({pin: 'Changed'}), before: ['Preserve', 4], after: ['Preserve', 5], outcomes: 0, rows: 6},
    {name: 'the permit rule above the pin and section rules', from: 5, to: 3,
      example: at({section: 'Changed', permit: 'Denied'}), before: ['Preserve', 5], after: ['Preserve', 4], outcomes: 0, rows: 7}
  ]
  const shown = (machine, input) => {
    const {row, result: {name}} = machine.explain(input)
    return [name, row]
  }
  for (const {name, from, to, example, before, after, outcomes: count, rows} of moves) {
    const copy = structuredClone(tree)
    moved(copy, from, to)
    assert.deepEqual(copy.states[0].rows.map(row => row.n), [1, 2, 3, 4, 5, 6, 7], `${name}: rows renumbered`)
    const other = loadDecision(copy)
    const got = outcomes(other)
    const changed = got.filter((n, i) => n !== base[i]).length
    const changedRows = rowsOf(other).filter((n, i) => n !== baseRows[i]).length
    assert.deepEqual(shown(decide, example), before, `${name}: the example before`)
    assert.deepEqual(shown(other, example), after, `${name}: the example after`)
    assert.equal(changed, count, `${name}: outcomes that differ`)
    assert.equal(changedRows, rows, `${name}: explained rows that differ`)
    // An equal outcome is not an equal explanation: the first three moves change the outcome
    // while the explained row of the example stays, the last two keep every outcome.
    t.diagnostic(`${name}: ${changed} outcomes and ${changedRows} explained rows differ`)
  }
  assert.deepEqual(outcomes(decide), base, 'the shared tree is not changed')
})

test('unknown and incomplete inputs are rejected', options, t => {
  const good = {receipt: 'Rejected', scope: 'Current', pin: 'Same', section: 'Same', permit: 'Allowed'}
  const wrong = [
    undefined, null, 'Rejected', 42, true, [], ['Rejected', 'Current', 'Same', 'Same', 'Allowed'],
    ...fields.map(field => ({...good, [field]: undefined})),
    ...fields.map(field => Object.fromEntries(Object.entries(good).filter(([name]) => name !== field))),
    {...good, extra: 'Same'}, {...good, state: 'Current'}, {...good, decision: 'Restore'},
    ...fields.map(field => ({...good, [field]: {$variant: types[field], name: good[field]}})),
    ...['rejected', 'Pending', 'Restore', 'Current', ''].map(receipt => ({...good, receipt})),
    ...['current', 'Missing', 'Preserve', 'Allowed', ''].map(scope => ({...good, scope})),
    ...['same', 'changed', 'Before', 'Preserve', ''].map(trait => ({...good, pin: trait, section: trait})),
    ...['allowed', 'denied', 'Current', 'Preserve', ''].map(permit => ({...good, permit})),
    {...good, pin: 0}, {...good, permit: null}, {}
  ]
  for (const value of wrong) {
    assert.throws(() => decide(value), Error, 'accepted: ' + JSON.stringify(value))
    assert.throws(() => decide.explain(value), Error, 'explained: ' + JSON.stringify(value))
  }
  assert.deepEqual(decide(good), result('Restore'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected by decide and explain`)
})

test('the CLI is 0.34.1 and compiles the source to the committed tree', runOptions, t => {
  const out = mktmp(t)
  const run = (...args) => execFileSync(cli, args, {cwd: folder, timeout: 20000, encoding: 'utf8'})
  assert.match(run('version'), /0\.34\.1/)
  run('compile', 'repair.alula.md', '-o', join(out, 'fresh.json'), '--force')
  const committed = readFileSync(new URL('repair.json', here), 'utf8')
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'), committed, 'the JSON is the output of the CLI')
  t.diagnostic(`repair.json is ${Buffer.byteLength(committed)} bytes`)
})

test('CLI parity: the 108 cases pass at once as a folder of tests', runOptions, t => {
  const out = mktmp(t)
  // Один запуск `alula test` на каталог: 108 файлов тестов рядом с машиной.
  cpSync(new URL('repair.json', here), join(out, 'repair.alula.json'))
  for (const [input, name] of cases) {
    const step = {do: 'feed', event: {kind: 'start', input: typed(input)},
      expect: {state: `End${name}`, outcome: `answer:${JSON.stringify(result(name))}`}}
    writeFileSync(join(out, `${names(input).replace(/\//g, '-')}.alula.test.json`),
      JSON.stringify({kind: 'test', machine: 'Repair', name: names(input), start_at: 1000, steps: [step]}) + '\n')
  }
  assert.equal(readdirSync(out).length, cases.length + 1)
  const text = execFileSync(cli, ['test', out], {timeout: 120000, encoding: 'utf8'})
  assert.match(text, new RegExp(`^${cases.length} of ${cases.length} tests passed`), text)
  assert.equal(text.trim().split('\n').length, 1, 'only the summary is printed for passing tests')
  t.diagnostic(`${cases.length} of ${cases.length} CLI tests pass in one process`)
})

test('CLI control: a wrong expectation is reported with the real outcome', runOptions, t => {
  const out = mktmp(t)
  const file = join(out, 'wrong.alula.test.json')
  const input = {receipt: 'Rejected', scope: 'Current', pin: 'Same', section: 'Same', permit: 'Denied'}
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Repair', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed(input)},
    expect: {state: 'EndRestore', outcome: 'answer:' + JSON.stringify(result('Restore'))}}]}) + '\n')
  const treeFile = join(folder, 'repair.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([treeFile, file])
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndRestore, got EndPreserve/)
  assert.match(wrong.stdout, /expected answer:.*Restore.*got answer:.*Preserve/)
  const absent = run([treeFile, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'repair-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
