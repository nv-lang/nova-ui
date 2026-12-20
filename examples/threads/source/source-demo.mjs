// Synthetic selection host for the standalone export. All effects stay on
// this page. Neither a probe nor an image leaves the local demo.
import {reduce} from './native/state.js'
import {native} from './source-native.mjs'
import {available} from './new-chat.mjs'
import {openSwitch,sourcePolicy} from './assets/canopus-preview.mjs'

export function openSourceDemo({generation,catalog,source,ui,draw,now,submit,queue}) {
  let sequence=0
  const read=()=>source().model
  const replace=model=>{source().model=model}
  const nextId=()=>'demo-switch-'+(++sequence)
  const ctx={newId:nextId,now}
  const uploads=new Map()
  const sessions=()=>read().sessions
  const noop=()=>{}
  Object.assign(ui,{handoffStatus:new Map(),modelProbes:new Map(),historyPending:new Set(),
    restoreQueued:new Set(),interruptPending:new Set(),availableDaemons:catalog.daemons,daemonsLoaded:true})

  function capture(trace,choice) {
    const s=sessions()[trace]
    const project=s?.projectId||''
    const id=s?.daemonId||'local'
    const d=catalog.daemons.find(entry=>entry.id===id)
    const actor=choice?.family||s?.agent
    const subject={agent:actor,source:choice?.model||choice?.pool ? choice : null}
    const valid=s && !s.draft && !s.archived && !catalog.denied?.has(trace) &&
      (!project || source().projects.some(p=>p.id===project)) &&
      d?.status==='online' && d.registration && available(catalog,subject)
    return {permit:catalog.registry!=='Known'?'Unavailable':valid?'Allowed':'Denied',
      generation,trace,project,incarnation:s?.incarnation||'initial',registration:d?.registration,
      from:s?.agent,to:choice?.pool||actor,catalog:catalog.version,permission:0}
  }
  function apply(kind,trace,input) {
    const event=native.makeEvent(kind,trace,native.nextStep(read(),trace),input,ctx)
    replace(reduce(read(),event))
  }
  function project({kind,trace,input}) {
    if (kind==='session_source' && input.family && sessions()[trace]?.agent!==input.family)
      apply('agent_switched',trace,{to:input.family})
    apply(kind,trace,input)
    draw()
  }
  function direct(trace,text,images=[],reserved,urgent=false,asText=false,origin) {
    const s=sessions()[trace]
    if (!s || capture(trace,{family:s.agent}).permit!=='Allowed') return false
    return submit({generation,trace,incarnation:s.incarnation??'initial',text,images,urgent,asText,origin})
  }
  const transport={send(command,address) {
    const {kind,input,trace,id}=command
    if (kind==='model_probe') {
      queueMicrotask(()=>{
        const check=ui.modelProbes.get(trace)
        if (check?.request===input.request) {check.status='ready';draw()}
      })
      return true
    }
    if (!address) return kind==='cancel'||kind==='session_setting'
    if (kind==='session_source' || kind==='session_agent') {
      const event=kind==='session_source'?command:{kind:'agent_switched',trace,input:{to:input.agent}}
      queueMicrotask(()=>driver.notice(event,address))
      return true
    }
    if (kind!=='user_message' || id!==address.client) return false
    const {images=[],origin}=uploads.get(trace)??{}
    queueMicrotask(async()=>{
      const selected=input.handoff
      if (!driver.notice({kind:'session_source',trace,input:selected},address)) return
      if (capture(trace,selected).permit!=='Allowed' || driver.status(trace)?.address.attempt!==address.attempt)
        return
      let accepted
      try {
        accepted=await submit({generation,trace,incarnation:address.incarnation,text:input.text,images,origin,
          asText:!!input.as_text,urgent:false,record:{id,clientTurn:input.turn}})
      } catch { accepted=null }
      if (typeof accepted==='boolean')
        driver.notice({kind:'message_delivery',trace,input:{client_id:id,accepted}},address)
      else driver.timeout(trace)
    })
    return true
  }}
  const driver=openSwitch({
    native,read,replace,draw,project,ui,ctx,transport,capture,
    addDelivery:()=>true,delivery:{unknown:noop,failed:noop},queue:queue??{resume:noop,pause:noop},
    timers:{set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)},
    flash:text=>{ui.flash=text;draw()},sendAfterRestore:()=>false,sendMessage:direct,
    async postImage(trace) {return {n:++uploads.get(trace).count}}
  },sourcePolicy)
  const {onSend,...handlers}=driver.handlers
  async function send(trace,text,images=[],urgent,asText,origin) {
    if (uploads.has(trace)) return false
    const open={images:images.slice(),count:0,origin}
    uploads.set(trace,open)
    try { return await onSend(trace,text,images,urgent,asText,origin) }
    finally { if (uploads.get(trace)===open) uploads.delete(trace) }
  }
  return {handlers,send,discard(trace){uploads.delete(trace);driver.discard(trace)}}
}
