// A slot belongs to one rendered destination. A directory tree may have
// several slots; successive searches in a single picker share one slot.
const identity=['account','project','trace','daemon','registration','tree','opening']
const version=['grant','base','head','generation']
const text=value=>typeof value==='string' && !!value.trim()
const same=(left,right,keys)=>keys.every(key=>left[key]===right[key])
const visible=new Set(['Show','Blank','Partial','Failure'])

function snapshot(s) {
  if (!s) return null
  const address=Object.fromEntries([...identity,...version].map(k=>[k,s[k]]))
  const valid=identity.every(k=>text(address[k])) && version.every(k=>text(address[k]) ||
    (Number.isSafeInteger(address[k]) && address[k]>=0))
  const access=s.access==='Denied'?'Denied':s.access==='Allowed' && valid?'Allowed':'Unknown'
  return Object.freeze({...address,access})
}

// No review/undo tokens are needed for a read. Never put them in the cache.
function patch(body) {
  let content=body.patch
  if (body.binary===true) return ['Truncated',{patch:'',binary:true,truncated:true}]
  if (content instanceof Uint8Array)
    content=new TextDecoder('utf-8',{fatal:true}).decode(content,{stream:body.truncated===true})
  if (typeof content!=='string' ||
      (body.truncated!==undefined && typeof body.truncated!=='boolean')) return ['Invalid']
  const binary=content.includes('\0') || /^(Binary files .* differ|GIT binary patch)$/m.test(content)
  const truncated=binary || body.truncated===true || content.includes('\ufffd')
  return [truncated?'Truncated':content?'Complete':'Empty',{patch:binary?'':content,binary,truncated}]
}

function decode(kind,body) {
  if (!body || typeof body!=='object' || Array.isArray(body)) return ['Invalid']
  if (body.ok===false || body.error) return ['Error']
  if (kind==='Patch') return patch(body)
  if (body.ok!==true) return ['Invalid']
  if (kind==='Folder') {
    if (typeof body.path!=='string' || !Array.isArray(body.entries) ||
        !body.entries.every(item=>text(item?.name))) return ['Invalid']
    const entries=Object.freeze(body.entries.map(({name})=>Object.freeze({name})))
    const recent=Object.freeze(Array.isArray(body.recent)?body.recent.filter(text):[])
    const value={ok:true,path:body.path,parent:text(body.parent)?body.parent:null,
      entries,recent,last:text(body.last)?body.last:''}
    return [entries.length?'Complete':'Empty',value]
  }
  if (typeof body.isRepo!=='boolean' || !Array.isArray(body.sources) ||
      !body.sources.every(text) || typeof body.branch!=='string') return ['Invalid']
  const trees=body.worktrees??[]
  if (!Array.isArray(trees) || !trees.every(text)) return ['Invalid']
  return [body.isRepo?'Complete':'Empty',{ok:true,isRepo:body.isRepo,branch:body.branch,
    path:text(body.path)?body.path:'',sources:Object.freeze([...body.sources]),
    worktrees:Object.freeze([...trees]),dirty:body.dirty===true}]
}

export function workspaceReads(decide,{current,clear=()=>{}}) {
  const slots=new Map(),owners=new WeakSet()
  let closed=false
  function capture() {
    const owner=closed?null:snapshot(current())
    if (owner) owners.add(owner)
    return owner
  }
  function assess(owner,stage,outcome='Missing',superseded=false) {
    const live=closed?null:snapshot(current())
    const address=!live?'Closed':superseded || !owners.has(owner) || !same(owner,live,identity)?'Replaced':'Current'
    const access=live?.access==='Allowed' && address==='Current'?owner.access:live?.access??'Unknown'
    const changed=address==='Current' && !same(owner,live,version)
    return decide({stage,address,access,version:changed?'Changed':'Same',outcome}).name
  }
  function drop(slot) {
    if (!slots.delete(slot)) return false
    clear(slot)
    return true
  }
  function peek(slot) {
    const record=slots.get(slot)
    if (!record) return null
    const action=assess(record.owner,'Reuse',record.outcome)
    if (action==='Fetch' && record.pending) return Object.freeze({action:'Loading'})
    if (visible.has(action)) return Object.freeze({action,value:record.value})
    drop(slot)
    return null
  }
  function sync() {
    for (const slot of [...slots.keys()]) peek(slot)
  }
  async function request(owner,slot,kind,path,get,{reuse=false}={}) {
    if (!text(slot) || !['Patch','Git','Folder'].includes(kind) ||
        typeof path!=='string' || typeof get!=='function') throw TypeError('Invalid workspace read')
    sync()
    const start=assess(owner,'Start')
    if (start!=='Fetch') return start
    const old=slots.get(slot)
    if (reuse && old?.kind===kind && old.path===path) {
      const result=peek(slot)
      if (result && result.action!=='Failure') return result.action
    }
    const record={owner,kind,path,pending:true,outcome:'Missing'}
    slots.set(slot,record)
    // Replace the old rendered value synchronously, before any new I/O.
    if (old) clear(slot)
    const check=outcome=>assess(owner,'Reply',outcome,slots.get(slot)!==record)
    if (slots.get(slot)!==record || assess(owner,'Start')!=='Fetch') {
      const action=check('Missing')
      if (slots.get(slot)===record) drop(slot)
      return action
    }
    let reply
    try { reply=await get(Object.freeze({owner,kind,path})) }
    catch { reply={ok:false} }
    let outcome='Invalid',value
    // Expired reads need no decoding. A getter may itself change the host.
    if (slots.get(slot)===record && assess(owner,'Start')==='Fetch') {
      try { [outcome,value]=decode(kind,reply) }
      catch { outcome='Invalid' }
    }
    const action=check(outcome)
    if (!visible.has(action)) {
      if (slots.get(slot)===record) drop(slot)
      return action
    }
    record.pending=false
    record.outcome=outcome
    record.value=value && Object.freeze(value)
    return action
  }
  return Object.freeze({capture,request,peek,drop,sync,
    allowed:owner=>assess(owner,'Start')==='Fetch',
    destroy(){ closed=true; sync() }})
}
