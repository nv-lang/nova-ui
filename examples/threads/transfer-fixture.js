// Installed into the synthetic createView context by verify_transfers.py.
// A successful synchronous send queues the server effect. Only publish()
// delivers the observation, independently of the return value of the handler.
const {placementCheck}=await import('./novaui/placement-check.mjs')
const check=()=>placementCheck(sessionStorage,'preview:user:operation')
const order=Object.keys(model.sessions)
const outbox=[]
let fail='', afterFirst=()=>{}
window.fault=(which,interleave)=>{ fail=which; afterFirst=interleave??(()=>{}) }
window.replaceGeneration=()=>{generation='other';draw()}
window.unregister=id=>{ui.projects=ui.projects.filter(p=>p.id!==id);draw()}
window.publish=()=>{
  for(const apply of outbox.splice(0)) {apply(); revision++}
  draw()
}
window.position=id=>{
  const s=model.sessions[id]
  if(!s) return null
  const siblings=order.filter(child=>{
    const entry=model.sessions[child]
    return entry && entry.parent===s.parent && entry.projectId===s.projectId
  })
  const {sessions=[]}=JSON.parse(localStorage.getItem('canopus.sidebar-layout')||'{}')
  return {threadId:id,generation,revision,projectId:s.projectId||'',parentId:s.parent||'',
    beforeId:siblings[siblings.indexOf(id)+1]||'',pinned:ui.pins[id]===true,
    sectionId:new Map(sessions).get(id)??''}
}
window.begin=(id,update)=>{
  const before=position(id)
  check().begin('op-'+id,before,{...before,...update})
}
window.inspect=()=>check().inspect(position(check().pending().before.threadId))
window.swap=()=>{const a=order.indexOf('sub0'),b=order.indexOf('sub1')
  order[a]='sub1';order[b]='sub0';revision++;draw()}
window.remotePin=(id,pin)=>{ui.pins[id]=pin;revision++;draw()}
const transfers={
  onPin(id,value){
    calls.push(['pin',id,value])
    if(fail==='pin') return false
    ui.pins[id]=value
    draw()
    afterFirst()
  },
  onMoveThread(id,project){
    calls.push(['project',id,project])
    if(fail==='project') return false
    if(fail!=='remote') outbox.push(()=>{
      model.sessions[id].projectId=project
      order.splice(order.indexOf(id),1)
      order.push(id)
    })
    return true
  },
  onReparentThread(id,parent){
    calls.push(['parent',id,parent])
    if(fail==='parent') return false
    if(fail!=='remote') outbox.push(()=>{
      model.sessions[id].parent=parent
      model.sessions[id].parentChanged=true
      order.splice(order.indexOf(id),1)
      order.push(id)
    })
    afterFirst()
    return true
  },
  onReorderThreads(ids){
    calls.push(['order',ids.slice()])
    if(fail==='order') return false
    if(fail!=='remote') outbox.push(()=>{
      const rest=order.filter(id=>!ids.includes(id))
      order.splice(0,order.length,...rest,...ids)
      ids.forEach((id,i)=>model.sessions[id].rank=i)
    })
    return true
  }
}
window.drag=(id,target,area)=>{
  const row=id=>[...document.querySelectorAll('.session-item')].find(el=>el.dataset.threadMenuId===id).closest('.session')
  const from=row(id)
  const to=area==='project'?[...document.querySelectorAll('.group-head')].find(el=>
    el.querySelector('.sidebar-section-toggle span')?.textContent===target):row(target)
  const dataTransfer=new DataTransfer()
  function fire(el,type){
    const r=to.getBoundingClientRect()
    const clientY=area==='into'?r.top+r.height/2:r.bottom-1
    el.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true,clientY}))
  }
  fire(from,'dragstart')
  if(!from.classList.contains('is-dragging')) throw Error('Drag did not start')
  window.drop=()=>{fire(to,'dragover');fire(to,'drop');fire(from,'dragend')}
}
