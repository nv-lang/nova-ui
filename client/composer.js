// Hydrate the host's textarea and submit button in place. Host shortcuts run
// before Enter handling. The browser owns composition, selection and newlines.
const bound = new WeakMap()
const plainEnter = e => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey

export function bindComposer(input, {button, send, edit = () => {}, shortcut = () => {},
                                    submitKey = plainEnter, resize = () => {}}) {
  if (!input?.addEventListener || !button?.addEventListener || input === button ||
      ![send, edit, shortcut, submitKey, resize].every(fn => typeof fn === 'function'))
    throw new TypeError('Expected a text input, a button and composer callbacks')
  const previous = bound.get(input)
  if (previous || bound.has(button)) {
    if (previous && previous === bound.get(button)) return previous
    throw new TypeError('Composer control already bound')
  }
  const listeners = []
  function on(element, name, handle) {
    element.addEventListener(name, handle)
    listeners.push(() => element.removeEventListener(name, handle))
  }
  let composing = false
  const api = Object.freeze({
    get composing() { return composing },
    sync() { if (bound.get(input) === api) resize(input) },
    destroy() {
      if (bound.get(input) !== api) return
      for (const off of listeners) off()
      composing = false
      bound.delete(input)
      bound.delete(button)
    }
  })
  bound.set(input, api)
  bound.set(button, api)
  on(input, 'compositionstart', () => { composing = true })
  on(input, 'compositionend', () => { composing = false })
  on(input, 'blur', () => { composing = false })
  on(input, 'input', e => { edit(input.value, e); api.sync() })
  on(input, 'keydown', e => {
    if (e.defaultPrevented || composing || e.isComposing || e.keyCode === 229) return
    shortcut(e)
    if (bound.get(input) !== api || e.defaultPrevented || !submitKey(e)) return
    e.preventDefault()
    send(input.value, e)
  })
  on(button, 'click', e => {
    if (e.defaultPrevented || button.disabled || composing) return
    e.preventDefault()
    send(input.value, e)
  })
  return api
}

// Keep a textarea's existing CSS min/max-height, vertical scroll behavior
// and placeholder layout. A hidden element should retain its natural height.
export function fitTextarea(input, natural = false) {
  input.style.height = 'auto'
  if (!natural && input.scrollHeight > 0) input.style.height = input.scrollHeight + 'px'
}
