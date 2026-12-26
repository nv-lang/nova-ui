import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = new URL('.', import.meta.url)
const folder = fileURLToPath(here)
const read = name => JSON.parse(readFileSync(new URL(name, here), 'utf8'))
const tree = read('receipt.json')
const label = tuple => tuple.join('/')
const result = name => ({$variant: 'DraftAction', name})
const endOf = name => `End${name}`

const receipts = ['Accepted', 'Rejected', 'Unknown']
const scopes = ['Current', 'Replaced', 'Revoked']
const attempts = ['Latest', 'Superseded', 'Settled']
const contents = ['Same', 'Changed']
const enums = {Receipt: receipts, Scope: scopes, Attempt: attempts, Content: contents}
const types = {receipt: 'Receipt', scope: 'Scope', attempt: 'Attempt', content: 'Content'}
const fields = Object.keys(types)
// Независимый оракул: предметные правила по убыванию приоритета, срабатывает
// первое подошедшее. Отдаёт номер строки развилки и действие; строка k ведёт
// в конец End<действие>. Строки 1 и 2 делят EndIgnore, строки 4 и 5 — EndRetain.
function oracle(input) {
  if (input.scope !== 'Current') return {row: 1, name: 'Ignore'}
  if (input.attempt !== 'Latest') return {row: 2, name: 'Ignore'}
  if (input.receipt === 'Unknown') return {row: 3, name: 'Wait'}
  if (input.receipt === 'Rejected') return {row: 4, name: 'Retain'}
  if (input.content === 'Changed') return {row: 5, name: 'Retain'}
  return {row: 6, name: 'Remove'}
}
// Вся таблица примера: 54 четвёрки, каждая с действием и номером строки.
const cases = receipts.flatMap(receipt => scopes.flatMap(scope => attempts.flatMap(attempt =>
  contents.map(content => {
    const input = {receipt, scope, attempt, content}
    const {row, name} = oracle(input)
    return [input, name, row]
  }))))
const names = input => label(Object.values(input))
// Вход в типизированном виде, как его пишет тест Алулы.
const typed = input => Object.fromEntries(fields.map(field => [field, {$variant: types[field], name: input[field]}]))

const js = process.env.ALULA_JS
const cli = process.env.ALULA_CLI ?? ''
// Указанный, но негодный ALULA_JS не пропускает проверки, а валит их: причина
// сохранена и проверяется в начале каждой проверки с JS.
let loadDecision = null
let jsProblem = ''
if (js) {
  try {
    const module = await import(pathToFileURL(resolve(js, 'src', 'index.mjs')).href)
    if (typeof module.loadDecision !== 'function') throw new Error('no loadDecision export')
    loadDecision = module.loadDecision
  } catch (error) {
    jsProblem = `ALULA_JS must be the alula-js with decide.explain: ${error.message}`
  }
}
const needJs = () => assert.equal(jsProblem, '', jsProblem)
const options = js ? {} : {skip: 'set ALULA_JS to the alula-js checkout'}
const runOptions = cli ? {} : {skip: 'set ALULA_CLI to the Alula 0.34.1 executable'}

const answer = input => loadDecision(tree)(input)
const outcomes = decide => cases.map(([input]) => decide(input).name)

