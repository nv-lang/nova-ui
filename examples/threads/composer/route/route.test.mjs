import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const read = name => JSON.parse(readFileSync(new URL(name, here), 'utf8'))
const tree = read('route.json')
const label = tuple => tuple.join('/')
const result = name => ({$variant: 'Route', name})

const enums = {
  Availability: ['Open', 'Blocked'],
  Payload: ['Present', 'Empty'],
  Command: ['Plain', 'Known', 'Unknown'],
  Turn: ['Clear', 'Problem'],
  Question: ['None', 'Pending'],
  Priority: ['Normal', 'Urgent'],
  Lane: ['Free', 'Busy'],
  History: ['Ready', 'Restoring']
}
const types = {
  availability: 'Availability', payload: 'Payload', command: 'Command', turn: 'Turn',
  question: 'Question', priority: 'Priority', lane: 'Lane', history: 'History'
}
const fields = Object.keys(types)
const outcomesOf = ['Stop', 'UnknownCommand', 'Command', 'Ask', 'Queue', 'Send']
const FORK = 'Reshenie'
// Строки развилки, ведущие в конец каждого исхода; Stop дают две строки.
const rowsOf = {Stop: [1, 4], UnknownCommand: [2], Command: [3], Ask: [5], Queue: [6], Send: [7]}

// Независимый оракул по правилам submit() из bcc6b5fb: приоритет правил по
// убыванию, срабатывает первое подошедшее. Отдаёт номер строки развилки и
// исход; строка k ведёт в конец End<исход>.
function oracle(input) {
  if (input.availability === 'Blocked' || input.payload === 'Empty') return {row: 1, name: 'Stop'}
  if (input.command === 'Unknown') return {row: 2, name: 'UnknownCommand'}
  if (input.command === 'Known') return {row: 3, name: 'Command'}
  if (input.turn === 'Problem') return {row: 4, name: 'Stop'}
  if (input.question === 'Pending' && input.priority === 'Normal') return {row: 5, name: 'Ask'}
  if (input.lane === 'Busy' && input.history === 'Ready' && input.priority === 'Normal') return {row: 6, name: 'Queue'}
  return {row: 7, name: 'Send'}
}
// Вся таблица примера: 384 восьмёрок, каждая с исходом и номером строки.
const cases = Object.values(enums).reduce((prefixes, members) =>
  prefixes.flatMap(prefix => members.map(member => [...prefix, member])), [[]])
  .map(values => {
    const input = Object.fromEntries(fields.map((field, i) => [field, values[i]]))
    const {row, name} = oracle(input)
    return [input, name, row]
  })
const names = input => label(Object.values(input))
// Вход в типизированном виде, как его пишет тест Алулы.
const typed = input => Object.fromEntries(fields.map(field => [field, {$variant: types[field], name: input[field]}]))
// Редактор доступен, текст готов, проблем нет: база частных входов.
const plain = {availability: 'Open', payload: 'Present', command: 'Plain', turn: 'Clear', question: 'None',
  priority: 'Normal', lane: 'Free', history: 'Ready'}

const js = process.env.ALULA_JS
const loader = js ? pathToFileURL(resolve(js, 'src', 'index.mjs')).href : null
const loadDecision = js ? (await import(loader)).loadDecision : null
const cli = process.env.ALULA_CLI ?? ''
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}
// CLI запускается без оболочки и с таймаутом; путь может содержать пробелы.
const runCli = (args, timeout) => spawnSync(cli, args, {timeout, encoding: 'utf8'})

const answer = input => loadDecision(tree)(input)
const outcomes = decide => cases.map(([input]) => decide(input).name)

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'SendRoute')
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), Object.entries(types))
  assert.deepEqual(tree.types.variants.map(type => type.name), [...Object.keys(enums), 'Route'])
  for (const [type, members] of Object.entries(enums)) assert.deepEqual(casesOf(type), members)
  assert.deepEqual(casesOf('Route'), outcomesOf)
  assert.equal(tree.ends.result, 'Route')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data, Object.entries(types).map(([name, type]) => ({name, type, initial: {from_input: name}})))
  assert.equal(tree.initial, FORK)
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]), [
    [FORK, 'fork'], ['EndStop', 'end'], ['EndUnknownCommand', 'end'], ['EndCommand', 'end'],
    ['EndAsk', 'end'], ['EndQueue', 'end'], ['EndSend', 'end']
  ])
  // Одна развилка, семь строк, последняя — «иначе».
  const fork = tree.states[0]
  assert.equal(fork.rows.length, 7)
  assert.deepEqual(fork.rows.map(row => row.to),
    ['EndStop', 'EndUnknownCommand', 'EndCommand', 'EndStop', 'EndAsk', 'EndQueue', 'EndSend'])
  assert.ok(fork.rows.slice(0, 6).every(row => row.cond !== undefined && row.else === undefined))
  assert.equal(fork.rows[6].else, true)
  assert.deepEqual(fork.reads, fields)
})

