import {bind} from './browser.js'
import {bindField} from './field.js'
import {keyedList} from './keyed-list.js'

const instances = new WeakMap()
const items = new WeakMap()
const templates = new WeakMap()
const regions = '[data-mount],[data-each],[data-item-each]'

function owned(root, selector) {
  return [...root.querySelectorAll(selector)].filter(node => node.closest('[data-nova]') === root)
}

function filtersFor(node) {
  const rules = []
  for (let i = 0; ; i++) {
    const field = node.getAttribute('data-filter-field-' + i)
    const value = node.getAttribute('data-filter-value-' + i)
    if (field === null && value === null) return rules
    if (!field || value === null) throw new TypeError('Incomplete row filter')
    rules.push({field, value})
  }
}

// Validate the whole source before projecting it into any list.
function rowSchema(nodes) {
  const keys = new Set()
  const flags = new Set()
  const strings = new Set()
  const children = new Map()
  for (const node of nodes) {
    keys.add(node.dataset.eachKey ?? 'key')
    for (const {field} of filtersFor(node)) strings.add(field)
    const root = templates.get(node) ?? node.firstElementChild?.content?.firstElementChild
    if (!root?.dataset.nova) throw new TypeError('Expected a row template')
    for (const flag of owned(root, '[data-item-visible]')) flags.add(flag.dataset.itemVisible)
    for (const child of owned(root, '[data-item-each]')) {
      const name = child.dataset.itemEach
      if (!children.has(name)) children.set(name, [])
      children.get(name).push(child)
    }
  }
  for (const [name, group] of children) children.set(name, rowSchema(group))
  return {keys: keys.size ? [...keys] : ['key'], flags, strings, children}
}

function records(rows, schema) {
  if (!Array.isArray(rows)) throw new TypeError('Expected a list of records')
  const seen = schema.keys.map(() => new Set())
  return Object.freeze(Array.from(rows, row => {
    if (!row || Object.getPrototypeOf(row) !== Object.prototype)
      throw new TypeError('Expected a plain record')
    const copy = {...row}
    schema.keys.forEach((field, i) => {
      const id = Object.hasOwn(copy, field) && copy[field]
      if (typeof id !== 'string' || !id || seen[i].has(id))
        throw new TypeError('Expected unique nonempty string keys')
      seen[i].add(id)
    })
    for (const name of schema.strings) {
      if (!Object.hasOwn(copy, name) || typeof copy[name] !== 'string')
        throw new TypeError('Expected a string filter field: ' + name)
    }
    for (const flag of schema.flags) {
      if (Object.hasOwn(copy, flag) && typeof copy[flag] !== 'boolean')
        throw new TypeError('Expected a boolean row field')
    }
    for (const [name, value] of Object.entries(copy)) {
      if (schema.children.has(name)) {
        copy[name] = records(value, schema.children.get(name))
        continue
      }
      if (typeof value === 'number') integer(value)
      else if (typeof value !== 'string' && typeof value !== 'boolean')
        throw new TypeError('Expected primitive item values')
    }
    return Object.freeze(copy)
  }))
}

function integer(value) {
  if (!Number.isSafeInteger(value)) throw new RangeError('Expected a safe integer signal')
  return value
}

function decode(value) {
  if (value === 'rows:') return Object.freeze([])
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
  const schemas = new Map()
  for (const {name, value} of inst.el.attributes) {
    if (!name.startsWith('data-state-')) continue
    const key = name.slice('data-state-'.length)
    if (!/^[a-z][a-z0-9_-]*$/.test(key))
      throw new TypeError('Invalid state declaration')
    const initial = decode(value)
    if (Array.isArray(initial)) {
      schemas.set(key, rowSchema(owned(inst.el, '[data-each]').filter(node => node.dataset.each === key)))
    }
    const cell = signal(initial)
    Object.defineProperty(state, key, {
      enumerable: true,
      get: () => cell.value,
      set: next => {
        if (typeof next !== typeof initial) throw new TypeError('Wrong signal type: ' + key)
        cell.value = Array.isArray(initial) ? records(next, schemas.get(key)) : typeof next === 'number' ? integer(next) : next
      }
    })
  }
  const entry = {state: Object.seal(state), schemas, cleanup: [], regions: new Map()}
  instances.set(inst, entry)
  inst.onCleanup(() => {
    for (const dispose of entry.cleanup.splice(0)) dispose()
    for (const region of entry.regions.values()) region.destroy()
    entry.regions.clear()
    instances.delete(inst)
  })
  return entry
}

const directEvents = ['change', 'keydown', 'submit', 'cancel', 'dragstart', 'dragend', 'dragover', 'drop']
const dragScopes = new WeakMap()
const dropZone = '[data-drop-kind],[data-on-dragover],[data-on-drop]'
const selector = '[data-bind-text],[data-bind-value],[data-bind-disabled],[data-bind-visible],' +
  '[data-action],[data-on-input],[data-drag-kind],[data-drop-kind],' +
  directEvents.map(type => '[data-on-' + type + ']').join(',')