test('the JSON names are exactly the contract of the table', () => {
  const casesOf = name => tree.types.variants.find(type => type.name === name).cases.map(c => c.name)
  assert.equal(tree.kind, 'machine')
  assert.equal(tree.machine, 'DraftReceipt')
  assert.equal(tree.revision, 1)
  assert.equal(tree.alula_version, '0.34')
  assert.deepEqual(tree.input.fields.map(field => [field.name, field.type]), Object.entries(types))
  assert.deepEqual(tree.types.variants.map(type => type.name), ['Receipt', 'Scope', 'Attempt', 'Content', 'DraftAction'])
  for (const [type, members] of Object.entries(enums)) assert.deepEqual(casesOf(type), members)
  assert.deepEqual(casesOf('DraftAction'), ['Ignore', 'Wait', 'Retain', 'Remove'])
  assert.equal(tree.ends.result, 'DraftAction')
  assert.deepEqual(tree.parties, [])
  assert.deepEqual(tree.data, Object.entries(types).map(([name, type]) => ({name, type, initial: {from_input: name}})))
  assert.equal(tree.initial, 'Decide')
  assert.deepEqual(tree.states.map(state => [state.name, state.kind]), [
    ['Decide', 'fork'], ['EndIgnore', 'end'], ['EndWait', 'end'], ['EndRetain', 'end'], ['EndRemove', 'end']
  ])
  assert.deepEqual(tree.states[0].reads, fields)
  assert.ok(tree.states.slice(1).every(state => state.reads.length === 0))
  assert.deepEqual(tree.ends.rows.map(row => [row.state, row.answer.value.name]), [
    ['EndIgnore', 'Ignore'], ['EndWait', 'Wait'], ['EndRetain', 'Retain'], ['EndRemove', 'Remove']
  ])
  // Одна развилка, шесть строк, последняя — «иначе»; условия — только «равно»
  // и «не равно» имени поля с вариантом его перечисления.
  const rows = tree.states[0].rows
  assert.equal(rows.length, 6)
  assert.deepEqual(rows.map(row => row.to), ['EndIgnore', 'EndIgnore', 'EndWait', 'EndRetain', 'EndRetain', 'EndRemove'])
  for (const row of rows.slice(0, 5)) {
    assert.equal(row.else, undefined)
    assert.equal(row.event.kind, 'now')
    assert.ok(['==', '!='].includes(row.cond.op))
    assert.deepEqual([row.cond.left.op, row.cond.right.op], ['name', 'variant'])
    assert.equal(row.cond.right.type, types[row.cond.left.name])
  }
  assert.deepEqual(rows.map(row => row.cond?.left.name), ['scope', 'attempt', 'receipt', 'receipt', 'content', undefined])
  assert.deepEqual(rows.map(row => row.cond?.op), ['!=', '!=', '==', '==', '==', undefined])
  assert.deepEqual(rows.map(row => row.cond?.right.name), ['Current', 'Latest', 'Unknown', 'Rejected', 'Changed', undefined])
  assert.equal(rows[5].else, true)
})

test('the cases are the full product of the four enums: 54', () => {
  assert.equal(cases.length, 54)
  assert.equal(receipts.length * scopes.length * attempts.length * contents.length, 54)
  const keys = new Set(cases.map(([input]) => names(input)))
  assert.equal(keys.size, 54)
  const product = [receipts, scopes, attempts, contents].reduce((prefixes, members) =>
    prefixes.flatMap(prefix => members.map(member => [...prefix, member])), [[]])
  assert.deepEqual([...keys].sort(), product.map(label).sort())
  const counted = {}
  for (const [, name] of cases) counted[name] = (counted[name] ?? 0) + 1
  assert.deepEqual(counted, {Ignore: 48, Wait: 2, Retain: 3, Remove: 1})
  assert.deepEqual([...new Set(cases.map(([, , row]) => row))].sort(), [1, 2, 3, 4, 5, 6])
})

test('54 cases: a typed outcome for every quadruple', options, t => {
  needJs()
  for (const [input, name] of cases) {
    assert.deepEqual(answer(input), result(name), names(input))
    assert.equal(answer(input).name, name, names(input))
  }
  t.diagnostic(`${cases.length} of ${cases.length} cases agree with the table`)
})

