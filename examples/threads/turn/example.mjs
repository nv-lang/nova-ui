// The only recipient in this example is the journal on this origin. The
// application, user input, and any acknowledgements are entirely synthetic.
import {railExample} from './rail-example.mjs'
import {openTurn} from './assets/canopus-preview.mjs'
import {turnControls} from './assets/turn/controls.mjs'
import {openIntentJournal} from './assets/task/storage.mjs'
import {observeQueue} from './assets/queue-policy.mjs'
import {capture,samePage,sameTurn} from './assets/turn/command.mjs'
import {createQueue,isBusy} from './native/queue.js'

const fresh=()=>crypto.randomUUID()
function active(turn,dispatch,steer=true) {
  return {turn,dispatch_id:dispatch,acp_initialize:{response:{_meta:{steering:{supported:steer}}}}}
}
function seed(trace,feed) {
  const first=trace==='s'
  const name=first?'Активный ход':'Второй поток'
  feed(trace,'session_created',{name,agent:'codex',daemon_id:'local',project_id:first?'A':'B',
    project:first?'Проект Альфа':'Проект Бета'})
  feed(trace,'user_message',{turn:'t1',text:first?'Как уточнить задание во время работы?':'Как работает остановка?'})
  feed(trace,'agent_actual',active('t1','d1'))
  feed(trace,'agent_chunk',{turn:'t1',text:first?
    'Введите уточнение и нажмите «Уточнить текущий ход». Можно поставить другое сообщение в очередь и остановить ход. Очередь останется на паузе до вашего решения. Всё происходит в этом примере.':
    'Нажмите кнопку остановки рядом с полем ввода. Завершение хода и подтверждение вашей команды показаны отдельно.'})
}

