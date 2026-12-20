// Test a change of owner while an event is being delivered on that same DOM node.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindComposer} from '../../client/index.js'

class Area extends EventTarget {
  constructor() { super(); this.value = ''; this.disabled = false }
}
function fire(node, type, data = {}) {
  const event = Object.assign(new Event(type, {cancelable:true}), data)
  node.dispatchEvent(event)
  return event
}
const enter = (node, data = {}) => fire(node, 'keydown', {key:'Enter', ...data})
const plain = e => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
// One host owner. Every callback is recorded as `<callback> <key>`; a send also
// records the text. `act` runs inside the named callback, before it answers.
function owner(key, log, {button = new Area(), inShortcut, inSubmit, inEdit} = {}) {
  return {button,
    send: value => log.push(`send ${key} ${value}`),
    edit: () => { log.push(`edit ${key}`); inEdit?.() },
    shortcut: e => { log.push(`shortcut ${key}`); inShortcut?.(e) },
    submitKey: e => { log.push(`submitKey ${key}`); return inSubmit ? inSubmit(e) : plain(e) },
    resize: () => log.push(`resize ${key}`)}
}
const sends = log => log.filter(line => line.startsWith('send '))
const binds = [
  ['a new button', () => new Area()],
  ['the same button', (_, button) => button]]

test('destroy inside shortcut releases the key: nobody sends or prevents it, the next Enter is the new owner\'s', () => {
  const input = new Area(), log = [], firstButton = new Area()
  let first
  first = bindComposer(input, owner('first', log, {button: firstButton,
    inShortcut: () => first.destroy()}))
  input.value = 'one'
  assert.equal(enter(input).defaultPrevented, false)
  assert.deepEqual(log, ['shortcut first'])
  const next = bindComposer(input, owner('next', log))
  input.value = 'two'
  assert.equal(enter(input).defaultPrevented, true)
  assert.deepEqual(sends(log), ['send next two'])
  fire(firstButton, 'click')
  assert.equal(sends(log).length, 1)
  assert.equal(next.composing, false)
  next.destroy()
})

test('shortcut that replaces the owner mid-key leaves the event to the browser and the next Enter to the replacement', () => {
  for (const [shape, pick] of binds) {
    const input = new Area(), log = [], firstButton = new Area()
    let next, replacement
    const first = bindComposer(input, owner('first', log, {button: firstButton,
      inShortcut: () => { replacement = owner('next', log, {button: pick(input, firstButton)})
        next = bindComposer(input, {...replacement, replace: true}) }}))
    input.value = 'kept'
    assert.equal(enter(input).defaultPrevented, false, shape)
    assert.notEqual(first, next, shape)
    assert.deepEqual(log, ['shortcut first'], shape)
    assert.equal(enter(input).defaultPrevented, true, shape)
    fire(replacement.button, 'click')
    assert.deepEqual(sends(log), ['send next kept', 'send next kept'], shape)
    if (shape === 'a new button') fire(firstButton, 'click')
    assert.equal(sends(log).length, 2, shape)
    next.destroy()
  }
})

test('submitKey that destroys or replaces the owner cannot send on its own key; the next Enter is the replacement\'s', () => {
  const shapes = [['destroy', () => new Area()], ...binds]
  for (const [shape, pick] of shapes) {
    const input = new Area(), log = [], firstButton = new Area()
    let next
    const first = bindComposer(input, owner('first', log, {button: firstButton, inSubmit: () => {
      if (shape === 'destroy') first.destroy()
      else next = bindComposer(input, {...owner('next', log, {button: pick(input, firstButton)}), replace: true})
      return true }}))
    input.value = 'one'
    assert.deepEqual([enter(input).defaultPrevented, sends(log)], [false, []], shape)
    assert.deepEqual(log, ['shortcut first', 'submitKey first'], shape)
    next ??= bindComposer(input, owner('next', log))
    assert.equal(enter(input).defaultPrevented, true, shape)
    assert.deepEqual(sends(log), ['send next one'], shape)
    if (shape !== 'the same button') fire(firstButton, 'click')
    assert.equal(sends(log).length, 1, shape)
    next.destroy()
  }
})

