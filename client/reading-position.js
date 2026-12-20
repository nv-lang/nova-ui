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
  let savedTop = 0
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
    if (disposed || writing) return
    saved = snapshot()
    savedTop = port.scrollTop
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
    // A scroll can already be visible before its event, including between
    // a synchronous commit and the queued ResizeObserver notification.
    if (port.scrollTop === savedTop) restore(saved)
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

  // Move siblings around a retained selection, without capturing and
  // replaying a Range. Even moveBefore can collapse a selection when moving
  // the selected element itself. Keep the focused row when no text is selected.
  function order(rows) {
    if (disposed || !writing) throw Error('Order rows inside an update')
    if (!Array.isArray(rows)) throw TypeError('Expected an ordered array of elements')
    const wanted = new Set(rows)
    if (wanted.size !== rows.length ||
        rows.some(node => node?.nodeType !== 1 || node.ownerDocument !== list.ownerDocument ||
          node.contains(list) || (node.parentNode && node.parentNode !== list)) ||
        [...list.children].some(node => !wanted.has(node)))
      throw TypeError('Expected all surviving rows and distinct detached elements')

    const doc = list.ownerDocument
    const selection = doc.getSelection?.()
    function rowOf(node) {
      while (node && node.parentNode !== list) node = node.parentNode
      return node && wanted.has(node) ? node : null
    }
    const selected = selection && !selection.isCollapsed && rowOf(selection.anchorNode)
    const pivot = selected || rowOf(doc.activeElement)
    function move(node, next) {
      if (node.parentNode === list && node.isConnected && list.moveBefore) list.moveBefore(node, next)
      else list.insertBefore(node, next)
    }
    const at = pivot ? rows.indexOf(pivot) : -1
    let cursor = pivot
    for (let i = at - 1; i >= 0; --i) {
      const node = rows[i]
      if (node.parentNode !== list || node.nextElementSibling !== cursor) move(node, cursor)
      cursor = node
    }
    cursor = pivot ? pivot.nextElementSibling : list.firstElementChild
    for (let i = at + 1; i < rows.length; ++i) {
      const node = rows[i]
      if (node !== cursor) move(node, cursor)
      cursor = node.nextElementSibling
    }
  }

  const Resize = port.ownerDocument?.defaultView?.ResizeObserver
  const observer = Resize ? new Resize(refresh) : null
  const api = Object.freeze({
    update, order, refresh, reset:remember,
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
