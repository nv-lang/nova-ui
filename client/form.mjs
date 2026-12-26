import {model} from './model.mjs'

const active = new WeakSet()

// Keep the raw draft in the input. Reject partial values, exponents and
// integers outside the exact range of a JavaScript number before saving.
function readControl(input, type) {
  if (type === 'boolean') return input.checked
  if (type === 'string') return input.value
  if (!/^-?[0-9]+$/.test(input.value)) return NaN
  const value = Number(input.value)
  return Number.isSafeInteger(value) ? value : NaN
}

// The server must independently check authorization, revision and input.
export function bindForm(form, initial, save, checks = []) {
  if (active.has(form) || typeof save !== 'function') throw TypeError('Invalid form binding')
  const controls = [...form.querySelectorAll('input[data-source]')]
  const names = new Map(), definitions = [], types = new Map()
  for (const input of controls) {
    const key = input.dataset.source
    if (!key || !input.name || names.has(key) || input.form !== form ||
        !['text', 'checkbox'].includes(input.type)) throw TypeError('Invalid control')
    names.set(key, input)
    const integer = input.hasAttribute('data-integer')
    if (integer && input.type !== 'text') throw TypeError('Invalid integer control')
    const type = integer ? 'integer' : input.type === 'checkbox' ? 'boolean' : 'string'
    types.set(key, type)
    const spec = {type, wire: input.name}
    if (type === 'string' && input.maxLength >= 0) spec.maxLength = input.maxLength
    definitions.push([key, spec])
  }
  if (!controls.length) throw TypeError('Empty form')
  const codec = model(Object.fromEntries(definitions), checks)
  const read = row => Object.fromEntries([...names].map(([key, input]) =>
    [input.name, row ? row[key] : readControl(input, types.get(key))]))
  const start = codec.decode(read(initial))
  if (start.issues) throw TypeError('Invalid initial record')
  let saved = start.value, busy = false, disposed = false
  const status = form.ownerDocument.createElement('div')
  status.setAttribute('role', 'alert')
  form.append(status)
  const errors = new Map()
  for (const [key, input] of names) {
    if (input.type === 'checkbox') input.checked = saved[key]
    else input.value = saved[key]
    const message = form.ownerDocument.createElement('span')
    message.id = 'error-' + crypto.randomUUID()
    input.closest('label').after(message)
    input.setAttribute('aria-describedby', message.id)
    errors.set(key, message)
  }
  function report(issues = []) {
    status.textContent = ''
    for (const [key, input] of names) {
      errors.get(key).textContent = ''
      input.removeAttribute('aria-invalid')
    }
    let focus
    for (const {path, message} of issues) {
      const key = path[0], input = names.get(key)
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
    if (busy) return
    const draft = read()
    const result = codec.decode(draft)
    for (const issue of result.issues ?? []) {
      const input = names.get(issue.path[0])
      if (input && Number.isNaN(draft[input.name])) {
        issue.message = 'Введите целое число от −9007199254740991 до 9007199254740991.'
      }
    }
    report(result.issues)
    if (result.issues) return
    const delta = Object.fromEntries([...names].filter(([key]) =>
      result.value[key] !== saved[key]).map(([key, input]) => [input.name, result.value[key]]))
    if (!Object.keys(delta).length) return
    busy = true
    form.setAttribute('aria-busy', 'true')
    try {
      const reply = await save(Object.freeze(delta), saved)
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
    for (const [key, input] of names) {
      input.removeAttribute('aria-describedby')
      input.removeAttribute('aria-invalid')
      errors.get(key).remove()
    }
  }
}
