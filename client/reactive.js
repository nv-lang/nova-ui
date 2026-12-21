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
      for (const node of inst.el.querySelectorAll('[data-bind-text],[data-bind-value],[data-bind-disabled],[data-bind-visible],[data-action]')) {
        if (node.closest('[data-nova]') !== inst.el) continue
        const key = node.dataset.bindText
        if (key !== undefined) {
          if (!Object.hasOwn(state, key) || node.childElementCount)
            throw new TypeError('Invalid text binding: ' + key)
          cleanup.push(effect(() => { node.textContent = String(state[key]) }))
        }
        const value = node.dataset.bindValue
        if (value !== undefined) {
          if (typeof state[value] !== 'string') throw new TypeError('Invalid value binding: ' + value)
          const field = bindField(node, {change(text) { state[value] = text }})
          cleanup.push(field.destroy, effect(() => {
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
        const action = node.dataset.action
        const match = /^click-(\d+)$/.exec(action ?? '')
        if (!match) continue
        const handle = handlers[Number(match[1])]
        if (typeof handle !== 'function') throw new TypeError('Missing handler: ' + action)
        cleanup.push(inst.subscribe(action, ({el, event}) => {
          if (el === node && root.contains(inst.el))
            handle({state, el, event, root: inst.el, refs: inst.refs})
        }))
      }
    } catch (error) {
      inst.destroy()
      throw error
    }
  }
  return live
}
