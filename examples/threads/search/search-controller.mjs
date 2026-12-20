// The table controls selection. Each page owns a session for its read and
// retries. The host checks the opening and read number before every signal.
export function searchPolicies({session,table},choice,page) {
  const choose=table(choice,'SearchChoice','Selection',{
    Kind:'Result More Dismiss',Permit:'Allowed Denied Unknown',Freshness:'Current Stale',
    Page:'Ready Loading End',Mode:'Whole Beside',Selection:'Ignore Close Load Thread Pane'
  })
  const pages=session(page,'SearchPage','Idle',{
    read:'',wait:'',partial:'',complete:'',fail:'',retry:'',cancel:''
  },'Idle Reading Waiting Indexing','Done Failed Cancelled')
  return Object.freeze({choose,pages})
}

export function searchController({choose,pages},{
  context,access,timers,url,fetchFn,delay,loading,publish,failed
}) {
  const scopes=new Map(), seen=new Map()
  let generation=0
  let addresses=new WeakMap()
  function retire(frame) {
    if (!frame) return
    scopes.delete(frame.scope)
    frame.run.transition('cancel')
    if (frame.timer!=null) timers.clear(frame.timer)
    frame.abort?.abort()
  }
  function reset() {
    generation++
    addresses=new WeakMap()
    seen.clear()
    for (const frame of [...scopes.values()]) retire(frame)
  }
  function active(frame,attempt) {
    return frame.generation===generation && scopes.get(frame.scope)===frame &&
      frame.attempt===attempt && frame.context===context()
  }
  function filter(frame,reply) {
    const {scope}=frame
    const unique=new Set(), items=[]
    for(const item of Array.isArray(reply?.items)?reply.items:[]) {
      if (!item || typeof item.id!=='string' || !item.id || unique.has(item.id)) continue
      const target=access(item,scope)
      if (target?.gate!=='Allowed' || !target.key) continue
      const row=structuredClone(item)
      if (row.excerpt) Object.freeze(row.excerpt)
      Object.freeze(row)
      addresses.set(row,{generation,context:frame.context,scope,key:target.key})
      items.push(row)
      unique.add(item.id)
    }
    const next=typeof reply?.next_cursor==='string'?reply.next_cursor:''
    return {...reply,items,next_cursor:seen.get(scope).has(next)?'':next}
  }
  async function read(frame,signal) {
    if (!active(frame,frame.attempt) || frame.run.transition(signal).status!=='applied') return
    const {scope,cursor}=frame
    const attempt=++frame.attempt
    const valid=()=>active(frame,attempt)
    frame.timer=null
    const controller=frame.abort=new AbortController()
    loading(scope)
    if (!valid()) return
    let event, data
    try {
      const response=await fetchFn(url(scope,cursor),{signal:controller.signal,cache:'no-store'})
      if (!valid()) return
      if (response.status===503) event='wait'
      else if (!response.ok) event='fail'
      else {
        const reply=await response.json()
        if (!valid()) return
        data=filter(frame,reply)
        event=Number(data.pending)>0?'partial':'complete'
      }
    } catch { event='fail' }
    if (!valid()) return
    frame.abort=null
    const result=frame.run.transition(event)
    if (result.status!=='applied') return
    const {state}=result.snapshot
    if (state==='Failed') failed(scope)
    if (state==='Done' || state==='Indexing') {
      frame.pending=Number(data.pending)||0
      const pending=Math.max(0,...[...scopes.values()].map(r=>r.pending))
      publish(scope,{...data,pending},cursor)
    }
    if ((state==='Waiting' || state==='Indexing') && valid()) {
      frame.timer=timers.set(()=>{ if (valid()) void read(frame,'retry') },delay)
    }
  }
  function start(scope,cursor='') {
    if (!cursor) seen.set(scope,new Set())
    const history=seen.get(scope)
    if (!history || history.has(cursor)) return false
    history.add(cursor)
    const previous=scopes.get(scope)
    retire(previous)
    const frame={scope,cursor,generation,context:context(),attempt:0,pending:0,run:pages.create()}
    scopes.set(scope,frame)
    void read(frame,'read')
    return true
  }
  function select({row,visible,beside=false,page}) {
    const kind=!row?'Dismiss':row.kind==='more'?'More':'Result'
    const scope=row?.scope
    const address=addresses.get(row?.item)
    const frame=scopes.get(scope)
    const current=visible && (kind==='Dismiss' || frame && active(frame,frame.attempt) &&
      (kind==='More' || address?.generation===generation && address.scope===scope &&
        address.context===context() && page?.items.includes(row.item)))
    const permit=()=>{
      if (kind!=='Result' || !current) return 'Allowed'
      const fresh=access(row.item,scope)
      return fresh?.key===address.key && fresh.gate==='Allowed'?'Allowed':
        fresh?.gate==='Denied'?'Denied':'Unknown'
    }
    const result=choose({kind,permit:permit(),freshness:current?'Current':'Stale',
      mode:beside?'Beside':'Whole',page:page?.loading?'Loading':page?.cursor?'Ready':'End'})
    const at=generation
    // Returning focus while closing can synchronously open another dialog
    // or change the target. Only the explicit close may advance the generation.
    const navigate=result.name==='Pane' || result.name==='Thread'
    return {action:result.name,afterClose:()=>navigate && generation===at+1 &&
      address.context===context() && permit()==='Allowed'}
  }
  return Object.freeze({start,reset,select})
}

// An excerpt identifies a location, not a history request. An opening object
// and a fresh key are both required even for two visits to the same location.
export function splitHistory({pages},{current,access}) {
  let active=null
  function cancel() {
    active?.session.transition('cancel')
    active=null
  }
  function address(panel) {
    const scope=access(panel.id)
    return scope?.gate==='Allowed' && scope.key &&
      JSON.stringify([scope.key,panel.id,panel.role,panel.turn])
  }
  function begin() {
    cancel()
    const panel=current()
    const key=panel && address(panel)
    if (!key) return null
    const op=active={panel,key,session:pages.create()}
    if (op.session.transition('read').status!=='applied') throw TypeError('Missing history entry')
    return function receive(result,commit) {
      if (op!==active || panel!==current() || key!==address(panel)) return false
      const {snapshot}=op.session.transition(result==='ready'?'complete':'fail')
      active=null
      if (snapshot.state!=='Done') return false
      commit(panel)
      return true
    }
  }
  return Object.freeze({begin,cancel})
}
