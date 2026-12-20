import {makeFixture,A,B,C,Pool} from './source-fixture.mjs'
import {openReference} from './source-reference.mjs'
import {openSwitch,sourcePolicy,createCanopusUI} from './assets/canopus-preview.mjs'
import {native} from './source-native.mjs'
import {initialModel,reduce} from './native/state.js'
import {exampleCatalog} from './new-chat.mjs'

export async function launch(mode) {
  const original=mode==='original'
  const guarded=mode==='guarded'
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const catalog=exampleCatalog()
  const now=()=>1788854400000
  let model=initialModel()
  const feed=(kind,input,step)=>{
    model=reduce(model,{kind,input,trace:'A',step,time:now()-100000+1000*step,id:'s'+step})
  }
  feed('session_created',{name:'Анализ сборки',agent:'codex',source:A},1)
  feed('user_message',{turn:'old',text:'Проверь сборку'},2)
  feed('agent_chunk',{turn:'old',text:'Проверка завершена.'},3)
  feed('agent_done',{turn:'old'},4)
  const draw=()=>view.render(env.read(),env.ui,{state:'connected'})
  const env=makeFixture(native,model,{draw})
  env.ui.availableDaemons=catalog.daemons
  const reports=[]
  const uncertain=[]
  env.ports.resolved=(id,address,ok)=>{if (uncertain.length) uncertain.shift().resolve(ok)}
  const driver=original?openReference(env.ports):openSwitch(env.ports,sourcePolicy,{guarded})
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(k=>[k,document.getElementById(k)]))
  const adapter=createCanopusUI(document,{generation:'g',threadId:'A',
    read:()=>({generation:'g',revision:0,project:()=>true,facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const handlers={...driver.handlers,queued:()=>0,queuedItems:()=>[],deliveryItems:()=>[],
    onSelect(){},onNotice(){},onBack(){}}
  const view=createView(document,refs,{actions:adapter.actions,handlers,now,agents:catalog.agents,
    pools:()=>catalog.pools,availableDaemons:()=>catalog.daemons,
    modelMetadata:()=>({status:'ready',families:catalog.families,expiresAt:now()+60000}),
    onHandoff:r=>reports.push(r),onUncertain:r=>uncertain.push(r)})
  function notice(kind,input,address) {
    const e={trace:'A',kind,input}
    if (!guarded) env.project(e)
    return driver.notice(e,address)
  }
  function state() {
    const el=document.activeElement
    const input=document.getElementById('composer-input')
    const handoff=env.ui.handoffStatus.get('A')
    const clean=html=>html.replace(/blob:http:[^"]+/g,'blob:local')
    return {focus:[el.id,el.tagName,el.className,el.selectionStart,el.selectionEnd],text:input.value,
      files:document.querySelectorAll('.attach img').length,
      calls:env.calls,probe:env.ui.modelProbes.get('A'),approvals:driver.approvals('A'),
      handoff:handoff?{...handoff,finish:null}:null,scroll:document.querySelector('.log')?.scrollTop,
      content:clean(refs.main.innerHTML),menu:clean(refs.overlay.innerHTML)}
  }
  window.lab={...env,reports,handlers,draw,driver,notice,state,A,B,C,Pool,
    address:()=>driver.status('A')?.address,
    pick:value=>handlers.onSource('A',value),count:kind=>env.commands.filter(c=>c.command.kind===kind).length}
  draw()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
}
