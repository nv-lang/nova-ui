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
const tree = read('access.json')
const label = tuple => tuple.join('/')
const verdict = name => ({$variant: 'Verdict', name})

const actions = ['Pin', 'Archive', 'Move', 'Child']
const lifecycles = ['Live', 'Archived']
const capabilities = ['Allowed', 'Denied', 'Unavailable']
const targets = ['Current', 'Missing', 'Stale']
const enums = {Action: actions, Lifecycle: lifecycles, Capability: capabilities, Target: targets}
const types = {action: 'Action', lifecycle: 'Lifecycle', capability: 'Capability', target: 'Target'}

// Приоритет правил по убыванию; срабатывает первое подошедшее.
function expected(action, lifecycle, capability, target) {
  if (target !== 'Current') return 'Hide'
  if (capability === 'Unavailable') return 'Hide'
  if (lifecycle === 'Archived' && action === 'Child') return 'Hide'
  if (capability === 'Denied') return 'Deny'
  return 'Show'
}
// Вся таблица примера: 72 четвёрки, каждая с исходом.
const cases = actions.flatMap(action => lifecycles.flatMap(lifecycle =>
  capabilities.flatMap(capability => targets.map(target => {
    const input = {action, lifecycle, capability, target}
    return [input, expected(action, lifecycle, capability, target)]
  }))))
const names = input => label(Object.values(input))

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

const answer = input => loadDecision(tree)(input)
const outcomes = (decide, rows = cases) => rows.map(([input]) => decide(input).name)

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'Access')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), Object.entries(types))
  assert.deepEqual(tree.types.variants.map(type => type.name), [...Object.values(types), 'Verdict'])
  for (const [type, members] of Object.entries(enums)) assert.deepEqual(casesOf(type), members)
  assert.deepEqual(casesOf('Verdict'), ['Show', 'Hide', 'Deny'])
  assert.equal(tree.ends.result, 'Verdict')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data, Object.entries(types).map(([name, type]) => ({name, type, initial: {from_input: name}})))
  assert.equal(tree.initial, 'Verdict')
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]), [
    ['Verdict', 'fork'], ['EndShow', 'end'], ['EndHide', 'end'], ['EndDeny', 'end']
  ])
})

test('the cases are the full product of the four enums', () => {
  const keys = new Set(cases.map(([input]) => names(input)))
  assert.equal(keys.size, cases.length)
  assert.equal(keys.size, actions.length * lifecycles.length * capabilities.length * targets.length)
  assert.equal(cases.length, 72)
  const product = Object.values(enums).reduce((prefixes, members) =>
    prefixes.flatMap(prefix => members.map(member => [...prefix, member])), [[]])
  assert.deepEqual([...keys].sort(), product.map(label).sort())
  const counted = {}
  for (const [, name] of cases) counted[name] = (counted[name] ?? 0) + 1
  assert.deepEqual(counted, {Hide: 58, Deny: 7, Show: 7})
})

