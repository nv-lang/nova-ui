import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const read = name => JSON.parse(readFileSync(new URL(name, here), 'utf8'))
const tree = read('indicator.json')
const label = case3 => case3.join(' + ')
const choice = name => ({$variant: 'Choice', name})

// Единственная таблица примера: каждый из 8 входов и его исход.
const cases = [
  ['Other', 'Present', 'Present', 'Glyph'],
  ['Other', 'Present', 'Absent', 'Glyph'],
  ['Other', 'Absent', 'Present', 'Glyph'],
  ['Other', 'Absent', 'Absent', 'Glyph'],
  ['Done', 'Present', 'Present', 'Merge'],
  ['Done', 'Present', 'Absent', 'Merge'],
  ['Done', 'Absent', 'Present', 'Unread'],
  ['Done', 'Absent', 'Absent', 'Idle']
]

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

const input = (glyph, merge, notice) => ({glyph, merge, notice})
const answer = (glyph, merge, notice) => loadDecision(tree)(input(glyph, merge, notice))

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'Indicator')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => field.name), ['glyph', 'merge', 'notice'])
  assert.deepEqual(tree.input.fields.map(field => field.type), ['Glyph', 'Merge', 'Notice'])
  assert.deepEqual(tree.types.variants.map(type => type.name), ['Glyph', 'Merge', 'Notice', 'Choice'])
  assert.deepEqual(casesOf('Glyph'), ['Done', 'Other'])
  assert.deepEqual(casesOf('Merge'), ['Present', 'Absent'])
  assert.deepEqual(casesOf('Notice'), ['Present', 'Absent'])
  assert.deepEqual(casesOf('Choice'), ['Glyph', 'Merge', 'Unread', 'Idle'])
  assert.equal(tree.ends.result, 'Choice')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data.map(datum => [datum.name, datum.type, datum.initial]), [
    ['glyph', 'Glyph', {from_input: 'glyph'}],
    ['merge', 'Merge', {from_input: 'merge'}],
    ['notice', 'Notice', {from_input: 'notice'}]
  ])
})

test('the cases are the full product of the enum cases', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  const keys = new Set(cases.map(row => label(row.slice(0, 3))))
  assert.equal(keys.size, cases.length)
  assert.deepEqual([...keys].sort(),
    casesOf('Glyph').flatMap(glyph => casesOf('Merge').flatMap(merge =>
      casesOf('Notice').map(notice => label([glyph, merge, notice])))).sort())
})

test('8 cases: a typed outcome for every glyph, merge and notice', options, t => {
  for (const [glyph, merge, notice, name] of cases) {
    assert.deepEqual(answer(glyph, merge, notice), choice(name), label([glyph, merge, notice]))
    assert.equal(answer(glyph, merge, notice).name, name, label([glyph, merge, notice]))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 3)
  copy.types.variants[3].cases[0].name = 'Renamed'
  copy.ends.rows[0].answer.value.name = 'Idle'
  assert.deepEqual(decide(input('Other', 'Absent', 'Absent')), choice('Glyph'))
  assert.deepEqual(answer('Other', 'Absent', 'Absent'), choice('Glyph'), 'the shared tree is not changed')
})

test('the decision comes from the tree, not from the interpreter', options, () => {
  const swapped = structuredClone(tree)
  const [glyph, merge, unread, idle] = swapped.ends.rows
  ;[merge.answer.value.name, idle.answer.value.name] = [idle.answer.value.name, merge.answer.value.name]
  const decide = loadDecision(swapped)
  assert.deepEqual(decide(input('Done', 'Present', 'Present')), choice('Idle'))
  assert.deepEqual(decide(input('Done', 'Absent', 'Present')), choice('Unread'))
  assert.deepEqual(decide(input('Done', 'Absent', 'Absent')), choice('Merge'))
  swapped.states[0].rows[2].cond.right.right.name = 'Absent'
  const other = loadDecision(swapped)
  // EndIdle отвечает переставленным Merge: условие тоже читается из дерева.
  assert.deepEqual(other(input('Done', 'Absent', 'Present')), choice('Merge'))
  assert.deepEqual(other(input('Done', 'Absent', 'Absent')), choice('Unread'))
})

test('the order and the repetition of the calls change nothing', options, () => {
  const decide = loadDecision(tree)
  const order = structuredClone(cases).reverse()
  for (const [glyph, merge, notice, name] of [...order, ...order, ...cases]) {
    assert.deepEqual(decide(input(glyph, merge, notice)), choice(name), label([glyph, merge, notice]))
  }
  for (const [glyph, merge, notice, name] of cases) {
    const frozen = Object.freeze(input(Object.freeze(glyph), Object.freeze(merge), Object.freeze(notice)))
    assert.deepEqual(decide(frozen), choice(name), label([glyph, merge, notice]))
  }
})

test('the input is not changed and its copy gives the same outcome', options, () => {
  const decide = loadDecision(tree)
  const value = input('Done', 'Absent', 'Present')
  const saved = structuredClone(value)
  assert.deepEqual(decide(value), choice('Unread'))
  assert.deepEqual(value, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(value)), choice('Unread'))
})

