// Only the opt-in task example opens this isolated local database. The
// "source" rows stand in for a service providing conditional writes and
// authenticated lookups. No request goes to a real transport or agent.
import {railExample} from './rail-example.mjs'
import {openFinish,openTask} from './assets/canopus-preview.mjs'
import {openIntentJournal} from './assets/task/storage.mjs'
import {binding,envelope,sameBinding,sameCommand,sameScope} from './assets/task/command.mjs'
import {finishControls} from './assets/task/finish-ui.mjs'
import {taskControls} from './assets/task/controls.mjs'
import {deliveryEvent,taskService} from './assets/task/service.mjs'

const starter='Проверить список файлов и сохранить выбранную ветку.'
const traces=['s','b','legacy','ready','early']
const freshId=()=>crypto.randomUUID()
const active=(id,opening=1)=>({id,opening,number:'038',title:starter,state:'active',
  current:true,closeable:true,branch:'topic'})
const finishing=trace=>({...active('finish-'+trace),state:trace==='ready'?'ready':'active',
  finish:trace==='early',closeable:false,worktree:'/example/'+trace,repository:'demo',
  fingerprint:'demo-tree-1',artifact:'review-1',reviewedArtifact:'review-1',documents:true,checked:true})
const seedState=trace=>({route:['b','ready','early'].includes(trace)?'interactive':'planning',
  manual:trace==='s'?starter:null,revision:1,accepts:true,archived:false,idle:true,queued:false,
  task:trace==='b'?active('task-b'):['ready','early'].includes(trace)?finishing(trace):null})
const speech={
  s:['Постановка задачи','Проверьте черновик. Сохраните правку и подтвердите запуск. Здесь все действия выполняются на примере.'],
  b:['Задача в работе','Нажмите на номер задачи в заголовке, чтобы открыть карточку и проверить закрытие.'],
  ready:['Результат готов','Откройте вопрос о завершении задачи. Выберите, что делать с результатом. В этом примере слияние только отмечается в журнале.'],
  early:['Выбор проверки','Откройте вопрос о завершении задачи и выберите путь проверки. Действия выполняются в имитаторе.'],
  legacy:['Подготовка по истории','В этом потоке нет ручного черновика. Выход из Подготовки меняет только режим.']
}
function seed(trace,feed) {
  const [name,text]=speech[trace]
  feed(trace,'session_created',{name,agent:'codex',daemon_id:'local',project_id:trace==='b'?'B':'A',
    project:trace==='b'?'Проект Бета':'Проект Альфа'})
  feed(trace,'user_message',{turn:'u',text:name})
  feed(trace,'agent_chunk',{turn:'u',text})
  feed(trace,'agent_done',{turn:'u'})
}

