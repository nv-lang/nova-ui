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
const tree = read('priority.json')
const label = pair => pair.join(' vs ')
const pick = name => ({$variant: 'Pick', name})

// Приоритет перенесён из Canopus `bcc6b5fb`, `src/web/lists.js`:
// {done: 0, running: 1, silent: 2, permission: 3, question: 4, error: 5}.
const glyphs = ['Done', 'Running', 'Silent', 'Permission', 'Question', 'Error']
const rank = name => glyphs.indexOf(name)
// Вся таблица примера: 36 пар, каждая с исходом.
const cases = glyphs.flatMap(current => glyphs.map(incoming => {
  const expected = rank(incoming) > rank(current) ? 'Replace' : 'Keep'
  return [current, incoming, expected]
}))
const replaced = cases.filter(row => row[2] === 'Replace')

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

const input = (current, incoming) => ({current, incoming})
const answer = (current, incoming) => loadDecision(tree)(input(current, incoming))

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'Priority')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => field.name), ['current', 'incoming'])
  assert.deepEqual(tree.input.fields.map(field => field.type), ['Glyph', 'Glyph'])
  assert.deepEqual(tree.types.variants.map(type => type.name), ['Glyph', 'Pick'])
  assert.deepEqual(casesOf('Glyph'), glyphs)
  assert.deepEqual(casesOf('Pick'), ['Keep', 'Replace'])
  assert.equal(tree.ends.result, 'Pick')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data.map(datum => [datum.name, datum.type, datum.initial]), [
    ['current', 'Glyph', {from_input: 'current'}],
    ['incoming', 'Glyph', {from_input: 'incoming'}]
  ])
})

test('the cases are the full product of the enum with itself', () => {
  const keys = new Set(cases.map(row => label(row.slice(0, 2))))
  assert.equal(keys.size, cases.length)
  assert.equal(keys.size, glyphs.length ** 2)
  assert.deepEqual([...keys].sort(), glyphs.flatMap(c => glyphs.map(i => label([c, i]))).sort())
  assert.equal(replaced.length, 15)
})