function bindDrag(inst, node, entry, current, listen) {
  const {dragKind, dropKind, dropTarget, dropAction} = node.dataset
  const scope = node.closest('[data-drag-scope]')
  if (!scope) throw new TypeError('Draggable and DropZone require a drag scope')
  const live = () => current() && node.closest('[data-drag-scope]') === scope
  if (dragKind !== undefined) {
    const key = inst.key
    if (!dragKind || node !== inst.el || !key || node.hasAttribute('data-on-dragstart') ||
        node.hasAttribute('data-on-dragend'))
      throw new TypeError('Draggable requires a keyed component without manual drag handlers')
    const valid = () => live() && node.dataset.dragKind === dragKind && node.draggable
    function end() {
      if (dragScopes.get(scope)?.source === node) dragScopes.delete(scope)
    }
    listen('dragstart', event => {
      if (!valid() || event.defaultPrevented || !event.dataTransfer || event.target !== node) return
      const type = 'application/x-novaui-' + crypto.randomUUID()
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData(type, 'move')
      dragScopes.set(scope, {source: node, key, kind: dragKind, type, valid})
    })
    listen('dragend', event => { if (event.target === node) end() })
    entry.cleanup.push(end)
  }
  if (dropKind === undefined) return
  const controller = entry.controller
  if (!dropKind || !dropTarget || !dropAction || !controller ||
      !Object.hasOwn(controller.actions, dropAction) || typeof controller.actions[dropAction] !== 'function' ||
      node.hasAttribute('data-on-dragover') || node.hasAttribute('data-on-drop'))
    throw new TypeError('DropZone requires a target and a controller action without manual drop handlers')
  function receive(event) {
    if (!live() || event.defaultPrevented || event.target.closest(dropZone) !== node ||
        event.target.closest('[data-drag-scope]') !== scope ||
        node.dataset.dropKind !== dropKind || node.dataset.dropTarget !== dropTarget ||
        node.dataset.dropAction !== dropAction) return
    const drag = dragScopes.get(scope)
    if (!drag || drag.kind !== dropKind || !drag.valid() || !event.dataTransfer?.types.includes(drag.type)) return
    event.preventDefault()
    if (event.type !== 'drop') return
    dragScopes.delete(scope)
    const result = controller.actions[dropAction]({key: drag.key, target: dropTarget})
    if (result?.then) throw new TypeError('Expected a synchronous component action')
    if (live()) controller.publish()
  }
  listen('dragover', receive)
  listen('drop', receive)
}

function connect(inst, entry, factory, data, batch) {
  if (entry.controller) {
    const previous = entry.controller
    if (factory !== previous.factory || Object.keys(previous.data).length !== Object.keys(data).length ||
        Object.keys(data).some(key => previous.data[key] !== data[key]))
      throw new TypeError('Changed controller or inputs require a new component key')
    return
  }
  if (!factory) return
  if (typeof batch !== 'function') throw new TypeError('Controllers require batch')
  function refresh() {
    if (entry.controller?.publish === publish && inst.isCurrent()) publish()
  }
  const {actions, snapshot} = factory({data, refresh, key: inst.key, root: inst.el, onCleanup: inst.onCleanup})
  if (!actions || typeof snapshot !== 'function') throw new TypeError('Invalid controller')
  function publish() {
    const patch = snapshot()
    if (!patch || Object.getPrototypeOf(patch) !== Object.prototype)
      throw new TypeError('Expected a synchronous signal snapshot')
    const changes = Object.entries(patch)
    for (const [key, value] of changes) {
      if (!Object.hasOwn(entry.state, key) || typeof entry.state[key] !== typeof value)
        throw new TypeError('Invalid controller signal: ' + key)
      if (Array.isArray(entry.state[key])) records(value, entry.schemas.get(key))
      if (typeof value === 'number') integer(value)
    }
    batch(() => {
      for (const [key, value] of changes) entry.state[key] = value
    })
  }
  entry.controller = {factory, data, actions, publish}
  publish()
}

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
      if (!current()) return
      // A lane owns drops on its child cards. Only the nearest declared zone handles them.
      if (type === 'dragover' || type === 'drop') {
        if (event.target?.closest?.(dropZone) !== node) return
      } else if (event.target?.closest?.('[data-nova]') !== inst.el) return
      if (type !== 'click' && node.getAttribute('data-on-' + type) !== index) return
      if (type === 'keydown' && (event.isComposing || event.keyCode === 229)) return
      handle({state, data, actions: entry.controller?.actions, item: items.get(inst.el), el: node, event, root: inst.el, refs: inst.refs})
    }
  }
  function listen(type, fn) {
    node.addEventListener(type, fn)
    cleanup.push(() => node.removeEventListener(type, fn))
  }
  if (node.dataset.dragKind !== undefined || node.dataset.dropKind !== undefined)
    bindDrag(inst, node, entry, current, listen)
  for (const type of directEvents) {
    const index = node.getAttribute('data-on-' + type)
    if (index !== null) listen(type, callback(type, index))
  }
  const action = node.dataset.action
  const match = /^click-(\d+)$/.exec(action ?? '')
  if (entry.controller && action !== undefined && !match) {
    const {actions, publish} = entry.controller
    if (!Object.hasOwn(actions, action) || typeof actions[action] !== 'function')
      throw new TypeError('Unknown component action: ' + action)
    cleanup.push(inst.subscribe(action, ({el, event}) => {
      if (el !== node || !current() || node.disabled || node.dataset.action !== action) return
      const result = actions[action]({el, event, data, item: items.get(inst.el)})
      if (result?.then) throw new TypeError('Expected a synchronous component action')
      if (current()) publish()
    }))
  }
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