test('a value outside the enums and a wrong shape are rejected', options, t => {
  const decide = loadDecision(tree)
  const good = input('Done', 'Absent', 'Absent')
  const wrong = [
    undefined, null, 'Done', 42, true, [], ['Done', 'Absent', 'Absent'], new Map(Object.entries(good)),
    {glyph: 'Done'}, {merge: 'Absent'}, {notice: 'Absent'}, {glyph: 'Done', merge: 'Absent'},
    {...good, extra: 'Absent'},
    {...good, glyph: undefined}, {...good, merge: undefined}, {...good, notice: undefined},
    {...good, Glyph: 'Done'}, {...good, Merge: 'Absent'}, {...good, Notice: 'Absent'},
    {...good, glyph: {$variant: 'Glyph', name: 'Done'}},
    {...good, merge: {$variant: 'Merge', name: 'Absent'}},
    {...good, notice: {$variant: 'Notice', name: 'Absent'}},
    {...good, glyph: ['Done']}, {...good, merge: ['Absent']}, {...good, notice: ['Absent']},
    ...['done', 'Absent', 'Present', 'Idle', ''].map(glyph => ({...good, glyph})),
    ...['present', 'Missing', 'Done', 'Idle', ''].map(merge => ({...good, merge})),
    ...['present', 'Missing', 'Done', 'Idle', ''].map(notice => ({...good, notice})),
    input(0, 'Absent', 'Absent'), input('Done', 1, 'Absent'), input('Done', 'Absent', 2), input({}, {}, {})
  ]
  for (const value of wrong) assert.throws(() => decide(value), Error, "accepted: " + JSON.stringify(value))
  assert.deepEqual(decide(good), choice('Idle'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected`)
})

test('a tree outside the profile is rejected at load', options, () => {
  const original = structuredClone(tree)
  const mutants = [
    ['a party', m => m.parties.push({})],
    ['another version', m => { m.alula_version = '0.33' }],
    ['a fifth state', m => m.states.push({name: 'EndExtra', kind: 'end', reads: []})],
    ['an end without an answer', m => m.ends.rows.pop()],
    ['two answers of one end', m => m.ends.rows.push(structuredClone(m.ends.rows[0]))],
    ['a conditional answer', m => { m.ends.rows[0].when.value = false }],
    ['a refusal instead of the answer', m => { m.ends.rows[0].answer.kind = 'refusal' }],
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Glyph' }],
    ['a row without the else', m => { delete m.states[0].rows[3].else }],
    ['the else not last', m => m.states[0].rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndIdle'})],
    ['an unknown field in a condition', m => { m.states[0].rows[0].cond.left.name = 'extra' }],
    ['an event instead of now', m => { m.states[0].rows[0].event.kind = 'signal' }],
    ['a row to the fork', m => { m.states[0].rows[3].to = 'Choice' }],
    ['a fourth input field', m => m.input.fields.push({name: 'extra', type: 'Glyph'})],
    ['a missing input field', m => m.input.fields.pop()],
    ['a renamed datum', m => { m.data[0].name = 'state' }],
    ['a result equal to an input type', m => { m.ends.result = 'Glyph' }]
  ]
  for (const [name, mutate] of mutants) {
    const mutant = structuredClone(tree)
    mutate(mutant)
    assert.notDeepEqual(mutant, tree, `${name} changes the tree`)
    assert.throws(() => loadDecision(mutant), Error, name)
  }
  assert.deepEqual(tree, original, 'the tree is not changed')
  assert.throws(() => loadDecision(null), Error)
  assert.throws(() => loadDecision({}), Error)
})

test('the CLI is 0.34.1 and compiles the source to the committed tree', runOptions, t => {
  const out = mktmp(t)
  const run = (...args) => execFileSync(cli, args, {cwd: folder, timeout: 20000, encoding: 'utf8'})
  assert.match(run('version'), /0\.34\.1/)
  run('compile', 'indicator.alula.md', '-o', join(out, 'fresh.json'))
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'),
    readFileSync(new URL('indicator.json', here), 'utf8'), 'the JSON is the output of the CLI')
})

test('CLI parity: the 8 cases end with the typed outcome', runOptions, t => {
  const out = mktmp(t)
  for (const [glyph, merge, notice, name] of cases) {
    const file = join(out, `${glyph}-${merge}-${notice}.alula.test.json`)
    const outcome = JSON.stringify(choice(name))
    const step = {
      do: 'feed',
      event: {kind: 'start', input: {
        glyph: {$variant: 'Glyph', name: glyph},
        merge: {$variant: 'Merge', name: merge},
        notice: {$variant: 'Notice', name: notice}
      }},
      expect: {state: `End${name}`, outcome: `answer:${outcome}`}
    }
    writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Indicator', name: label([glyph, merge, notice]),
      start_at: 1000, steps: [step]}) + '\n')
    const text = execFileSync(cli, ['run', join(folder, 'indicator.json'), file],
      {timeout: 20000, encoding: 'utf8'})
    assert.match(text, /^ok/)
    if (loadDecision) {
      assert.deepEqual(answer(glyph, merge, notice), JSON.parse(outcome), label([glyph, merge, notice]))
    }
  }
  t.diagnostic(`${cases.length} of ${cases.length} CLI tests pass`)
})

test('CLI control: a wrong expectation is reported with the real outcome', runOptions, t => {
  const out = mktmp(t)
  const file = join(out, 'wrong.alula.test.json')
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Indicator', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: {
      glyph: {$variant: 'Glyph', name: 'Done'}, merge: {$variant: 'Merge', name: 'Absent'},
      notice: {$variant: 'Notice', name: 'Present'}
    }}, expect: {state: 'EndIdle', outcome: 'answer:' + JSON.stringify(choice('Idle'))}}]}) + '\n')
  const treeFile = join(folder, 'indicator.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([treeFile, file])
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndIdle, got EndUnread/)
  assert.match(wrong.stdout, /expected answer:.*Idle.*got answer:.*Unread/)
  const absent = run([treeFile, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'indicator-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
