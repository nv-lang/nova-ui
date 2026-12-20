import {exampleCatalog,openNewChat} from './new-chat.mjs'
import {reference} from './original-handler.mjs'
import {initialModel,reduce,patchDraft} from './native/state.js'
import {createCanopusUI} from './assets/canopus-preview.mjs'

export async function launch(original) {
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const time=1788854400000,now=()=>time
  const projects=[{id:'p',name:'Canopus',incarnation:'P1',
    folders:[{path:'/repo',branch:'main',repo:true},{path:'/plain',repo:false}],
    daemonSources:{local:'/repo',lab:'/remote'}}]
  const source={projects,model:reduce(initialModel(),{trace:'root',id:'root-event',time:time-4000,
    kind:'session_created',step:0,input:{name:'Root',agent:'codex',project:'Canopus',project_id:'p'}})}
  const calls=[],reports=[],errors=[],gates=[]
  let mode='ok'
  const files=items=>(items||[]).map(({name,file})=>[name||file?.name,file?.size])
  const catalog=exampleCatalog()
  catalog.denied=new Set()
  catalog.store=({trace,text,images},record)=>{
    calls.push(['store',trace,text,files(images),{...record}])
    return mode!=='full'
  }
  catalog.create=({trace,input})=>{
    calls.push(['session_created',trace,structuredClone(input)])
    if (mode==='throw') throw Error('lost confirmation')
    return mode!=='offline'
  }
  catalog.waitFor=({phase,trace,signal})=>{
    calls.push([phase,trace])
    return new Promise(resolve=>gates.push({resolve,signal}))
  }
  const submit=({trace,text,images,record,urgent,asText})=>{
    calls.push(['user_message',trace,text,files(images),record,!!urgent,!!asText])
    return Promise.resolve(mode==='unknown'?null:true)
  }
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(k=>[k,document.getElementById(k)]))
  const ui={selected:'',pane:'list',projects,theme:'system',pins:{},handoffStatus:new Map(),daemonsLoaded:true,
    historyPending:new Set(),restoreQueued:new Set(),interruptPending:new Set(),availableDaemons:catalog.daemons}
  const draw=()=>view.render(source.model,ui,{state:'connected'})
  const select=trace=>{ui.selected=trace;ui.pane='chat';draw()}
  const adapter=createCanopusUI(document,{generation:'g',threadId:'root',
    read:()=>({generation:'g',revision:0,project:()=>true,facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const ports={generation:'g',source:()=>source,ui,draw,select,submit,now,catalog}
  const preview=openNewChat(ports)
  const driver=original?reference(ports):preview
  const handlers={
    ...driver.handlers,onSelect:select,onBack(){ui.pane='list';draw()},
    queued:()=>0,queuedItems:()=>[],deliveryItems:()=>[],
    onSend(trace,text,images=[],urgent=false,asText=false){
      return driver.send(trace,{text,images,urgent,asText}).catch(error=>{errors.push(error.stack);return false})
    }
  }
  const view=createView(document,refs,{...preview.view,handlers,now,actions:adapter.actions,
    onHandoff:report=>reports.push(report)})
  const patch=change=>{
    source.model=patchDraft(source.model,ui.selected,change)
    driver.setModel?.(source.model)
    draw()
  }
  function state() {
    const input=document.querySelector('#composer-input')
    const focused=document.activeElement
    const controls=[...document.querySelectorAll('.composer button,.composer select,.menu-item,.draft-folder')].map(el=>
      [el.className,el.title,el.textContent,el.hidden,el.disabled,el.getAttribute('aria-label'),el.getAttribute('aria-checked'),
       el.value,!!el.getClientRects().length])
    return {calls,errors,id:ui.selected,text:input.value,files:document.querySelectorAll('.attach img').length,
      focus:[focused.tagName,focused.id,focused.className,focused.title,focused.selectionStart,focused.selectionEnd],
      draft:!!source.model.sessions[ui.selected]?.draft,controls}
  }
  window.lab={catalog,select,handlers,source,state,patch,calls,reports,ui,draw,
    mode:value=>{mode=value},release:()=>gates.shift().resolve(true),cancel:preview.cancel,
    status:preview.status,observe:preview.observe,denied:id=>catalog.denied.add(id)}
  draw()
  document.documentElement.setAttribute('data-booted','1')
  await document.fonts.ready
}
