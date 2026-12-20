// Reconcile a fresh, detached fragment with a mounted text stream. Only
// containers the host declares passive may keep their original DOM listeners.
function attributesMatch(a,b) {
  return a.localName === b.localName && a.namespaceURI === b.namespaceURI &&
    a.attributes.length === b.attributes.length &&
    Array.from(a.attributes).every(attr=>b.getAttribute(attr.name)===attr.value)
}

function reconcile(root,next,passive) {
  let prior=root.firstChild
  for(const fresh of Array.from(next.childNodes)) {
    if (!prior) {
      root.append(fresh)
      continue
    }
    const sibling=prior.nextSibling
    if (prior.nodeType===3 && fresh.nodeType===3 && fresh.data.startsWith(prior.data)) {
      if (fresh.data.length!==prior.data.length) prior.appendData(fresh.data.slice(prior.data.length))
    } else if (prior.nodeType===1 && fresh.nodeType===1 && attributesMatch(prior,fresh) &&
               passive(prior) && passive(fresh)) {
      reconcile(prior,fresh,passive)
    } else {
      prior.replaceWith(fresh)
    }
    prior=sibling
  }
  while(prior) {
    const sibling=prior.nextSibling
    prior.remove()
    prior=sibling
  }
}

// Offsets count UTF-16 units, as do DOM ranges. When Markdown changes
// structure, keep only endpoints whose preceding visible text still matches.
function endpoint(root,node,offset) {
  if (!root.contains(node)) return () => node.isConnected ? [node,offset] : null
  const doc=root.ownerDocument
  const range=doc.createRange()
  range.selectNodeContents(root)
  range.setEnd(node,offset)
  const prefix=range.toString()
  return () => {
    if (!root.textContent.startsWith(prefix)) return null
    // Adjacent paragraphs can share a text offset but a selection spanning
    // their boundary includes a line break. Prefer the actual endpoint, then
    // the original start/end side of a boundary when the node was replaced.
    if (root.contains(node) && offset <= (node.nodeType===3 ? node.length : node.childNodes.length)) {
      range.setEnd(node,offset)
      if (range.toString()===prefix) return [node,offset]
    }
    let remaining=prefix.length
    const walker=doc.createTreeWalker(root,4)
    for(let text=walker.nextNode();text;text=walker.nextNode()) {
      if (remaining<text.length || (remaining===text.length && offset>0)) return [text,remaining]
      remaining-=text.length
    }
    return null
  }
}

export function updateTextStream(root,next,{passive=()=>false}={}) {
  if (!root || !next || next===root || next.parentNode || root.nodeType!==1 || next.nodeType!==1 ||
      root.ownerDocument!==next.ownerDocument || next.contains(root) ||
      !attributesMatch(root,next) || typeof passive!=='function')
    throw TypeError('Expected matching stream containers and a detached replacement')
  const selection=root.ownerDocument.getSelection()
  const active=root.ownerDocument.activeElement
  const save=(!active || active===root.ownerDocument.body || root.contains(active)) &&
    selection?.rangeCount===1 && !selection.isCollapsed &&
    (root.contains(selection.anchorNode) || root.contains(selection.focusNode))
  const anchor=save && endpoint(root,selection.anchorNode,selection.anchorOffset)
  const focus=save && endpoint(root,selection.focusNode,selection.focusOffset)
  reconcile(root,next,passive)
  if (save) {
    const a=anchor(), b=focus()
    if (a && b && (selection.anchorNode!==a[0] || selection.anchorOffset!==a[1] ||
                   selection.focusNode!==b[0] || selection.focusOffset!==b[1]))
      selection.setBaseAndExtent(...a,...b)
  }
  return root
}