export async function taskExample({createView,automatic=false,reference,taskHost,guarded=true,
                                    name='task-example-v1',storage}) {
  const journal=guarded?(storage??await openIntentJournal(name)):null
  const values=new Map(),commands=[],effects=[],errors=[]
  const sourceKey=s=>JSON.stringify(['example-task-source',s.account,s.trace,s.project,s.instance,s.daemon,s.registration])
  const sources=new Map()
  const instance=trace=>{
    const s=values.get(trace)
    return s?.task?JSON.stringify([s.task.id,s.task.opening,s.revision]):''
  }
  function report(error) {
    errors.push(String(error))
    console.error(error)
  }
  async function mount({current,draw,feed,session,ui,meta,calls,sent,now}) {
    let owner,run,boot,original,detailsBlocked=false,detailsRevision=0
    const source=()=>{
      const address=current()
      return address?{...address,...values.get(address.trace),detailsBlocked,detailsRevision}:null
    }
    const rendered=new Set()
    function paint(trace,value) {
      // The simulator stores the conversation and task assignment with
      // its write. Reload replays those facts, never a second Start.
      const story=value.story
      if (story && !rendered.has(story.turn)) {
        rendered.add(story.turn)
        feed(trace,'user_message',{turn:story.turn,text:story.text})
        feed(trace,'agent_chunk',{turn:story.turn,text:story.answer})
        feed(trace,'agent_done',{turn:story.turn})
      }
      values.set(trace,value)
      feed(trace,'route_state',{route:value.route,manual_draft:value.manual,task:value.task??undefined})
    }
    for (const trace of traces) {
      const key=sourceKey({...current(),trace,project:trace==='b'?'B':'A'})
      sources.set(trace,key)
      const row=await journal?.read(key)
      paint(trace,row?.value.data??seedState(trace))
    }
    const log=event=>{
      sent.push(event)
      calls.push([event.kind,event.trace,event.step,event.input])
      return true
    }
    if (!guarded) {
      original=taskHost({h:()=>({addEventListener(){}}),t:x=>x,box:{},flash:()=>{},
        ctx:{newId:freshId,now},transport:{send:log}})
    }
    function update(patch,advance=true) {
      const s=source()
      const next={...values.get(s.trace),...patch,revision:s.revision+(advance?1:0)}
      paint(s.trace,next)
      draw()
    }
    function showCard() {
      const s=source()
      if (!s || s.route!=='interactive' || s.task) return
      // A separate, explicit synthetic task association. No inference
      // from a delivery, a turn number or the interactive route.
      update({task:active('task-'+s.trace,s.revision+1)})
    }

    async function lookup(c) {
      const row=await journal.read(sourceKey(c.owner))
      if (!row || !sameScope(c.owner,source()) || source()?.access!=='Allowed') return null
      const result=row.value.results.find(x=>sameCommand(x.command,c))
      if (!result) return null
      if (row.value.data.revision>source().revision) {
        paint(c.owner.trace,row.value.data)
        draw()
      }
      return result
    }

    async function finish(index=0,plan='Commit',reply=true) {
      const {command:c,controller:sender}=commands[index]
      const key=sourceKey(c.owner)
      const row=await journal.read(key),prior=row?.value.results??[]
      const seen=prior.find(x=>x.command.id===c.id)
      const live=()=>sameBinding(c.owner,source()) && source().access==='Allowed'
      if (seen || !live()) return 'Held'
      let data=values.get(c.owner.trace)
      if (row && row.value.data.revision>data.revision) data=row.value.data
      const service=taskService({
        current:()=>({...source(),...data}),
        write:next=>{data={...data,revision:next.revision,task:next.task,route:next.route,manual:next.manual}},
        newTurn:()=>freshId()
      })
      const result=service.apply(c,plan)
      if (automatic && c.intent==='Start' && result.delivery?.input.turn) {
        // This fixture supplies an independent association and a finished
        // response. An ordinary delivery carries neither of those facts.
        const story={turn:result.delivery.input.turn,text:c.base,
          answer:'Пример хода завершён. Получена карточка задачи №038. Откройте её по номеру в заголовке.'}
        data={...data,story,revision:data.revision+1,task:active('task-'+c.owner.trace,data.revision+1)}
      }
      const revision=source().revision
      const saved=await journal.commit(key,row?.version??0,{...row?.value,data,results:[...prior,result]},
        ()=>live() && revision===source().revision)
      if (!saved) return 'Held'
      effects.push(...service.effects())
      if (!live() || sender!==run || revision!==source().revision) return 'Detached'
      if (reply && result.delivery?.input.turn)
        await sender.receive(deliveryEvent(c,{accepted:false,turn:''}))
      if (!live() || sender!==run || revision!==source().revision) return 'Detached'
      if (automatic && reply && result.delivery?.input.turn) {
        // A visible card must survive immediate reload with both the story
        // and the accepted delivery. A crash before this point uses Check.
        const status=await sender.receive(result.delivery)
        if (!live() || run!==sender || source().revision!==revision) return 'Detached'
        paint(c.owner.trace,data)
        draw()
        return status
      }
      if (data.revision>revision) {
        paint(c.owner.trace,data)
        draw()
        if (reply) await sender.observe(c.id)
      }
      if (!reply) return sender.lost(c.id)
      return result.delivery?sender.receive(result.delivery):sender.check()
    }

    function send(c) {
      const index=commands.push({command:c,controller:run})-1
      log(envelope(c,session().lastStep+1,now()))
      if (automatic) queueMicrotask(()=>finish(index).catch(report))
      return true
    }
    // Notify other tabs under the write lock. Their read will observe the
    // committed row or the previous one on abort. The message carries no data.
    const channel=guarded && typeof BroadcastChannel==='function'
      ?new BroadcastChannel('example-finish:'+name):null
    const questions=channel?{
      read:journal.read,
      commit:(key,version,value,valid)=>journal.commit(key,version,value,()=>{
        if (!valid()) return false
        channel.postMessage('inspect')
        return true
      })
    }:journal
    const review=guarded?finishControls({source,log,now,feed,session,draw,paint,report,newId:freshId,
      service:openFinish({journal:questions,key:sourceKey,local:trace=>values.get(trace),current:source,newId:freshId})}):null
    if (channel) channel.onmessage=()=>review.reconcile()
    const refresh=()=>{if (!document.hidden) void review?.reconcile()}
    addEventListener('focus',refresh)
    document.addEventListener('visibilitychange',refresh)
    function sync() {
      if (original) { original.show(session());return }
      const s=source()
      if (s?.access==='Allowed' && sameBinding(owner,s)) return
      run?.retire()
      run=owner=null
      if (s?.access!=='Allowed' || !binding(s)) {
        review.activate()
        return
      }
      const key=sourceKey(s)
      if (sources.get(s.trace)!==key) {
        // A new synthetic authority starts from its own fixture, never
        // from the editor or service result of the previous project.
        sources.set(s.trace,key)
        paint(s.trace,seedState(s.trace))
      }
      owner=binding(s)
      run=openTask({current:source,journal,newId:freshId,send,lookup,change:draw})
      boot=Promise.all([run.ready(),review.activate()])
    }
    sync()
    await boot
    const controls=guarded?taskControls({current:source,controller:()=>run,report}):null
    function project(s,details) {
      const blocked=['Check','Draining','Unknown'].includes(details)
      if (blocked!==detailsBlocked) detailsRevision++
      detailsBlocked=blocked
      const hidden=!run && !(ui.pane==='list' && meta.access==='Allowed')
      const visible=hidden?null:values.get(s.id)?.story?.turn
      if (rendered.size)
        s={...s,messages:s.messages.filter(m=>!rendered.has(m.turn) || m.turn===visible)}
      const next=review.project(s)
      if (hidden) return {...next,route:'interactive',routeState:null,indexTaskNumber:'',taskDetails:undefined,pendingQuestion:null}
      return next
    }
    addEventListener('pagehide',()=>{
      removeEventListener('focus',refresh)
      document.removeEventListener('visibilitychange',refresh)
      channel?.close()
      run?.retire()
      journal?.close()
    },{once:true})
    const answer=review?.answer??{answerTarget:trace=>session()?.id===trace?session():null,
      answerScope:()=>({generation:String(meta.opening),gate:'Open'})}
    return {sync,controls,project,review,answer,handlers:original?.handlers,source,update,showCard,commands,effects,finish,errors,
      ready:()=>boot,get:()=>run,receipt:(i,fields)=>run.receive(deliveryEvent(commands[i].command,fields))}
  }
  return railExample({createView,reference,automatic,guarded,tasks:{seed,mount,traces,instance,
    status:trace=>values.get(trace)?.task?.state??''}})
}
