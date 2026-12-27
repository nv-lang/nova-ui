import {model} from './model.mjs'

const active = new WeakSet()
const emptyChoicesMessage = 'Нет доступных вариантов'

// Keep the raw draft in the input. Reject partial values, exponents and
// integers outside the exact range of a JavaScript number before saving.
function readControl(input, type) {
  if (type === 'boolean') return input.checked
  if (type === 'string') return input.value
  if (!/^-?[0-9]+$/.test(input.value)) return NaN
  const value = Number(input.value)
  return Number.isSafeInteger(value) ? value : NaN
}

// A path is a list of segments. A literal dot in a wire key is data.
const keyOf = path => JSON.stringify(path)
const own = (row, key) => row != null && Object.hasOwn(row, key)
function at(row, path) {
  for (const key of path) {
    if (!own(row, key)) return undefined
    row = row[key]
  }
  return row
}

function validSelection(form, input, options) {
  if (input.form !== form || input.type !== 'select-one' || input.selectedIndex < 0 ||
      input.hasAttribute('data-empty-choices') || input.options.length !== options.size) return false
  const current = new Set(Array.from(input.options, option => option.value))
  return current.size === options.size && Array.from(current).every(value => options.has(value))
}

function schema(form) {
  const leaves = new Map(), definitions = []
  const groups = new Map([[form, {source: [], wire: [], sources: new Set(), wires: new Set()}]])
  for (const node of form.querySelectorAll('fieldset[data-record],input[data-source],select[data-source]')) {
    const group = node.tagName === 'FIELDSET'
    const parent = groups.get(node.parentElement.closest('fieldset[data-record],form'))
    const name = group ? node.dataset.record : node.dataset.source
    const key = group ? node.dataset.wire : node.name
    if (!parent || !name || !key || parent.sources.has(name) || parent.wires.has(key) || node.form !== form)
      throw TypeError('Invalid or duplicate form path')
    parent.sources.add(name)
    parent.wires.add(key)
    const source = [...parent.source, name], wire = [...parent.wire, key]
    if (group) {
      groups.set(node, {source, wire, sources: new Set(), wires: new Set()})
      continue
    }
    const label = node.closest('label')
    if (!label || !['text', 'checkbox', 'select-one'].includes(node.type)) throw TypeError('Invalid control')
    const integer = node.hasAttribute('data-integer'), nullable = node.hasAttribute('data-nullable')
    if ((integer && node.type !== 'text') || (nullable && !integer)) throw TypeError('Invalid numeric control')
    const type = integer ? 'integer' : node.type === 'checkbox' ? 'boolean' : 'string'
    const options = node.type === 'select-one' ? new Set(Array.from(node.options, o => o.value)) : null
    const emptyChoices = options?.size === 0 && node.disabled && node.dataset.emptyChoices === 'true'
    if (!emptyChoices && (node.hasAttribute('data-empty-choices') ||
        (options && (!options.size || options.size !== node.options.length)))) throw TypeError('Invalid choices')
    const spec = {type, nullable}
    if (type === 'string' && node.maxLength >= 0) spec.maxLength = node.maxLength
    const id = keyOf(source)
    definitions.push([id, spec])
    leaves.set(id, {source, wire, input: node, label, type, nullable, options})
  }
  if (!leaves.size) throw TypeError('Empty form')
  const codec = model(Object.fromEntries(definitions))
  function decode(initial) {
    const raw = Object.create(null)
    for (const [id, field] of leaves) {
      const {input, type, nullable, options} = field
      const value = initial === undefined
        ? nullable && input.value === '' ? null : readControl(input, type)
        : at(initial, field.source)
      const invalidChoice = options?.size && (!options.has(value) ||
        (initial === undefined && !validSelection(form, input, options)))
      raw[id] = invalidChoice ? undefined : value
    }
    const result = codec.decode(raw)
    if (!result.issues) return {value: assemble(result.value)}
    return {issues: result.issues.map(({path: [id], message}) => ({
      path: leaves.get(id).source,
      message: Number.isNaN(raw[id]) ? 'Введите целое число от −9007199254740991 до 9007199254740991.'
        : leaves.get(id).options ? 'Выберите значение из списка.' : message
    }))}
  }
  function assemble(values, previous) {
    const root = Object.create(null), nodes = [root]
    for (const [id, field] of leaves) {
      const value = previous ? at(values, field.source) : values[id]
      if (previous && value === at(previous, field.source)) continue
      const path = previous ? field.wire : field.source
      let row = root
      for (const segment of path.slice(0, -1)) {
        if (!own(row, segment)) {
          row[segment] = Object.create(null)
          nodes.push(row[segment])
        }
        row = row[segment]
      }
      row[path.at(-1)] = value
    }
    nodes.forEach(Object.freeze)
    return root
  }
  return {leaves, decode, delta: assemble}
}