test('54 cases: explain names the oracle row, its end and the same result', options, t => {
  needJs()
  const decide = loadDecision(tree)
  // Целевой alula-js для receipt — тот, у решения которого есть explain.
  assert.equal(typeof decide.explain, 'function', 'ALULA_JS must be the alula-js with decide.explain')
  for (const [input, name, row] of cases) {
    const path = {fork: 'Decide', row, end: endOf(name), result: result(name)}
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
  const holds = node => value(node.left) === value(node.right)
  return fork.rows.map(row => row.else === true || (row.cond.op === '==' ? holds(row.cond) : !holds(row.cond)))
}

test('the path from the fork to the end: rows fixed on the tree and on every input', options, t => {
  needJs()
  // Структурно, по дереву: одна развилка, каждая строка ведёт в конец, у конца
  // одна строка ответа, последняя строка ловит любой вход.
  const forks = tree.states.filter(state => state.kind === 'fork')
  const ends = tree.states.filter(state => state.kind === 'end')
  assert.equal(forks.length, 1)
  assert.equal(tree.initial, forks[0].name)
  const rows = forks[0].rows
  assert.ok(rows.every(row => ends.some(end => end.name === row.to)), 'every row goes to an end')
  assert.deepEqual([...new Set(rows.map(row => row.to))].sort(), ends.map(end => end.name).sort(), 'every end is reached')
  const answerOf = end => tree.ends.rows.filter(row => row.state === end).map(row => row.answer.value.name)
  assert.ok(ends.every(end => answerOf(end.name).length === 1), 'one answer per end')
  assert.equal(new Set(ends.map(end => answerOf(end.name)[0])).size, ends.length, 'different ends answer differently')
  assert.equal(rows.at(-1).else, true)
  // Две строки ведут в EndIgnore и две — в EndRetain: конец и исход не различают
  // строку, поэтому строка закреплена здесь, по дереву, и сверяется с explain.
  assert.deepEqual(rows.filter(row => row.to === 'EndIgnore').map(row => row.n), [1, 2])
  assert.deepEqual(rows.filter(row => row.to === 'EndRetain').map(row => row.n), [4, 5])
  // Поведенчески, на каждом входе: первая истинная строка — строка оракула,
  // она ведёт в конец имени действия, конец отвечает этим действием.
  for (const [input, name, row] of cases) {
    const truth = truthOf(input)
    assert.equal(truth.indexOf(true), row - 1, names(input))
    assert.ok(truth.slice(0, row - 1).every(held => !held), names(input))
    assert.equal(rows[row - 1].to, endOf(name), names(input))
    assert.equal(answerOf(endOf(name))[0], name)
    // Оракул различает строки одного исхода по свидетелю, который сработал первым.
    const shared = {Ignore: [1, 2], Retain: [4, 5]}[name]
    if (shared) {
      const first = shared.map(r => [r, truth[r - 1]]).find(([, held]) => held)
      assert.equal(first[0], row, names(input))
    }
  }
  t.diagnostic('one fork, 6 rows to 4 ends (Ignore ← rows 1–2, Retain ← rows 4–5); the first true row is the oracle row on 54 of 54 inputs')
})

test('the rules of the task hold in the whole table', options, () => {
  needJs()
  const decided = new Map(cases.map(([input]) => [names(input), answer(input).name]))
  const at2 = input => decided.get(names(input))
  const latest = {receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Same'}
  // Охват сильнее всего: не Current даёт Ignore при любых попытке, квитанции и содержимом.
  for (const scope of ['Replaced', 'Revoked']) {
    const part = cases.filter(([input]) => input.scope === scope)
    assert.equal(part.length, 18)
    assert.ok(part.every(([input]) => at2(input) === 'Ignore'), scope)
  }
  // Попытка сильнее квитанции и содержимого, но слабее охвата.
  for (const attempt of ['Superseded', 'Settled']) {
    const part = cases.filter(([input]) => input.scope === 'Current' && input.attempt === attempt)
    assert.equal(part.length, 6)
    assert.ok(part.every(([input]) => at2(input) === 'Ignore'), attempt)
  }
  // Охвата Current и попытки Latest остаётся шесть четвёрок.
  const live = cases.filter(([input]) => input.scope === 'Current' && input.attempt === 'Latest')
  assert.equal(live.length, 6)
  // Unknown сильнее содержимого: Changed с неизвестной квитанцией — Wait.
  assert.equal(at2({...latest, receipt: 'Unknown', content: 'Changed'}), 'Wait')
  // Rejected сильнее содержимого: Changed с отвергнутой квитанцией — Retain.
  assert.equal(at2({...latest, receipt: 'Rejected', content: 'Changed'}), 'Retain')
  // Same даёт Remove только с Accepted.
  assert.equal(at2({...latest, receipt: 'Accepted'}), 'Remove')
  assert.equal(at2({...latest, receipt: 'Accepted', content: 'Changed'}), 'Retain')
  assert.equal(at2({...latest, receipt: 'Unknown'}), 'Wait')
  assert.equal(at2({...latest, receipt: 'Rejected'}), 'Retain')
  // Вне охвата и последней попытки квитанция и содержимое не читаются.
  for (const receipt of receipts) for (const content of contents) {
    assert.equal(at2({receipt, scope: 'Revoked', attempt: 'Latest', content}), 'Ignore')
    assert.equal(at2({receipt, scope: 'Current', attempt: 'Settled', content}), 'Ignore')
  }
})

test('the tree is read once and later edits do not reach the decision', options, () => {
  needJs()
  const copy = structuredClone(tree)
  const decide = loadDecision(copy)
  copy.states[0].rows.splice(0, 5)
  copy.types.variants[0].cases.reverse()
  copy.ends.rows[0].answer.value.name = 'Remove'
  const remove = {receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Same'}
  assert.deepEqual(decide(remove), result('Remove'))
  assert.deepEqual(decide.explain(remove), {fork: 'Decide', row: 6, end: 'EndRemove', result: result('Remove')})
  assert.deepEqual(decide({receipt: 'Rejected', scope: 'Revoked', attempt: 'Settled', content: 'Changed'}), result('Ignore'))
  assert.deepEqual(answer(remove), result('Remove'), 'the shared tree is not changed')
})

test('a mutation of the conditions or the priority changes the decision', options, t => {
  needJs()
  const base = outcomes(loadDecision(tree))
  const row = (m, i) => m.states[0].rows[i]
  const variants = [
    // Утраченный приоритет охвата.
    ['the scope rule moved below the unknown rule', m => move(m, 0, 2)],
    ['the scope rule moved below the rejected rule', m => move(m, 0, 3)],
    ['the scope rule moved below the changed rule', m => move(m, 0, 4)],
    ['the scope rule dropped', m => drop(m, 0, 'scope')],
    ['the scope rule asks Current instead of not Current', m => { row(m, 0).cond.op = '==' }],
    ['the scope rule asks Replaced instead of Current', m => { row(m, 0).cond.right.name = 'Replaced' }],
    ['the scope rule asks Revoked instead of Current', m => { row(m, 0).cond.right.name = 'Revoked' }],
    // Утраченный приоритет попытки.
    ['the attempt rule moved below the unknown rule', m => move(m, 1, 3)],
    ['the attempt rule moved below the rejected rule', m => move(m, 1, 4)],
    ['the attempt rule moved below the changed rule', m => move(m, 1, 4)],
    ['the attempt rule dropped', m => drop(m, 1, 'attempt')],
    ['the attempt rule asks Latest instead of not Latest', m => { row(m, 1).cond.op = '==' }],
    ['the attempt rule asks Settled instead of Latest', m => { row(m, 1).cond.right.name = 'Settled' }],
    // Утраченный приоритет квитанции над содержимым и порядок самих квитанций.
    ['the unknown rule moved below the changed rule', m => move(m, 2, 4)],
    ['the unknown rule asks Accepted', m => { row(m, 2).cond.right.name = 'Accepted' }],
    ['the rejected rule asks Accepted', m => { row(m, 3).cond.right.name = 'Accepted' }],
    ['the changed rule asks Same', m => { row(m, 4).cond.right.name = 'Same' }],
    // Обмен концов и чужой ответ конца или «иначе».
    ['the wait end answers Retain', m => { m.ends.rows[1].answer.value.name = 'Retain' }],
    ['the ignore end answers Remove', m => { m.ends.rows[0].answer.value.name = 'Remove' }],
    ['the scope and the unknown rules swap their ends', m => swap(m, 0, 2)],
    ['the attempt and the rejected rules swap their ends', m => swap(m, 1, 3)],
    ['the unknown and the remove rules swap their ends', m => swap(m, 2, 5)],
    ['the rejected and the remove rules swap their ends', m => swap(m, 3, 5)],
    ['the changed and the remove rules swap their ends', m => swap(m, 4, 5)],
    ['the else answers Retain', m => { row(m, 5).to = 'EndRetain' }],
    ['the else answers Wait', m => { row(m, 5).to = 'EndWait' }],
    ['the else answers Ignore', m => { row(m, 5).to = 'EndIgnore' }]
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
    t.diagnostic(`${name}: ${changed.length} of 54 outcomes differ`)
  }
  assert.deepEqual(loadDecision(tree)({receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Same'}), result('Remove'), 'the shared tree is not changed')
})

test('the orders that change nothing are checked apart', options, () => {
  needJs()
  // Правила охвата и попытки не пересекаются ни с нижними строками и ведут в
  // один конец: их порядок между собой свободен. Квитанции Unknown и Rejected
  // не пересекаются, Rejected с Changed не пересекаются и ведут в один конец:
  // порядок в обеих парах свободен.
  // Больше свободных порядков нет: Unknown ниже Changed даёт Retain на Unknown с
  // Changed (проверено мутацией).
  const base = outcomes(loadDecision(tree))
  for (const [from, to] of [[0, 1], [1, 0], [2, 3], [3, 2], [3, 4], [4, 3]]) {
    const mutant = structuredClone(tree)
    move(mutant, from, to)
    assert.deepEqual(outcomes(loadDecision(mutant)), base, `rows ${from} -> ${to}`)
  }
})

test('the order and the repetition of the calls change nothing', options, () => {
  needJs()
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
  needJs()
  const decide = loadDecision(tree)
  const value = {receipt: 'Rejected', scope: 'Current', attempt: 'Latest', content: 'Same'}
  const saved = structuredClone(value)
  assert.deepEqual(decide(value), result('Retain'))
  assert.deepEqual(value, saved, 'the input is not changed')
  assert.deepEqual(decide(structuredClone(value)), result('Retain'))
})

test('unknown, null, missing and extra inputs are rejected', options, t => {
  needJs()
  const decide = loadDecision(tree)
  const good = {receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Same'}
  const others = {
    receipt: ['Current', 'Latest', 'Same', 'Ignore', 'Maybe', 'accepted', '', 0],
    scope: ['Accepted', 'Latest', 'Same', 'Wait', 'Current ', 'current', '', 0],
    attempt: ['Accepted', 'Revoked', 'Changed', 'Retain', 'latest', '', 0],
    content: ['Accepted', 'Revoked', 'Settled', 'Remove', 'same', '', 0]
  }
  const wrong = [
    undefined, null, 'Accepted', 42, true, [], ['Accepted', 'Current', 'Latest', 'Same'], new Map(Object.entries(good)),
    // Одно поле неизвестного значения, null, undefined или отсутствует.
    ...fields.flatMap(field => [...others[field], null, undefined].map(value => ({...good, [field]: value}))),
    ...fields.map(field => Object.fromEntries(Object.entries(good).filter(([name]) => name !== field))),
    // Лишние поля.
    {...good, extra: 'Same'}, {...good, action: 'Remove'}, {...good, result: 'Remove'}, {...good, revision: 1},
    // Другая форма: типизированное значение, массив, другой регистр имени, ключ другого регистра.
    ...fields.map(field => ({...good, [field]: {$variant: types[field], name: good[field]}})),
    ...fields.map(field => ({...good, [field]: [good[field]]})),
    {...good, Receipt: 'Accepted'}, {...good, Scope: 'Current'}, {...good, Attempt: 'Latest'}, {...good, Content: 'Same'},
    {}, {...good, receipt: {name: 'Accepted'}}
  ]
  for (const value of wrong) assert.throws(() => decide(value), TypeError, 'accepted: ' + JSON.stringify(value))
  for (const value of wrong) assert.throws(() => decide.explain(value), TypeError, 'explained: ' + JSON.stringify(value))
  assert.deepEqual(decide(good), result('Remove'), 'the refused calls changed nothing')
  t.diagnostic(`${wrong.length} wrong inputs rejected by decide and by explain`)
})

test('a tree outside the profile is rejected at load', options, () => {
  needJs()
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
    ['an answer outside the result type', m => { m.ends.rows[0].answer.value.type = 'Scope' }],
    ['an answer of an undeclared case', m => { m.ends.rows[0].answer.value.name = 'Keep' }],
    ['the end that no row reaches', m => { row(m, 3).to = 'EndRemove'; row(m, 4).to = 'EndRemove' }],
    ['the else not last', m => fork(m).rows.unshift({n: 0, event: {kind: 'now'}, else: true, to: 'EndRemove'})],
    ['a row without the else', m => { delete row(m, 5).else }],
    ['an unknown field in a condition', m => { row(m, 0).cond.left.name = 'action' }],
    ['an event instead of now', m => { row(m, 0).event.kind = 'signal' }],
    ['a row to the fork', m => { row(m, 5).to = 'Decide' }],
    ['a row to an unknown state', m => { row(m, 0).to = 'EndExtra' }],
    ['a condition over a variant of another type', m => { row(m, 0).cond.right.type = 'Attempt' }],
    // Компилятор Алулы 0.34.1 принимает такое условие в исходнике и дереве.
    ['a condition over an undeclared case', m => { row(m, 4).cond.right.name = 'Other' }],
    ['a condition over an undeclared type', m => { row(m, 0).cond.right.type = 'Nothing' }],
    ['an unknown operator', m => { row(m, 0).cond.op = '<' }],
    ['a condition without the left side', m => { delete row(m, 0).cond.left }],
    ['a literal instead of a field', m => { row(m, 0).cond.left = {op: 'lit', value: 'Current'} }],
    ['rows numbered out of order', m => { row(m, 1).n = 3 }],
    ['a row reading a field it does not name', m => { fork(m).reads.push('action') }],
    ['a datum not mirrored from the input', m => { m.data[1].initial.from_input = 'attempt' }],
    ['a datum under another name', m => { m.data[1].name = 'action' }],
    ['a renamed datum', m => { m.data[1].name = 'action'; m.input.fields[1].name = 'action' }],
    ['a fifth input field', m => m.input.fields.push({name: 'extra', type: 'Scope'})],
    ['a missing input field', m => m.input.fields.pop()],
    ['a missing datum', m => m.data.pop()],
    ['a type with no cases', m => { m.types.variants[0].cases.pop() }],
    ['a type with a repeated case', m => { m.types.variants[0].cases.push({name: 'Accepted'}) }],
    ['a type missing', m => m.types.variants.splice(1, 1)],
    ['a result equal to an input type', m => { m.ends.result = 'Receipt' }],
    ['a fork that is not the initial state', m => { m.initial = 'EndIgnore' }]
  ]
  for (const [name, mutate] of mutants) {
    const mutant = structuredClone(tree)
    mutate(mutant)
    assert.throws(() => loadDecision(mutant), TypeError, name)
  }
  assert.deepEqual(tree, original, 'the tree is not changed')
  assert.throws(() => loadDecision(null), TypeError)
  assert.throws(() => loadDecision({}), TypeError)
  assert.throws(() => loadDecision('DraftReceipt'), TypeError)
})

test('the CLI is 0.34.1 and compiles the source to the committed tree', runOptions, t => {
  const out = mktmp(t)
  // Указанный, но негодный ALULA_CLI не пропускает проверку, а валит её.
  const run = (...args) => spawnSync(cli, args, {cwd: folder, timeout: 20000, encoding: 'utf8'})
  const version = run('version')
  assert.equal(version.error, undefined, `ALULA_CLI must be the Alula executable: ${version.error?.message}`)
  assert.equal(version.status, 0, version.stderr)
  assert.match(version.stdout, /0\.34\.1/)
  // Вывод в каталог, путь которого содержит пробел.
  const fresh = join(out, 'receipt fresh.json')
  const compiled = run('compile', 'receipt.alula.md', '-o', fresh, '--force')
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
  assert.equal(readFileSync(fresh, 'utf8'), readFileSync(new URL('receipt.json', here), 'utf8'), 'the JSON is the output of the CLI')
  // Независимый путь: из другого рабочего каталога, по абсолютному пути к исходнику.
  const again = join(out, 'again.json')
  const elsewhere = spawnSync(cli, ['compile', join(folder, 'receipt.alula.md'), '-o', again, '--force'], {cwd: out, timeout: 20000, encoding: 'utf8'})
  assert.equal(elsewhere.status, 0, elsewhere.stdout + elsewhere.stderr)
  assert.equal(readFileSync(again, 'utf8'), readFileSync(fresh, 'utf8'))
  t.diagnostic('compile is byte-equal to receipt.json, from the folder and from a folder with a space in its name')
})

test('CLI compile refuses a source that names an undeclared type or a field without a type', runOptions, t => {
  const out = mktmp(t)
  const source = readFileSync(new URL('receipt.alula.md', here), 'utf8')
  const run = file => spawnSync(cli, ['compile', file, '-o', join(out, 'mutant.json'), '--force'], {timeout: 20000, encoding: 'utf8'})
  const mutants = [
    ['an undeclared type in a condition', 'содержимое == Содержимое.Changed', 'содержимое == Нет.Changed'],
    ['an undeclared type of an input field', '| содержимое | Содержимое | Предмет с тех пор менялся |', '| содержимое | Нет | Предмет с тех пор менялся |'],
    ['two cases on one line', '  | Accepted\n  | Rejected', '  | Accepted | Rejected\n  | Rejected']
  ]
  for (const [name, find, replacement] of mutants) {
    const file = join(out, 'mutant.alula.md')
    assert.equal(source.split(find).length, 2, `${name}: the source has the fragment once`)
    writeFileSync(file, source.replace(find, replacement))
    const run2 = run(file)
    assert.notEqual(run2.status, 0, `${name} compiles`)
    assert.match(run2.stderr + run2.stdout, /errors? in/, name)
  }
  // Условие с необъявленным вариантом объявленного типа компилятор принимает,
  // и `alula check` тоже; loadDecision такое дерево отвергает (проверено выше).
  const loose = join(out, 'loose.alula.md')
  writeFileSync(loose, source.replace('содержимое == Содержимое.Changed', 'содержимое == Содержимое.Other'))
  const run3 = spawnSync(cli, ['compile', loose, '-o', join(out, 'loose.json'), '--force'], {timeout: 20000, encoding: 'utf8'})
  assert.equal(run3.status, 0, run3.stdout + run3.stderr)
  const check = spawnSync(cli, ['check', join(out, 'loose.json')], {timeout: 20000, encoding: 'utf8'})
  assert.equal(check.status, 0, check.stdout + check.stderr)
  assert.match(check.stdout, /^ok$/m)
  t.diagnostic('3 malformed sources refused; a condition with an undeclared case is accepted by compile and check, and rejected by loadDecision')
})

test('CLI control, observation of 0.34.1: a run on the good and the spoiled tree with Accepted Current Latest Changed', runOptions, t => {
  // Наблюдение за 0.34.1, не норма и не желаемое поведение: условие
  // `содержимое == Содержимое.Other` с необъявленным вариантом компилируется,
  // и на полученном дереве CLI отвечает так, будто варианта нет.
  const out = mktmp(t)
  const good = join(folder, 'receipt.json')
  const spoiled = join(out, 'spoiled.json')
  const source = join(out, 'spoiled.alula.md')
  writeFileSync(source, readFileSync(new URL('receipt.alula.md', here), 'utf8')
    .replace('содержимое == Содержимое.Changed', 'содержимое == Содержимое.Other'))
  const compiled = spawnSync(cli, ['compile', source, '-o', spoiled, '--force'], {timeout: 20000, encoding: 'utf8'})
  assert.equal(compiled.error, undefined, `ALULA_CLI must be the Alula executable: ${compiled.error?.message}`)
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
  // Испорченное дерево отличается от хорошего ровно одним вариантом в условии.
  const goodTree = JSON.parse(readFileSync(good, 'utf8')), spoiledTree = JSON.parse(readFileSync(spoiled, 'utf8'))
  goodTree.states[0].rows[4].cond.right.name = 'Other'
  assert.deepEqual(spoiledTree, goodTree, 'only the variant of the changed rule differs')
  const file = join(out, 'changed.alula.test.json')
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'DraftReceipt', name: 'changed',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed({receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Changed'})},
    expect: {state: 'EndRetain', outcome: 'answer:' + JSON.stringify(result('Retain'))}}]}) + '\n')
  const run = tree => spawnSync(cli, ['run', tree, file], {timeout: 20000, encoding: 'utf8'})
  const right = run(good)
  assert.equal(right.status, 0, right.stdout + right.stderr)
  assert.equal(right.stdout.trim(), 'ok', 'the good tree retains the changed item')
  const wrong = run(spoiled)
  assert.equal(wrong.status, 1, wrong.stdout + wrong.stderr)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndRetain, got EndRemove/)
  assert.match(wrong.stdout, /expected answer:.*Retain.*got answer:.*Remove/)
  if (loadDecision) {
    assert.deepEqual(answer({receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Changed'}), result('Retain'))
    assert.throws(() => loadDecision(spoiledTree), TypeError, 'the spoiled tree is rejected by loadDecision')
  }
  t.diagnostic('0.34.1: good tree rc 0 with EndRetain/Retain, spoiled tree rc 1 with EndRemove/Remove')
})

test('CLI parity: the 54 cases pass at once as a folder of tests', runOptions, t => {
  const out = mktmp(t)
  // Один запуск `alula test` на каталог: 54 файла тестов рядом с машиной.
  // `alula test` ищет в каталоге машины с именем *.alula.json.
  copyFileSync(new URL('receipt.json', here), join(out, 'receipt.alula.json'))
  for (const [input, name] of cases) {
    const step = {
      do: 'feed',
      event: {kind: 'start', input: typed(input)},
      expect: {state: endOf(name), outcome: `answer:${JSON.stringify(result(name))}`}
    }
    const file = `${names(input).replace(/\//g, '-')}.alula.test.json`
    writeFileSync(join(out, file), JSON.stringify({kind: 'test', machine: 'DraftReceipt', name: names(input),
      start_at: 1000, steps: [step]}) + '\n')
  }
  // Отчёт проверяется по содержанию, а не по числу строк: код 0, строка с точным
  // счётом и ни одного неудавшегося теста.
  const run = spawnSync(cli, ['test', out], {timeout: 120000, encoding: 'utf8'})
  const report = run.stdout + run.stderr
  assert.equal(run.error, undefined, `ALULA_CLI must be the Alula executable: ${run.error?.message}`)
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
  const input = {receipt: 'Rejected', scope: 'Current', attempt: 'Latest', content: 'Same'}
  // Ждём Remove, машина отвечает Retain.
  writeFileSync(file, JSON.stringify({kind: 'test', machine: 'DraftReceipt', name: 'wrong',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed(input)},
    expect: {state: 'EndRemove', outcome: 'answer:' + JSON.stringify(result('Remove'))}}]}) + '\n')
  const treeFile = join(folder, 'receipt.json')
  const run = args => spawnSync(cli, ['run', ...args], {timeout: 20000, encoding: 'utf8'})
  const wrong = run([treeFile, file])
  assert.equal(wrong.error, undefined, `ALULA_CLI must be the Alula executable: ${wrong.error?.message}`)
  assert.equal(wrong.status, 1)
  assert.equal(wrong.stderr, '', 'the report goes to the standard output')
  assert.match(wrong.stdout, /expected EndRemove, got EndRetain/)
  assert.match(wrong.stdout, /expected answer:.*Remove.*got answer:.*Retain/)
  // Тот же вход с верным ожиданием проходит: пробы различаются содержанием ответа,
  // а не ошибкой запуска.
  const right = join(out, 'right.alula.test.json')
  writeFileSync(right, JSON.stringify({kind: 'test', machine: 'DraftReceipt', name: 'right',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: typed(input)},
    expect: {state: 'EndRetain', outcome: 'answer:' + JSON.stringify(result('Retain'))}}]}) + '\n')
  const ok = run([treeFile, right])
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  // `alula run` на одиночный тест отвечает одной строкой ok.
  assert.equal(ok.stdout.trim(), 'ok', 'the same input with the right expectation passes')
  const absent = run([treeFile, join(out, 'absent.alula.test.json')])
  assert.equal(absent.status, 2)
  assert.equal(absent.stdout, '')
  assert.match(absent.stderr, /absent\.alula\.test\.json/)
})

