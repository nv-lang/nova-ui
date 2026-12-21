import Alpine from '/engine.js'

export function mount(root, model) {
  Alpine.data('board', () => model)
  root.setAttribute('x-data', 'board')
  for (const el of root.querySelectorAll('*')) {
    for (const [key, directive] of Object.entries({
      model: 'x-bind:value', text: 'x-text', visible: 'x-show', disabled: 'x-bind:disabled'
    })) {
      if (el.dataset[key]) el.setAttribute(directive, el.dataset[key])
    }
  }
  Alpine.start()
  return Alpine.$data(root)
}
