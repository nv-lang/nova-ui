// Only host code registers renderers. Text cannot name an action or a module.
// A block is ::name[label]{id:value} or ::name[label]{id:"value"}; anything else is returned as plain text.
export function directive(source) {
  if (typeof source !== 'string' || source.length > 4096) return null
  const match = /^::([a-z]+)\[([^\]\x00-\x1f\x7f]{0,120})\](?:\{id:([\w-]{1,80})\}|\{id:"([\w-]{1,80})"\})$/.exec(source)
  return match ? {kind:match[1], label:match[2], id:match[3]??match[4]} : null
}

export function blocks(renderers) {
  const registry=new Map(Object.entries(renderers))
  const valid=id=>typeof id==='string' && /^[\w-]{1,80}$/.test(id)
  const text=source=>document.createTextNode(source)
  return function render({version,messageId,blockId,source}) {
    if(typeof source!=='string') return text(String(source))
    const match=directive(source)
    if(version!==1||!valid(messageId)||!valid(blockId)||!match||!registry.has(match.kind)) return text(source)
    let node
    try{
      node=registry.get(match.kind)({key:JSON.stringify([messageId,blockId]),label:match.label,id:match.id})
    }catch{
      return text(source)
    }
    return node==null?text(source):node
  }
}
