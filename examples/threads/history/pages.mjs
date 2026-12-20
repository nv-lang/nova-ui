const id=s=>typeof s==='string' && s.length>0
const revision=n=>Number.isSafeInteger(n) && n>=0
const failed=()=>{throw TypeError('Invalid history record')}
const collection='history-pages/1'

function restore(merge,scope,base,point,initial,cursor) {
  if (point==null) {
    if (cursor!==null && !id(cursor)) failed()
    return {profile:collection,scope,base,version:0,visited:[],cursor,...merge(null,initial)}
  }
  if (point.profile!==collection || point.scope!==scope || point.base!==base || !revision(point.version) ||
      !Array.isArray(point.visited) || !point.visited.every(id) ||
      new Set(point.visited).size!==point.visited.length || point.version!==point.visited.length ||
      (point.cursor!==null && (!id(point.cursor) || point.visited.includes(point.cursor)))) failed()
  return {profile:collection,scope,base,version:point.version,visited:[...point.visited],
    cursor:point.cursor,...merge(point,[])}
}

const same=(a,b)=>a && b && ['scope','opening','instance','base','cursor','attempt','version'].every(k=>a[k]===b[k])

// One opening is shared by all its pages. A retry follows the same page
// machine and gets a fresh transport ticket. Save must atomically check the
// opening, scope and version and persist all rows, aliases and the cursor.
export function earlierPages({response,pages,mergeRowPage},{scope,opening,base,point,initial=[],cursor=null,current,save,apply,discard}) {
  if (![scope,opening,base].every(id) || typeof current!=='function' || typeof save!=='function')
    throw TypeError('Missing history page context')
  let state=restore(mergeRowPage,scope,base,point,initial,cursor)
  const instance=crypto.randomUUID()
  let active=null,serial=0,closed=false,saving=false
  const owner=Object.freeze({scope,opening,instance,base})
  function close(revoke=false) {
    if (closed) return
    closed=true
    active?.run.transition('cancel')
    active=null
    state=null
    if (revoke) discard?.(owner)
  }
  function live() {
    if (closed) return 'Stale'
    const now=current()
    if (now?.scope!==scope || now.opening!==opening || now.base!==base) {
      close()
      return 'Stale'
    }
    if (now.allowed!==true) {
      const revoked=now.allowed===false
      close(revoked)
      return revoked?'Denied':'Stale'
    }
    return 'Current'
  }
  function request() {
    if (live()!=='Current' || !state.cursor || saving || active?.ticket) return null
    const run=active?.run??pages.create()
    if (run.transition(active?'retry':'read').status!=='applied') return null
    const ticket=Object.freeze({...owner,cursor:state.cursor,attempt:++serial,version:state.version})
    active={run,ticket}
    return ticket
  }
  function retry(ticket) {
    if (live()!=='Current' || saving || !same(active?.ticket,ticket)) return false
    if (active.run.transition('wait').status!=='applied') return false
    active.ticket=null
    return true
  }
  function choose(status,valid,baseline,advance) {
    return response({scope:status,kind:'Earlier',dataStatus:valid?'Valid':'Invalid',
      base:baseline,cursor:advance}).name
  }
  async function receive(ticket,page) {
    const status=live()
    if (status!=='Current' || saving || !same(active?.ticket,ticket))
      return choose(status==='Denied'?status:'Stale',false,'Missing','Last')
    const match=page?.base===base?'Same':!page?.base?'Missing':'Different'
    let result=null
    const next=page?.next
    if ((next===null || id(next)) && (page.scope==null || page.scope===scope)) {
      try { result=mergeRowPage(state,page.rows) }
      catch (e) { if (!(e instanceof TypeError) && e.name!=='DataCloneError') throw e }
    }
    const cursor=next===null?'Last':next===state.cursor || state.visited.includes(next)?'Repeated':'Advance'
    const action=choose(status,!!result,match,cursor)
    if (action==='Refresh' || action==='Reject') {
      active.run.transition('fail')
      active=null
      if (action==='Refresh') close()
      return action
    }
    if (action!=='Merge' && action!=='Finish') throw Error('Unexpected page decision')
    const after={profile:collection,scope,base,version:state.version+1,visited:[...state.visited,state.cursor],
      cursor:action==='Merge'?next:null,...result}
    const slot=active
    saving=true
    let saved=false
    try { saved=(await save(structuredClone(after),slot.ticket))===true }
    finally {
      saving=false
      if (!saved && active===slot) retry(slot.ticket)
    }
    if (live()!=='Current' || active!==slot) return 'Drop'
    if (!saved) return 'Retry'
    state=after
    slot.run.transition('complete')
    active=null
    apply?.(rows(),owner)
    return action
  }
  function rows() {
    return live()==='Current'?structuredClone(state.rows.filter(r=>!r.deleted)):[]
  }
  function checkpoint() { return live()==='Current'?structuredClone(state):null }
  return Object.freeze({request,receive,retry,close,rows,checkpoint,
    phase:()=>live()==='Current' && active?active.run.snapshot().state:null})
}
