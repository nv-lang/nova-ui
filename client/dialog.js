// Manage the lifetime and focus of an existing overlay. Rendering and the
// decision to accept a dismissal remain with the consumer.
const dialogs=new WeakMap()
const focusable='input, button, select, textarea, a[href], [tabindex]'

export function bindDialog(root,{host,panel,initial,dismiss}) {
  if (!root?.contains || !host?.append || !panel?.contains || !initial?.focus ||
      !root.contains(panel) || !panel.contains(initial) || typeof dismiss!=='function')
    throw TypeError('Expected a dialog overlay, host, panel, initial focus and dismiss callback')
  const bound=dialogs.get(root)
  if (bound) {
    if (bound.panel!==panel || bound.host!==host || bound.initial!==initial)
      throw TypeError('Dialog already bound')
    return bound.api
  }
  const life=new AbortController()
  const doc=root.ownerDocument
  let opened=false
  let opener=null
  const on=(node,type,fn)=>node.addEventListener(type,fn,{signal:life.signal})
  on(root,'mousedown',e=>{
    if (!opened || e.target!==root || e.defaultPrevented) return
    // Avoid the default focus transfer after close() restores the opener.
    e.preventDefault()
    dismiss()
  })
  on(panel,'keydown',e=>{
    if (!opened || e.defaultPrevented || e.key!=='Tab') return
    const items=[...panel.querySelectorAll(focusable)].filter(item=>
      !item.disabled && item.tabIndex>=0 && !item.closest('[hidden],[inert]') &&
      !item.matches(':disabled') && item.getClientRects().length &&
      doc.defaultView.getComputedStyle(item).visibility!=='hidden')
    if (!items.length) { e.preventDefault(); return }
    const first=items[0], last=items.at(-1)
    const active=doc.activeElement
    const edge=e.shiftKey?first:last
    if (items.includes(active)) {
      if (active!==edge) return
    } else if (panel.contains(active)) {
      // Chromium can put a scrollable list without tabindex in the tab
      // sequence. Let native navigation continue toward a visible control.
      const toward=e.shiftKey ? 2 : 4 // DOCUMENT_POSITION_PRECEDING / FOLLOWING
      if (active.compareDocumentPosition(edge) & toward) return
    }
    e.preventDefault()
    const next=e.shiftKey?last:first
    next.focus()
  })
  function open() {
    if (opened || life.signal.aborted) return false
    opener=doc.activeElement
    opened=true
    host.append(root)
    initial.focus()
    return true
  }
  function close() {
    if (!opened) return false
    opened=false
    const previous=opener
    opener=null
    const restore=root.contains(doc.activeElement) || doc.activeElement===doc.body
    root.remove()
    if (restore && previous?.focus && previous.isConnected && !previous.closest('[hidden],[inert]'))
      previous.focus()
    return true
  }
  const api=Object.freeze({
    open,close,
    destroy() {
      if (life.signal.aborted) return
      life.abort()
      dialogs.delete(root)
      close()
    }
  })
  dialogs.set(root,{host,panel,initial,api})
  return api
}
