// Only host code registers renderers. Text cannot name an action or a module.
export function blocks(renderers) {
  const registry=new Map(Object.entries(renderers))
  const valid=id=>typeof id==='string' && /^[\w-]{1,80}$/.test(id)
  return function render({version,messageId,blockId,source}) {
    if(typeof source!=='string'||source.length>4096) throw TypeError('Invalid source')
    const match=/^::([a-z]+)\[([^\]\n]{0,120})\]\{id:([\w-]{1,80})\}$/.exec(source)
    if(version===1&&valid(messageId)&&valid(blockId)&&match&&registry.has(match[1])){
      const node=registry.get(match[1])({key:JSON.stringify([messageId,blockId]),label:match[2],id:match[3]})
      if(node) return node
    }
    return document.createTextNode(source)
  }
}