export async function turnExample({createView,automatic=false,reference,turnHost,guarded=true,
                                    name='turn-example-v1',storage}) {
  document.documentElement.toggleAttribute('data-turn-layout',guarded)
  const journal=guarded?(storage??await openIntentJournal(name)):null
  const generations=new Map([['s',1],['b',1]])
  async function mount({current:address,session,meta,ui,draw,feed,calls,sent,model,now}) {
    const page=fresh(),errors=[],deliveries=[],clocks=new Map(),pending=new Set(),echoed=new Set()
    let control,viewPorts,boot,opening,failed=false,closed=false
    const channel=guarded && typeof BroadcastChannel==='function'?new BroadcastChannel('example-turn:'+name):null
    function current() {
      const a=address(),s=session()
      if (!a || closed || !s) return null
      const active=s.acpActive
      const open=s.messages.findLast(m=>m.role==='agent' && m.status==='streaming')
      const running=isBusy(s.state) && !!open && open.turn===active?.turn
      const queue=observeQueue({session:s,trace:a.trace,ui,delivery:false,address:'Current'})
      return {...a,page,epoch:generations.get(a.trace),turn:active?.turn??'',dispatch:active?.dispatch??'',
        step:s.lastStep+1,access:a.access,archived:!!s.archived,restoring:ui.restoreQueued.has(a.trace) ||
          ui.historyPending.has(a.trace),ready:meta.connected!==false,workspace:!!s.workspaceState,
        interrupt:ui.interruptPending.has(a.trace),running,steering:active?.steer===true,
        ownerCancelled:s.state==='cancelled' && s.cancelSource==='owner',
        question:!!s.pendingQuestion,editor:viewPorts?.read(),queue}
    }
    function log(e) {
      sent.push(e)
      calls.push([e.kind,e.trace,e.step,e.input])
      return true
    }
    if (!guarded) {
      const queue=createQueue()
      const ref=turnHost({model:model(),ctx:{newId:fresh,now},render:draw,queue,transport:{send:log}})
      const handlers={...ref.handlers,queuedItems:queue.items,queuePaused:queue.paused,
        onQueue(trace,text,images) {queue.push(trace,{text,images});queueMicrotask(draw);return true}}
      return {handlers,sync:()=>ref.replace(model()),current,ready:()=>Promise.resolve(),errors,
        receive(event) {feed(event.trace,event.kind,event.input);draw()}}
    }
    function report(error) {
      errors.push(String(error))
      failed=true
      draw()
    }
    function run(operation) {
      const done=Promise.resolve(operation).catch(report).finally(()=>pending.delete(done))
      pending.add(done)
      return done
    }
    async function settled() {
      while (pending.size) await Promise.all([...pending])
    }
    const owns=frame=>samePage(frame,current()) && current().access==='Allowed'
    async function drain(who) {
      if (!owns(who) || !sameTurn(who,current())) return false
      return control.drain(who)
    }
    const terminal=kind=>['agent_done','agent_refused','cancel'].includes(kind)
    async function receive(event,frame=control.address()) {
      const outcome=await control.receive(frame,event)
      if (!owns(frame) || outcome==='Drop') return outcome
      if (terminal(event.kind) && sameTurn(frame,current()) && outcome==='Observe') {
        await drain(frame)
      }
      return outcome
    }
    function track(e,frame) {
      log({...e,time:now()})
      const stop=e.kind==='cancel'
      const fire=()=>{
        if (!clocks.delete(e.id)) return
        run(control.timeout(frame,e.id))
      }
      const timer=setTimeout(fire,stop?2000:30000)
      clocks.set(e.id,{timer,fire})
      if (!automatic || !owns(frame)) return
      queueMicrotask(()=>{
        const event=stop?{kind:'cancel',trace:e.trace,input:{turn:e.input.turn,source:'owner'}}:
          {kind:'steer_receipt',trace:e.trace,input:{request:e.input.request,outcome:'injected'}}
        run(receive(event,frame))
      })
    }
    function changed() {
      const view=control?.snapshot()
      if (view?.ended && isBusy(session().state)) {
        feed(view.who.trace,view.endKind??'agent_done',{turn:view.who.turn,source:view.cancelSource})
      }
      if (automatic && view) for (const row of view.history) {
        if (echoed.has(row.key)) continue
        echoed.add(row.key)
        if (row.action==='Urgent' && !view.ended) {
          feed(view.who.trace,'agent_chunk',{turn:view.who.turn,text:'\\n\\nПринято срочное сообщение.'})
          continue
        }
        const turn='demo-'+row.id
        feed(view.who.trace,'user_message',{turn,text:row.command.text})
        feed(view.who.trace,'agent_chunk',{turn,text:'Сообщение принято в этом примере.'})
        feed(view.who.trace,'agent_done',{turn})
      }
      for (const [id,clock] of clocks) {
        if ([view?.stop,view?.steer].some(r=>r?.request===id && !r.complete && r.state.endsWith('Waiting')))
          continue
        clearTimeout(clock.timer)
        clocks.delete(id)
      }
      draw()
    }
    // A handoff here is a local copy. No network queues or real agent jobs
    // are created. Use the existing row renderer for the visible echo.
    function handed(item) {
      deliveries.push(item)
    }
    control=openTurn({current,journal,newId:fresh,issued:track,handed,clear:c=>viewPorts.clear(c),
      notify:()=>{if (!closed) channel?.postMessage('check')},change:changed})
    async function recheck() {
      const count=errors.length,who=control.address()
      const result=await control.restore()
      if (result && owns(who) && count===errors.length) {
        failed=false
        draw()
      }
    }
    viewPorts=turnControls({control,current,run,drain,error:()=>failed,recheck})
    const refresh=()=>{if (!closed) run(control.refresh())}
    if (channel) channel.onmessage=refresh
    const focus=()=>{if (!document.hidden) refresh()}
    addEventListener('focus',focus)
    document.addEventListener('visibilitychange',focus)
    addEventListener('pagehide',()=>{
      closed=true
      removeEventListener('focus',focus)
      document.removeEventListener('visibilitychange',focus)
      for (const timer of clocks.values()) clearTimeout(timer.timer)
      clocks.clear()
      channel?.close()
      journal.close()
    },{once:true})
    function sync() {
      const s=current(),who=capture(s)
      const key=JSON.stringify([who,s?.access,s?.ready])
      if (key===opening) return
      opening=key
      failed=false
      boot=run(control.restore())
    }
    sync()
    await boot
    const shown=trace=>trace===session()?.id?control.snapshot():null
    const handlers={
      queuedItems:trace=>shown(trace)?.rows??[],
      queuePaused:trace=>!!shown(trace)?.pause,
      onSend(trace,text,images=[],urgent=false,asText=false) {
        const state=shown(trace)
        if (!state || state.interrupt) return false
        return run(control.send(state.who,{text,images,asText},urgent))
      },
      onQueue(trace,text,images=[],asText=false) {
        const state=shown(trace)
        if (!state?.canQueue) return false
        return run(control.enqueue(state.who,{text,images,asText}))
      }
    }
    async function move({turn,dispatch='d2',steering=true}={}) {
      const trace=ui.selected
      const previous=session().acpActive?.turn
      const next=turn??previous
      if (previous!==next) {
        if (isBusy(session().state)) feed(trace,'agent_done',{turn:previous})
        feed(trace,'user_message',{turn:next,text:'Следующий ход'})
        feed(trace,'agent_chunk',{turn:next,text:'Новый ответ'})
      }
      generations.set(trace,generations.get(trace)+1)
      feed(trace,'agent_actual',active(next,dispatch,steering))
      draw()
      await boot
    }
    function project(s) {
      const view=shown(s.id)
      if (!view?.ended || !isBusy(s.state)) return s
      return {...s,state:'idle',messages:s.messages.map(m=>m.role==='agent' && m.turn===view.who.turn &&
        m.status==='streaming'?{...m,status:'done',doneAt:now()}:m)}
    }
    return {handlers,viewPorts,sync,project,control,current,errors,deliveries,receive,move,
      settled,ready:()=>boot,clocks,state:control.snapshot,drain:()=>drain(control.address()),
      barrier:input=>control.barrier(control.address(),input)}
  }
  return railExample({createView,automatic,reference,guarded,
    tasks:{traces:['s','b'],instance:()=>'',status:()=>'',seed,mount}})
}