// The server must independently check authorization, revision and input.
export function bindForm(form, initial, save, checks = []) {
  if (active.has(form) || typeof save !== 'function') throw TypeError('Invalid form binding')
  const {leaves, decode, delta} = schema(form)
  const hasEmptyChoices = Array.from(leaves.values()).some(({options}) => options?.size === 0)
  const rules = [...checks]
  if (initial == null) throw TypeError('Invalid initial record')
  const start = validate(initial)
  function validate(row) {
    const result = decode(row)
    if (result.issues) return result
    const issues = []
    for (const rule of rules) {
      const error = rule(result.value)
      if (error) issues.push({path: error.path ?? (error.field == null ? [] : [error.field]), message: error.message})
    }
    return issues.length ? {issues} : result
  }
  if (start.issues) throw TypeError('Invalid initial record')
  let saved = start.value, busy = false, disposed = false
  const status = form.ownerDocument.createElement('div')
  status.setAttribute('role', 'alert')
  form.append(status)
  const errors = new Map(), hints = new Set()
  for (const [key, {input, source, label, options}] of leaves) {
    const value = at(saved, source)
    if (input.type === 'checkbox') input.checked = value
    else if (options?.size !== 0) input.value = value ?? ''
    const hint = options?.size === 0 && label.nextElementSibling
    if (hint && hint.dataset.choiceHint === 'true' && hint.textContent === emptyChoicesMessage && !hint.id) {
      hint.id = 'choices-' + crypto.randomUUID()
      hints.add(hint)
      input.setAttribute('aria-describedby', hint.id)
      errors.set(key, hint)
      continue
    }
    const message = form.ownerDocument.createElement('span')
    message.id = 'error-' + crypto.randomUUID()
    if (options?.size === 0) message.textContent = emptyChoicesMessage
    label.after(message)
    input.setAttribute('aria-describedby', message.id)
    errors.set(key, message)
  }
  function report(issues = []) {
    status.textContent = ''
    for (const [key, {input}] of leaves) {
      errors.get(key).textContent = ''
      input.removeAttribute('aria-invalid')
    }
    let focus
    for (const {path, message} of issues) {
      const key = keyOf(path), input = leaves.get(key)?.input
      if (!input) status.textContent = message
      else {
        input.setAttribute('aria-invalid', 'true')
        errors.get(key).textContent = message
        focus ??= input
      }
    }
    focus?.focus()
  }
  async function submit(event) {
    event.preventDefault()
    if (busy || hasEmptyChoices) return
    const result = validate()
    report(result.issues)
    if (result.issues) return
    const changes = delta(result.value, saved)
    if (!Object.keys(changes).length) return
    busy = true
    form.setAttribute('aria-busy', 'true')
    try {
      const reply = await save(changes, saved)
      if (disposed) return
      if (reply?.issues?.length) report(reply.issues)
      else if (reply?.ok === true) saved = result.value
      else throw Error('Missing acknowledgement')
    } catch {
      if (!disposed) status.textContent = 'Не удалось сохранить. Повторите попытку.'
    } finally {
      busy = false
      if (!disposed) form.removeAttribute('aria-busy')
    }
  }
  active.add(form)
  form.addEventListener('submit', submit)
  return () => {
    if (disposed) return
    disposed = true
    active.delete(form)
    form.removeEventListener('submit', submit)
    form.removeAttribute('aria-busy')
    status.remove()
    for (const [key, {input}] of leaves) {
      input.removeAttribute('aria-describedby')
      input.removeAttribute('aria-invalid')
      const message = errors.get(key)
      if (hints.has(message)) message.removeAttribute('id')
      else message.remove()
    }
  }
}
