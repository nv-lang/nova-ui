// Independent consumer of the installed nova-ui-client, alula, alula/contract and alula/session: bare
// specifiers only, resolved by the import map. The page markup is ordinary server HTML; the fixture
// binds what it finds. Nothing here is a transport: every outcome is a counter the acceptance reads.
import {bindCombobox, bindDialog, choiceForm, bindDraftForm} from 'nova-ui-client'
import {loadDecision} from 'alula'
import {assertContract} from 'alula/contract'
import {loadSession} from 'alula/session'

const $ = id => document.getElementById(id)
const readTree = id => JSON.parse($(id).textContent)
const clone = value => JSON.parse(JSON.stringify(value))

// The consumer keeps the interface it relies on. Decision conditions and rows stay in the trees.
const field = (name, type) => ({name, type})
const variant = (name, cases) => ({name, cases: cases.map(case_ => ({name: case_}))})
const ROUTE = {
  profile: 'alula/decision/1', machine: 'AnswerRoute', revision: 1, alula_version: '0.34',
  ends: {result: 'AnswerAction'}, initial: 'Decide', parties: [],
  input: {fields: [field('gate', 'Gate'), field('target', 'Target'), field('submission', 'Submission'),
    field('intent', 'Intent'), field('content', 'Content')]},
  types: {variants: [variant('Gate', ['Open', 'Denied', 'Unavailable']), variant('Target', ['Current', 'Replaced', 'Expired']),
    variant('Submission', ['Idle', 'Pending', 'Unknown', 'Finished']), variant('Intent', ['Submit', 'Skip']),
    variant('Content', ['Next', 'Ready', 'Missing']),
    variant('AnswerAction', ['Hide', 'Disabled', 'Check', 'Skip', 'Next', 'Focus', 'Send'])]},
  states: [{name: 'Decide', kind: 'fork'}, {name: 'EndHide', kind: 'end'}, {name: 'EndDisabled', kind: 'end'},
    {name: 'EndCheck', kind: 'end'}, {name: 'EndSkip', kind: 'end'}, {name: 'EndNext', kind: 'end'},
    {name: 'EndFocus', kind: 'end'}, {name: 'EndSend', kind: 'end'}],
}
const line = (name, value) => ({name, fields: value ? [field(value, 'str')] : []})
const ATTEMPT = {
  profile: 'alula/session/1', machine: 'AnswerAttempt', revision: 1, alula_version: '0.34',
  ends: {result: 'str'}, initial: 'Open',
  parties: [{name: 'host', id: 'host', kind: 'free_input', signals: [
    line('pick', 'value'), line('edit', 'value'), line('claim', 'value'), line('answer'),
    line('skip'), line('once'), line('remember'), line('decline'), line('reject'),
    line('accept'), line('doubt'), line('absent'), line('expire'), line('cancel')]}],
  states: [{name: 'Open', kind: 'appeal'}, {name: 'Pending', kind: 'appeal'}, {name: 'Checking', kind: 'appeal'},
    {name: 'Committed', kind: 'end'}, {name: 'Expired', kind: 'end'}, {name: 'Cancelled', kind: 'end'}],
}

// Repeats both checks on the trees the page was served, for the acceptance and nothing else.
function audit() {
  const out = {}
  for (const [name, loaded, expected] of [['route', loadDecision(readTree('route')), ROUTE],
    ['attempt', loadSession(readTree('attempt')), ATTEMPT]]) {
    try { assertContract(loaded, clone(expected)); out[name] = 'ok' } catch (error) { out[name] = String(error) }
  }
  return out
}

const route = assertContract(loadDecision(readTree('route')), ROUTE)
const attempts = assertContract(loadSession(readTree('attempt')), ATTEMPT)
const stats = {activations: 0, opens: 0, closes: 0, moves: 0, chooses: [], filters: 0, keys: [], decides: 0, routed: [],
  visits: 0, focuses: 0, picks: 0, texts: 0, formMoves: 0, cursorOnly: 0, textSlot: 0, actions: [], sessions: 0, sent: [], effects: 0,
  draftAttaches: 0, edits: 0, submits: 0, submitLog: []}

