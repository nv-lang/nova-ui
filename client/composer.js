// Hydrate the host's textarea and submit button in place. Host shortcuts run
// before Enter handling. The browser owns composition, selection and newlines.
const bound = new WeakMap()
const plainEnter = e => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey

export function bindComposer(input, {button, send, edit = () => {}, shortcut = () => {},
                                    submitKey = plainEnter, resize = () => {}, replace = false}) {
  if (typeof replace !== 'boolean' || input === button ||
      ![input,button].every(node => typeof node?.addEventListener === 'function' &&
        typeof node?.removeEventListener === 'function') ||
      ![send, edit, shortcut, submitKey, resize].every(fn => typeof fn === 'function'))
    throw new TypeError('Expected a text input, a button and composer callbacks')
  const previous = bound.get(input), occupied = bound.get(button)
  if ((previous && previous.input !== input) || (occupied && occupied !== previous))
    throw new TypeError('Composer control already bound')
  if (previous && !replace) {
    if (previous === occupied) return previous.api
    throw new TypeError('Composer control already bound')
  }
  // The composition belongs to the input. A new button or set of
  // callbacks does not end the user's edit on this same native node.
  let composing = previous?.api.composing ?? false
  previous?.api.destroy()
  const listeners = []
  function on(element, name, handle) {
    element.addEventListener(name, handle)
    listeners.push(() => element.removeEventListener(name, handle))
  }
  const api = Object.freeze({
    get composing() { return composing },
    sync() { if (bound.get(input)?.api === api) resize(input) },
    destroy() {
      if (bound.get(input)?.api !== api) return
      for (const off of listeners) off()
      composing = false
      bound.delete(input)
      bound.delete(button)
    }
  })
  const owner = {input,api}
  bound.set(input, owner)
  bound.set(button, owner)
  on(input, 'compositionstart', () => { composing = true })
  on(input, 'compositionend', () => { composing = false })
  on(input, 'blur', () => { composing = false })
  on(input, 'input', e => { edit(input.value, e); api.sync() })
  const currentKey = e => bound.get(input)?.api === api &&
    !e.defaultPrevented && !composing && !e.isComposing && e.keyCode !== 229
  on(input, 'keydown', e => {
    if (!currentKey(e)) return
    shortcut(e)
    // Both host hooks can consume the key, start an IME or rebind the node.
    if (!currentKey(e) || !submitKey(e) || !currentKey(e)) return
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
