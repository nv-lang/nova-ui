// Preserve the visible row of an ordinary vertical list across synchronous
// DOM commits and late layout changes. The host owns rows, keys and routing.
const bindings = new WeakMap()

export function bindReadingPosition(port, list, options = {}) {
  if (!port?.contains?.(list) || list === port || typeof list?.getBoundingClientRect !== 'function' ||
      (options.key != null && typeof options.key !== 'function') ||
      (options.follow != null && typeof options.follow !== 'function'))
    throw TypeError('Expected a scroll port, its list and optional key and follow callbacks')
  const prior = bindings.get(port)
  if (prior) {
    if (prior.list !== list || prior.key !== options.key || prior.follow !== options.follow)
      throw TypeError('Reading position is already bound to another list or policy')
    return prior.api
  }

  const {key, follow} = options
  let saved = null
  let disposed = false
  let writing = false
  const atEnd = () => follow ? follow() === true :
    port.scrollHeight - port.scrollTop - port.clientHeight <= 1
  const inset = () => port.getBoundingClientRect().top + port.clientTop

  function snapshot() {
    if (!port.contains(list) || !port.clientHeight) return null
    if (atEnd()) return {tail:true}
    const top = inset()
    const bottom = top + port.clientHeight
    const visible = []
    for (const node of list.children) {
      const box = node.getBoundingClientRect()
      if (box.top >= bottom) break
      if (box.bottom <= top || box.bottom <= box.top) continue
      visible.push({node, id:key?.(node), offset:box.top - top})
    }
    return visible.length ? {visible} : null
  }
  function remember() {
    if (!disposed && !writing) saved = snapshot()
  }

  function restore(previous) {
    if (disposed || !previous || !port.contains(list) || !port.clientHeight) return
    if (previous.tail) {
      port.scrollTop = port.scrollHeight
      return
    }
    let replacements
    for (const row of previous.visible) {
      let node = row.node
      if (node.parentNode !== list || (row.id != null && key(node) !== row.id)) {
        if (row.id == null) continue
        // A duplicate cannot identify which of two rows should be restored.
        if (!replacements) {
          replacements = new Map()
          for (const child of list.children) {
            const id = key(child)
            replacements.set(id, replacements.has(id) ? null : child)
          }
        }
        node = replacements.get(row.id)
      }
      if (!node) continue
      const box = node.getBoundingClientRect()
      if (box.bottom <= box.top) continue
      // Use the remaining difference after any native scroll anchoring.
      const delta = box.top - inset() - row.offset
      if (delta) port.scrollTop += delta
      return
    }
  }

  function refresh() {
    if (disposed || writing) return
    restore(saved)
    remember()
  }
  function update(commit) {
    if (disposed || writing) throw Error('Reading position is unavailable')
    if (typeof commit !== 'function') throw TypeError('Expected a synchronous update')
    // Capture here, not when an asynchronous request was opened. A reader
    // may have moved before the network result became available.
    const before = snapshot()
    writing = true
    try {
      return commit()
    } finally {
      writing = false
      restore(before)
      remember()
    }
  }

  const Resize = port.ownerDocument?.defaultView?.ResizeObserver
  const observer = Resize ? new Resize(refresh) : null
  const api = Object.freeze({
    update, refresh, reset:remember,
    destroy() {
      if (disposed) return
      disposed = true
      port.removeEventListener('scroll', remember)
      observer?.disconnect()
      saved = null
      bindings.delete(port)
    }
  })
  remember()
  port.addEventListener('scroll', remember, {passive:true})
  observer?.observe(list)
  observer?.observe(port)
  bindings.set(port, {list,key,follow,api})
  return api
}
