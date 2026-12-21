// Synthetic wire shapes for a disposable, read-only right panel. Nothing is
// connected to a daemon, project store, real file, or clipboard.
import {createCanopusUI,openRail} from './assets/canopus-preview.mjs'
import {initialModel,makeEvent,reduce,nextStep} from './native/state.js'
import {parseMachineState} from './native/machines.js'
import {parseTurnRequest} from './native/request.js'
import {turn,machine,budget} from './rail-samples.mjs'

export async function railExample({createView,reference,guarded=true,automatic=false,tasks}) {
  const now=()=>1788854400000
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(id=>[id,document.getElementById(id)]))
  const calls=[],changes=[],reads=[],sent=[],proof=new WeakMap()
  const agents=[{id:'codex',label:'Codex',available:true}]
  const ui={pane:'chat',selected:'s',theme:'system',projects:[{id:'A',name:'Проект Альфа',folders:[]},{id:'B',name:'Проект Бета',folders:[]}],
    pins:{},modelProbes:new Map(),handoffStatus:new Map(),historyPending:new Set(),historyPreview:new Set(),
    restoreQueued:new Set(),interruptPending:new Set(),availableDaemons:[],daemonsLoaded:true}
  let model=initialModel(),serial=0,frame,revision=0,painting=false,view,painted,file='trace-1',originId=0
  const ctx={newId:()=>'e'+(++serial),now}
  function feed(trace,kind,input) {
    model=reduce(model,makeEvent(kind,trace,nextStep(model,trace),input,ctx))
  }
  for (const trace of tasks?.traces??['s','b']) {
    if (tasks) { tasks.seed(trace,feed);continue }
    const first=trace==='s'
    feed(trace,'session_created',{name:first?'Обзор проекта':'Проверка сборки',agent:'codex',project_id:first?'A':'B',
      project:first?'Проект Альфа':'Проект Бета',daemon_id:'local',task_number:'038',
      task_title:first?'Проверить изменения':'Собрать пример',task_state:'done'})
    feed(trace,'user_message',{turn:'u',text:'Покажи сведения о задаче и расход.'})
    feed(trace,'agent_chunk',{turn:'u',text:'Откройте панель «Сведения». На вкладке «Задача» есть отчёт и журнал, на вкладке «Запрос» — состав двух ходов. Данные и копирование остаются внутри примера.'})
    feed(trace,'agent_done',{turn:'u'})
  }
  const adapter=createCanopusUI(document,{generation:'rail',threadId:'s',read:()=>({generation:'rail',
    revision:1,project:()=>true,facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const session=()=>model.sessions[ui.selected]
  const meta={opening:1,instance:'s-1',access:'Allowed',grant:1,registration:'local-1',trusted:true}
  function current() {
    const s=session()
    return s && ui.pane==='chat'?{...meta,account:'example',trace:s.id,daemon:s.daemonId,
      project:s.projectId,mode:s.route,task:s.routeState?.task?.number??s.indexTaskNumber,
      taskInstance:tasks?.instance(s.id),taskState:tasks?.status(s.id)}:null
  }

  function raw(request) {
    const {trace,from,to}=request
    calls.push(['raw',trace,from,to])
    if (automatic) return Promise.resolve({lines:[
      {n:from,dir:'out',line:'{"kind":"prompt"}'},
      {n:to,dir:'in',line:'{"kind":"done"}'}
    ]})
    const control=Promise.withResolvers()
    reads.push({...control,request})
    return control.promise
  }

  function outgoing(envelope) {
    const {kind,trace,step,input}=envelope
    calls.push([kind,trace,step,input])
    sent.push(envelope)
    if (automatic) {
      const link=frame
      const sample=kind==='thread_budget_get'?[budget(trace)]:
        kind==='task_details_get'?[details(++originId,undefined,tasks?session().routeState?.task?.state:'done')]:
        kind==='usage_report_get'?[usage(++originId,trace==='s'?1234:425,input.scope)]:
        kind==='machine_state_get'?[machine(++originId,trace)]:
        kind==='request_get'?[turn(1,{trace,to:16,body:'Покажи сведения о задаче.'}),
          turn(2,{trace,to:26,body:'Сравни расход по двум ходам.'})]:[]
      const events=sample.map(event=>stamp(event,{revision:++originId}))
      queueMicrotask(()=>link.frame(events))
    }
    return true
  }

  const send=({kind,trace,input})=>outgoing(makeEvent(kind,trace,
    ['thread_budget_get','usage_report_get'].includes(kind)?0:nextStep(model,trace),input,ctx))
  const reader=guarded?openRail({current,send,fetchTrace:raw,
    origin:e=>proof.get(e),currentFile:()=>file,
    // Only one fixed, locally generated turn belongs to this synthetic account.
    covers:(address,report)=>meta.trusted && report.rows.every(row=>
      row.thread===address.trace && row.turn==='u' && row.task===address.task && !row.branch),
    change(topic,action) {
      changes.push([topic,action])
      if (topic==='trace' || topic==='turn') revision++
      draw()
    },
    arm:automatic?fire=>{const id=setTimeout(fire,10000);return ()=>clearTimeout(id)}:undefined
  }):null
  const native=reference?.({model,makeEvent,ctx,transport:{send:outgoing},
    send:(kind,trace,step,input)=>outgoing(makeEvent(kind,trace,step,input,ctx))})

  function stamp(event,extra={}) {
    proof.set(event,{binding:reader?.capture(),file,...extra})
    return event
  }
  function details(step,message='Проверить список файлов и сохранить выбранную ветку.',status='done',number='038') {
    return {kind:'task_details',trace:ui.selected,id:'t-'+step,time:now()+step,step,
      input:{number,status,stage:'Проверка',message,progress:'Список проверен.\nВыбор сохранён.',
        review:'Проверены смена проекта и повторное открытие.',log:'Проверка завершена.'}}
  }
  function usage(step,total,scope='thread',root) {
    const trace=ui.selected
    return {kind:'usage_report',trace,id:'u-'+step,time:now()+step,step,
      input:{scope,root:root??(scope==='thread'?trace:'038'),rows:[
        {thread:trace,turn:'u',name:session().name,branch:'',group:'',task:'038',
          agent:'codex',model:'local',started:now()-60000,ended:now()-56000,
          attempts:[{attempt:'',sequence:1,final:true,total,new:Math.floor(total*.8),output:Math.ceil(total*.2)}]}]}}
  }

  function project() {
    if (!reader || !session()) return model
    const s=session()
    const record=reader.state('details'),machineState=reader.state('machine')
    const requests=reader.turns.entries().filter(entry=>!entry.conflict).map(({event})=>
      parseTurnRequest({...event.input,inspector_key:event.id+':'+event.input.at}))
    const next={...s,taskDetails:record.state==='Ready'?record.value:undefined,requests,
      machine:machineState.state==='Ready'?parseMachineState(machineState.value):null}
    return {...model,sessions:{...model.sessions,[s.id]:task?.project(next,record.state)??next}}
  }

  function draw() {
    if (painting || !view) return
    painting=true
    try {
      task?.sync()
      native?.replace(model)
      painted=reader?.capture()
      // Rendering the side panel can reserve a read behind an older one.
      // Project that barrier before the first click, even with a silent port.
      const before=task && reader?.state('details').state
      view.render(project(),ui,{state:'connected'})
      if (task && before!==reader?.state('details').state)
        view.render(project(),ui,{state:'connected'})
    } finally { painting=false }
  }

  function select(id) {
    if (!model.sessions[id]) return
    meta.opening++
    ui.selected=id
    ui.pane='chat'
    adapter.select({generation:'rail',threadId:id})
    draw()
  }
  function push(event,extra={}) {
    if (reader) frame.frame(stamp(event,extra))
    else if (event.kind==='usage_report') view.usageReceived(event.trace,event.input,event.time)
    else if (event.kind==='thread_budget') view.threadBudgetReceived(event.trace,event.input)
    else {model=reduce(model,event);draw()}
  }
  function connect() {
    if (tasks && frame) meta.opening++
    frame=reader.connect()
    frame.frame({kind:'sessions_ready',sessions:[]})
    revision++
    draw()
    return frame
  }
  const task=await tasks?.mount({current,draw,feed,session,ui,meta,calls,sent,now,automatic,model:()=>model})
  if (reader) connect()
  const rail=reader?{...reader,revision:()=>revision,
    listen(node,type,action,belongs=()=>refs.rail.contains(node)) {
      const binding=painted
      node.addEventListener(type,event=>{
        // The synchronisation itself can retire nodes during an event.
        const live=reader.capture()
        if (binding && binding===live && painted===binding && node.isConnected && belongs()) action(event)
      })
    }
  }:null
  const handlers={queued:()=>0,queuedItems:()=>[],queuePaused:()=>false,deliveryItems:()=>[],
    onSelect:select,onBack(){meta.opening++;ui.pane='list';draw()},
    onCopy:text=>{calls.push(['copy',text])},onSend:()=>false,onTaskClose:()=>{},
    ...(reader?{
      onTaskDetailsGet:trace=>trace===ui.selected && reader.request('details'),
      onThreadBudget:(trace,action)=>trace===ui.selected && action==='get' && reader.hint('budget'),
      onUsageReportGet:(trace,scope)=>trace===ui.selected && reader.request(scope),
      onMachineGet:trace=>trace===ui.selected && reader.hint('machine'),
      onRequestGet:(trace,turn)=>trace===ui.selected && reader.hint('turn',turn)
    }:native.handlers),...task?.handlers}
  view=createView(document,refs,{handlers,agents,actions:adapter.actions,now,rail,task:task?.controls,
    finish:task?.review,...task?.answer,...task?.viewPorts,
    fetchTrace:(trace,from,to)=>raw({trace,from,to})})
  function state() {
    const active=document.activeElement,field=document.querySelector('#composer-input')
    const html=node=>node.innerHTML.replaceAll('href="./deployments.html','href="#deployments')
    return {content:html(refs.main)+html(refs.rail),side:html(refs.side),
      dialog:html(document.querySelector('.usage-dialog')),modal:document.querySelector('.usage-dialog').open,
      focus:[active.tagName,active.id,active.className,active.selectionStart,active.selectionEnd,active.selectionDirection],
      scroll:[refs.rail.scrollTop,document.querySelector('.log').scrollTop,field.scrollTop],text:field.value,
      selected:ui.selected,calls}
  }
  draw()
  if (automatic) {
    const tick=setInterval(()=>view.tick(),1000)
    window.addEventListener('pagehide',()=>{clearInterval(tick);frame.stop()},{once:true})
  }
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
  return {state,view,reader,task,frame:()=>frame,changes,calls,reads,select,stamp,connect,draw,push,
    details,usage,budget,machine,turn,meta,sent,raw,
    rotate(){file+='-new';revision++;draw()},
    set:next=>{Object.assign(meta,next);draw()},
    place:id=>{feed(ui.selected,'session_placed',{project_id:id,project:'Проект '+id});draw()}}
}
