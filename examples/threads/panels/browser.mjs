import {createCanopusUI} from './assets/canopus-preview.mjs'
import {initialModel,reduce,nextStep} from './native/state.js'
import {panelHandlers} from './panel-native.mjs'

export async function launch(mode) {
  const original=mode==='original'
  const guarded=mode==='guarded'
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const lab={generation:'g1',revision:1,blocked:new Set(),history:[],calls:[],held:[],reply:true,
    timers:[],reports:[],lost:[],changes:0,answers:[],queued:{},delivery:{},creation:true}
  const now=()=>1788854400000
  let model=initialModel(), count=0, issued=0
  function event(trace,kind,input) {
    model=reduce(model,{trace,id:'v'+(++count),kind,input,step:nextStep(model,trace),time:now()-80000+count*300})
  }
  function call(id) {return model.sessions[id]}
  function setup(id,name,quote='') {
    event(id,'session_created',{name,agent:'codex',project_id:'p',
      ...(quote?{source_thread:'M',side_chat:{quote}}:{})})
    call(id).incarnation='one'
    event(id,'user_message',{turn:id+'1',text:'Проверь '+name})
    event(id,'agent_chunk',{turn:id+'1',text:'Результат для '+name})
    event(id,'agent_done',{turn:id+'1'})
  }
  setup('M','Основная тема')
  setup('B','Сборка','Сборка в терминале')
  setup('A','Проверка','Проверка в браузере\nПодробности')
  const ui={selected:'M',sidePanel:null,theme:'system',pane:'chat',pins:{},
    historyPending:new Set(),projects:[{id:'p',name:'Проект',folders:[]}]}
  const draw=()=>view.render(model,ui,{state:'connected'})
  function question(id='A',count=1,multiSelect=false) {
    event(id,'question_request',{turn:id+'1',request:'q',
      questions:Array.from({length:count},(_,i)=>({question:'Вопрос '+id+' '+i,multiSelect,
        options:[{label:'Выбор '+id,description:'Подтверждение'},{label:'Нет'}]}))})
    draw()
  }
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(k=>[k,document.getElementById(k)]))
  const adapter=createCanopusUI(document,{generation:'g1',threadId:'M',
    read:()=>({generation:'g1',revision:1,project:()=>true,facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  function select(id) {
    ui.selected=id
    adapter.select({generation:lab.generation,threadId:id})
    draw()
  }
  function send(...args) {
    lab.calls.push(structuredClone(args))
    if (args[0]==='side_chat_open') return lab.creation
    if (args[0]==='side_chat_forward') return true
    if (lab.hold) return new Promise((resolve,reject)=>lab.held.push({resolve,reject}))
    return lab.reply
  }
  const panel=panelHandlers({ui,read:()=>model,send,newId:()=>'create-'+(++issued),render:draw,
    requestHistory:id=>lab.history.push(id),timers:{set:(fn,delay)=>lab.timers.push({fn,delay})}})
  const handlers={...panel,queued:id=>lab.queued[id]?.length??0,queuedItems:id=>lab.queued[id]??[],
    deliveryItems:id=>lab.delivery[id]??[],onSelect:select,onNotice(){},onBack(){},
    onQueue:(...args)=>send('queue',...args),onSend:(...args)=>send('send',...args),
    onAnswer:(trace,payload)=>send('question_answer',trace,nextStep(model,trace),payload),
    onRetry:(...args)=>send('retry',...args),onForgetDelivery:(...args)=>send('forget',...args)}
  const scope=id=>({generation:lab.generation,revision:lab.revision,recipient:'local',
    gate:lab.blocked.has(id)?'Denied':'Open'})
  const view=createView(document,refs,{actions:adapter.actions,handlers,now,agents:[{id:'codex'}],
    guardPanels:guarded,panelScope:scope,panelTarget:call,answerTarget:call,answerScope:s=>scope(s.id),
    onHandoff:result=>lab.reports.push(result),onPanelUncertain:item=>lab.lost.push(item),
    answerChanged:()=>{lab.changes++},
    answerPort(row,current,invoke) {
      lab.answers.push(row)
      if (lab.atomic) return lab.atomic(row,current,invoke)
      return invoke()
    }})
  function state() {
    const el=document.activeElement
    const side=refs.main.querySelector('.side-chat-panel')
    return {focus:[el.id,el.tagName,el.className,el.getAttribute('aria-label'),el.selectionStart,el.selectionEnd],
      main:document.getElementById('composer-input').value,other:side.querySelector('textarea').value,
      scroll:[refs.main.querySelector('.log').scrollTop,side.querySelector('.side-chat-feed').scrollTop],
      hidden:side.hidden,selected:ui.selected,history:lab.history,calls:lab.calls,recipient:ui.sidePanel?.id,
      edit:!side.querySelector('textarea').disabled,submit:!side.querySelector('button[type=submit]').disabled,
      content:refs.main.innerHTML}
  }
  function replace(id,patch) {
    model={...model,sessions:{...model.sessions,[id]:{...call(id),...patch}}}
  }
  function drop(id) {
    delete model.sessions[id]
    if (ui.sidePanel?.id===id || ui.sidePanel?.source===id) ui.sidePanel=null
    view.discardPreview(new Set([id]))
    draw()
  }
  window.lab=Object.assign(lab,{ui,call,draw,state,replace,setup,drop,event,question,select,handlers,view})
  draw()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
}