/* Picker: a dialog with an editable combobox. The host owns the list, the IDs and the choice. */
const people = ['Ада', 'Борис', 'Вера', 'Глеб', 'Даша', 'Егор', 'Женя', 'Зина', 'Игорь', 'Кира', 'Лев', 'Мария']
// References, not lookups: a closed overlay is out of the document and has no id to find it by.
const root = $('picker'), panel = $('picker-panel'), input = $('picker-input'), list = $('picker-list'),
  cancel = $('picker-cancel'), clear = $('picker-clear'), opener = $('opener')
const dialogOptions = {host: document.body, panel, initial: input, dismiss: close}
let options = [], selected = -1, picker = null, retired = null

function render() {
  list.replaceChildren(...options.map((person, i) => {
    const row = document.createElement('li')
    row.id = `option-${i}`
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', String(i === selected))
    row.textContent = person
    return row
  }))
  $('picker-status').textContent = options.length ? '' : 'Ничего не найдено'
  picker?.combo.sync(selected >= 0 ? `option-${selected}` : '')
}
function filter() {
  stats.filters++
  const needle = input.value.trim().toLowerCase()
  options = needle ? people.filter(person => person.toLowerCase().includes(needle)) : people
  selected = options.length === 1 ? 0 : -1  // one match is the current row
  render()
}
function close() { if (picker?.overlay.close()) stats.closes++ }
function choose(person) { stats.chooses.push(person); $('chosen').textContent = person; close() }
function open() {
  if (!picker?.overlay.open()) return
  stats.opens++
  input.value = ''
  filter()
}
const record = event => stats.keys.push(event.key + (event.defaultPrevented ? '!' : ''))

function activate() {
  stats.activations++
  if (picker) return picker
  const overlay = bindDialog(root, dialogOptions)
  const combo = bindCombobox(input, {
    active: () => root.isConnected, rows: () => options, index: () => selected,
    move(i) { selected = i; stats.moves++; render() }, choose, dismiss: close,
  })
  // Registered after the binding, so each key is read with its final defaultPrevented.
  input.addEventListener('input', filter)
  input.addEventListener('keydown', record)
  // The caller owns Escape for the controls outside the combobox.
  const escape = event => {
    if (event.key !== 'Escape' || event.target === input) return
    event.preventDefault()
    close()
  }
  panel.addEventListener('keydown', escape)
  const dismiss = () => close()
  const reset = () => { input.value = ''; filter(); input.focus() }
  const release = [['click', opener, open], ['click', cancel, dismiss], ['click', clear, reset],
    ['input', input, filter], ['keydown', input, record], ['keydown', panel, escape]]
  for (const [type, node, listener] of release) node.addEventListener(type, listener)
  picker = {overlay, combo, destroy() {
    overlay.destroy()
    combo.destroy()
    for (const [type, node, listener] of release) node.removeEventListener(type, listener)
  }}
  return picker
}
function detach() {
  if (!picker) return
  picker.destroy()
  retired = picker
  picker = null
}
// The library hands out the first binding again while it is alive.
const rebind = () => !!picker && bindDialog(root, dialogOptions) === picker.overlay &&
  bindCombobox(input, {active: () => true, rows: () => options, index: () => selected, move() {}, choose, dismiss: close}) === picker.combo
// A destroyed binding stays inert.
const retiredOpen = () => {
  if (!retired) return false
  const before = input.getAttribute('aria-activedescendant')
  retired.combo.sync('option-0')
  return !retired.overlay.open() && input.getAttribute('aria-activedescendant') === before
}

/* Questions: one page at a time, answers kept by choiceForm, progression decided by AnswerRoute. */
const QUESTIONS = [
  {legend: 'Кто проверяет?', options: ['Ревизор', 'Владелец', 'Наблюдатель'], multiple: false},
  {legend: 'Что приложить?', options: ['Журнал', 'Снимок', 'Сценарий', 'Отчёт'], multiple: true},
  {legend: 'Когда?', options: ['Сегодня', 'Завтра'], multiple: false, other: true},
]
const box = $('q-options')
let form, submission = 'Idle', denied = false, gate

