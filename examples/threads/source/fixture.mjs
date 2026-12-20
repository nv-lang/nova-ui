// Deterministic ports for browser and Node comparisons. Never imported by
// the exported application. No transport or clock can reach outside this host.
export const B={family:'nova',model:'two',effort:'low'}
export const C={family:'codex',model:'one',effort:'high'}
export const Pool={pool:'Demo',level:'light'}
export const A={family:'codex',model:'one',effort:'low'}

export function makeFixture(native,initial,{draw=()=>{},onChange=()=>{}}={}) {
  let model=initial
  const read=()=>model
  const replace=next=>{model=next;onChange(next)}
  let seq=0
  const calls=[],commands=[],records=[],events=[],gates=[]
  const items=new Map()
  const control={allow:true,permit:'Allowed',rights:1,generation:'g',registration:'reg-1',
    catalog:'v1',pause:false,refuse:false,offline:false,fail:false}
  const ui={handoffStatus:new Map(),modelProbes:new Map(),historyPending:new Set(),
    restoreQueued:new Set(),interruptPending:new Set(),availableDaemons:[],selected:'A',pane:'chat',
    theme:'system',projects:[],pins:{},daemonsLoaded:true}
  const ctx={now:()=>1788854400000,newId:()=>'id-'+(++seq)}
  const clocks=new Map()
  const timers={set(fn,ms){const id={ms};clocks.set(id,fn);return id},clear:id=>clocks.delete(id)}
  function fire(ms) {
    for (const [id,fn] of clocks) if (id.ms===ms) { clocks.delete(id);fn();return true }
    return false
  }
  function patch(change,trace='A') {
    replace({...model,sessions:{...model.sessions,[trace]:{...model.sessions[trace],...change}}})
  }
  function capture(trace,source) {
    const s=read().sessions[trace]
    const permit=(!s || s.archived || !control.allow || (control.removed && source?.model===control.removed))?'Denied':control.permit
    return {permit,generation:control.generation,trace,project:s?.projectId||'',incarnation:s?.incarnation||'1',
      from:s?.runtime||'old',to:source?.pool||source?.family||'unknown',
      registration:control.registration,catalog:control.catalog,permission:control.rights}
  }
  const addDelivery=command=>{
    calls.push(['store',structuredClone(command)])
    records.push(command)
    if (control.refuse) return false
    items.set(command.id,{...command,state:'sending'})
    control.afterStore?.()
    return true
  }
  const transport={
    isConnected:()=>true,
    send(command,address) {
      calls.push(['wire',structuredClone(command)])
      commands.push({command:structuredClone(command),address})
      if (control.fail && command.kind!=='model_probe') throw Error('unconfirmed')
      return !control.offline
    }
  }
  const delivery={
    items:trace=>[...items.values()].filter(item=>item.trace===trace),
    unknown:id=>calls.push(['unknown',id]),
    failed:(id,reason)=>calls.push(['failed',id,reason])
  }
  const queue={resume:id=>calls.push(['resume',id]),pause:id=>calls.push(['pause',id])}
  let imageIndex=0
  const postImage=async(trace,file)=>{
    calls.push(['post',trace,file.name])
    const n=++imageIndex
    if (control.pause) await new Promise(resolve=>gates.push(resolve))
    return {n}
  }
  function sendMessage(trace,text,images=[],record,urgent,asText) {
    if (images.length) throw Error('Direct attachments are covered by delivery tests')
    const input=native.messageInput(ctx.newId(),text,[])
    if (urgent) input.urgent=true
    if (asText) input.as_text=true
    const event=native.makeEvent('user_message',trace,native.nextStep(model,trace),input,ctx)
    if (!addDelivery(event)) return false
    const outgoing=native.makeEvent('user_message',trace,native.nextStep(model,trace),input,ctx)
    outgoing.id=event.id
    transport.send(outgoing)
    draw()
    return true
  }
  function project(e) {
    events.push(e)
    if (e.kind==='session_source')
      patch({source:e.input,agent:e.input.family||model.sessions[e.trace].agent},e.trace)
    if (e.kind==='agent_switched') patch({agent:e.input.to,switchingTo:''},e.trace)
  }
  const ports={native,ui,ctx,read,replace,draw,transport,postImage,timers,queue,delivery,addDelivery,sendMessage,
    flash:(...args)=>calls.push(['flash',...args]),sendAfterRestore:()=>false,capture,project,
    resolved:(id,address,ok)=>calls.push(['resolved',id,address.client,ok])}
  return {ports,read,patch,control,ui,fire,calls,commands,records,events,project,release:()=>gates.shift()()}
}