function blueprint(node) {
  if (templates.has(node)) return templates.get(node)
  const template = node.firstElementChild
  const inert = template?.tagName === 'TEMPLATE'
  const child = inert ? template.content.firstElementChild : template
  if (node.childElementCount !== 1 || !child?.dataset.nova ||
      (inert && template.content.childElementCount !== 1))
    throw new TypeError('Expected one component root in a reactive region')
  const original = child.cloneNode(true)
  if (inert) template.remove()
  templates.set(node, original)
  return original
}

function region(node, state, signals, bindChildren) {
  if (typeof signals.untracked !== 'function') throw new TypeError('Regions require untracked')
  const original = blueprint(node)
  let live = new Map()
  const update = () => {
    live = bindChildren(true)
    return live
  }
  const refresh = next => {
    bindChildren = next
    live = bindChildren(false)
  }
  const key = node.dataset.mount
  if (key !== undefined) {
    if (typeof state[key] !== 'boolean') throw new TypeError('Expected a boolean mount signal')
    const stop = signals.effect(() => {
      const show = state[key]
      signals.untracked(() => {
        if (show && !node.firstElementChild) node.append(original.cloneNode(true))
        if (!show) node.replaceChildren()
        update()
      })
    })
    return {refresh, destroy() {
      stop()
      for (const inst of live.values()) inst.destroy()
      node.replaceChildren()
    }}
  }
  const name = node.dataset.each
  const nested = node.dataset.itemEach !== undefined
  if (!nested && !Array.isArray(state[name])) throw new TypeError('Expected a rows signal')
  const list = keyedList(node, {
    key: row => row[node.dataset.eachKey ?? 'key'],
    create: () => original.cloneNode(true),
    bindRoot: update,
    patch(inst, row) {
      const {el} = inst
      items.set(el, row)
      for (const text of owned(el, '[data-item-text]')) {
        const field = text.dataset.itemText
        const value = Object.hasOwn(row, field) ? String(row[field]) : ''
        if (text.textContent !== value) text.textContent = value
      }
      for (const flag of owned(el, '[data-item-visible]')) {
        const field = flag.dataset.itemVisible
        flag.hidden = !Object.hasOwn(row, field) || !row[field]
      }
      for (const [child, region] of instances.get(inst).regions) {
        const field = child.dataset.itemEach
        if (field !== undefined) region.draw(Object.hasOwn(row, field) ? row[field] : [])
      }
    }
  })
  const filters = filtersFor(node)
  const draw = rows => signals.untracked(() => {
    const visible = filters.length
      ? rows.filter(row => filters.every(({field, value}) => row[field] === value))
      : rows
    list.update(list.revision + 1, visible)
  })
  const stop = nested ? null : signals.effect(() => { draw(state[name]) })
  return {refresh, draw, destroy() {
    stop?.()
    list.destroy()
    for (const inst of live.values()) inst.destroy()
    node.replaceChildren()
  }}
}

// Use a dedicated root for one renderInteractive result and its matching module.
export function bindReactive(root, handlers, signals, controllers = {}) {
  return bindScope(root, handlers, signals, controllers, false)
}

function bindScope(root, handlers, signals, controllers, incremental) {
  const {signal, effect, batch} = signals
  if (!Array.isArray(handlers) || typeof signal !== 'function' || typeof effect !== 'function')
    throw new TypeError('Expected handlers and a Signals implementation')
  const live = bind(root, () => {}, el => {
    const owner = el.parentElement?.closest(regions)
    return !owner || owner === root || !root.contains(owner)
  })
  for (const inst of live.values()) {
    if (incremental && instances.has(inst)) continue
    const entry = instances.get(inst) ?? initialize(inst, signal)
    const {state, cleanup} = entry
    for (const dispose of cleanup.splice(0)) dispose()
    try {
      const defaults = inputs(inst.el)
      const named = inst.name !== '@local' && Object.hasOwn(controllers, inst.name)
      connect(inst, entry, named ? controllers[inst.name] : null, defaults, batch)
      const active = new Set([...inst.el.querySelectorAll(regions)].filter(node =>
        node.closest('[data-nova]') === inst.el))
      for (const [node, child] of entry.regions) {
        if (!active.has(node)) {
          child.destroy()
          entry.regions.delete(node)
        }
      }
      for (const node of active) {
        const existing = entry.regions.get(node)
        const children = partial => bindScope(node, handlers, signals, controllers, partial)
        if (existing) existing.refresh(children)
        else entry.regions.set(node, region(node, state, signals, children))
      }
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
