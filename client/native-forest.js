// Reconcile inert row shells only. Their descendants, listeners and child lists
// come from a fresh detached host render. A key belongs to the whole forest.
export function nativeForest({key, children}) {
  let live = new Map(), revision = -1, disposed = false
  return {
    update(version, root) {
      if (disposed) throw Error('Disposed native forest')
      if (!Number.isSafeInteger(version) || version < 0) throw TypeError('Invalid forest revision')
      if (version <= revision) return null
      if (root?.nodeType !== 1 || root.parentNode) throw TypeError('Expected a detached list')
      const next = new Map(), fresh = new Map(), lists = [root]
      // Validate every level before touching the current render.
      for (const list of lists) {
        for (const row of list.children) {
          const id = key(row)
          if (typeof id !== 'string' || !id || fresh.has(id)) throw TypeError('Invalid or duplicate forest key')
          const sub = children(row)
          if (sub != null) {
            if (sub.nodeType !== 1 || sub.parentNode !== row) throw TypeError('Expected a direct child list')
            lists.push(sub)
          }
          const old = live.get(id)
          const reuse = old && old.localName === row.localName && old.namespaceURI === row.namespaceURI
          fresh.set(id,row)
          next.set(id,reuse ? old : row)
        }
      }
      // Sever old parent relationships before reversing any ancestor chain.
      for (const row of live.values()) row.remove()
      for (const [id, row] of fresh) {
        const shell = next.get(id)
        if (shell === row) continue
        for (const attr of Array.from(shell.attributes)) shell.removeAttributeNode(attr)
        for (const attr of row.attributes) shell.setAttributeNS(attr.namespaceURI,attr.name,attr.value)
        shell.replaceChildren(...row.childNodes)
        row.replaceWith(shell)
      }
      live = next
      revision = version
      return root
    },
    destroy() { disposed = true; live.clear() }
  }
}
