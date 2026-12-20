import {directive} from './blocks.js'

const id = x => typeof x === 'string' && x.length > 0 && x.length <= 256
const revision = x => Number.isSafeInteger(x) && x >= 0
const exact = (obj, keys) => obj !== null && typeof obj === 'object' &&
  !Array.isArray(obj) && Object.keys(obj).length === keys.length &&
  keys.every(key => Object.hasOwn(obj,key))

// Data is a JSON projection supplied by the host. Only the host can install
// a decoder or a renderer. There are no action, fetch or command callbacks.
export function messageBlocks(doc, {generation,threadId,renderers,disclose}) {
  if (!id(generation) || !id(threadId) || typeof disclose !== 'function')
    throw TypeError('Expected a scoped message registry')
  const components = new Map(Object.entries(renderers))
  let current = -1
  let messages = new Map()
  let destroyed = false

  function decode(entry) {
    if (!exact(entry,['id','revision','source','blocks']) || !id(entry.id) ||
        !revision(entry.revision) || typeof entry.source !== 'string' ||
        entry.source.length > 65536 || !Array.isArray(entry.blocks) ||
        entry.blocks.length > 12) return null
    const blocks = new Map()
    for (const block of entry.blocks) {
      if (!exact(block,['kind','id','data']) || !id(block.id) ||
          !/^[\w-]{1,80}$/.test(block.id) || blocks.has(block.id) ||
          typeof block.kind !== 'string') return null
      const component = components.get(block.kind)
      let data
      if (component) {
        try { data = component.decode(block.data) } catch { /* use the host paragraph */ }
      }
      blocks.set(block.id,{kind:block.kind,data})
    }
    const signature = JSON.stringify([entry.source,...blocks])
    return {source:entry.source, revision:entry.revision, blocks, signature, views:new Map()}
  }

  function release(entry) {
    for (const {button,node} of entry.views.values()) {
      button.onclick = null
      button.onkeydown = null
      node.replaceChildren()
    }
    entry.views.clear()
  }

  function publish(snapshot) {
    if (destroyed || snapshot?.generation !== generation || snapshot?.threadId !== threadId ||
        !revision(snapshot.revision) || snapshot.revision <= current) return false
    const next = new Map()
    const seen = new Set()
    if (exact(snapshot,['version','generation','threadId','revision','messages']) &&
        snapshot.version === 1 && Array.isArray(snapshot.messages) && snapshot.messages.length <= 256) {
      for (const entry of snapshot.messages) {
        if (!id(entry?.id)) continue
        if (seen.has(entry.id)) {
          next.delete(entry.id)
          continue
        }
        seen.add(entry.id)
        const fresh = decode(entry)
        if (!fresh) continue
        const old = messages.get(entry.id)
        if (!old || fresh.revision > old.revision) next.set(entry.id,fresh)
        else if (fresh.revision === old.revision && fresh.signature === old.signature)
          next.set(entry.id,old)
      }
    }
    for (const [key,old] of messages) if (next.get(key) !== old) release(old)
    messages = next
    current = snapshot.revision
    return true
  }

  function forMessage(message) {
    if (destroyed || message?.threadId !== threadId || message.generation !== generation ||
        message.role !== 'agent' || message.complete !== true) return null
    const key = message.id
    const granted = messages.get(key)
    if (!granted || message.source !== granted.source) return null
    const seen = new Set()
    function render(paragraph) {
      if (messages.get(key) !== granted) return null
      const ref = directive(paragraph)
      if (!ref || seen.has(ref.id)) return null
      const block = granted.blocks.get(ref.id)
      if (!block || block.kind !== ref.kind || block.data === undefined) return null
      seen.add(ref.id)
      const prior = granted.views.get(ref.id)
      if (prior) return prior.node
      const component = components.get(ref.kind)
      let content
      try { content = component.render(doc,block.data) } catch { return null }
      if (content?.nodeType !== 1) return null
      const node = doc.createElement('div')
      node.className = 'nova-message-block'
      node.dataset.block = ref.id
      const button = doc.createElement('button')
      button.type = 'button'
      button.textContent = ref.label || component.label || ref.kind
      const update = open => {
        content.hidden = !open
        button.setAttribute('aria-expanded',String(open))
      }
      const act = intent => {
        if (messages.get(key) !== granted) return
        const outcome = disclose(!content.hidden,intent)
        if (outcome === 'Show' || outcome === 'Hide') update(outcome === 'Show')
      }
      button.onclick = () => act('Toggle')
      button.onkeydown = event => {
        if (event.key === 'Escape' && !content.hidden) {
          event.preventDefault()
          event.stopPropagation()
          act('Collapse')
        }
      }
      update(false)
      node.append(button,content)
      granted.views.set(ref.id,{node,button})
      return node
    }
    return {revision:granted.revision,render}
  }

  return {publish,forMessage,destroy() {
    for (const item of messages.values()) release(item)
    messages.clear()
    destroyed = true
  }}
}
