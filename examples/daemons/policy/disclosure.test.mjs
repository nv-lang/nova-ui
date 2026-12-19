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
const tree = read('disclosure.json')
const label = pair => pair.join(' + ')
const decision = name => ({$variant: 'Action', name})

// Единственная таблица примера: каждая пара входов и её исход.
const pairs = [
  ['Closed', 'Toggle', 'Show'],
  ['Open', 'Toggle', 'Hide'],
  ['Open', 'Collapse', 'Hide'],
  ['Closed', 'Collapse', 'Keep']
]

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}

const pair = (panel, intent) => ({panel, intent})
const answer = (panel, intent) => loadDecision(tree)(pair(panel, intent))

test('the JSON names are exactly the contract of the table', () => {
  const cases = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'Disclosure')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => field.name), ['panel', 'intent'])
  assert.deepEqual(tree.input.fields.map(field => field.type), ['Panel', 'Intent'])
  assert.deepEqual(tree.types.variants.map(type => type.name), ['Panel', 'Intent', 'Action'])
  assert.deepEqual(cases('Panel'), ['Closed', 'Open'])
  assert.deepEqual(cases('Intent'), ['Toggle', 'Collapse'])
  assert.deepEqual(cases('Action'), ['Show', 'Hide', 'Keep'])
  assert.equal(tree.ends.result, 'Action')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data.map(datum => [datum.name, datum.type, datum.initial]), [
    ['panel', 'Panel', {from_input: 'panel'}],
    ['intent', 'Intent', {from_input: 'intent'}]
  ])
})

test('the pairs are the full product of the enum cases', () => {
  const cases = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  const keys = new Set(pairs.map(([panel, intent]) => label([panel, intent])))
  assert.equal(keys.size, pairs.length)
  assert.deepEqual([...keys].sort(),
    cases('Panel').flatMap(panel => cases('Intent').map(intent => label([panel, intent]))).sort())
})

test('4 pairs: a typed outcome for every panel and intent', options, t => {
  for (const [panel, intent, name] of pairs) {
    assert.deepEqual(answer(panel, intent), decision(name), label([panel, intent]))
    assert.equal(answer(panel, intent).name, name, label([panel, intent]))
  }
  t.diagnostic(`${pairs.length} of ${pairs.length} pairs agree with the table`)
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 3)
  copy.types.variants[2].cases[0].name = 'Renamed'
  copy.ends.rows[0].answer.value.name = 'Keep'
  assert.deepEqual(decide(pair('Closed', 'Toggle')), decision('Show'))
  assert.deepEqual(answer('Closed', 'Toggle'), decision('Show'), 'the shared tree is not changed')
})

test('the decision comes from the tree, not from the interpreter', options, () => {
  const swapped = structuredClone(tree)
  const [show, hide, keep] = swapped.ends.rows
  ;[show.answer.value.name, keep.answer.value.name] = [keep.answer.value.name, show.answer.value.name]
  const decide = loadDecision(swapped)
  assert.deepEqual(decide(pair('Closed', 'Toggle')), decision('Keep'))
  assert.deepEqual(decide(pair('Open', 'Collapse')), decision('Hide'))
  swapped.states[0].rows[0].cond.right.right.name = 'Collapse'
  const other = loadDecision(swapped)
  assert.deepEqual(other(pair('Closed', 'Collapse')), decision('Keep'))
  assert.deepEqual(other(pair('Open', 'Collapse')), decision('Hide'))
})

test('the order and the repetition of the calls change nothing', options, () => {
  const decide = loadDecision(tree)
  const order = structuredClone(pairs).reverse()
  for (const [panel, intent, name] of [...order, ...order, ...pairs]) {
    assert.deepEqual(decide(pair(panel, intent)), decision(name), label([panel, intent]))
  }
  for (const [panel, intent, name] of pairs) {
    const frozen = Object.freeze(pair(Object.freeze(panel), Object.freeze(intent)))
    assert.deepEqual(decide(frozen), decision(name), label([panel, intent]))
  }
})

test('the input is not changed and its copy gives the same outcome', options, () => {
  const decide = loadDecision(tree)
  const input = pair('Open', 'Collapse')
  const saved = structuredClone(input)
  assert.deepEqual(decide(input), decision('Hide'))
  assert.deepEqual(input, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(input)), decision('Hide'))
})

