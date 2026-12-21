import {bind} from './browser.js'
import {bindField} from './field.js'

const instances = new WeakMap()

function integer(value) {
  if (!Number.isSafeInteger(value)) throw new RangeError('Expected a safe integer signal')
  return value
}

function decode(value) {
  if (value.startsWith('s:')) return value.slice(2)
  if (value === 'b:0' || value === 'b:1') return value === 'b:1'
  if (/^-?\d+$/.test(value)) return integer(Number(value))
  throw new TypeError('Invalid state declaration')
}

function inputs(node, defaults = null) {
  const data = Object.assign(Object.create(null), defaults)
  for (const {name, value} of node.attributes) {
    if (!name.startsWith('data-prop-')) continue
    const key = name.slice('data-prop-'.length)
    if (!/^[a-z][a-z0-9_-]*$/.test(key)) throw new TypeError('Invalid input name')
    data[key] = decode(value)
  }
  return Object.freeze(data)
}

function initialize(inst, signal) {
  const state = Object.create(null)
  for (const {name, value} of inst.el.attributes) {
    if (!name.startsWith('data-state-')) continue
    const key = name.slice('data-state-'.length)
    if (!/^[a-z][a-z0-9_-]*$/.test(key))
      throw new TypeError('Invalid state declaration')
    const initial = decode(value)
    const cell = signal(initial)
    Object.defineProperty(state, key, {
      enumerable: true,
      get: () => cell.value,
      set: next => {
        if (typeof next !== typeof initial) throw new TypeError('Wrong signal type: ' + key)
        cell.value = typeof next === 'number' ? integer(next) : next
      }
    })
  }
  const entry = {state: Object.seal(state), cleanup: []}
  instances.set(inst, entry)
  inst.onCleanup(() => {
    for (const dispose of entry.cleanup.splice(0)) dispose()
    instances.delete(inst)
  })
  return entry
}

const selector = '[data-bind-text],[data-bind-value],[data-bind-disabled],[data-bind-visible],' +
  '[data-action],[data-on-input],[data-on-change],[data-on-keydown],[data-on-submit]'

function events(root, inst, node, handlers, entry, defaults) {
  const {state, cleanup} = entry
  const data = node === inst.el ? defaults : inputs(node, defaults)
  const current = () => inst.isCurrent() && root.contains(inst.el) &&
    node.closest('[data-nova]') === inst.el
  function callback(type, index) {
    if (index === undefined) return
    const handle = handlers[Number(index)]
    if (!/^\d+$/.test(index) || typeof handle !== 'function')
      throw new TypeError('Missing handler: ' + type)
    return event => {
      if (!current() || event.target?.closest?.('[data-nova]') !== inst.el) return
      if (type !== 'click' && node.getAttribute('data-on-' + type) !== index) return
      if (type === 'keydown' && (event.isComposing || event.keyCode === 229)) return
      handle({state, data, el: node, event, root: inst.el, refs: inst.refs})
    }
  }
  function listen(type, fn) {
    node.addEventListener(type, fn)
    cleanup.push(() => node.removeEventListener(type, fn))
  }
  for (const type of ['change', 'keydown', 'submit']) {
    const index = node.getAttribute('data-on-' + type)
    if (index !== null) listen(type, callback(type, index))
  }
  const action = node.dataset.action
  const match = /^click-(\d+)$/.exec(action ?? '')
  if (match) {
    const click = callback('click', match[1])
    if (node === inst.el) listen('click', event => {
      if (node.dataset.action === action) click(event)
    })
    else cleanup.push(inst.subscribe(action, ({el, event}) => {
      if (el === node) click(event)
    }))
  }
  const input = callback('input', node.dataset.onInput)
  const key = node.dataset.bindValue
  if (key !== undefined && typeof state[key] !== 'string') throw new TypeError('Invalid value binding: ' + key)
  if (key !== undefined || (input && node.tagName === 'INPUT' && ['text','search'].includes(node.type))) {
    const field = bindField(node, {change(text, event) {
      if (!current() || node.dataset.bindValue !== key) return
      if (key !== undefined) state[key] = text
      input?.(event)
    }})
    cleanup.push(field.destroy)
  } else if (input) listen('input', input)
}

// Use a dedicated root for one renderInteractive result and its matching module.
export function bindReactive(root, handlers, {signal, effect}) {
  if (!Array.isArray(handlers) || typeof signal !== 'function' || typeof effect !== 'function')
    throw new TypeError('Expected handlers and a Signals implementation')
  const live = bind(root, () => {})
  for (const inst of live.values()) {
    const entry = instances.get(inst) ?? initialize(inst, signal)
    const {state, cleanup} = entry
    for (const dispose of cleanup.splice(0)) dispose()
    try {
      const defaults = inputs(inst.el)
      for (const node of [inst.el, ...inst.el.querySelectorAll(selector)]) {
        if (node.closest('[data-nova]') !== inst.el) continue
        events(root, inst, node, handlers, entry, defaults)
        const key = node.dataset.bindText
        if (key !== undefined) {
          if (!Object.hasOwn(state, key) || node.childElementCount)
            throw new TypeError('Invalid text binding: ' + key)
          cleanup.push(effect(() => { node.textContent = String(state[key]) }))
        }
        const value = node.dataset.bindValue
        if (value !== undefined) {
          cleanup.push(effect(() => {
            if (node.value !== state[value]) node.value = state[value]
          }))
        }
        const {bindDisabled, bindVisible} = node.dataset
        if (bindDisabled !== undefined) {
          if (typeof state[bindDisabled] !== 'boolean') throw new TypeError('Invalid disabled binding')
          cleanup.push(effect(() => { node.disabled = state[bindDisabled] }))
        }
        if (bindVisible !== undefined) {
          if (typeof state[bindVisible] !== 'boolean') throw new TypeError('Invalid visible binding')
          cleanup.push(effect(() => { node.hidden = !state[bindVisible] }))
        }
      }
    } catch (error) {
      inst.destroy()
      throw error
    }
  }
  return live
}