test('72 cases: a typed outcome for every quadruple', options, t => {
  for (const [input, name] of cases) {
    assert.deepEqual(answer(input), verdict(name), names(input))
    assert.equal(answer(input).name, name, names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('the rules of the task hold in the whole table', options, () => {
  const decided = new Map(cases.map(([input]) => [names(input), answer(input).name]))
  const hide = cases.filter(([input]) => decided.get(names(input)) === 'Hide')
  const deny = cases.filter(([input]) => decided.get(names(input)) === 'Deny')
  const show = cases.filter(([input]) => decided.get(names(input)) === 'Show')
  assert.ok(hide.every(([{target, capability, lifecycle, action}]) =>
    target !== 'Current' || capability === 'Unavailable' || (lifecycle === 'Archived' && action === 'Child')),
    'Hide only by the three hiding rules')
  assert.ok(deny.every(([{target, capability, lifecycle, action}]) =>
    target === 'Current' && capability === 'Denied' && !(lifecycle === 'Archived' && action === 'Child')),
    'Deny only for a forbidden action on a current target')
  assert.ok(show.every(([{target, capability, lifecycle, action}]) =>
    target === 'Current' && capability === 'Allowed' && !(lifecycle === 'Archived' && action === 'Child')),
    'Show only when no rule hides or denies')
  // Цель не Current скрывает всё, даже запрещённое.
  for (const target of ['Missing', 'Stale']) for (const capability of capabilities) for (const action of actions) for (const lifecycle of lifecycles) {
    assert.equal(decided.get(names({action, lifecycle, capability, target})), 'Hide')
  }
  // Недоступное право скрывает, а не запрещает.
  for (const action of actions) for (const lifecycle of lifecycles) {
    assert.equal(decided.get(names({action, lifecycle, capability: 'Unavailable', target: 'Current'})), 'Hide')
  }
  // Pin и Move доступны в архивном меню, Archive в архиве означает восстановление.
  for (const action of ['Pin', 'Archive', 'Move']) {
    assert.equal(decided.get(names({action, lifecycle: 'Archived', capability: 'Allowed', target: 'Current'})), 'Show')
    assert.equal(decided.get(names({action, lifecycle: 'Live', capability: 'Allowed', target: 'Current'})), 'Show')
  }
  assert.equal(decided.get(names({action: 'Child', lifecycle: 'Live', capability: 'Allowed', target: 'Current'})), 'Show')
  assert.equal(decided.get(names({action: 'Child', lifecycle: 'Archived', capability: 'Denied', target: 'Current'})), 'Hide', 'the archive hides before the denial is asked')
  assert.equal(decided.get(names({action: 'Child', lifecycle: 'Archived', capability: 'Unavailable', target: 'Current'})), 'Hide')
  assert.equal(decided.get(names({action: 'Pin', lifecycle: 'Live', capability: 'Denied', target: 'Current'})), 'Deny')
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 4)
  copy.types.variants[0].cases.reverse()
  copy.ends.rows[0].answer.value.name = 'Hide'
  assert.deepEqual(decide({action: 'Pin', lifecycle: 'Live', capability: 'Allowed', target: 'Current'}), verdict('Show'))
  assert.deepEqual(decide({action: 'Pin', lifecycle: 'Live', capability: 'Denied', target: 'Current'}), verdict('Deny'))
  assert.deepEqual(answer({action: 'Pin', lifecycle: 'Live', capability: 'Allowed', target: 'Current'}), verdict('Show'), 'the shared tree is not changed')
})

test('a mutation of the priority changes the decision', options, t => {
  const base = outcomes(loadDecision(tree))
  const live = {action: 'Pin', lifecycle: 'Live', target: 'Current'}
  const variants = [
    ['the target rule moved below the denial', m => move(m, 0, 3)],
    ['the target rule asks only Missing', m => { m.states[0].rows[0].cond.op = '=='; m.states[0].rows[0].cond.right.name = 'Missing' }],
    ['the target rule asks only Stale', m => { m.states[0].rows[0].cond.op = '=='; m.states[0].rows[0].cond.right.name = 'Stale' }],
    ['the unavailable rule asks Denied', m => { m.states[0].rows[1].cond.right.name = 'Denied' }],
    ['the child rule asks Live', m => { m.states[0].rows[2].cond.left.right.name = 'Live' }],
    ['the child rule asks Pin', m => { m.states[0].rows[2].cond.right.right.name = 'Pin' }],
    ['the denial rule moved to the first row', m => move(m, 3, 0)],
    ['the denial rule moved above the child rule', m => move(m, 3, 2)],
    ['the denial rule moved above the unavailable rule', m => move(m, 3, 1)],
    ['the denial rule asks Allowed', m => { m.states[0].rows[3].cond.right.name = 'Allowed' }],
    ['the unavailable rule answers Deny', m => { m.states[0].rows[1].to = 'EndDeny' }],
    ['the child rule answers Show', m => { m.states[0].rows[2].to = 'EndShow' }],
    ['the target rule answers Deny', m => { m.states[0].rows[0].to = 'EndDeny' }],
    ['the else hides', m => { m.states[0].rows[4].to = 'EndHide' }],
    ['the else denies', m => { m.states[0].rows[4].to = 'EndDeny' }]
  ]
  for (const [name, mutate] of variants) {
    const mutant = structuredClone(tree)
    mutate(mutant)
    let decided
    try {
      decided = outcomes(loadDecision(mutant))
    } catch (error) {
      t.diagnostic(`${name}: rejected at load (${error.message})`)
      continue
    }
    const changed = decided.filter((name2, i) => name2 !== base[i])
    // Перестановка, после которой машина даёт то же самое, приоритет не проверяет.
    assert.ok(changed.length > 0, `${name} changes nothing`)
    t.diagnostic(`${name}: ${changed.length} of 72 outcomes differ`)
  }
  assert.deepEqual(loadDecision(tree)({...live, capability: 'Denied'}), verdict('Deny'), 'the shared tree is not changed')
})

test('the unavailable rule never overlaps: its place among the lower rows is free', options, () => {
  // Unavailable не равен Denied и не спрашивает состояние: строка недоступного права
  // перекрывается только строкой цели, которая тоже отвечает Hide. Приоритет держится
  // на двух порядках: цель выше запрета, потомок в архиве выше запрета.
  const base = outcomes(loadDecision(tree))
  for (const [from, to] of [[1, 2], [1, 3], [0, 1], [0, 2]]) {
    const mutant = structuredClone(tree)
    move(mutant, from, to)
    assert.deepEqual(outcomes(loadDecision(mutant)), base, `rows ${from} -> ${to}`)
  }
})

test('the order and the repetition of the calls change nothing', options, () => {
  const decide = loadDecision(tree)
  const order = structuredClone(cases).reverse()
  for (const [input, name] of [...order, ...order, ...cases]) {
    assert.deepEqual(decide(input), verdict(name), names(input))
  }
  for (const [input, name] of cases) {
    assert.deepEqual(decide(Object.freeze(input)), verdict(name), names(input))
  }
})

test('the input is not changed and its copy gives the same outcome', options, () => {
  const decide = loadDecision(tree)
  const value = {action: 'Archive', lifecycle: 'Archived', capability: 'Denied', target: 'Current'}
  const saved = structuredClone(value)
  assert.deepEqual(decide(value), verdict('Deny'))
  assert.deepEqual(value, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(value)), verdict('Deny'))
})

test('unknown and incomplete inputs are rejected', options, t => {
  const decide = loadDecision(tree)
  const good = {action: 'Pin', lifecycle: 'Live', capability: 'Denied', target: 'Current'}
  const wrong = [
    undefined, null, 'Pin', 42, true, [], ['Pin', 'Live', 'Denied', 'Current'], new Map(Object.entries(good)),
    {action: 'Pin'}, {lifecycle: 'Live'}, {capability: 'Denied'}, {target: 'Current'},
    {...good, action: undefined}, {...good, lifecycle: undefined}, {...good, capability: undefined}, {...good, target: undefined},
    {action: good.action, lifecycle: good.lifecycle, capability: good.capability},
    {action: good.action, lifecycle: good.lifecycle, target: good.target},
    {action: good.action, capability: good.capability, target: good.target},
    {lifecycle: good.lifecycle, capability: good.capability, target: good.target},
    {...good, extra: 'Current'}, {...good, state: 'Live'},
    {...good, Action: 'Pin'}, {...good, State: 'Live'}, {...good, Lifecycle: 'Live'},
    {...good, Capability: 'Denied'}, {...good, Target: 'Current'},
    {...good, menu: 'Pin'}, {...good, verdict: 'Show'},
    {...good, action: {$variant: 'Action', name: 'Pin'}},
    {...good, lifecycle: {$variant: 'Lifecycle', name: 'Live'}},
    {...good, capability: {$variant: 'Capability', name: 'Denied'}},
    {...good, target: {$variant: 'Target', name: 'Current'}},
    {...good, action: ['Pin']}, {...good, target: ['Current']},
    ...['pin', 'Delete', 'Restore', 'Show', 'Live', ''].map(action => ({...good, action})),
    ...['live', 'archived', 'Deleted', 'Show', ''].map(lifecycle => ({...good, lifecycle})),
    ...['allowed', 'denied', 'unavailable', 'Forbidden', 'Show', ''].map(capability => ({...good, capability})),
    ...['current', 'missing', 'stale', 'Unknown', 'Show', ''].map(target => ({...good, target})),
    // Значение другого поля: каждое чужое перечисление в каждом поле.
    ...['Live', 'Allowed', 'Current'].map(action => ({...good, action})),
    ...['Pin', 'Allowed', 'Current'].map(lifecycle => ({...good, lifecycle})),
    ...['Pin', 'Live', 'Current'].map(capability => ({...good, capability})),
    ...['Pin', 'Live', 'Allowed'].map(target => ({...good, target})),
    {action: 0, lifecycle: 'Live', capability: 'Denied', target: 'Current'},
    {}, {...good, capability: null}
  ]
  for (const value of wrong) assert.throws(() => decide(value), Error, "accepted: " + JSON.stringify(value))
  assert.deepEqual(decide(good), verdict('Deny'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected`)
})

test('a tree outside the profile is rejected at load', options, () => {
  const original = structuredClone(tree)
  const fork = m => m.states[0]
  const row = (m, i) => fork(m).rows[i]
  const mutants = [
    ['a party', m => m.parties.push({})],
    ['another version', m => { m.alula_version = '0.33' }],
    ['an extra end', m => m.states.push({name: 'EndExtra', kind: 'end', reads: []})],
    ['an end without an answer', m => m.ends.rows.pop()],
    ['two answers of one end', m => m.ends.rows.push(structuredClone(m.ends.rows[0]))],
    ['a conditional answer', m => { m.ends.rows[0].when.value = false }],
    ['a refusal instead of the answer', m => { m.ends.rows[0].answer.kind = 'refusal' }],
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Action' }],
    ['the else not last', m => fork(m).rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndShow'})],
    ['a row without the else', m => { delete row(m, 4).else }],
    ['an unknown field in a condition', m => { row(m, 0).cond.left.name = 'state' }],
    ['an event instead of now', m => { row(m, 0).event.kind = 'signal' }],
    ['a row to the fork', m => { row(m, 4).to = 'Verdict' }],
    ['a row to an unknown state', m => { row(m, 0).to = 'EndExtra' }],
    ['a condition over a variant of another type', m => { row(m, 0).cond.right.type = 'Action' }],
    ['an unknown operator', m => { row(m, 0).cond.op = '<' }],
    ['a condition without the left side', m => { delete row(m, 0).cond.left }],
    ['a datum not mirrored from the input', m => { m.data[1].initial.from_input = 'action' }],
    ['a datum under another name', m => { m.data[1].name = 'state' }],
    ['a renamed datum', m => { m.data[1].name = 'state'; m.input.fields[1].name = 'state' }],
    ['a fifth input field', m => m.input.fields.push({name: 'extra', type: 'Action'})],
    ['a missing input field', m => m.input.fields.pop()],
    ['a missing datum', m => m.data.pop()],
    ['a type with no cases', m => { m.types.variants[0].cases.pop() }],
    ['a type with a repeated case', m => { m.types.variants[0].cases.push({name: 'Pin'}) }],
    ['a type missing', m => { m.types.variants.splice(4, 1) }],
    ['a result equal to an input type', m => { m.ends.result = 'Action' }]
  ]
  for (const [name, mutate] of mutants) {
    const mutant = structuredClone(tree)
    mutate(mutant)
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
  run('compile', 'access.alula.md', '-o', join(out, 'fresh.json'))
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'),
    readFileSync(new URL('access.json', here), 'utf8'), 'the JSON is the output of the CLI')
})

test('CLI parity: the 72 cases end with the typed outcome', runOptions, t => {
  const out = mktmp(t)
  for (const [input, name] of cases) {
    const file = join(out, `${names(input).replace(/\//g, '-')}.alula.test.json`)
    const outcome = JSON.stringify(verdict(name))
    const step = {
      do: 'feed',
      event: {kind: 'start', input: Object.fromEntries(
        Object.entries(input).map(([field, value]) => [field, {$variant: types[field], name: value}]))},
      expect: {state: `End${name}`, outcome: `answer:${outcome}`}
    }
    writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Access', name: names(input),
      start_at: 1000, steps: [step]}) + '\n')
    const text = execFileSync(cli, ['run', join(folder, 'access.json'), file],
      {timeout: 20000, encoding: 'utf8'})
    assert.match(text, /^ok/, names(input))
    if (loadDecision) {
      assert.deepEqual(answer(input), JSON.parse(outcome), names(input))
    }
  }
  t.diagnostic(`${cases.length} of ${cases.length} CLI tests pass`)
})

test('CLI control: a wrong expectation is reported with the real outcome', runOptions, t => {
  const out = mktmp(t)
  const file = join(out, 'wrong.alula.test.json')
  const input = {action: 'Child', lifecycle: 'Archived', capability: 'Denied', target: 'Current'}
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Access', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: {
      action: {$variant: 'Action', name: input.action}, lifecycle: {$variant: 'Lifecycle', name: input.lifecycle},
      capability: {$variant: 'Capability', name: input.capability}, target: {$variant: 'Target', name: input.target}
    }}, expect: {state: 'EndDeny', outcome: 'answer:' + JSON.stringify(verdict('Deny'))}}]}) + '\n')
  const treeFile = join(folder, 'access.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([treeFile, file])
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndDeny, got EndHide/)
  assert.match(wrong.stdout, /expected answer:.*Deny.*got answer:.*Hide/)
  const absent = run([treeFile, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

// Переносит строку развилки на другое место и перенумеровывает строки.
function move(tree, from, to) {
  const rows = tree.states[0].rows
  const [moved] = rows.splice(from, 1)
  rows.splice(to, 0, moved)
  rows.forEach((r, i) => { r.n = i + 1 })
}

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'access-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