test('submitKey answers on the same node: a consumed true sends nothing, a plain true sends once, a false leaves the key alone', () => {
  for (const [key, answer, sent, prevented] of [
      ['consumed', e => { e.preventDefault(); return true }, false, true],
      ['plain', () => true, true, true],
      ['declined', () => false, false, false]]) {
    const input = new Area(), log = []
    const api = bindComposer(input, owner(key, log, {inSubmit: answer}))
    input.value = 'one'
    assert.equal(enter(input).defaultPrevented, prevented, key)
    assert.deepEqual(log, [`shortcut ${key}`, `submitKey ${key}`, ...(sent ? [`send ${key} one`] : [])], key)
    api.destroy()
  }
})

test('edit that replaces the owner mid-input silences the old resize on that event; late sync and destroy do not reach the new one', () => {
  const input = new Area(), log = [], firstButton = new Area(), nextButton = new Area()
  let next
  const first = bindComposer(input, owner('first', log, {button: firstButton,
    inEdit: () => { next = bindComposer(input, {...owner('next', log, {button: nextButton}), replace: true}) }}))
  input.value = 'a'
  fire(input, 'input')
  assert.deepEqual(log, ['edit first'])
  first.sync()
  first.destroy()
  assert.deepEqual(log, ['edit first'])
  assert.equal(enter(input).defaultPrevented, true)
  fire(nextButton, 'click')
  fire(input, 'input')
  assert.deepEqual(log, ['edit first', 'shortcut next', 'submitKey next', 'send next a', 'send next a', 'edit next', 'resize next'])
  fire(firstButton, 'click')
  assert.equal(sends(log).length, 2)
  next.destroy()
})

test('replacement in the middle of a composition holds the node until compositionend; 229 and isComposing stay silent', () => {
  const input = new Area(), log = []
  const first = bindComposer(input, owner('first', log))
  fire(input, 'compositionstart')
  const next = bindComposer(input, {...owner('next', log), replace: true})
  assert.equal(first.composing, false)
  assert.equal(next.composing, true)
  for (const data of [{}, {keyCode: 229}, {isComposing: true}]) assert.equal(enter(input, data).defaultPrevented, false)
  assert.deepEqual(log, [])
  input.value = 'ime'
  fire(input, 'compositionend')
  assert.equal(next.composing, false)
  assert.equal(enter(input, {keyCode: 229}).defaultPrevented, false)
  assert.equal(enter(input, {isComposing: true}).defaultPrevented, false)
  assert.deepEqual(log, [])
  assert.equal(enter(input).defaultPrevented, true)
  assert.deepEqual(log, ['shortcut next', 'submitKey next', 'send next ime'])
  next.destroy()
})

test('an invalid bind leaves the previous owner attached, including its composition in progress', () => {
  const input = new Area(), button = new Area(), log = []
  const api = bindComposer(input, owner('first', log, {button}))
  fire(input, 'compositionstart')
  for (const patch of [{edit: 42}, {replace: 'true'}, {shortcut: null}])
    assert.throws(() => bindComposer(input, {...owner('bad', log), button: new Area(), replace: true, ...patch}), TypeError)
  const other = new Area(), otherButton = new Area()
  bindComposer(other, owner('other', log, {button: otherButton}))
  assert.throws(() => bindComposer(input, {...owner('bad', log), button: otherButton, replace: true}), TypeError)
  assert.equal(api.composing, true)
  assert.equal(enter(input).defaultPrevented, false)
  assert.deepEqual(log, [])
  fire(input, 'compositionend')
  input.value = 'one'
  assert.equal(enter(input).defaultPrevented, true)
  assert.deepEqual(log, ['shortcut first', 'submitKey first', 'send first one'])
  fire(otherButton, 'click')
  assert.equal(sends(log).length, 2)
  api.destroy()
})

test('a composition started inside either host callback retains the current key', () => {
  for (const hook of ['inShortcut', 'inSubmit']) {
    const input = new Area(), log = []
    let once = true
    const api = bindComposer(input, owner('current', log, {[hook]: () => {
      if (once) {
        once = false
        fire(input, 'compositionstart')
      }
      return true
    }}))
    input.value = 'typing'
    assert.equal(enter(input).defaultPrevented, false)
    assert.equal(api.composing, true)
    assert.deepEqual(log, hook === 'inShortcut' ? ['shortcut current'] : ['shortcut current', 'submitKey current'])
    fire(input, 'compositionend')
    assert.equal(enter(input).defaultPrevented, true)
    assert.deepEqual(sends(log), ['send current typing'])
    api.destroy()
  }
})