test('CLI control: an unknown, null or missing input refuses instead of answering', runOptions, t => {
  const out = mktmp(t)
  copyFileSync(new URL('receipt.json', here), join(out, 'receipt.alula.json'))
  const good = typed({receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Same'})
  const missing = Object.fromEntries(Object.entries(good).filter(([name]) => name !== 'content'))
  const expect = {state: 'EndRemove', outcome: 'answer:' + JSON.stringify(result('Remove'))}
  const refused = {
    'unknown value': {...good, receipt: {$variant: 'Receipt', name: 'Maybe'}},
    'null field': {...good, receipt: null},
    'missing field': missing,
    'value of another enum': {...good, receipt: {$variant: 'Receipt', name: 'Current'}},
    'wrong variant tag': {...good, receipt: {$variant: 'Scope', name: 'Accepted'}},
    'untyped values': {receipt: 'Accepted', scope: 'Current', attempt: 'Latest', content: 'Same'}
  }
  const write = (name, input) => writeFileSync(join(out, `${name}.alula.test.json`), JSON.stringify({kind: 'test',
    machine: 'DraftReceipt', name, start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input}, expect}]}) + '\n')
  for (const [name, input] of Object.entries(refused)) write(name, input)
  // Все шесть ждут ответа Remove; каждый остаётся в развилке с отказом NoResult.
  const run = spawnSync(cli, ['test', out], {timeout: 120000, encoding: 'utf8'})
  const report = run.stdout + run.stderr
  assert.equal(run.error, undefined, `ALULA_CLI must be the Alula executable: ${run.error?.message}`)
  assert.equal(run.status, 1, report)
  const count = Object.keys(refused).length
  assert.ok(report.split(/\r?\n/).includes(`0 of ${count} tests passed`), report)
  for (const name of Object.keys(refused)) {
    assert.match(report, new RegExp(`test "${name}": 2 difference\\(s\\)`), report)
  }
  // Положительная и отрицательная пробы различаются содержательно: отказ назван,
  // состояние не дошло до конца, ответа нет.
  assert.equal((report.match(/state: expected EndRemove, got Decide/g) ?? []).length, count, report)
  assert.equal((report.match(/outcome: expected answer:.*Remove.*, got refusal:NoResult/g) ?? []).length, count, report)
  // А лишнее поле CLI 0.34.1 принимает и отвечает: расхождение с loadDecision,
  // которое лишнее поле отвергает (проверено выше).
  write('extra field', {...good, extra: 1})
  const extra = spawnSync(cli, ['run', join(out, 'receipt.alula.json'), join(out, 'extra field.alula.test.json')], {timeout: 20000, encoding: 'utf8'})
  assert.equal(extra.status, 0, extra.stdout + extra.stderr)
  assert.equal(extra.stdout.trim(), 'ok')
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

// Убирает строку развилки, её поле из reads и перенумеровывает остальные.
function drop(tree, index, field) {
  const fork = tree.states[0]
  fork.rows.splice(index, 1)
  fork.reads.splice(fork.reads.indexOf(field), 1)
  fork.rows.forEach((r, i) => { r.n = i + 1 })
}

// Временный каталог в TMPDIR; имя с пробелом проверяет пути с пробелами.
function mktmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'receipt probe-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}