function newForm() {
  form = choiceForm(QUESTIONS.map(({options, multiple, other}) => ({count: options.length, multiple, freeText: !!other})))
  submission = 'Idle'
  $('questions').hidden = false
  $('q-outcome').textContent = 'не отправлено'
  paint()
}
function paint(focus) {
  const {active, answers, cursor} = form.snapshot()
  const question = QUESTIONS[active]
  // The rows are rebuilt: a control that held the focus keeps it by its ID.
  const held = box.contains(document.activeElement) ? document.activeElement.id : ''
  $('q-number').textContent = active + 1
  $('q-legend').textContent = question.legend
  const rows = question.options.map((label, j) => [label, j])
  if (question.other) rows.push(['Свой вариант', question.options.length])
  box.replaceChildren(...rows.map(([label, j]) => {
    const line = document.createElement('label')
    const control = document.createElement('input')
    const answer = answers[active]
    control.type = question.multiple ? 'checkbox' : 'radio'
    control.name = `answer-${active}`
    control.id = `answer-${active}-${j}`
    control.checked = question.multiple ? answer.picked.includes(j) : j === answer.picked[0] || (j === question.options.length && answer.other)
    // Checkbox groups keep a cursor of their own: only it is in the Tab order.
    control.tabIndex = question.multiple && j !== cursor[active] ? -1 : 0
    control.addEventListener('change', () => { stats.picks++; form.choose(active, j); paint() })
    line.append(control, ' ' + label)
    return line
  }))
  const text = $('q-text-label')
  text.hidden = !(question.other && answers[active].other)
  $('q-text').value = answers[active].text
  if (focus) {
    const first = box.querySelector(question.multiple ? `#answer-${active}-${cursor[active]}` : 'input') ?? (text.hidden ? null : $('q-text'))
    ;(first ?? $('q-next')).focus()
  } else if (held) {
    document.getElementById(held)?.focus()
  }
}
$('q-text').addEventListener('input', event => { stats.texts++; form.edit(form.snapshot().active, event.target.value) })
box.addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  const active = form.snapshot().active
  if (!QUESTIONS[active].multiple) return  // a radio group keeps the native arrows
  event.preventDefault()
  const from = [...box.querySelectorAll('input')].findIndex(control => control === document.activeElement)
  const picked = JSON.stringify(form.snapshot().answers[active].picked)
  const down = event.key === 'ArrowDown'
  stats.formMoves++
  form.move(active, from, down ? 1 : -1)
  // The host corrects nothing: a cursor left on the position after the last option of a question that
  // offers no text field is counted, and nothing is there to focus.
  if (form.snapshot().cursor[active] === QUESTIONS[active].options.length && !QUESTIONS[active].other) stats.textSlot++
  if (JSON.stringify(form.snapshot().answers[active].picked) === picked) stats.cursorOnly++
  paint(true)
})

// One delivery record per send; the host applies a committed answer once.
const deliveries = []
function send(skip) {
  const session = attempts.create()
  const delivery = {session, effects: 0, log: []}
  deliveries.push(delivery)
  stats.sessions++
  const answers = form.snapshot().answers
  for (const result of [session.transition('pick', answers[0].picked.join('+')), session.transition('edit', answers[2].text),
    session.transition(skip ? 'skip' : answers[2].other ? 'answer' : 'once')]) delivery.log.push(result.status)
  stats.sent.push({log: delivery.log, data: session.snapshot().data})
  submission = 'Pending'
  form.sent()
  $('q-outcome').textContent = 'ожидает'
  return delivery.log
}
function decide(intent) {
  const content = form.answered(form.snapshot().active) ? (form.missing() === -1 ? 'Ready' : 'Next') : 'Missing'
  stats.decides++
  // `gate` is replaced by the acceptance for one call; the host rechecks the request every time.
  const action = route(gate ?? {gate: denied ? 'Denied' : 'Open', target: 'Current', submission, intent, content}).name
  stats.routed.push(action)
  gate = undefined
  stats.actions.push(action)
  return action
}
function next() {
  const action = decide('Submit')
  if (action === 'Next') { stats.visits++; form.visit(form.missing()); paint(true) }
  else if (action === 'Focus') { stats.focuses++; paint(true) }
  else if (action === 'Send') send(false)
  else if (action === 'Hide') $('questions').hidden = true
}
$('q-next').addEventListener('click', next)
$('q-skip').addEventListener('click', () => { if (decide('Skip') === 'Skip') send(true) })

