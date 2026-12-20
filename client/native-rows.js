// Adapt an existing host list without adding classes, DOM attributes or event listeners.
// The host owns the shell and renders one element or a fresh DocumentFragment.
// A fragment puts several siblings directly under the shell, without a wrapper.
export function nativeRows(root, {key, readKey, shell, render, retain}) {
  const checked = id => {
    if (typeof id !== 'string' || !id) throw TypeError('Expected a nonempty row id')
    return id
  }
  let previous = new Map(), revision = -1, disposed = false
  for (const node of root.children) {
    const id = checked(readKey(node))
    if (previous.has(id)) throw TypeError('Duplicate native row')
    previous.set(id, {node})
  }

  function update(version, rows) {
    if (disposed) throw Error('Disposed native list')
    if (!Number.isSafeInteger(version) || version < 0) throw TypeError('Invalid native list revision')
    if (version <= revision) return false
    const next = new Map()
    for (const row of rows) {
      const id = checked(key(row))
      if (next.has(id)) throw TypeError('Duplicate native row')
      next.set(id, {row})
    }
    // Prepare before detaching anything. Equal HTML says nothing about closed-over actions.
    const used = new Set()
    for (const [id, entry] of next) {
      const prior = previous.get(id)
      const node = prior?.node ?? shell(entry.row)
      if (node?.nodeType !== 1 || used.has(node) || (prior ? node.parentNode !== root : node.parentNode))
        throw TypeError('Invalid native shell')
      used.add(node)
      entry.node = node
      if (prior && retain?.(prior.row, entry.row, node) === true) continue
      const child = render(entry.row)
      const fragment = child?.nodeType === 11 && !child.host
      if ((!fragment && child?.nodeType !== 1) || child.parentNode || child === root ||
          child.contains?.(root) || used.has(child))
        throw TypeError('Expected a detached native row')
      used.add(child)
      entry.child = child
    }
    for (const [id, {node}] of previous) if (!next.has(id)) node.remove()
    let cursor = root.firstElementChild
    for (const entry of next.values()) {
      const {node, child} = entry
      if (child) node.replaceChildren(child)
      delete entry.child
      if (node !== cursor) {
        if (node.isConnected && root.moveBefore) root.moveBefore(node, cursor)
        else root.insertBefore(node, cursor)
      }
      cursor = node.nextElementSibling
    }
    previous = next
    revision = version
    return true
  }
  return {update, get revision(){return revision}, destroy(){disposed=true; previous.clear()}}
}

// Wrap the entire host commit, including replacement of outer section containers.
export function keepViewport(port, locate, resolve, commit) {
  const {scrollTop,scrollLeft,ownerDocument:doc} = port
  const active = doc.activeElement
  const token = port.contains(active) ? locate(active) : null
  const result = commit()
  if (token != null && (doc.activeElement === doc.body || doc.activeElement === active)) {
    const target = resolve(token)
    if (target && port.contains(target) && target !== doc.activeElement)
      target.focus({preventScroll:true})
  }
  port.scrollTop = scrollTop
  port.scrollLeft = scrollLeft
  return result
}
