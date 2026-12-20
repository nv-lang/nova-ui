// All IO lives in the ports. A preview and a definitive response share
// the opening, while every read, including retries, has its own token.
export function historyLoader(policy,ports,{guarded=true}={}) {
  const {ui,initialModel,reduce,parseRouteState,render,drain,flash,t,delivery,
    transport,fetch,AbortSignal,ctx,makeEvent}=ports
  let model=ports.model,serial=0,connected=true
  // The native wire carries trace only. Suppress a second read on this
  // socket even if the first UI was closed. Release on reply or disconnect.
  const flights=new Map()
  let connection={}
  const openings=new Map(),requestedHistory=new Set(),requestedPreview=new Set()
  const attemptedPreview=new Set(),warmedHistory=new Set(),waitingRoute=new Set(),previewVersion=new Map()
  const access=id=>guarded?ports.access(id):{key:id,allowed:true}
  const current=id=>model.sessions[id]
  const mark=(slot,name,input)=>slot.run.transition(name,input).status==='applied'
  const phase=slot=>slot.run.snapshot().state
  const open=(trace,subject)=>{
    const run=policy.openings.create()
    const key=JSON.stringify([subject.key,++serial])
    const slot={trace,key,scope:subject.key,run,pending:null,preview:[],baseline:null}
    mark(slot,'begin',key)
    openings.set(trace,slot)
    return slot
  }
  function classification(slot) {
    if (!slot || openings.get(slot.trace)!==slot) return 'Stale'
    if (!guarded) return 'Current'
    const subject=access(slot.trace)
    if (subject?.allowed===false && subject.key===slot.scope) return 'Denied'
    if (subject?.allowed!==true || !current(slot.trace)) return 'Stale'
    return subject.key===slot.scope?'Current':'Stale'
  }
  function clearFlags(trace) {
    for (const entries of [warmedHistory,ui.historyPreview,requestedHistory,requestedPreview,attemptedPreview,previewVersion])
      entries.delete(trace)
  }
  function cancel(trace,withdraw=false) {
    const slot=openings.get(trace)
    if (slot) {
      mark(slot,withdraw?'revoke':'cancel')
      slot.pending=null
      openings.delete(trace)
    }
    clearFlags(trace)
    if (withdraw) {
      ui.historyPending.delete(trace)
      waitingRoute.delete(trace)
      ui.restoreQueued.delete(trace)
      ports.discard?.(trace)
    }
  }
  function valid(slot) {
    const scope=classification(slot)
    if (slot && scope!=='Current' && openings.get(slot.trace)===slot)
      cancel(slot.trace,scope==='Denied')
    return scope==='Current'
  }
  function action(slot,kind,validity='Valid',base='Same') {
    return policy.response({scope:classification(slot),kind,dataStatus:validity,base,cursor:'Last'}).name
  }
  const command=(kind,trace,input={})=>makeEvent(kind,trace,0,input,ctx)

  // Replay to a private object, skipping duplicate events and foreign traces.
  // A failed replay never publishes half a session.
  function replay(trace,entries) {
    let history={...initialModel(),catalog:model.catalog}
    const seen=Object.create(null)
    for (const event of entries) {
      if (event.trace!==trace || seen[event.id]) continue
      history=reduce({...history,seen:{}},event)
      Object.assign(seen,history.seen)
    }
    const session=history.sessions[trace]
    if (!session) return false
    const previous=current(trace)
    const next={...session}
    for (const name of ['indexTaskNumber','indexTaskTitle','indexTaskState','taskDetails'])
      next[name]=previous?.[name]||session[name]
    if (guarded && previous?.incarnation) next.incarnation=previous.incarnation
    model={...model,seen:{...model.seen,...seen},sessions:{...model.sessions,[trace]:next}}
    return true
  }
  const events=entries=>Array.isArray(entries) && entries.every(e=>e && typeof e.id==='string' &&
    e.id && typeof e.trace==='string' && typeof e.kind==='string')
  function stage(slot,preview) {
    const {trace}=slot
    if (!valid(slot) || !current(trace) || !ui.historyPending.has(trace) || !['Previewing','Warming'].includes(phase(slot))) return
    const data=Array.isArray(preview)?preview:preview?.entries
    const entries=guarded?structuredClone(data):data
    if (action(slot,'Preview',events(entries)?'Valid':'Invalid')!=='Stage') return
    const old=current(trace)
    const route=old.routeStep>=0?old.routeState:preview?.route?parseRouteState(preview.route):null
    if (!replay(trace,entries)) return
    if (route) {
      const next={...current(trace),route:route.route,routeState:route,routeStep:old.routeStep}
      model={...model,sessions:{...model.sessions,[trace]:next}}
    }
    slot.preview=entries
    slot.baseline=current(trace).messages
    mark(slot,'preview')
    ui.historyPreview.add(trace)
    previewVersion.set(trace,{count:entries.length,last:entries.at(-1)?.id,delta:true})
    render()
  }
  function start(slot) {
    const {trace}=slot
    attemptedPreview.add(trace)
    requestedPreview.add(trace)
    const path='/api/session-history/'+encodeURIComponent(trace)
    let load
    try { load=fetch(path,{cache:'no-store',signal:AbortSignal.timeout(3500)}) }
    catch { load=null }
    Promise.resolve(load).then(r=>r?.ok?r.json():null).then(value=>stage(slot,value))
      .catch(error=>ports.onPreviewError?.(error)).finally(()=>{
        if (!valid(slot) || !requestedPreview.delete(trace)) return
        mark(slot,'bypass')
        if (ui.selected===trace || ui.sidePanel?.id===trace || ui.restoreQueued.has(trace)) request(trace)
        render()
      })
  }

  function request(trace) {
    if (!ui.historyPending.has(trace)) return
    const subject=access(trace)
    // An unavailable model or unresolved permission blocks this read. A
    // destructive purge needs an explicit denial for this very incarnation.
    if (guarded && (subject?.allowed!==true || !subject.key || !current(trace))) {
      const slot=openings.get(trace)
      const denied=subject?.allowed===false && !!subject.key && (!slot || slot.scope===subject.key)
      if (slot || denied) cancel(trace,denied)
      return
    }
    if (openings.get(trace)?.scope!==undefined && openings.get(trace).scope!==subject.key) cancel(trace)
    let slot=openings.get(trace)
    if (!slot) {
      slot=open(trace,subject)
      if (ui.historyPreview.has(trace)) {
        mark(slot,'bypass')
        if (guarded) ui.historyPreview.delete(trace)
      }
      else start(slot)
    }
    if (!connected || !valid(slot) || requestedHistory.has(trace)) return
    if (requestedPreview.has(trace)) {
      if (!warmedHistory.has(trace) && transport.send(command('session_warm',trace))) {
        warmedHistory.add(trace)
        mark(slot,'warm')
      }
      return
    }
    if (guarded && flights.has(trace)) return
    if (phase(slot)==='Interrupted') mark(slot,'resume')
    if (!mark(slot,'request')) return
    const token=Object.freeze({trace,opening:slot.key,attempt:++serial})
    slot.pending=token
    requestedHistory.add(trace)
    if (guarded) flights.set(trace,token)
    const event=command('session_history_get',trace,previewVersion.get(trace)||{})
    // Only an explicit refusal proves the request never left this socket.
    let sent=guarded
    try {
      const result=transport.send(event)
      sent=guarded?result!==false:!!result
    }
    finally {
      if (!sent && slot.pending===token) {
        slot.pending=null
        if (flights.get(trace)===token) flights.delete(trace)
        requestedHistory.delete(trace)
        mark(slot,'unavailable')
      }
    }
  }
  function receive(trace,entries,unchanged,from,token) {
    const slot=openings.get(trace)
    if (guarded) {
      const flight=flights.get(trace)
      if (!flight || token!==flight) return false
      flights.delete(trace)
      if (slot?.pending!==flight) {
        if (slot && valid(slot)) request(trace)
        return false
      }
    }
    if (!slot || !requestedHistory.has(trace) || !valid(slot)) return false
    requestedHistory.delete(trace)
    slot.pending=null
    const version=previewVersion.get(trace)
    const using=ui.historyPreview.has(trace)
    const linked=using && from>0 && from===version?.count
    const kind=linked || (guarded && from>0)?'Delta':unchanged && (guarded || using)?'Unchanged':'Full'
    // The server accepts a delta only against the supplied count/last.
    // Replacing the displayed prefix before the answer requires a full read.
    const prefix=using && version && (!guarded ||
      (slot.baseline===current(trace).messages && version.last===slot.preview.at(-1)?.id &&
       version.count===slot.preview.length))
    const base=!guarded && using?'Same':prefix?(!from || linked?'Same':'Different'):'Missing'
    const offsetOK=!guarded || from===undefined || (Number.isSafeInteger(from) && from>=0)
    const validData=offsetOK && (kind==='Unchanged' || events(entries))
    const choice=action(slot,kind,validData?'Valid':'Invalid',base)
    if (choice==='Forget') { cancel(trace,true);return false }
    if (choice==='Drop') return false
    if (choice==='Refresh') {
      mark(slot,'reload')
      slot.preview=[]
      slot.baseline=null
      ui.historyPreview.delete(trace)
      previewVersion.delete(trace)
      return false
    }
    if (choice==='Reject' || choice==='Replay' && !replay(trace,entries)) {
      mark(slot,'unavailable')
      flash(t('loading.history_error'))
      return false
    }
    if (choice==='Append') {
      let next=model
      for (const event of entries) if (event.trace===trace) next=reduce(next,event)
      model=next
    }
    if (!mark(slot,'publish')) throw Error('Unexpected history publication')
    if (ui.restoreQueued.has(trace)) waitingRoute.add(trace)
    ui.historyPending.delete(trace)
    clearFlags(trace)
    openings.delete(trace)
    if (guarded) {
      const evidence=choice==='Replay'?entries:choice==='Append'?[...slot.preview,...entries]:slot.preview
      ports.observe?.(trace,evidence,model,slot.scope)
    }
    delivery.reconcile(model)
    drain()
    render()
    return true
  }
  function ready(value) {
    connected=value
    if (connected) return
    connection={}
    flights.clear()
    for (const [trace,slot] of openings) {
      if (!guarded && !requestedHistory.has(trace)) {
        warmedHistory.delete(trace)
        continue
      }
      mark(slot,'offline')
      slot.pending=null
      requestedHistory.delete(trace)
      requestedPreview.delete(trace)
      warmedHistory.delete(trace)
    }
  }
  function socket() {
    const epoch=connection
    return (trace,entries,unchanged,from)=>connected && epoch===connection &&
      receive(trace,entries,unchanged,from,flights.get(trace))
  }
  return Object.freeze({request,receive,socket,read:()=>model,replace:value=>{model=value},ready,cancel,
    requestedHistory,requestedPreview,attemptedPreview,warmedHistory,waitingRoute,previewVersion,
    ticket:trace=>openings.get(trace)?.pending,phase:trace=>openings.has(trace)?phase(openings.get(trace)):null})
}
