// The host owns file validation, deduplication, naming and storage. The input
// stays in place and ordinary text paste/drop remain browser operations.
const bindings = new WeakMap()
const filesOf = data => Array.from(data?.files ?? [])
const hasFiles = data => Array.from(data?.types ?? []).includes('Files')
const hasText = data => Array.from(data?.types ?? []).includes('text/plain')

export function bindAttachments(input, {
  button, drop, add, accept = '', pasteFiles = filesOf, dropFiles = filesOf,
  isFileDrag = hasFiles, containsText = hasText
}) {
  const elements = [input, button, drop]
  if (!input?.ownerDocument || new Set(elements).size !== 3 ||
      !elements.every(el => el?.ownerDocument === input.ownerDocument && el.addEventListener) ||
      typeof accept !== 'string' ||
      ![add, pasteFiles, dropFiles, isFileDrag, containsText].every(fn => typeof fn === 'function'))
    throw new TypeError('Expected three attachment controls and file callbacks')
  const existing = bindings.get(input)
  if (existing && existing.input === input && existing.button === button && existing.drop === drop)
    return existing.api
  if (elements.some(el => bindings.has(el))) throw new TypeError('Attachment control already bound')

  const picker = input.ownerDocument.createElement('input')
  picker.type = 'file'
  picker.accept = accept
  picker.multiple = true
  picker.hidden = true
  picker.setAttribute('aria-hidden', 'true')
  picker.tabIndex = -1
  button.after(picker)
  const listeners = []
  const on = (el, type, fn) => {
    el.addEventListener(type, fn)
    listeners.push(() => el.removeEventListener(type, fn))
  }
  let depth = 0
  function reset() {
    depth = 0
    delete drop.dataset.drop
  }
  const api = Object.freeze({
    destroy() {
      if (bindings.get(input)?.api !== api) return
      for (const off of listeners) off()
      reset()
      picker.remove()
      for (const element of elements) bindings.delete(element)
    }
  })
  const record = {input, button, drop, api}
  for (const element of elements) bindings.set(element, record)
  on(button, 'click', e => { if (!button.disabled && !e.defaultPrevented) picker.click() })
  on(picker, 'change', () => {
    const files = Array.from(picker.files ?? [])
    picker.value = ''
    if (files.length) add(files)
  })
  on(input, 'paste', e => {
    if (e.defaultPrevented) return
    const files = pasteFiles(e.clipboardData)
    if (!files.length) return
    if (!containsText(e.clipboardData)) e.preventDefault()
    add(files)
  })
  on(drop, 'dragenter', e => {
    if (!isFileDrag(e.dataTransfer)) return
    e.preventDefault()
    depth++
    drop.dataset.drop = 'on'
  })
  on(drop, 'dragover', e => {
    if (!isFileDrag(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  })
  on(drop, 'dragleave', () => {
    if (depth && --depth === 0) reset()
  })
  on(drop, 'drop', e => {
    reset()
    if (e.defaultPrevented || !isFileDrag(e.dataTransfer)) return
    e.preventDefault()
    const files = dropFiles(e.dataTransfer)
    if (files.length) add(files)
  })
  return api
}