test('the cases are the full product of the eight enums', () => {
  assert.equal(cases.length, 384)
  assert.equal(Object.values(enums).reduce((size, members) => size * members.length, 1), 384)
  const keys = new Set(cases.map(([input]) => names(input)))
  assert.equal(keys.size, 384)
  assert.deepEqual([...keys].sort(), cases.map(([input]) => names(input)).sort())
  const counted = {}
  for (const [, name] of cases) counted[name] = (counted[name] ?? 0) + 1
  assert.deepEqual(counted, {Stop: 304, UnknownCommand: 32, Command: 32, Ask: 4, Queue: 1, Send: 11})
})

test('384 cases: a typed outcome for every octet', options, t => {
  for (const [input, name] of cases) {
    assert.deepEqual(answer(input), result(name), names(input))
    assert.equal(answer(input).name, name, names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('384 cases: explain names the oracle row, its end and the same result', options, t => {
  const decide = loadDecision(tree)
  // Целевой alula-js — тот, у решения которого есть explain.
  assert.equal(typeof decide.explain, 'function', 'ALULA_JS must be the alula-js with decide.explain')
  for (const [input, name, row] of cases) {
    const path = {fork: FORK, row, end: `End${name}`, result: result(name)}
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

test('each input selects the expected first row and end, including both Stop rows', options, t => {
  // Структурно, по дереву: одна развилка, каждая строка ведёт в конец, у конца
  // одна строка ответа, разные концы отвечают по-разному, последняя строка
  // ловит любой вход. Stop дают две строки (1 и 4) через один конец EndStop:
  // конец однозначно даёт исход, а строка различает причину остановки.
  const forks = tree.states.filter(state => state.kind === 'fork')
  const ends = tree.states.filter(state => state.kind === 'end')
  assert.equal(forks.length, 1)
  assert.equal(tree.initial, forks[0].name)
  assert.equal(ends.length, outcomesOf.length)
  const rows = forks[0].rows
  assert.ok(rows.every(row => ends.some(end => end.name === row.to)), 'every row goes to an end')
  assert.equal(new Set(rows.map(row => row.to)).size, ends.length, 'every end is reached')
  const answerOf = end => tree.ends.rows.filter(row => row.state === end).map(row => row.answer.value.name)
  assert.ok(ends.every(end => answerOf(end.name).length === 1), 'one answer per end')
  assert.equal(new Set(ends.map(end => answerOf(end.name)[0])).size, ends.length, 'different ends answer differently')
  assert.equal(rows.at(-1).else, true)
  // Поведенчески, на каждом входе: первая истинная строка — строка оракула,
  // она ведёт в конец имени исхода; строка, конец и исход согласованы по дереву.
  for (const [input, name, row] of cases) {
    const truth = truthOf(input)
    assert.equal(truth.indexOf(true), row - 1, names(input))
    assert.ok(truth.slice(0, row - 1).every(held => !held), names(input))
    assert.equal(rows[row - 1].to, `End${name}`, names(input))
    assert.equal(answerOf(`End${name}`)[0], name)
    assert.deepEqual(rows.filter(r => r.to === `End${name}`).map(r => r.n), rowsOf[name])
  }
  t.diagnostic('one fork, 7 rows to 6 ends (Stop has rows 1 and 4), one answer per end; the first true row is the oracle row on 384 of 384 inputs')
})

test('the rules of the task hold in the whole table', options, () => {
  const decided = new Map(cases.map(([input]) => [names(input), answer(input).name]))
  const at = patch => decided.get(names({...plain, ...patch}))
  // Недоступность и пустота сильнее всего, что бы ни было в остальных полях.
  const part = patch => cases.filter(([input]) => Object.entries(patch).every(([field, value]) => input[field] === value))
  for (const [patch, size] of [[{availability: 'Blocked'}, 192], [{availability: 'Open', payload: 'Empty'}, 96]]) {
    const rows = part(patch)
    assert.equal(rows.length, size)
    assert.ok(rows.every(([, outcome]) => outcome === 'Stop'), JSON.stringify(patch))
  }
  // Команды идут прежде проблемы хода и ждущего вопроса.
  for (const [command, name] of [['Unknown', 'UnknownCommand'], ['Known', 'Command']]) {
    assert.equal(at({command, turn: 'Problem'}), name)
    assert.equal(at({command, question: 'Pending'}), name)
    assert.equal(at({command, turn: 'Problem', question: 'Pending', lane: 'Busy'}), name)
  }
  // Urgent не снимает Problem: срочное сообщение при проблеме хода тоже Stop.
  assert.equal(at({turn: 'Problem', priority: 'Urgent'}), 'Stop')
  assert.equal(at({turn: 'Problem', priority: 'Urgent', question: 'Pending'}), 'Stop')
  // Ждущий вопрос: обычная отправка — Ask, срочная идёт дальше.
  assert.equal(at({question: 'Pending'}), 'Ask')
  assert.equal(at({question: 'Pending', lane: 'Busy'}), 'Ask')
  assert.equal(at({question: 'Pending', lane: 'Busy', history: 'Ready'}), 'Ask')
  assert.equal(at({question: 'Pending', priority: 'Urgent'}), 'Send')
  assert.equal(at({question: 'Pending', priority: 'Urgent', lane: 'Busy'}), 'Send')
  // Занятость: очередь только при готовой истории и обычной отправке.
  assert.equal(at({lane: 'Busy'}), 'Queue')
  // Занятый редактор при восстановлении истории: обычное сообщение идёт в Send,
  // как в эталоне, где очередь не применяется при historyPending.
  assert.equal(at({lane: 'Busy', history: 'Restoring'}), 'Send')
  assert.equal(at({lane: 'Busy', priority: 'Urgent'}), 'Send')
  assert.equal(at({lane: 'Busy', priority: 'Urgent', history: 'Restoring'}), 'Send')
  assert.equal(at({}), 'Send')
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 6)
  copy.types.variants[2].cases.reverse()
  copy.ends.rows[0].answer.value.name = 'Send'
  assert.deepEqual(decide(plain), result('Send'))
  assert.deepEqual(decide({...plain, availability: 'Blocked'}), result('Stop'))
  assert.deepEqual(answer(plain), result('Send'), 'the shared tree is not changed')
  assert.deepEqual(decide.explain({...plain, payload: 'Empty'}),
    {fork: FORK, row: 1, end: 'EndStop', result: result('Stop')})
})

// Переносит строку развилки на другое место и перенумеровывает строки.
function move(tree, from, to) {
  const rows = tree.states[0].rows
  const [taken] = rows.splice(from, 1)
  rows.splice(to, 0, taken)
  rows.forEach((r, i) => { r.n = i + 1 })
}

// Меняет местами концы двух строк развилки.
function swap(tree, a, b) {
  const rows = tree.states[0].rows
  ;[rows[a].to, rows[b].to] = [rows[b].to, rows[a].to]
}

// Строки исходника: 0 стоп, 1 неизвестная команда, 2 известная, 3 проблема,
// 4 вопрос, 5 очередь, 6 иначе.
test('a mutation of the conditions or the priority changes the decision', options, t => {
  const base = outcomes(loadDecision(tree))
  const row = (m, i) => m.states[0].rows[i]
  // Оставляет от условия строки только левый оператор верхнего уровня.
  const leftOnly = i => m => { row(m, i).cond = structuredClone(row(m, i).cond.left) }
  const variants = [
    ['the stop rule moved below the unknown command rule', m => move(m, 0, 1)],
    ['the stop rule moved below the known command rule', m => move(m, 0, 2)],
    ['the stop rule moved below the problem rule', m => move(m, 0, 3)],
    ['the stop rule moved below the ask rule', m => move(m, 0, 4)],
    ['the stop rule moved to the bottom', m => move(m, 0, 6)],
    ['the unknown command rule moved to the top', m => move(m, 1, 0)],
    ['the known command rule moved to the top', m => move(m, 2, 0)],
    ['the known command rule moved below the problem rule', m => move(m, 2, 3)],
    ['the known command rule moved below the ask rule', m => move(m, 2, 4)],
    ['the known command rule moved below the queue rule', m => move(m, 2, 5)],
    ['the problem rule moved above the known command rule', m => move(m, 3, 1)],
    ['the problem rule moved below the ask rule', m => move(m, 3, 4)],
    ['the problem rule moved below the queue rule', m => move(m, 3, 5)],
    ['the ask rule moved above the problem rule', m => move(m, 4, 2)],
    ['the ask rule moved below the queue rule', m => move(m, 4, 5)],
    ['the queue rule moved above the problem rule', m => move(m, 5, 2)],
    ['the queue rule moved above the ask rule', m => move(m, 5, 3)],
    ['the stop rule asks Open instead of Blocked', m => { row(m, 0).cond.left.right.name = 'Open' }],
    ['the stop rule forgets the empty payload', leftOnly(0)],
    ['the stop rule forgets the blocked editor', m => { row(m, 0).cond = structuredClone(row(m, 0).cond.right) }],
    ['the unknown command rule asks Plain', m => { row(m, 1).cond.right.name = 'Plain' }],
    ['the known command rule asks Plain', m => { row(m, 2).cond.right.name = 'Plain' }],
    ['the problem rule asks Clear', m => { row(m, 3).cond.right.name = 'Clear' }],
    ['the ask rule asks None', m => { row(m, 4).cond.left.right.name = 'None' }],
    ['the ask rule forgets the normal priority', leftOnly(4)],
    ['the ask rule asks Urgent', m => { row(m, 4).cond.right.right.name = 'Urgent' }],
    ['the queue rule asks Free', m => { row(m, 5).cond.left.left.right.name = 'Free' }],
    ['the queue rule asks Restoring', m => { row(m, 5).cond.left.right.right.name = 'Restoring' }],
    ['the queue rule forgets the busy lane', m => { row(m, 5).cond = structuredClone(row(m, 5).cond.left.right) }],
    ['the queue rule forgets the ready history', m => { row(m, 5).cond = structuredClone(row(m, 5).cond.left.left) }],
    ['the queue rule forgets the normal priority', leftOnly(5)],
    ['the queue rule asks Urgent', m => { row(m, 5).cond.right.right.name = 'Urgent' }],
    ['the queue rule asks the turn instead of the ready history', m => { row(m, 5).cond.left.right.left.name = 'turn' }],
    ['the stop and the unknown command rules swap their ends', m => swap(m, 0, 1)],
    ['the stop and the known command rules swap their ends', m => swap(m, 0, 2)],
    ['the stop and the ask rules swap their ends', m => swap(m, 0, 4)],
    ['the stop and the queue rules swap their ends', m => swap(m, 0, 5)],
    ['the stop and the send rules swap their ends', m => swap(m, 0, 6)],
    ['the unknown and the known command rules swap their ends', m => swap(m, 1, 2)],
    ['the command and the ask rules swap their ends', m => swap(m, 2, 4)],
    ['the problem and the queue rules swap their ends', m => swap(m, 3, 5)],
    ['the ask and the send rules swap their ends', m => swap(m, 4, 6)],
    ['the else answers Queue', m => { row(m, 6).to = 'EndQueue' }],
    ['the else answers Ask', m => { row(m, 6).to = 'EndAsk' }]
  ]
  let changedMutants = 0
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
    const changed = decided.filter((outcome, i) => outcome !== base[i])
    // Правка, после которой машина даёт то же самое, приоритет не проверяет.
    assert.ok(changed.length > 0, `${name} changes nothing`)
    changedMutants += 1
    t.diagnostic(`${name}: ${changed.length} of 384 outcomes differ`)
  }
  // Семь правок оставляют недостижимый конец или несогласованное чтение: такие
  // деревья отвергаются при загрузке и считаются отдельно.
  assert.equal(changedMutants, 36, 'mutants that changed the decision')
  assert.deepEqual(loadDecision(tree)(plain), result('Send'), 'the shared tree is not changed')
})

test('the orders that change nothing are checked apart', options, t => {
  // Правила неизвестной и известной команды не пересекаются: их порядок свободен.
  // Других свободных порядков нет: остальные перестановки проверены мутацией
  // выше, в том числе подъём правила проблемы хода (оно перехватывает команды).
  const base = outcomes(loadDecision(tree))
  const orders = [[1, 2]]
  for (const [from, to] of orders) {
    const mutant = structuredClone(tree)
    move(mutant, from, to)
    assert.deepEqual(outcomes(loadDecision(mutant)), base, `rows ${from + 1} -> ${to + 1}`)
    t.diagnostic(`rows ${from + 1} -> ${to + 1} change nothing`)
  }
  // Оба правила Stop дают один конец: их обмен концами тоже ничего не меняет.
  const twin = structuredClone(tree)
  swap(twin, 0, 3)
  assert.deepEqual(outcomes(loadDecision(twin)), base)
  t.diagnostic('swapping the ends of the two stop rules changes nothing')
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
  const value = {...plain, question: 'Pending', lane: 'Busy'}
  const saved = structuredClone(value)
  assert.deepEqual(decide(value), result('Ask'))
  assert.deepEqual(value, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(value)), result('Ask'))
})

test('unknown and incomplete inputs are rejected', options, t => {
  const decide = loadDecision(tree)
  const good = {...plain, lane: 'Busy', history: 'Restoring'}
  const wrong = [
    undefined, null, 'Open', 42, true, [], Object.values(good), new Map(Object.entries(good)),
    {availability: 'Open'}, {payload: 'Present'}, {command: 'Plain'}, {turn: 'Clear'}, {question: 'None'},
    {priority: 'Normal'}, {lane: 'Busy'}, {history: 'Ready'},
    ...fields.map(field => ({...good, [field]: undefined})),
    ...fields.map(field => ({...good, [field]: null})),
    ...fields.map(field => Object.fromEntries(Object.entries(good).filter(([name]) => name !== field))),
    {...good, extra: 'Open'}, {...good, state: 'Open'}, {...good, result: 'Send'}, {...good, route: 'Send'},
    {...good, asText: true}, {...good, urgent: false},
    ...fields.map(field => ({...good, [field]: {$variant: types[field], name: good[field]}})),
    ...fields.map(field => ({...good, [field]: [good[field]]})),
    ...['open', 'blocked', 'Present', 'Send', ''].map(value => ({...good, availability: value})),
    ...['present', 'empty', 'Open', 'Stop', ''].map(value => ({...good, payload: value})),
    ...['plain', 'known', 'unknown', 'Present', 'Command', 'Ask', ''].map(value => ({...good, command: value})),
    ...['clear', 'problem', 'Blocked', 'Stop', ''].map(value => ({...good, turn: value})),
    ...['none', 'pending', 'Empty', 'Ask', ''].map(value => ({...good, question: value})),
    ...['normal', 'urgent', 'Problem', 'Send', ''].map(value => ({...good, priority: value})),
    ...['free', 'busy', 'Restoring', 'Queue', ''].map(value => ({...good, lane: value})),
    ...['ready', 'restoring', 'Free', 'Send', ''].map(value => ({...good, history: value})),
    // Значение чужого перечисления в каждом поле: Blocked годится только для availability.
    ...fields.flatMap(field => (field === 'availability' ? ['Busy'] : ['Blocked']).map(value => ({...good, [field]: value}))),
    ...fields.map(field => ({...good, [field]: 'Stop'})),
    {...good, availability: 0}, {...good, command: {}}, {...good, lane: false}, {}
  ]
  for (const value of wrong) assert.throws(() => decide(value), Error, 'accepted: ' + JSON.stringify(value))
  for (const value of wrong) assert.throws(() => decide.explain(value), Error, 'explained: ' + JSON.stringify(value))
  assert.deepEqual(decide(good), result('Send'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected by decide and by explain`)
})

test('a tree outside the profile is rejected at load', options, () => {
  const original = structuredClone(tree)
  const fork = m => m.states[0]
  const row = (m, i) => fork(m).rows[i]
  const mutants = [
    ['a party', m => m.parties.push({})],
    ['another version', m => { m.alula_version = '0.33' }],
    ['an extra end', m => m.states.push({name: 'EndExtra', kind: 'end', reads: []})],
    ['a second fork', m => m.states.push({name: 'Later', kind: 'fork', reads: [], rows: []})],
    ['an end without an answer', m => m.ends.rows.pop()],
    ['two answers of one end', m => m.ends.rows.push(structuredClone(m.ends.rows[0]))],
    ['a conditional answer', m => { m.ends.rows[0].when.value = false }],
    ['a refusal instead of the answer', m => { m.ends.rows[0].answer.kind = 'refusal' }],
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Command' }],
    ['the else not last', m => fork(m).rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndSend'})],
    ['a row without the else', m => { delete row(m, 6).else }],
    ['an unknown field in a condition', m => { row(m, 0).cond.left.name = 'state' }],
    ['an event instead of now', m => { row(m, 0).event.kind = 'signal' }],
    ['a row to the fork', m => { row(m, 6).to = FORK }],
    ['a row to an unknown state', m => { row(m, 0).to = 'EndExtra' }],
    ['a condition over a variant of another type', m => { row(m, 0).cond.right.type = 'Payload' }],
    ['a condition over a variant of the result', m => { row(m, 0).cond.right.type = 'Route' }],
    ['an unknown operator', m => { row(m, 0).cond.op = '<' }],
    ['a condition without the left side', m => { delete row(m, 0).cond.left }],
    ['a datum not mirrored from the input', m => { m.data[1].initial.from_input = 'turn' }],
    ['a datum under another name', m => { m.data[1].name = 'state' }],
    ['a renamed datum', m => { m.data[1].name = 'state'; m.input.fields[1].name = 'state' }],
    ['a ninth input field', m => m.input.fields.push({name: 'extra', type: 'Lane'})],
    ['a missing input field', m => m.input.fields.pop()],
    ['a missing datum', m => m.data.pop()],
    ['a declared read that no condition uses', m => fork(m).reads.pop()],
    ['a type with no cases', m => { m.types.variants[0].cases.pop() }],
    ['a type with a repeated case', m => { m.types.variants[0].cases.push({name: 'Open'}) }],
    ['a type missing', m => m.types.variants.splice(1, 1)],
    ['a result equal to an input type', m => { m.ends.result = 'Lane' }]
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
  // Версия CLI и побайтное совпадение compile с зафиксированным деревом.
  const out = mktmp(t)
  const version = runCli(['version'], 20000)
  assert.equal(version.status, 0, version.stderr)
  assert.match(version.stdout, /0\.34\.1/)
  const compiled = runCli(['compile', join(folder, 'route.alula.md'), '-o', join(out, 'fresh.json'), '--force'], 20000)
  assert.equal(compiled.status, 0, compiled.stderr)
  assert.equal(readFileSync(join(out, 'fresh.json'), 'utf8'),
    readFileSync(new URL('route.json', here), 'utf8'), 'the JSON is the output of the CLI')
})

test('CLI parity: the 384 cases pass at once as a folder of tests', runOptions, t => {
  const out = mktmp(t)
  // Один запуск `alula test` на каталог: 384 файла тестов рядом с машиной.
  // `alula test` ищет в каталоге машину с именем *.alula.json.
  cpSync(new URL('route.json', here), join(out, 'route.alula.json'))
  for (const [input, name] of cases) {
    const step = {
      do: 'feed',
      event: {kind: 'start', input: typed(input)},
      expect: {state: `End${name}`, outcome: `answer:${JSON.stringify(result(name))}`}
    }
    const file = `${names(input).replace(/\//g, '-')}.alula.test.json`
    writeFileSync(join(out, file), JSON.stringify({kind: 'test', machine: 'SendRoute', name: names(input),
      start_at: 1000, steps: [step]}) + '\n')
  }
  // Отчёт проверяется по содержанию, а не по числу строк: код 0, строка с точным
  // счётом и ни одного неудавшегося теста.
  const run = runCli(['test', out], 120000)
  const report = run.stdout + run.stderr
  assert.equal(run.error, undefined, 'the CLI must exit before the timeout')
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
  // Занятый редактор при восстановлении истории: эталон даёт Send, не Queue.
  const input = {...plain, lane: 'Busy', history: 'Restoring'}
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'SendRoute', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed(input)},
    expect: {state: 'EndQueue', outcome: 'answer:' + JSON.stringify(result('Queue'))}}]}) + '\n')
  const treeFile = join(folder, 'route.json')
  const wrong = runCli(['run', treeFile, file], 20000)
  assert.equal(wrong.error, undefined)
  assert.equal(wrong.status, 1, wrong.stdout + wrong.stderr)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndQueue, got EndSend/)
  assert.match(wrong.stdout, /expected answer:.*Queue.*got answer:.*Send/)
  // Тот же вход с верным ожиданием проходит: контроли различаются содержательно.
  writeFileSync(join(out, 'right.alula.test.json'), JSON.stringify({kind: 'test', machine: 'SendRoute', name: 'right',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed(input)},
    expect: {state: 'EndSend', outcome: 'answer:' + JSON.stringify(result('Send'))}}]}) + '\n')
  const right = runCli(['run', treeFile, join(out, 'right.alula.test.json')], 20000)
  assert.equal(right.status, 0, right.stdout + right.stderr)
  const absent = runCli(['run', treeFile, join(out, 'absent.alula.test.json')], 20000)
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

function mktmp(t) {
  // Имя с пробелом: путь к временному каталогу должен выдерживать пробелы.
  const dir = mkdtempSync(join(tmpdir(), 'route dir-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
