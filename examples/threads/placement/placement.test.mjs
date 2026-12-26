import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const read = name => JSON.parse(readFileSync(new URL(name, here), 'utf8'))
const tree = read('placement.json')
const label = tuple => tuple.join('/')
const result = name => ({$variant: 'PlacementResult', name})

const sources = ['Current', 'Unknown', 'Replaced']
const matches = ['Before', 'After', 'Both', 'Other']
const enums = {Evidence: sources, Match: matches}
const types = {source: 'Evidence', location: 'Match', position: 'Match', pin: 'Match', section: 'Match'}
const fields = Object.keys(types)
const marks = fields.slice(1)

// Независимый оракул: приоритет правил по убыванию; срабатывает первое подошедшее.
// Отдаёт номер строки развилки и исход; строка k ведёт в конец End<исход>.
function oracle(input) {
  const seen = marks.map(mark => input[mark])
  if (input.source === 'Replaced') return {row: 1, name: 'Obsolete'}
  if (input.source === 'Unknown') return {row: 2, name: 'Unverified'}
  if (seen.includes('Other')) return {row: 3, name: 'Diverged'}
  if (seen.every(mark => mark === 'After' || mark === 'Both')) return {row: 4, name: 'AtGoal'}
  if (seen.every(mark => mark === 'Before' || mark === 'Both')) return {row: 5, name: 'AtStart'}
  return {row: 6, name: 'Partial'}
}
// Вся таблица примера: 768 пятёрок, каждая с исходом и номером строки.
const cases = sources.flatMap(source => matches.flatMap(location => matches.flatMap(position =>
  matches.flatMap(pin => matches.map(section => {
    const input = {source, location, position, pin, section}
    const {row, name} = oracle(input)
    return [input, name, row]
  })))))
const names = input => label(Object.values(input))
// Вход в типизированном виде, как его пишет тест Алулы.
const typed = input => Object.fromEntries(fields.map(field => [field, {$variant: types[field], name: input[field]}]))

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

const answer = input => loadDecision(tree)(input)
const outcomes = decide => cases.map(([input]) => decide(input).name)

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'Placement')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), Object.entries(types))
  assert.deepEqual(tree.types.variants.map(type => type.name), ['Evidence', 'Match', 'PlacementResult'])
  for (const [type, members] of Object.entries(enums)) assert.deepEqual(casesOf(type), members)
  assert.deepEqual(casesOf('PlacementResult'), ['Obsolete', 'Unverified', 'Diverged', 'AtGoal', 'AtStart', 'Partial'])
  assert.equal(tree.ends.result, 'PlacementResult')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data, Object.entries(types).map(([name, type]) => ({name, type, initial: {from_input: name}})))
  assert.equal(tree.initial, 'Assess')
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]), [
    ['Assess', 'fork'], ['EndObsolete', 'end'], ['EndUnverified', 'end'], ['EndDiverged', 'end'],
    ['EndAtGoal', 'end'], ['EndAtStart', 'end'], ['EndPartial', 'end']
  ])
  // Четыре признака делят одно перечисление Match.
  assert.equal(new Set(marks.map(mark => tree.data.find(datum => datum.name === mark).type)).size, 1)
  // Одна развилка, шесть строк, последняя — «иначе».
  const fork = tree.states[0]
  assert.equal(fork.rows.length, 6)
  assert.deepEqual(fork.rows.map(row => row.to), ['EndObsolete', 'EndUnverified', 'EndDiverged', 'EndAtGoal', 'EndAtStart', 'EndPartial'])
  assert.ok(fork.rows.slice(0, 5).every(row => row.cond !== undefined && row.else === undefined))
  assert.equal(fork.rows[5].else, true)
})

test('the cases are the full product of the two enums', () => {
  assert.equal(cases.length, 768)
  assert.equal(sources.length * matches.length ** marks.length, 768)
  const keys = new Set(cases.map(([input]) => names(input)))
  assert.equal(keys.size, 768)
  const product = [sources, ...marks.map(() => matches)].reduce((prefixes, members) =>
    prefixes.flatMap(prefix => members.map(member => [...prefix, member])), [[]])
  assert.deepEqual([...keys].sort(), product.map(label).sort())
  const counted = {}
  for (const [, name] of cases) counted[name] = (counted[name] ?? 0) + 1
  assert.deepEqual(counted, {Obsolete: 256, Unverified: 256, Diverged: 175, AtGoal: 16, AtStart: 15, Partial: 50})
})

