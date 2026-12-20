import {createCanopusUI} from './assets/canopus-preview.mjs'
import {initialModel,nextStep,reduce} from './native/state.js'

export async function launch(mode) {
  const original=mode==='original'
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const env={time:1788854400000,gate:'Open',generation:'g',revision:1,reply:true,
    calls:[],tickets:[],trace:'A',paused:[],late:[],changes:0}
  const now=()=>env.time
  let model=initialModel()
  let sequence=0
  function event(trace,kind,input) {
    model=reduce(model,{id:'event'+(++sequence),kind,trace,input,step:nextStep(model,trace),
      time:now()-100000+sequence*1000})
  }
  const call=trace=>model.sessions[trace]
  const ui={selected:'A',theme:'system',pane:'chat',pins:{},projects:[]}
  const draw=()=>view.render(model,ui,{state:'connected'})
  function create(trace) {
    event(trace,'session_created',{name:'Обсуждение '+trace,agent:'codex',project_id:'p'})
    event(trace,'user_message',{turn:'first',text:'Проверь готовность'})
    event(trace,'agent_actual',{turn:'first',family:'codex',model:'sample',dispatch_id:'w1'})
    event(trace,'agent_chunk',{turn:'first',text:'Уточните параметры проверки.'})
    call(trace).incarnation='initial'
  }
  for (const trace of ['A','B']) create(trace)
  function select(trace) {
    ui.selected=trace
    adapter.select({generation:env.generation,threadId:trace})
    draw()
  }
  function question(type='single',trace=ui.selected,request='q') {
    const first={question:'Выберите среду',header:'Среда',options:[
      {label:'Браузер',description:'Chromium'},{label:'Терминал',description:'Локальная команда'}]}
    const second={question:'Какие этапы проверить?',header:'Этапы',multiSelect:true,options:[
      {label:'Сборка'},{label:'Проверка'},{label:'Отчёт'}]}
    const omitted={question:'Answer Questions?',options:[]}
    const questions=({single:[first],persistent:[first],tabs:[first,second],multi:[second],
      skip:[{...first,options:[...first.options,{label:'Пропустить'}]}],
      text:[{question:'Введите уточнение',header:'Текст'}],filtered:[omitted,first]})[type]
    if (type==='filtered') call(trace).agent='qoder'
    event(trace,'question_request',{turn:'first',questions,request,persistent:type==='persistent'})
    draw()
  }
  function permission(turn='first',request='p',trace=ui.selected) {
    event(trace,'permission_request',{request,turn,action:'Открыть файл',
      detail:'docs/example.txt',tool_call:'t1'})
    draw()
  }
  function replaceBeforeRender(trace, patch) {
    const original=call(trace)
    model={...model,sessions:{...model.sessions,[trace]:{...original,...patch}}}
  }
  function clear(trace=ui.selected) {
    Object.assign(call(trace),{pending:null,pendingQuestion:null,state:'answering'})
    draw()
  }
  function send(...args) {
    env.calls.push(structuredClone(args))
    return env.reply
  }
  const handlers={
    /* PINNED_ANSWER */
    queued:()=>0,queuedItems:()=>[],deliveryItems:()=>[],onBack(){},onSelect:select,onNotice(){}
  }
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(k=>[k,document.getElementById(k)]))
  const adapter=createCanopusUI(document,{generation:env.generation,threadId:'A',
    read:()=>({generation:env.generation,revision:1,project:()=>true,
      facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const view=createView(document,refs,{
    actions:adapter.actions,handlers,now,agents:[{id:'codex'},{id:'qoder'}],
    answerTarget:call,answerLabels:mode==='accessible',
    answerScope:s=>({gate:env.gate,generation:env.generation,revision:env.revision,recipient:'fixture'}),
    answerChanged:()=>{env.changes++},
    answerPort(row,current,invoke) {
      env.tickets.push(structuredClone(row))
      if (env.atomic) return env.atomic(row,current,invoke)
      if (env.pause) return new Promise(resolve=>env.paused.push(()=>resolve(invoke())))
      const ok=invoke()
      if (env.lateAck) return new Promise(resolve=>env.late.push(resolve))
      return ok
    }
  })
  function state() {
    const el=document.activeElement
    const all=selector=>[...document.querySelectorAll('.ask-wrap '+selector)]
    const deployments=original?'./deployments.html':'#deployments'
    if (!refs.side.querySelector('a[href="'+deployments+'"]')) throw Error('Unexpected preview link')
    return {
      focus:[el.id,el.tagName,el.className,el.dataset.oi,el.selectionStart,el.selectionEnd],
      calls:env.calls,content:refs.main.innerHTML,side:refs.side.innerHTML.replace('href="'+deployments+'"','href="#deployments"'),
      values:all('textarea').map(i=>i.value),checked:all('.ask-input').map(i=>i.checked),
      actions:all('button').map(i=>[i.hidden,i.disabled,i.textContent]),
      scroll:document.querySelector('.log')?.scrollTop
    }
  }
  window.lab=Object.assign(env,{question,permission,draw,clear,select,call,event,ui,view,state,replaceBeforeRender})
  draw()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
}