// The host reports an edit of a question; the form decides whether that question takes text.
function edit(index, text) {
  const before = JSON.stringify(form.snapshot().answers)
  form.edit(index, text)
  const row = form.snapshot().answers[index]
  return {same: before === JSON.stringify(form.snapshot().answers), row: {picked: row.picked, other: row.other, text: row.text}}
}
function signal(index, name) {
  const delivery = deliveries[index]
  const result = delivery.session.transition(name)
  delivery.log.push(name + ':' + result.status)
  if (result.status === 'applied' && result.snapshot.state === 'Committed' && delivery.effects++ === 0) {
    stats.effects++
    $('q-outcome').textContent = 'принято'
  }
  return result
}
// The host stores the whole record as JSON and restores a new session from it.
function restart(index, patch = value => value) {
  const delivery = deliveries[index]
  const stored = JSON.parse(JSON.stringify(patch(delivery.session.checkpoint())))
  const tree = stored.tree
  const record = {...stored, tree: tree.length, treeOfPage: tree === JSON.stringify(readTree('attempt'))}
  delivery.session = attempts.resume(stored)
  return {record, snapshot: delivery.session.snapshot()}
}
// A requirement the loaded trees do not meet is refused before any effect.
function badContract() {
  const before = JSON.stringify([stats])
  const variantCase = clone(ROUTE)
  variantCase.types.variants.at(-1).cases.pop()
  const variantSignal = clone(ATTEMPT)
  variantSignal.parties[0].signals.find(item => item.name === 'once').name = 'onceMore'
  const out = {}
  for (const [name, loaded, expected] of [['case', loadDecision(readTree('route')), variantCase],
    ['signal', loadSession(readTree('attempt')), variantSignal]]) {
    try { assertContract(loaded, expected); out[name] = 'accepted' } catch (error) { out[name] = String(error) }
  }
  out.unchanged = before === JSON.stringify([stats]) && !$('questions').hidden
  return out
}

/* Draft: the native form keeps Enter; the host hands one text to one key. */
const drafts = new Map()
let draft = null
function attachDraft() {
  stats.draftAttaches++
  if (draft) return draft
  const button = $('draft-send')
  draft = bindDraftForm($('draft'), {input: $('draft-text'), button,
    edit(key, text) { stats.edits++; drafts.set(key, text) },
    submit(key, text) { stats.submits++; stats.submitLog.push([key, text]); button.disabled = true; $('draft-outcome').textContent = 'передано: ' + key }})
  return draft
}
function detachDraft() { draft?.destroy(); draft = null }
function showDraft(key) {
  $('draft-send').disabled = false
  $('draft-outcome').textContent = '—'
  draft.show(key, drafts.get(key) ?? '')
}
// Without a live binding the browser would follow the form; the event is synthetic either way.
const nativeSubmit = () => { const event = new Event('submit', {cancelable: true}); $('draft').dispatchEvent(event); return event.defaultPrevented }

activate()
attachDraft()
newForm()
window.__controls = {view: () => JSON.parse(JSON.stringify(stats)), audit, route: decide, rebind, retiredOpen, activate, detach,
  open, newForm, edit, signal, restart, badContract, deny() { denied = true }, undeny() { denied = false; $('questions').hidden = false },
  attachDraft, detachDraft, showDraft, nativeSubmit, drafts: () => [...drafts]}
