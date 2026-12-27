import test from 'node:test'
import assert from 'node:assert/strict'
import {bindForm} from '../../client/form.mjs'

function fixture({choices = ['active', 'done'], marker, disabled = false} = {}) {
  const messages = new Set(), calls = []
  const form = Object.assign(new EventTarget(), {
    ownerDocument: {createElement: tag => ({
      tag, textContent: '', setAttribute() {},
      remove() { messages.delete(this) }
    })},
    querySelectorAll: () => [select, title],
    append: node => messages.add(node),
    setAttribute() {},
    removeAttribute() {}
  })
  const control = (type, source, name) => {
    const attributes = new Map()
    const label = {after: node => messages.add(node)}
    return {
      type, name, form, dataset: {source}, value: '',
      tagName: type === 'select-one' ? 'SELECT' : 'INPUT',
      parentElement: {closest: () => form},
      closest: () => label,
      hasAttribute: key => attributes.has(key),
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: key => attributes.get(key),
      removeAttribute: key => attributes.delete(key),
      focus() {}
    }
  }
  const select = Object.assign(control('select-one', 'status', 'state'), {
    options: choices.map(value => ({value})), disabled
  })
  Object.defineProperty(select, 'selectedIndex', {
    get: () => select.options.findIndex(({value}) => value === select.value)
  })
  if (marker !== undefined) {
    select.dataset.emptyChoices = marker
    select.setAttribute('data-empty-choices', marker)
  }
  const title = control('text', 'title', 'title')
  const save = (changes, saved) => {
    calls.push({changes, saved})
    return {ok: true}
  }
  return {form, select, title, messages, calls, save}
}

function submit(form) {
  const event = new Event('submit', {cancelable: true})
  form.dispatchEvent(event)
  assert.equal(event.defaultPrevented, true)
}

test('a marked disabled empty select keeps its name and original value and blocks saving', () => {
  const {form, select, title, messages, calls, save} =
    fixture({choices: [], marker: 'true', disabled: true})
  const initial = Object.freeze({status: 'active', title: 'Original'})
  const dispose = bindForm(form, initial, save, [value => {
    assert.equal(value.status, 'active')
    assert.equal(value.title, 'Original')
  }])
  const message = [...messages].find(node => node.textContent === 'Нет доступных вариантов')
  assert.equal(message?.tag, 'span')
  assert.equal(select.getAttribute('aria-describedby'), message.id)
  assert.equal(select.name, 'state')
  assert.equal(select.disabled, true)
  assert.equal(select.dataset.emptyChoices, 'true')
  assert.equal(select.options.length, 0)
  assert.equal(title.value, 'Original')
  title.value = 'Edited'
  submit(form)
  // Replacing the list in place cannot unlock this binding.
  select.options = [{value: 'done'}]
  select.value = 'done'
  select.disabled = false
  select.removeAttribute('data-empty-choices')
  submit(form)
  assert.equal(calls.length, 0)
  assert.deepEqual(initial, {status: 'active', title: 'Original'})
  assert.equal(message.textContent, 'Нет доступных вариантов')
  dispose()
  assert.equal(messages.size, 0)
})

test('malformed empty lists, false markers and duplicate choices still fail binding', () => {
  for (const settings of [
    {choices: []}, {choices: [], disabled: true},
    {choices: [], marker: 'true'}, {choices: [], marker: 'false', disabled: true},
    {marker: 'true', disabled: true}, {choices: ['active', 'active']}
  ]) {
    const {form, save} = fixture(settings)
    assert.throws(() => bindForm(form, {status: 'active', title: 'Original'}, save), /Invalid choices/)
  }
})

test('empty choices still require a typed initial value and run record checks', () => {
  const {form, save} = fixture({choices: [], marker: 'true', disabled: true})
  for (const initial of [{title: 'Original'}, {status: null, title: 'Original'}, {status: 'active'}])
    assert.throws(() => bindForm(form, initial, save), /Invalid initial record/)
  assert.throws(() => bindForm(form, {status: 'active', title: 'Original'}, save,
    [() => ({message: 'Invalid'})]), /Invalid initial record/)
})

test('ordinary lists reject substituted choices and still save a valid change', () => {
  const {form, select, title, calls, save} = fixture()
  assert.throws(() => bindForm(form, {status: 'hidden', title: 'Original'}, save), /Invalid initial record/)
  const dispose = bindForm(form, {status: 'active', title: 'Original'}, save)
  const originalOptions = select.options
  title.value = 'Edited'

  select.options = []
  select.disabled = true
  select.setAttribute('data-empty-choices', 'true')
  submit(form)
  assert.equal(select.getAttribute('aria-invalid'), 'true')
  select.removeAttribute('data-empty-choices')
  submit(form)
  select.disabled = false
  select.options = [{value: 'active'}, {value: 'forged'}]
  submit(form)
  select.options = originalOptions
  select.value = 'forged'
  submit(form)
  select.value = 'active'
  select.form = null
  submit(form)
  assert.equal(calls.length, 0)

  select.form = form
  select.value = 'done'
  submit(form)
  assert.equal(select.getAttribute('aria-invalid'), undefined)
  assert.equal(calls.length, 1)
  assert.deepEqual({...calls[0].changes}, {state: 'done', title: 'Edited'})
  assert.deepEqual({...calls[0].saved}, {status: 'active', title: 'Original'})
  dispose()
})
