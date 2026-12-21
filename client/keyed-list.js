import {bind} from './browser.js'

// The root owns its direct children. Adopt SSR nodes before mounting any handlers.
export function keyedList(root, {key, create, mount, patch, bindRoot = bind}) {
  let revision = -1
  let previous = new Map()
  let instances = new Map()
  const readKey = value => {
    if (typeof value !== 'string' || !value) throw new TypeError('Expected a nonempty string key')
    return value
  }
  for (const node of root.children) {
    const id = readKey(node.dataset.key)
    if (!node.dataset.nova || previous.has(id)) throw new TypeError('Invalid SSR component keys')
    previous.set(id, {node})
  }

  function update(nextRevision, rows) {
    if (!Number.isSafeInteger(nextRevision) || nextRevision < 0) throw new TypeError('Invalid revision')
    if (nextRevision <= revision) return false
    if (!Array.isArray(rows)) throw new TypeError('Expected rows')
    const next = new Map()
    for (const row of rows) {
      const id = readKey(key(row))
      if (next.has(id)) throw new TypeError('Duplicate component key')
      next.set(id, {row})
    }
    const seen = new Set()
    for (const [id, entry] of next) {
      const existing = previous.get(id)
      const node = existing?.node ?? create(entry.row)
      if (seen.has(node) || !node.dataset.nova || (!existing && node.parentNode))
        throw new TypeError('Expected a distinct detached component')
      seen.add(node)
      if (!existing) node.dataset.key = id
      entry.node = node
    }
    const active = root.ownerDocument.activeElement
    const focus = root.contains(active) ? active : null
    const {scrollTop, scrollLeft} = root
    for (const [id, {node}] of previous) if (!next.has(id)) node.remove()
    let cursor = root.firstElementChild
    for (const {node} of next.values()) {
      if (node !== cursor) {
        if (node.isConnected && root.moveBefore) root.moveBefore(node, cursor)
        else root.insertBefore(node, cursor)
      }
      cursor = node.nextElementSibling
    }
    instances = bindRoot(root, mount)
    for (const [id, {row,node}] of next) patch(instances.get(node), row, previous.get(id)?.row)
    previous = next
    revision = nextRevision
    if (focus && focus.isConnected && root.ownerDocument.activeElement !== focus) {
      focus.focus({preventScroll:true})
    }
    root.scrollTop = scrollTop
    root.scrollLeft = scrollLeft
    return true
  }

  return {update, destroy(){
    for(const instance of instances.values()) instance.destroy()
    instances.clear()
    previous.clear()
  }, get revision() { return revision }}
}
