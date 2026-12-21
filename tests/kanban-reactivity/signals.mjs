import {signal, effect} from '/engine.js'

export function mount(root, model) {
  for (const [key, value] of Object.entries(model)) {
    const cell = signal(value)
    Object.defineProperty(model, key, {
      get: () => cell.value, set: next => { cell.value = next }
    })
  }
  const cleanup = []
  for (const el of root.querySelectorAll('*')) {
    const {model: key, text, visible, disabled} = el.dataset
    if (key) {
      cleanup.push(effect(() => {
        if (el.value !== model[key]) el.value = model[key]
      }))
    }
    if (text) cleanup.push(effect(() => { el.textContent = model[text] }))
    if (visible) cleanup.push(effect(() => { el.hidden = !model[visible] }))
    if (disabled) cleanup.push(effect(() => { el.disabled = model[disabled] }))
  }
  window.addEventListener('pagehide', event => {
    if (event.persisted) return
    for (const dispose of cleanup) dispose()
  }, {once: true})
  return model
}
