import {sameSource,sourceRegistry} from './source-registry.mjs'

// When guarded is false, mirror the original client's observable behavior
// for the differential test. The standalone host always uses guarded mode.
export function openSwitch(ports,policy,{guarded=true,registry=sourceRegistry(policy.attempts)}={}) {
  const {native,ui,ctx,read,replace,draw,transport,postImage,timers,queue,delivery,flash,
    addDelivery,sendAfterRestore,sendMessage,capture}=ports
  const {normalizeRoute,makeEvent,nextStep,isBusy,t,daemonTurnProblem,isHubCommand,
    uploadImages,messageInput,safeError,beginSwitch,undoSwitch}=native
  const choices=new Map(),pending=new Map(),approvals=new Map()
  const current=trace=>read().sessions[trace]
  const status=ui.handoffStatus
  const probe=ui.modelProbes
  const event=(kind,trace,input)=>makeEvent(kind,trace,nextStep(read(),trace),input,ctx)
  const send=(command,address)=>{
    const ok=transport.send(command,address)
    if (!ok) flash(t('conn.send_failed'))
    return ok
  }
  const requireTransfer=(s,source)=>policy.contextFor(normalizeRoute,s,source)==='Required'
  const allowed=(trace,source)=>!guarded || capture(trace,source).permit==='Allowed'
  const fresh=choice=>!!choice && (!guarded || registry.current(choice.ticket,capture,choice.source))

  function startProbe(trace,session,source) {
    const key=normalizeRoute(session.route)!=='planning' && source.family && source.model
      ? JSON.stringify([source.family,source.model]):''
    if (!key) {probe.delete(trace);return}
    if (probe.get(trace)?.key===key) return
    const item={key,source,request:'',status:'checking'}
    probe.set(trace,item)
    const request=ctx.newId()
    const input={family:source.family,model:source.model,request}
    if (!transport.send(makeEvent('model_probe',trace,0,input,ctx))) return
    item.request=request
    timers.set(()=>{
      if (probe.get(trace)!==item || item.request!==request || item.status!=='checking') return
      item.status='unavailable'
      draw()
    },35000)
  }

  function action(trace,source,intent) {
    const session=current(trace)
    const permit=guarded?capture(trace,source).permit:'Allowed'
    const prior=pending.get(trace)?.unknown?'Unknown':
      status.get(trace)?.phase==='preparing' || (guarded && pending.has(trace))?'Preparing':'Idle'
    return policy.decide(native,session,source,{intent,prior,permit,
      busy:!!(session?.workspaceState || isBusy(session?.state) || session?.pendingQuestion || ui.historyPending.has(trace)),
      interrupt:ui.interruptPending.has(trace)})
  }

  function chosen(trace,source) {
    const revision=registry.select(trace)
    const ticket=guarded?registry.open(capture,trace,source,revision):null
    const choice={source:structuredClone(source),ticket,revision}
    choices.set(trace,choice)
    return choice
  }
  function undo(trace) {
    replace(undoSwitch(read(),trace))
    draw()
  }
  function direct(trace,choice,agent) {
    if (!fresh(choice)) return false
    const command=agent ? event('session_agent',trace,{agent}):event('session_source',trace,choice.source)
    const address=guarded?registry.start(choice.ticket,command.id,true):null
    if (guarded && !address) return false
    const entry={choice,address,direct:true,agent}
    if (guarded) pending.set(trace,entry)
    let ok
    try { ok=send(command,address) }
    catch (error) {
      if (!guarded) throw error
      entry.unknown=true
      registry.settle(address,'doubt')
      status.set(trace,{phase:'error',source:choice.source,message:t('handoff.unconfirmed'),retryable:false})
      draw()
      return true
    }
    if (guarded && pending.get(trace)!==entry) return true
    if (!ok) {
      if (guarded) {
        registry.settle(address,'absent')
        pending.delete(trace)
      }
      return false
    }
    if (!agent) status.set(trace,{phase:'applying',source:choice.source})
    draw()
    return true
  }

  function route(trace,source,intent) {
    const s=current(trace)
    if (!s || s.draft) return false
    const result=action(trace,source,intent)
    if (['Stop','Wait','Hold'].includes(result)) return false
    let choice=choices.get(trace)
    if (intent==='Choose') choice=chosen(trace,source)
    if (!fresh(choice)) return false
    if (result==='Remember') {
      const prior=status.get(trace)
      if (prior) prior.nextSource=choice.source
      else status.set(trace,{phase:'deferred',source:choice.source})
    } else {
      if (intent==='Choose') startProbe(trace,s,choice.source)
      if (!fresh(choice)) return false
      if (result==='Defer') status.set(trace,{phase:'deferred',source:choice.source})
      else if (result==='Select') status.set(trace,{phase:'selected',source:choice.source,previous:s.agent})
      else return direct(trace,choice)
    }
    draw()
    return true
  }
  function drain() {
    for (const [trace,choice] of status)
      if (choice.phase==='deferred') route(trace,choice.source,'Resume')
  }
  function onSwitchAgent(trace,agent) {
    const source={family:agent}
    if (!current(trace) || !allowed(trace,source) || (guarded && pending.has(trace))) return
    const choice=chosen(trace,source)
    replace(beginSwitch(read(),trace,agent))
    draw()
    if (!direct(trace,choice,agent)) undo(trace)
  }
  function onApproval(trace,family,value) {
    if (!current(trace) || !allowed(trace,{family})) return
    if (status.get(trace)?.phase==='preparing' || (guarded && pending.get(trace)?.unknown)) {
      const map=approvals.get(trace)??new Map()
      map.set(family,value)
      approvals.set(trace,map)
      flash(t('handoff.approval_queued'),'info')
      return
    }
    send(event('session_setting',trace,{family,setting:'mode',value}))
  }
  const uploading=new Map()
  function onCancel(trace) {
    queue.pause(trace)
    draw()
    const thread=current(trace)
    const open=thread?.messages.findLast(m=>m.role==='agent' && m.status==='streaming')
    if (guarded) {
      uploading.delete(trace)
      const entry=pending.get(trace)
      if (entry) entry.cancelled=true
    }
    if (thread && allowed(trace,{family:thread.agent}))
      send(event('cancel',trace,open?{turn:open.turn}:{}))
  }
  function finish(trace,entry,accepted,message='',retryable=false) {
    if (pending.get(trace)!==entry) return
    timers.clear(entry.timer)
    const nextSource=status.get(trace)?.nextSource
    const {choice,address}=entry
    const live=!guarded || registry.owns(address,capture,choice.source)
    pending.delete(trace)
    if (live && message)
      status.set(trace,{source:choice.source,previous:entry.previous,phase:'error',message,retryable})
    else status.delete(trace)
    const queued=approvals.get(trace)
    approvals.delete(trace)
    if (queued && live && !entry.cancelled) for (const [family,value] of queued) {
      if (guarded && (!registry.owns(address,capture,choice.source) || !allowed(trace,{family}))) break
      send(event('session_setting',trace,{family,setting:'mode',value}))
    }
    if (nextSource && live) {
      const later=choices.get(trace)
      if (later && sameSource(later.source,nextSource))
        status.set(trace,{phase:'deferred',source:nextSource})
    }
    if (entry.unknown) ports.resolved?.(trace,entry.address,accepted && live)
    else entry.resolve?.(accepted && live)
    draw()
  }
  function doubt(trace,entry) {
    if (pending.get(trace)!==entry || entry.unknown) return
    if (entry.client) delivery.unknown(entry.client)
    if (!guarded) { finish(trace,entry,false,t('handoff.unconfirmed'));return }
    registry.settle(entry.address,'doubt')
    entry.unknown=true
    timers.clear(entry.timer)
    const nextSource=status.get(trace)?.nextSource
    status.set(trace,{phase:'error',source:entry.choice.source,nextSource,retryable:false,
      message:t('handoff.unconfirmed')})
    entry.resolve?.(null)
    draw()
  }

  async function prepare(trace,choice,text,images,asText) {
    if (guarded && (registry.inFlight(trace) || pending.has(trace) || uploading.has(trace))) return false
    const opening={}
    uploading.set(trace,opening)
    const live=()=>!guarded || (uploading.get(trace)===opening && fresh(choice) &&
      action(trace,choice.source,'Resume')==='Select')
    const post=(id,item)=>{
      if (!live()) throw Error('Selection no longer current')
      return postImage(id,item)
    }
    try {
      if (!live()) return false
      const up=images.length ? await uploadImages(trace,images,post) : {ok:true,images:[]}
      if (!live() || (guarded && registry.inFlight(trace))) return false
      if (!up.ok) {
        flash(t('images.upload_failed',{name:up.name,reason:safeError(up.error)}))
        return false
      }
      const input={...messageInput(ctx.newId(),text,up.images),handoff:choice.source,...asText?{as_text:true}:{}}
      const command=event('user_message',trace,input)
      if (!addDelivery(command)) {flash(t('delivery.storage'));return false}
      if (!live() || (guarded && registry.inFlight(trace))) { delivery.failed(command.id,'stale');return false }
      const address=guarded?registry.start(choice.ticket,command.id,false):null
      if (guarded && !address) {delivery.failed(command.id,'stale');return false}
      return new Promise(resolve=>{
        const previous=current(trace).agent
        const entry={choice,address,client:command.id,previous,resolve}
        pending.set(trace,entry)
        entry.timer=timers.set(()=>doubt(trace,entry),370000)
        status.set(trace,{phase:'preparing',clientId:command.id,previous,source:choice.source})
        if (!liveBeforeSend(trace,entry)) {
          registry.settle(address,'absent')
          delivery.failed(command.id,'stale')
          finish(trace,entry,false,t('handoff.failed'))
          return
        }
        try {
          if (transport.send(command,address)) { draw();return }
        } catch {
          doubt(trace,entry)
          return
        }
        if (pending.get(trace)!==entry) return
        if (guarded && !registry.settle(address,'absent')) { doubt(trace,entry);return }
        delivery.failed(command.id,'offline')
        finish(trace,entry,false,t('handoff.unconfirmed'))
      })
    } finally { if (uploading.get(trace)===opening) uploading.delete(trace) }
  }
  function liveBeforeSend(trace,entry) {
    return !guarded || (pending.get(trace)===entry && fresh(entry.choice) && !entry.cancelled)
  }
  function ownerSend(trace,text,images,urgent,asText,origin) {
    const s=current(trace)
    if (!s || s.draft || (guarded && !allowed(trace,{family:s.agent}))) return false
    if (!asText && isHubCommand(text)) return sendMessage(trace,text)
    const problem=daemonTurnProblem(ui.availableDaemons.find(d=>d.id===s.daemonId),s.route)
    if (problem) { flash(problem);return false }
    if (guarded && (registry.inFlight(trace)||pending.has(trace)||uploading.has(trace))) return false
    if (ui.historyPending.has(trace)) return sendAfterRestore(trace,text,images,asText)
    if (ui.restoreQueued.has(trace)) return false
    const waiting=status.get(trace)
    if (waiting?.phase==='deferred' && !route(trace,waiting.source,'Resume')) return false
    const handoff=status.get(trace)
    if (handoff?.phase==='preparing' || (guarded && pending.has(trace))) return false
    if (handoff?.phase==='selected') {
      if (s.agent!==handoff.previous || isBusy(s.state) || s.pendingQuestion) return false
      const choice=choices.get(trace)
      return choice && sameSource(choice.source,handoff.source) ? prepare(trace,choice,text,images,asText):false
    }
    if (handoff?.phase==='error') {
      if (!handoff.retryable) return false
      if (requireTransfer(s,handoff.source)) return prepare(trace,choices.get(trace),text,images,asText)
      status.delete(trace)
    }
    if (requireTransfer(s,s.source)) {
      if (s.pendingQuestion || isBusy(s.state)) return false
      return prepare(trace,chosen(trace,s.source),text,images,asText)
    }
    return sendMessage(trace,text,images,null,urgent,asText,origin)
  }
  function onSend(trace,text,images=[],urgent=false,asText=false,origin='') {
    const sent=ownerSend(trace,text,images,urgent,asText,origin)
    const resume=ok=>{
      if (ok && (asText || !isHubCommand(text))) queue.resume(trace)
      return ok
    }
    return typeof sent?.then==='function'?sent.then(resume):resume(sent)
  }
  function notice(e,address) {
    const {kind,input,trace}=e
    const active=status.get(trace)
    const entry=pending.get(trace)
    if (kind==='handoff_progress') {
      if (active?.phase==='preparing' && input.phase==='compacting' &&
          (!guarded || (address?.client===entry?.client && address?.attempt===entry?.address?.attempt &&
           registry.owns(entry.address,capture,entry.choice.source)))) {
        active.compacting=true
        draw()
      }
      return
    }
    if (!guarded) {
      const matched=kind==='session_source' && sameSource(active?.source,input)
      const complete=matched && current(trace)?.agent===active.source.family
      if (active?.phase==='applying' && (matched || (kind==='error' && !input.turn))) status.delete(trace)
      if (['selected','deferred'].includes(active?.phase) && complete) status.delete(trace)
      if (entry && complete) finish(trace,entry,true)
      else if (entry && kind==='error' && (input.client_id===entry.client || (!input.turn && !input.client_id)))
        finish(trace,entry,false,t(input.code==='preparation_profile_missing'?'handoff.no_preparation':'handoff.failed'),true)
      else drain()
      draw()
      return
    }
    if (!entry || !address || address.trace!==trace || !input ||
        address.attempt!==entry.address.attempt || address.client!==entry.address.client ||
        (Object.hasOwn(input,'client_id') && input.client_id!==entry.address.client)) return false
    let signal
    if (kind==='session_source' && !entry.agent && sameSource(entry.choice.source,input))
      signal='switched'
    else if (kind==='agent_switched' && entry.agent && input.to===entry.agent)
      signal='switched'
    else if (kind==='message_delivery' && !entry.direct && input.client_id===entry.client &&
             typeof input.accepted==='boolean') signal=input.accepted?'received':'messageDenied'
    else if (kind==='error' && input.client_id===entry.address.client && input.operation==='source')
      signal='sourceDenied'
    else if (kind==='absent' && input.client_id===entry.address.client) signal='absent'
    else return false
    const proof=registry.settle(address,signal)
    if (!proof) return false
    const live=registry.owns(address,capture,entry.choice.source)
    const relevant=live && !entry.cancelled && registry.version(trace)===address.revision
    if (signal==='switched' && relevant) ports.project?.(e)
    if (proof.answer!==null) {
      const accepted=['Complete','DeliveredOnly'].includes(proof.answer)
      const failed=!['Complete','Selected'].includes(proof.answer)
      if (failed && relevant && entry.agent) undo(trace)
      finish(trace,entry,accepted,failed?t('handoff.failed'):'',proof.answer==='Rejected')
    }
    return true
  }
  function discard(trace) {
    const item=pending.get(trace)
    if (item) {
      timers.clear(item.timer)
      item.resolve?.(false)
      pending.delete(trace)
    }
    for (const map of [probe,status,approvals,choices,uploading]) map.delete(trace)
    registry.discard(trace)
  }
  return {handlers:{onSource:(trace,source)=>route(trace,source,'Choose'),onSwitchAgent,onApproval,onCancel,onSend},
    notice,drain,discard,status:registry.status,approvals:id=>[...(approvals.get(id)||[])],
    timeout:trace=>{const entry=pending.get(trace);if (entry) doubt(trace,entry)}}
}
