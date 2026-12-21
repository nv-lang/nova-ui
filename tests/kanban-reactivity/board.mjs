import {load, start} from '/alula/index.mjs'
import {mount} from '/adapter.mjs'
import {bind} from '/browser.js'
import {bindField} from '/field.js'

const decide = load(await (await fetch('/task.json')).json())
const cards = [...document.querySelectorAll('[data-action=open]')]
const dialog = document.querySelector('dialog')
const columns = new Map([...document.querySelectorAll('[data-ref]')].map(el => [el.dataset.ref, el]))
const actions = ['Start', 'Complete', 'Return', 'Reopen']
let selected
const model = {query: '', draft: '', heading: '', status: 'Локальный пример'}
function derived(key, get) {
  Object.defineProperty(model, key, {get, configurable: true})
}
derived('invalid', function () { return !this.draft.trim() })
for (const card of cards) {
  const id = card.dataset.key
  model['title' + id] = card.textContent
  derived('show' + id, function () {
    return this['title' + id].toLowerCase().includes(this.query.trim().toLowerCase())
  })
}
for (const action of actions) model['allow' + action] = false
const state = mount(document.body, model)
for (const input of document.querySelectorAll('input[data-model]')) {
  bindField(input, {change(value) { state[input.dataset.model] = value }})
}
function target(card, action) {
  return columns.get(decide(start(card.parentElement.dataset.ref, action)).name)
}
bind(document.body, ({subscribe}) => {
  subscribe('open', ({el: card}) => {
    selected = card
    state.heading = state.draft = state['title' + card.dataset.key]
    for (const action of actions) state['allow' + action] = !!target(card, action)
    dialog.showModal()
  })
})
dialog.querySelector('#save').onclick = () => {
  if (!dialog.open || !selected || state.invalid) return
  state['title' + selected.dataset.key] = state.draft.trim()
  dialog.close()
}
for (const button of dialog.querySelectorAll('[data-move]')) {
  button.onclick = () => {
    if (!dialog.open || !selected) return
    const dest = target(selected, button.dataset.move)
    if (!dest) return
    dest.append(selected)
    dialog.close()
  }
}
document.body.dataset.ready = 'yes'
