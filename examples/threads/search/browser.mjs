import {createCanopusUI,openSplitHistory} from './assets/canopus-preview.mjs'
import {initialModel,nextStep,reduce} from './native/state.js'
import {searchHandlers} from './search-native.mjs'

export async function launch(mode) {
  const guarded=mode==='guarded', original=mode==='original'
  const dir=original?'original':'native'
  const {createView}=await import('./'+dir+'/view.js')
  const {createSearchUi}=await import('./'+dir+'/search-ui.js')
  const now=()=>1788854400000
  let model=initialModel(), sequence=0, serial=0
  const lab={generation:'one',revision:1,blocked:new Set(),loads:[],requests:[],tasks:new Map(),calls:[],
    queue:{},held:[],lost:[],hold:false,accept:true}
  const event=(trace,kind,input)=>{
    model=reduce(model,{kind,trace,input,id:'entry'+(++sequence),step:nextStep(model,trace),time:now()-800000+sequence*2000})
  }
  const session=id=>Object.hasOwn(model.sessions,id)?model.sessions[id]:null
  const entries=(id,count)=>{
    for(let i=0;i<count;i++) {
      const turn='turn-'+i
      event(id,'user_message',{turn,text:'Что произошло в '+id+' на шаге '+i+'?'})
      event(id,'agent_chunk',{turn,text:'История '+id+' · '+i+'. Проверьте изменение, затем сравните результат синтетического шага.'})
      event(id,'agent_done',{turn})
    }
  }
  function setup(id,name,count=0,archived=false) {
    const project=id==='B'?'Другая область':'Проект'
    event(id,'session_created',{name,project_id:project==='Проект'?'p':'z',project,agent:'codex'})
    session(id).incarnation='v1'
    entries(id,count)
    session(id).archived=archived
  }
  setup('M','Мой основной поток',16)
  setup('A','Обсуждение клиента',18)
  setup('B','Сборка браузера',8)
  setup('C','Проект без сообщений')
  setup('X','Архивная запись',1,true)
  const ui={selected:'M',pane:'chat',pins:{},theme:'system',historyPending:new Set(),split:null,
    projects:[{id:'p',name:'Проект',folders:[]},{id:'z',name:'Другая область',folders:[]}]}
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(k=>[k,document.getElementById(k)]))
  const adapter=createCanopusUI(document,{generation:'one',threadId:'M',
    read:()=>({generation:lab.generation,revision:lab.revision,project:()=>true,
      facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const gate=id=>lab.blocked.has(id)?'Denied':'Open'
  const target=id=>({generation:lab.generation,revision:lab.revision,gate:gate(id)})
  const context=()=>JSON.stringify([lab.generation,lab.revision])
  const access=(item,scope)=>{
    const s=session(item.id)
    if (gate(item.id)!=='Open' || !s && item.id!=='cold') return null
    if (s && (item.project_id && item.project_id!==s.projectId ||
        item.incarnation && item.incarnation!==s.incarnation ||
        scope && (scope==='archived')!==!!s.archived)) return null
    return {gate:'Allowed',key:JSON.stringify([context(),item.id,s?.incarnation,s?.projectId])}
  }
  const loads=openSplitHistory({current:()=>ui.split,access:id=>access({id})})
  const draw=()=>view.render(model,ui,{state:'connected'})
  function select(id) {
    lab.calls.push(['select',id])
    if (ui.split?.id===id) { ui.split=null; loads.cancel() }
    ui.selected=id
    ui.awaiting=null
    adapter.select({generation:lab.generation,threadId:id})
    draw()
  }
  function send(...args) {
    lab.calls.push(structuredClone(args))
    if (lab.hold) return new Promise((resolve,reject)=>lab.held.push({resolve,reject}))
    return lab.accept
  }
  const handlers={onSelect:select,onNotice(){},onBack(){},deliveryItems:()=>[],
    queued:id=>lab.queue[id]?.length??0,queuedItems:id=>lab.queue[id]??[],
    onQueue:(...args)=>send('queue',...args),onSend:(...args)=>send('send',...args)}
  function requestHistory(id) {
    lab.calls.push(['history',id])
    lab.loads.push(loads.begin())
  }
  function publish(index,text) {
    return lab.loads[index]('ready',panel=>{
      const s=session(panel.id)
      s.messages=[...s.messages,{key:'update',turn:panel.turn,role:'agent',status:'done',text,at:now()}]
      ui.historyPending.delete(panel.id)
      draw()
    })
  }
  function fetchFn(url,{signal,cache}) {
    return new Promise((resolve,reject)=>{
      lab.requests.push({url,signal,cache,resolve,reject})
    })
  }
  function row(id,turn,role='agent',text='Совпадение в переписке') {
    const s=session(id)
    return {id,project:s?.project,project_id:s?.projectId,name:s?.name||id,updated:now()-310000,
      incarnation:s?.incarnation,created:now()-84000000,...(turn?{excerpt:{turn,role,text}}:{})}
  }
  function reply(i,items=[],other={},status=200) {
    const body={items:items.map(v=>typeof v==='string'?row(v):v),total:items.length,...other}
    const r=lab.requests.at(i)
    if (!r) throw Error('Missing request '+i)
    if (r.resolved) throw Error('Request already settled')
    r.resolved=true
    r.resolve({ok:status===200,status,json:async()=>body})
  }
  const timers={
    set(fn,ms) { lab.tasks.set(++serial,{fn,ms}); return serial },
    clear(id) { lab.tasks.delete(id) }
  }
  function tick(ms) {
    let n=0
    for(const [id,task] of [...lab.tasks]) if (task.ms===ms) {
      lab.tasks.delete(id)
      task.fn()
      n++
    }
    return n
  }
  const search=searchHandlers(createSearchUi,document,{ui,read:()=>model,handlers,render:draw,
    requestHistory,now,timers,fetchFn,context,access})
  const view=createView(document,refs,{actions:adapter.actions,handlers,now,agents:[{id:'codex'}],
    guardPanels:guarded,panelScope:target,panelTarget:session,answerScope:s=>target(s.id),answerTarget:session,
    onPanelUncertain:item=>lab.lost.push(item),onUncertain:item=>lab.lost.push(item)})
  function revoke(id) {
    lab.blocked.add(id)
    lab.revision++
    search.dialog.invalidate()
    if (ui.split?.id===id) { ui.split=null; loads.cancel() }
    delete model.sessions[id]
    delete lab.queue[id]
    ui.historyPending.delete(id)
    view.discardPreview(new Set([id]))
    draw()
  }
  function state() {
    const el=document.activeElement
    const q=sel=>document.querySelector(sel)
    const picker=q('.search-field'), split=q('.split-pane'), input=q('.split-form textarea')
    return {focus:[el.id,el.tagName,el.className,el.selectionStart,el.selectionEnd],
      selected:ui.selected,awaiting:ui.awaiting??null,split:ui.split,main:q('#composer-input').value,
      dialog:q('.search-layer')?.outerHTML??null,field:picker?.value,other:input.value,
      pick:picker?.getAttribute('aria-activedescendant'),content:refs.main.innerHTML,
      hidden:split.hidden,edit:!input.disabled,send:!q('.split-form button').disabled,
      scroll:[q('.log').scrollTop,q('.split-feed').scrollTop,q('.search-results')?.scrollTop??0],
      calls:lab.calls,requests:lab.requests.map(r=>[r.url,r.cache,r.signal.aborted])}
  }
  window.lab=Object.assign(lab,{ui,session,setup,draw,select,handlers,view,search,publish,state,reply,tick,row,
    event,revoke,access,loadsApi:loads})
  draw()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
}