test('768 cases: a typed outcome for every quintuple', options, t => {
  for (const [input, name] of cases) {
    assert.deepEqual(answer(input), result(name), names(input))
    assert.equal(answer(input).name, name, names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('768 cases: explain names the oracle row, its end and the same result', options, t => {
  const decide = loadDecision(tree)
  // Целевой alula-js для placement — тот, у решения которого есть explain.
  assert.equal(typeof decide.explain, 'function',
    'ALULA_JS must be the alula-js with decide.explain (bb/decision19)')
  for (const [input, name, row] of cases) {
    const path = {fork: 'Assess', row, end: `End${name}`, result: result(name)}
    assert.deepEqual(decide.explain(input), path, names(input))
    assert.deepEqual(decide.explain(input).result, decide(input), names(input))
    // Другая загрузка того же дерева даёт тот же путь.
    assert.deepEqual(loadDecision(tree).explain(input), path, names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} explanations agree with the oracle row`)
})

// Независимый обход дерева: сам считает условия развилки по JSON.
function truthOf(input) {
  const fork = tree.states.find(state => state.name === tree.initial)
  const value = node => node.op === 'name' ? input[node.name] : node.name
  const holds = node => node.op === 'and' ? holds(node.left) && holds(node.right)
    : node.op === 'or' ? holds(node.left) || holds(node.right) : value(node.left) === value(node.right)
  return fork.rows.map(row => row.else === true || holds(row.cond))
}

test('the path from the fork to the end is unique: proved on the tree', options, t => {
  // Структурно, по дереву: одна развилка, каждая строка ведёт в конец, концы
  // строк разные, у конца одна строка ответа, последняя строка ловит любой вход.
  const forks = tree.states.filter(state => state.kind === 'fork')
  const ends = tree.states.filter(state => state.kind === 'end')
  assert.equal(forks.length, 1)
  assert.equal(tree.initial, forks[0].name)
  const rows = forks[0].rows
  assert.equal(ends.length, rows.length)
  assert.ok(rows.every(row => ends.some(end => end.name === row.to)), 'every row goes to an end')
  assert.equal(new Set(rows.map(row => row.to)).size, rows.length, 'the rows go to different ends')
  const answerOf = end => tree.ends.rows.filter(row => row.state === end).map(row => row.answer.value.name)
  assert.ok(ends.every(end => answerOf(end.name).length === 1), 'one answer per end')
  assert.equal(new Set(ends.map(end => answerOf(end.name)[0])).size, ends.length, 'different ends answer differently')
  assert.equal(rows.at(-1).else, true)
  // Поведенчески, на каждом входе: первая истинная строка — строка оракула,
  // она ведёт в конец имени исхода; строка k, конец End<исход> и исход
  // восстанавливают друг друга по дереву.
  for (const [input, name, row] of cases) {
    const truth = truthOf(input)
    assert.equal(truth.indexOf(true), row - 1, names(input))
    assert.ok(truth.slice(0, row - 1).every(held => !held), names(input))
    assert.equal(rows[row - 1].to, `End${name}`, names(input))
    assert.equal(answerOf(`End${name}`)[0], name)
    assert.deepEqual(rows.filter(r => r.to === `End${name}`).map(r => r.n), [row])
  }
  t.diagnostic('one fork, 6 rows to 6 different ends, one answer per end; the first true row is the oracle row on 768 of 768 inputs')
})

test('the rules of the task hold in the whole table', options, () => {
  const decided = new Map(cases.map(([input]) => [names(input), answer(input).name]))
  const at = input => decided.get(names(input))
  // Источник сильнее признаков: Obsolete и Unverified не зависят от признаков.
  for (const [source, name] of [['Replaced', 'Obsolete'], ['Unknown', 'Unverified']]) {
    const rows = cases.filter(([input]) => input.source === source)
    assert.equal(rows.length, 256)
    assert.ok(rows.every(([input]) => at(input) === name), name)
  }
  // Other доминирует над остальными признаками, какими бы они ни были.
  const current = cases.filter(([input]) => input.source === 'Current')
  assert.equal(current.filter(([input]) => at(input) === 'Diverged').length, 175)
  assert.ok(current.filter(([input]) => at(input) === 'Diverged').every(([input]) => Object.values(input).includes('Other')))
  // Без Other остаются 81 пятёрка: 16 AtGoal, 15 AtStart, 50 Partial.
  const plain = current.filter(([input]) => !Object.values(input).includes('Other'))
  assert.equal(plain.length, 81)
  // Все Both дают AtGoal, а не AtStart: строка цели стоит выше строки старта.
  const both = {source: 'Current', location: 'Both', position: 'Both', pin: 'Both', section: 'Both'}
  assert.equal(at(both), 'AtGoal')
  // Наблюдение цели и старта пересекается только на всех Both.
  const goal = plain.filter(([input]) => at(input) === 'AtGoal')
  const start = plain.filter(([input]) => at(input) === 'AtStart')
  assert.equal(goal.length, 16)
  assert.equal(start.length, 15)
  assert.equal(goal.length + start.length + plain.filter(([input]) => at(input) === 'Partial').length, 81)
  // Ложная цель: расположение и позиция «после», закреп и секция «до».
  assert.equal(at({source: 'Current', location: 'After', position: 'After', pin: 'Before', section: 'Before'}), 'Partial')
  assert.equal(at({source: 'Current', location: 'After', position: 'After', pin: 'After', section: 'Other'}), 'Diverged')
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 5)
  copy.types.variants[1].cases.reverse()
  copy.ends.rows[0].answer.value.name = 'AtGoal'
  const goal = {source: 'Current', location: 'After', position: 'After', pin: 'After', section: 'After'}
  assert.deepEqual(decide(goal), result('AtGoal'))
  assert.deepEqual(decide({source: 'Replaced', location: 'Before', position: 'Before', pin: 'Before', section: 'Before'}), result('Obsolete'))
  assert.deepEqual(answer(goal), result('AtGoal'), 'the shared tree is not changed')
})

test('a mutation of the conditions or the priority changes the decision', options, t => {
  const base = outcomes(loadDecision(tree))
  const both = {source: 'Current', location: 'Both', position: 'Both', pin: 'Both', section: 'Both'}
  const row = (m, i) => m.states[0].rows[i]
  // Адреса внутри условия: and(and(and(a,b),c),d) и or(or(or(a,b),c),d).
  const goalAt = m => row(m, 3).cond
  const startAt = m => row(m, 4).cond
  const variants = [
    ['the replaced rule moved below the divergence', m => move(m, 0, 2)],
    ['the unknown rule moved below the divergence', m => move(m, 1, 2)],
    ['the goal rule moved above the source rules', m => move(m, 3, 0)],
    ['the start rule moved above the source rules', m => move(m, 4, 0)],
    ['the goal rule moved below the start rule', m => move(m, 3, 4)],
    ['the replaced rule asks Current', m => { row(m, 0).cond.right.name = 'Current' }],
    ['the unknown rule asks Replaced', m => { row(m, 1).cond.right.name = 'Replaced' }],
    ['the divergence asks Both for the location', m => { row(m, 2).cond.left.left.left.right.name = 'Both' }],
    ['the divergence asks Before for the location', m => { row(m, 2).cond.left.left.left.right.name = 'Before' }],
    ['the divergence drops the section and asks the pin twice', m => { row(m, 2).cond.right.left.name = 'pin' }],
    ['the goal rule asks Before or Both for the location', m => { goalAt(m).left.left.left.left.right.name = 'Before' }],
    ['the goal rule asks Other instead of Both for the location', m => { goalAt(m).left.left.left.right.right.name = 'Other' }],
    ['the goal rule asks Other for the pin', m => { goalAt(m).left.right.left.right.name = 'Other' }],
    ['the goal rule asks Before for the section Both', m => { goalAt(m).right.right.right.name = 'Before' }],
    ['the start rule asks After for the position', m => { startAt(m).left.left.right.left.right.name = 'After' }],
    ['the start rule asks After for the pin Both', m => { startAt(m).left.right.right.right.name = 'After' }],
    ['the goal and the start rules swap their ends', m => swap(m, 3, 4)],
    ['the replaced and the unknown rules swap their ends', m => swap(m, 0, 1)],
    ['the divergence and the goal rules swap their ends', m => swap(m, 2, 3)],
    ['the divergence and the start rules swap their ends', m => swap(m, 2, 4)],
    ['the else answers AtGoal', m => { row(m, 5).to = 'EndAtGoal' }],
    ['the else answers Obsolete', m => { row(m, 5).to = 'EndObsolete' }]
  ]
  // Правка одного конца оставляет другой конец недостижимым: такие деревья
  // отвергаются при загрузке и считаются отдельно.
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
    t.diagnostic(`${name}: ${changed.length} of 768 outcomes differ`)
  }
  assert.deepEqual(loadDecision(tree)(both), result('AtGoal'), 'the shared tree is not changed')
})

test('the orders that change nothing are checked apart', options, () => {
  // Правила заменённого и неизвестного снимка не пересекаются ни друг с другом,
  // ни с нижними строками: их порядок свободен. Больше свободных порядков нет:
  // строка старта выше строки цели даёт AtStart на всех Both (проверено мутацией).
  const base = outcomes(loadDecision(tree))
  for (const [from, to] of [[0, 1], [1, 0]]) {
    const mutant = structuredClone(tree)
    move(mutant, from, to)
    assert.deepEqual(outcomes(loadDecision(mutant)), base, `rows ${from} -> ${to}`)
  }
})

test('the order and the repetition of the calls change nothing', options, () => {
  const decide = loadDecision(tree)
  const order = structuredClone(cases).reverse()
  for (const [input, name] of [...order, ...order, ...cases]) {
    assert.deepEqual(decide(input), result(name), names(input))
  }
  for (const [input, name] of cases) {
    assert.deepEqual(decide(Object.freeze(input)), result(name), names(input))
  }
})

test('the input is not changed and its copy gives the same outcome', options, () => {
  const decide = loadDecision(tree)
  const value = {source: 'Current', location: 'After', position: 'Before', pin: 'Both', section: 'Before'}
  const saved = structuredClone(value)
  assert.deepEqual(decide(value), result('Partial'))
  assert.deepEqual(value, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(value)), result('Partial'))
})

test('unknown and incomplete inputs are rejected', options, t => {
  const decide = loadDecision(tree)
  const good = {source: 'Current', location: 'Both', position: 'After', pin: 'Before', section: 'Both'}
  const wrong = [
    undefined, null, 'Current', 42, true, [], ['Current', 'Both', 'After', 'Before', 'Both'], new Map(Object.entries(good)),
    {source: 'Current'}, {location: 'Both'}, {position: 'After'}, {pin: 'Before'}, {section: 'Both'},
    ...fields.map(field => ({...good, [field]: undefined})),
    ...fields.map(field => Object.fromEntries(Object.entries(good).filter(([name]) => name !== field))),
    {...good, extra: 'Both'}, {...good, state: 'Both'}, {...good, result: 'AtGoal'}, {...good, verdict: 'AtGoal'},
    {...good, Source: 'Current'}, {...good, Location: 'Both'}, {...good, Position: 'After'}, {...good, Pin: 'Before'}, {...good, Section: 'Both'},
    {...good, source: {$variant: 'Evidence', name: 'Current'}},
    ...marks.map(mark => ({...good, [mark]: {$variant: 'Match', name: 'Both'}})),
    ...marks.map(mark => ({...good, [mark]: ['Both']})),
    ...['current', 'unknown', 'replaced', 'Before', 'AtGoal', ''].map(source => ({...good, source})),
    ...['before', 'after', 'both', 'other', 'Current', 'Obsolete', ''].map(match => ({...good, location: match})),
    // Значение другого поля: каждое чужое перечисление в каждом поле.
    ...['Before', 'AtGoal'].map(source => ({...good, source})),
    ...marks.flatMap(mark => ['Current', 'Unknown', 'Replaced', 'Obsolete'].map(value => ({...good, [mark]: value}))),
    {...good, source: 0}, {...good, location: null}, {}
  ]
  for (const value of wrong) assert.throws(() => decide(value), Error, 'accepted: ' + JSON.stringify(value))
  assert.deepEqual(decide(good), result('Partial'), 'the refused calls changed nothing')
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
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Match' }],
    ['the else not last', m => fork(m).rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndPartial'})],
    ['a row without the else', m => { delete row(m, 5).else }],
    ['an unknown field in a condition', m => { row(m, 0).cond.left.name = 'state' }],
    ['an event instead of now', m => { row(m, 0).event.kind = 'signal' }],
    ['a row to the fork', m => { row(m, 5).to = 'Assess' }],
    ['a row to an unknown state', m => { row(m, 0).to = 'EndExtra' }],
    ['a condition over a variant of another type', m => { row(m, 0).cond.right.type = 'Match' }],
    ['an unknown operator', m => { row(m, 0).cond.op = '<' }],
    ['a condition without the left side', m => { delete row(m, 0).cond.left }],
    ['a datum not mirrored from the input', m => { m.data[1].initial.from_input = 'position' }],
    ['a datum under another name', m => { m.data[1].name = 'state' }],
    ['a renamed datum', m => { m.data[1].name = 'state'; m.input.fields[1].name = 'state' }],
    ['a sixth input field', m => m.input.fields.push({name: 'extra', type: 'Match'})],
    ['a missing input field', m => m.input.fields.pop()],
    ['a missing datum', m => m.data.pop()],
    ['a type with no cases', m => { m.types.variants[0].cases.pop() }],
    ['a type with a repeated case', m => { m.types.variants[0].cases.push({name: 'Current'}) }],
    ['a type missing', m => { m.types.variants.splice(1, 1) }],
    ['a result equal to an input type', m => { m.ends.result = 'Evidence' }]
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
  run('compile', 'placement.alula.md', '-o', join(out, 'fresh.json'), '--force')
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'),
    readFileSync(new URL('placement.json', here), 'utf8'), 'the JSON is the output of the CLI')
})

test('CLI parity: the 768 cases pass at once as a folder of tests', runOptions, t => {
  const out = mktmp(t)
  // Один запуск `alula test` на каталог: 768 файлов тестов рядом с машиной.
  // `alula test` ищет в каталоге машины с именем *.alula.json.
  cpSync(new URL('placement.json', here), join(out, 'placement.alula.json'))
  for (const [input, name] of cases) {
    const step = {
      do: 'feed',
      event: {kind: 'start', input: typed(input)},
      expect: {state: `End${name}`, outcome: `answer:${JSON.stringify(result(name))}`}
    }
    const file = `${names(input).replace(/\//g, '-')}.alula.test.json`
    writeFileSync(join(out, file), JSON.stringify({kind: 'test', machine: 'Placement', name: names(input),
      start_at: 1000, steps: [step]}) + '\n')
  }
  // Отчёт проверяется по содержанию, а не по числу строк: код 0, строка с точным
  // счётом и ни одного неудавшегося теста.
  const run = spawnSync(cli, ['test', out], {timeout: 120000, encoding: 'utf8'})
  const report = run.stdout + run.stderr
  assert.equal(run.status, 0, report)
  assert.ok(report.split(/\r?\n/).includes(`${cases.length} of ${cases.length} tests passed`), report)
  assert.doesNotMatch(report, /^FAIL\b/m, report)
  assert.doesNotMatch(report, /\bdifferences?\b/, report)
  assert.equal((report.match(/tests passed/g) ?? []).length, 1, report)
  if (loadDecision) {
    for (const [input, name] of cases) assert.deepEqual(answer(input), result(name), names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} CLI tests pass in one process`)
})

test('CLI control: a wrong expectation is reported with the real outcome', runOptions, t => {
  const out = mktmp(t)
  const file = join(out, 'wrong.alula.test.json')
  const input = {source: 'Current', location: 'After', position: 'After', pin: 'Before', section: 'Before'}
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'Placement', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed(input)},
    expect: {state: 'EndAtGoal', outcome: 'answer:' + JSON.stringify(result('AtGoal'))}}]}) + '\n')
  const treeFile = join(folder, 'placement.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([treeFile, file])
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndAtGoal, got EndPartial/)
  assert.match(wrong.stdout, /expected answer:.*AtGoal.*got answer:.*Partial/)
  const absent = run([treeFile, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

// Меняет местами концы двух строк развилки.
function swap(tree, a, b) {
  const rows = tree.states[0].rows
  ;[rows[a].to, rows[b].to] = [rows[b].to, rows[a].to]
}

// Переносит строку развилки на другое место и перенумеровывает строки.
function move(tree, from, to) {
  const rows = tree.states[0].rows
  const [moved] = rows.splice(from, 1)
  rows.splice(to, 0, moved)
  rows.forEach((r, i) => { r.n = i + 1 })
}

function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'placement-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