test('36 cases: a typed outcome for every pair of glyphs', options, t => {
  for (const [current, incoming, name] of cases) {
    assert.deepEqual(answer(current, incoming), pick(name), label([current, incoming]))
    assert.equal(answer(current, incoming).name, name, label([current, incoming]))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('Replace only for a strictly greater priority: the diagonal and the lower half are Keep', options, () => {
  const decided = cases.map(([current, incoming]) => [current, incoming, answer(current, incoming).name])
  assert.equal(decided.filter(([, , name]) => name === 'Replace').length, 15, 'the machine replaces in 15 pairs')
  assert.deepEqual(decided.filter(([, , name]) => name === 'Replace'), replaced, 'only the strictly greater pairs')
  assert.equal(decided.filter(([current, incoming, name]) => current === incoming && name === 'Replace').length, 0,
    'the diagonal never replaces')
  assert.equal(decided.filter(([current, incoming, name]) => rank(incoming) < rank(current) && name === 'Replace').length, 0,
    'a lower incoming never replaces')
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 15)
  copy.types.variants[0].cases.reverse()
  copy.ends.rows[0].answer.value.name = 'Replace'
  assert.deepEqual(decide(input('Done', 'Error')), pick('Replace'))
  assert.deepEqual(decide(input('Error', 'Done')), pick('Keep'))
  assert.deepEqual(answer('Error', 'Done'), pick('Keep'), 'the shared tree is not changed')
})

test('the decision comes from the tree, not from the interpreter', options, () => {
  // Перестановка концов: каждая строка развилки отвечает противоположным исходом.
  const swapped = structuredClone(tree)
  swapped.states[0].rows.find(r => r.else).to = 'EndReplace'
  for (const row of swapped.states[0].rows) if (!row.else) row.to = 'EndKeep'
  const decide = loadDecision(swapped)
  assert.deepEqual(decide(input('Done', 'Error')), pick('Keep'))
  assert.deepEqual(decide(input('Error', 'Done')), pick('Replace'))
  assert.deepEqual(decide(input('Done', 'Done')), pick('Replace'))
  // Другая пара в условии первой строки читается из дерева.
  const other = structuredClone(tree)
  other.states[0].rows[0].cond.right.right.name = 'Done'
  const mutated = loadDecision(other)
  assert.deepEqual(mutated(input('Done', 'Running')), pick('Keep'), 'the row no longer matches Done < Running')
  assert.deepEqual(mutated(input('Done', 'Done')), pick('Replace'), 'the row now matches the diagonal pair')
  assert.deepEqual(mutated(input('Running', 'Silent')), pick('Replace'), 'the untouched rows still decide')
})

test('the order and the repetition of the calls change nothing', options, () => {
  const decide = loadDecision(tree)
  const order = structuredClone(cases).reverse()
  for (const [current, incoming, name] of [...order, ...order, ...cases]) {
    assert.deepEqual(decide(input(current, incoming)), pick(name), label([current, incoming]))
  }
  for (const [current, incoming, name] of cases) {
    const frozen = Object.freeze(input(current, incoming))
    assert.deepEqual(decide(frozen), pick(name), label([current, incoming]))
  }
})

test('the input is not changed and its copy gives the same outcome', options, () => {
  const decide = loadDecision(tree)
  const value = input('Done', 'Question')
  const saved = structuredClone(value)
  assert.deepEqual(decide(value), pick('Replace'))
  assert.deepEqual(value, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(value)), pick('Replace'))
})

test('a value outside the enum and a wrong shape are rejected', options, t => {
  const decide = loadDecision(tree)
  const good = input('Done', 'Error')
  const wrong = [
    undefined, null, 'Done', 42, true, [], ['Done', 'Error'], new Map(Object.entries(good)),
    {current: 'Done'}, {incoming: 'Error'},
    {...good, extra: 'Error'},
    {...good, current: undefined}, {...good, incoming: undefined},
    {...good, Current: 'Done'}, {...good, Incoming: 'Error'},
    {...good, glyph: 'Done'}, {...good, glyph: 'Error'},
    {...good, current: {$variant: 'Glyph', name: 'Done'}},
    {...good, incoming: {$variant: 'Glyph', name: 'Error'}},
    {...good, current: ['Done']}, {...good, incoming: ['Error']},
    ...['done', 'running', 'Keep', 'Replace', 'Idle', 'Unmerged', ''].map(current => ({...good, current})),
    ...['error', 'question', 'Keep', 'Replace', 'Idle', 'Unmerged', ''].map(incoming => ({...good, incoming})),
    input(0, 'Error'), input('Done', 1), input({}, {})
  ]
  for (const value of wrong) assert.throws(() => decide(value), Error, "accepted: " + JSON.stringify(value))
  assert.deepEqual(decide(good), pick('Replace'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected`)
})

test('a tree outside the profile is rejected at load', options, () => {
  const original = structuredClone(tree)
  const mutants = [
    ['a party', m => m.parties.push({})],
    ['another version', m => { m.alula_version = '0.33' }],
    ['an extra end', m => m.states.push({name: 'EndExtra', kind: 'end', reads: []})],
    ['an end without an answer', m => m.ends.rows.pop()],
    ['two answers of one end', m => m.ends.rows.push(structuredClone(m.ends.rows[0]))],
    ['a conditional answer', m => { m.ends.rows[0].when.value = false }],
    ['a refusal instead of the answer', m => { m.ends.rows[0].answer.kind = 'refusal' }],
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Glyph' }],
    ['a row without the else', m => { delete m.states[0].rows[15].else }],
    ['the else not last', m => { m.states[0].rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndKeep'}) }],
    ['an unknown field in a condition', m => { m.states[0].rows[0].cond.left.name = 'extra' }],
    ['an event instead of now', m => { m.states[0].rows[0].event.kind = 'signal' }],
    ['a row to the fork', m => { m.states[0].rows[15].to = 'Pick' }],
    ['a third input field', m => m.input.fields.push({name: 'extra', type: 'Glyph'})],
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
  run('compile', 'priority.alula.md', '-o', join(out, 'fresh.json'))
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'),
    readFileSync(new URL('priority.json', here), 'utf8'), 'the JSON is the output of the CLI')
})

test('CLI parity: the 36 cases end with the typed outcome', runOptions, t => {
  const out = mktmp(t)
  for (const [current, incoming, name] of cases) {
    const file = join(out, `${current}-${incoming}.alula.test.json`)
    const outcome = JSON.stringify(pick(name))
    const step = {
      do: 'feed',
      event: {kind: 'start', input: {
        current: {$variant: 'Glyph', name: current},
        incoming: {$variant: 'Glyph', name: incoming}
      }},
      expect: {state: `End${name}`, outcome: `answer:${outcome}`}
    }
    writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Priority', name: label([current, incoming]),
      start_at: 1000, steps: [step]}) + '\n')
    const text = execFileSync(cli, ['run', join(folder, 'priority.json'), file],
      {timeout: 20000, encoding: 'utf8'})
    assert.match(text, /^ok/)
    if (loadDecision) {
      assert.deepEqual(answer(current, incoming), JSON.parse(outcome), label([current, incoming]))
    }
  }
  t.diagnostic(`${cases.length} of ${cases.length} CLI tests pass`)
})

test('CLI control: a wrong expectation is reported with the real outcome', runOptions, t => {
  const out = mktmp(t)
  const file = join(out, 'wrong.alula.test.json')
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Priority', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: {
      current: {$variant: 'Glyph', name: 'Done'}, incoming: {$variant: 'Glyph', name: 'Done'}
    }}, expect: {state: 'EndReplace', outcome: 'answer:' + JSON.stringify(pick('Replace'))}}]}) + '\n')
  const treeFile = join(folder, 'priority.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([treeFile, file])
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndReplace, got EndKeep/)
  assert.match(wrong.stdout, /expected answer:.*Replace.*got answer:.*Keep/)
  const absent = run([treeFile, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'priority-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