test('a value outside the enums and a wrong shape are rejected', options, t => {
  const decide = loadDecision(tree)
  const good = pair('Closed', 'Toggle')
  const wrong = [
    undefined, null, 'Closed', 42, true, [], ['Closed', 'Toggle'], new Map(Object.entries(good)),
    {panel: 'Closed'}, {intent: 'Toggle'}, {...good, extra: 'Toggle'},
    {...good, panel: undefined}, {...good, intent: undefined},
    {...good, Panel: 'Closed'}, {...good, Intent: 'Toggle'},
    {...good, panel: {$variant: 'Panel', name: 'Closed'}},
    {...good, intent: {$variant: 'Intent', name: 'Toggle'}},
    {...good, panel: ['Closed']}, {...good, intent: ['Toggle']},
    ...['open', 'Show', 'Toggle', '', ''].map(panel => ({...good, panel})),
    ...['toggle', 'Hide', 'Closed', '', ''].map(intent => ({...good, intent})),
    pair(0, 'Toggle'), pair('Closed', 1), pair(null, null), pair({}, {})
  ]
  for (const value of wrong) assert.throws(() => decide(value), Error)
  assert.deepEqual(decide(good), decision('Show'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected`)
})

test('a tree outside the profile is rejected at load', options, () => {
  const original = structuredClone(tree)
  const mutants = [
    ['a party', m => m.parties.push({})],
    ['another version', m => { m.alula_version = '0.33' }],
    ['a third state', m => m.states.push({name: 'EndExtra', kind: 'end', reads: []})],
    ['an end without an answer', m => m.ends.rows.pop()],
    ['two answers of one end', m => m.ends.rows.push(structuredClone(m.ends.rows[0]))],
    ['a conditional answer', m => { m.ends.rows[0].when.value = false }],
    ['a refusal instead of the answer', m => { m.ends.rows[0].answer.kind = 'refusal' },
  ],
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Panel' }],
    ['a row without the else', m => { delete m.states[0].rows[3].else }],
    ['the else not last', m => m.states[0].rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndKeep'})],
    ['an unknown field in a condition', m => { m.states[0].rows[0].cond.left.left.name = 'extra' }],
    ['an event instead of now', m => { m.states[0].rows[0].event.kind = 'signal' }],
    ['a row to a fork', m => { m.states[0].rows[3].to = 'Vybor' }],
    ['a third input field', m => m.input.fields.push({name: 'extra', type: 'Panel'})],
    ['a missing input field', m => m.input.fields.pop()],
    ['a renamed datum', m => { m.data[0].name = 'state' }],
    ['a result equal to an input type', m => { m.ends.result = 'Panel' }]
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

const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

test('the CLI is 0.34.1 and compiles the source to the committed tree', runOptions, t => {
  const out = mktmp(t)
  const run = (...args) => execFileSync(cli, args, {cwd: folder, timeout: 20000, encoding: 'utf8'})
  assert.match(run('version'), /0\.34\.1/)
  run('compile', 'disclosure.alula.md', '-o', join(out, 'fresh.json'))
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'),
    readFileSync(new URL('disclosure.json', here), 'utf8'), 'the JSON is the output of the CLI')
})

test('CLI parity: the 4 pairs end with the typed outcome', runOptions, t => {
  const out = mktmp(t)
  for (const [panel, intent, name] of pairs) {
    const file = join(out, `${panel}-${intent}.alula.test.json`)
    const outcome = JSON.stringify({$variant: 'Action', name})
    const step = {
      do: 'feed',
      event: {kind: 'start', input: {
        panel: {$variant: 'Panel', name: panel},
        intent: {$variant: 'Intent', name: intent}
      }},
      expect: {state: `End${name}`, outcome: `answer:${outcome}`}
    }
    writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Disclosure', name: label([panel, intent]),
      start_at: 1000, steps: [step]}) + '\n')
    const text = execFileSync(cli, ['run', join(folder, 'disclosure.json'), file],
      {timeout: 20000, encoding: 'utf8'})
    assert.match(text, /^ok/)
    if (loadDecision) {
      assert.deepEqual(answer(panel, intent), JSON.parse(outcome), label([panel, intent]))
    }
  }
  t.diagnostic(`${pairs.length} of ${pairs.length} CLI tests pass`)
})

test('CLI control: a wrong expectation is reported with the real outcome', runOptions, t => {
  const out = mktmp(t)
  const file = join(out, 'wrong.alula.test.json')
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Disclosure', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: {
      panel: {$variant: 'Panel', name: 'Closed'}, intent: {$variant: 'Intent', name: 'Toggle'}
    }}, expect: {state: 'EndHide', outcome: 'answer:' + JSON.stringify(decision('Hide'))}}]}) + '\n')
  const tree = join(folder, 'disclosure.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([tree, file])
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndHide, got EndShow/)
  assert.match(wrong.stdout, /expected answer:.*Hide.*got answer:.*Show/)
  const absent = run([tree, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'disclosure-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
