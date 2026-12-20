// Only host code registers renderers. Text cannot name an action or a module.
// A block is ::name[label]{id:value} or ::name[label]{id:"value"}; anything else is returned as plain text.
export function blocks(renderers) {
  const registry=new Map(Object.entries(renderers))
  const valid=id=>typeof id==='string' && /^[\w-]{1,80}$/.test(id)
  const text=source=>document.createTextNode(source)
  return function render({version,messageId,blockId,source}) {
    if(typeof source!=='string') return text(String(source))
    if(source.length>4096) return text(source)
    // The id is bare or wrapped in a pair of ASCII double quotes.
    const match=/^::([a-z]+)\[([^\]\x00-\x1f\x7f]{0,120})\](?:\{id:([\w-]{1,80})\}|\{id:"([\w-]{1,80})"\})$/.exec(source)
    if(version!==1||!valid(messageId)||!valid(blockId)||!match||!registry.has(match[1])) return text(source)
    let node
    try{
      node=registry.get(match[1])({key:JSON.stringify([messageId,blockId]),label:match[2],id:match[3]??match[4]})
    }catch{
      return text(source)
    }
    return node==null?text(source):node
  }
}
