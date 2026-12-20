// Preview-only bridge. The host supplies an already authorized Canopus model,
// its projects, and a per-thread map of explicitly authorized message blocks.
import {openSourceDemo} from './source-demo.mjs'
import {timelineDemo} from './history-demo.mjs'
import {localSearch} from './search-demo.mjs'
import {localPanels} from './panel-demo.mjs'
import {openNewChat} from './new-chat.mjs'
import {createView} from './native/view.js'
import {nextStep,reduce} from './native/state.js'
import {createDaemonSettings} from './native/daemon-settings.js'
import {createCanopusUI,openQueue} from './assets/canopus-preview.mjs'

const mounted = new WeakSet()
function valid(snapshot) {
  return snapshot?.complete === true && typeof snapshot.generation === 'string' && snapshot.generation.length > 0 &&
    snapshot.generation.length <= 256 && Number.isSafeInteger(snapshot.revision) && snapshot.revision >= 0 &&
    snapshot.model?.sessions !== null && typeof snapshot.model?.sessions === 'object' &&
    !Array.isArray(snapshot.model.sessions) && Array.isArray(snapshot.projects) && snapshot.grants instanceof Map &&
    Object.entries(snapshot.model.sessions).every(([key,session])=>
      key && key.length<=256 && session?.id===key && Array.isArray(session.messages) &&
      (!Object.hasOwn(session,'incarnation') || (typeof session.incarnation==='string' && !!session.incarnation)))
}

// A synthetic queue for the default demo. Its reference to each Blob belongs
// to the card before the field is cleared. Nothing is persisted or transmitted.
export function memoryMailbox(now = Date.now) {
  const rows = new Map()
  let id = 0
  let refresh = () => {}
  return {
    connect(draw) { refresh = draw },
    submit({trace,text,images,record,origin},staged) {
      const key = record?.id ?? 'local-'+(++id)
      const card = {trace,origin,id:key,clientTurn:record?.clientTurn ?? key,text,images:[...images],at:now(),state:'accepted'}
      rows.set(trace,[...(rows.get(trace) ?? []),card])
      staged?.(trace,card)
      queueMicrotask(refresh)
      return true
    },
    echo(trace,key) {
      const list=rows.get(trace)
      if (!list?.some(item=>item.id===key)) return false
      rows.set(trace,list.filter(item=>item.id!==key))
      return true
    },
    items(trace) { return rows.get(trace) ?? [] },
    discard(trace) { rows.delete(trace) },
    close() { rows.clear(); refresh = () => {} }
  }
}

export function mountPreview(initial, {fixture = false, now = Date.now, localMailbox = null, queueDemo = '', historyDemo = '', daemonPort = null, catalog = null} = {}) {
  if (mounted.has(document)) throw Error('One preview per document')
  if (!valid(initial)) throw TypeError('Expected an authorized projection')
  const {generation} = initial
  let source = structuredClone(initial)
  let revision = 0
  let publication = 0
  const has = id => typeof id === 'string' && !!id && Object.hasOwn(source.model.sessions,id)
  const project = id => id === '' || source.projects.some(p => p.id === id)
  const ui = {
    selected: has(initial.selected) ? initial.selected : '',
    pane:'chat', projects:source.projects, pins:Object.create(null), theme:'system',
    flash:fixture ? 'Демонстрация' : 'Только чтение', flashTone:'info'
  }
  const refs = Object.fromEntries(['app','side','main','rail','status','overlay'].map(key =>
    [key,document.getElementById(key)]))
  const draw = () => view.render(source.model,ui,{state:'connected'})
  const notice = message => {
    ui.flash = message
    draw()
    return false
  }
  const unavailable = () => notice('Недоступно в просмотре')
  const read = () => ({
    generation, revision, project,
    facts(action,id) {
      if (!has(id)) return null
      const session = source.model.sessions[id]
      return {lifecycle:session.archived ? 'Archived' : 'Live',
              capability:fixture && (action !== 'Child' || newChat) ? 'Allowed' : 'Unavailable'}
    }
  })
  const scope = () => ({generation, threadId:ui.selected || 'preview-empty'})
  const adapter = createCanopusUI(document,{...scope(),read,denied:unavailable})
  function publish() {
    adapter.select(scope())
    const messages = ui.selected ? source.grants.get(ui.selected) ?? [] : []
    if (!adapter.publish({...scope(),version:1,revision:++publication,messages}))
      throw Error('Preview projection not accepted')
  }

  // Native reparent + reorder and unpin + move are synchronous handler pairs.
  // Keep the draft entirely local and publish the new structure at the end of
  // this turn. Live writes are deliberately not part of this integration.
  let scheduled = false
  function change(ids,mutate) {
    if (!fixture || !ids.every(has)) return unavailable()
    mutate(source.model.sessions)
    if (!scheduled) {
      scheduled = true
      queueMicrotask(()=>{
        scheduled = false
        revision++
        draw()
      })
    }
    return true
  }
  // Only the synthetic bootstrap can install a local submission owner. A
  // trusted read-only projection never invokes this port, even on Enter.
  const mailbox = fixture ? localMailbox : null
  function stage(command) {
    return simulation ? mailbox.submit(command,simulation.submitted) : mailbox.submit(command)
  }
  const newChat = fixture && mailbox && catalog ? openNewChat({
    generation,source:()=>source,ui,now,draw,catalog,select:id=>handlers.onSelect(id),
    submit:stage
  }) : null
  const selection = newChat ? openSourceDemo({generation,source:()=>source,ui,now,draw,catalog,
    queue:{pause:id=>owner.pause(id),resume:id=>owner.pause(id,false)},
    submit:stage}) : null
  let localId = 0
  const allowed = id => fixture && has(id) && !source.model.sessions[id].archived
  const queueScope = id => ({key:JSON.stringify([generation,id,source.model.sessions[id]?.incarnation??'initial']),
    allowed:allowed(id)})
  const owner=openQueue({
    ui,read:id=>has(id)?source.model.sessions[id]:null,scope:queueScope,
    identifier:()=>'q'+(++localId),attempt:()=>'reservation-'+(++localId),
    send,render:()=>queueMicrotask(draw),delivery:id=>mailbox?.items(id)??[],
    uncertain:pending=>mailbox?.onQueueUncertain?.(pending)
  })
  let simulated=0
  const simulation=fixture && queueDemo && mailbox?.echo ? simulateTurn({
    trace:queueDemo,session:id=>allowed(id)?source.model.sessions[id]:null,mailbox,
    drain:()=>owner.drain(),
    signal(trace,kind,input,images) {
      const model=source.model
      const messages=images?.length ? {...model,sessions:{...model.sessions,
        [trace]:{...model.sessions[trace],pendingImages:images}}} : model
      source.model=reduce(messages,{id:'demo-queue-'+(++simulated),trace,kind,input,
        time:now()+simulated,step:nextStep(source.model,trace)})
      draw()
    }
  }) : null
  const queue=owner.items
  const panels=fixture && mailbox ? localPanels({
    ui,read:()=>source.model,replace:model=>{source.model=model},draw,enqueue,now,allowed
  }) : null
  function send(trace,text,images=[],urgent=false,asText=false,origin='') {
    if (!mailbox || !allowed(trace)) return unavailable()
    const session = source.model.sessions[trace]
    if (panels && session.sideChat && !images.length) return panels.send(trace,text)
    if (session.draft) return newChat?.send(trace,{text,images,urgent,asText}) ?? false
    if (selection) return selection.send(trace,text,images,urgent,asText,origin)
    return stage({generation,trace,incarnation:session.incarnation ?? 'initial',
      text,images,urgent,asText,origin})
  }
  function enqueue(trace,text,images=[],asText=false) {
    if (!mailbox || !allowed(trace)) return unavailable()
    const added=owner.enqueue(trace,text,images,asText)
    if (added) simulation?.queued(trace)
    return added
  }
  let settings
  function openDaemonSettings() {
    if (!fixture || !daemonPort) return unavailable()
    settings ??= createDaemonSettings(document,daemonPort)
    settings.open()
  }
  function commitAnswer({ticket},current) {
    const {trace,payload,signal}=ticket
    if (!current() || !allowed(trace)) return false
    const session=source.model.sessions[trace]
    const request=session.pending
    let kind='question_answer'
    let input=payload
    if (request) {
      if (payload.permission_turn!==request.turn || payload.request!=='permission:'+request.request)
        return false
      kind='permission_decision'
      input={turn:request.turn,request:request.request,decision:signal==='once'?'allow':'deny'}
    } else if (payload.request!==session.pendingQuestion?.request || payload.permission_turn!=null)
      return false
    const event={kind,input,trace,step:nextStep(source.model,trace),time:now(),id:'answer-'+ticket.attempt}
    const next=reduce(source.model,event)
    if (next.sessions[trace]===session || !current()) return false
    source.model=next
    queueMicrotask(()=>{draw();owner.drain()})
    return {ticket,signal:'accept'}
  }
  const demoHistory=!!(fixture && historyDemo && mailbox?.echo && allowed(historyDemo))
  let timeline=null
  const handlers = {
    queued:id=>queue(id).length, queuedItems:queue,
    deliveryItems:id=>timeline?.items(id) ?? mailbox?.items(id) ?? [],
    deliveryTurned:(id,turn)=>timeline?.origin(id,turn),
    onSend:send, onQueue:enqueue, queuePaused:owner.paused,
    onForgetDelivery:(id,trace=ui.selected)=>allowed(trace) && mailbox?.forget?.(trace,id),
    onRetry:(id,key)=>allowed(id) && mailbox?.retry?.(id,key) === true,
    onSelect(id) {
      if (!has(id)) return unavailable()
      if (ui.split?.id===id) ui.split=null
      if (id !== ui.selected) {
        ui.selected = id
        publish()
      }
      ui.pane = 'chat'
      draw()
    },
    onBack(){ui.pane='list';draw()},
    onRename(id,name){return change([id],sessions=>{sessions[id].name=name})},
    onPin(id,value){return change([id],()=>{ui.pins[id]=value})},
    onReparentThread(id,parent) {
      return change(parent ? [id,parent] : [id],sessions=>{sessions[id].parent=parent})
    },
    onMoveThread(id,target) {
      if (!project(target)) return unavailable()
      return change([id],sessions=>{
        sessions[id].projectId=target
        sessions[id].project=source.projects.find(p=>p.id===target)?.name ?? ''
      })
    },
    onReorderThreads(ids) {
      return change(ids,sessions=>ids.forEach((id,rank)=>{sessions[id].rank=rank}))
    },
    onArchiveThread(id,archived,descendants=[]) {
      const all=[id,...descendants]
      return change(all,sessions=>all.forEach(key=>{sessions[key].archived=archived}))
    },
    onTheme() {
      ui.theme = ui.theme==='system' ? 'light' : ui.theme==='light' ? 'dark' : 'system'
      document.documentElement.dataset.theme=ui.theme
      draw()
    },
    onNotice:notice,
    onCopy:unavailable, onBell:unavailable, onSound:unavailable,
    onNewToggle:unavailable, onCancel:unavailable,
    onChoose:unavailable, onOpenSideChat:unavailable, onSwitchAgent:unavailable,
    onMachineGet:()=>{}, onRequestGet:()=>{}, onUsageReportGet(trace,scope) {
      queueMicrotask(()=>view.usageReceived(trace,{scope,rows:[]},now()))
      return true
    },
    onProjectsChanged:unavailable, ...newChat?.handlers, ...panels?.handlers
  }
  if (selection) {
    for (const [name,handler] of Object.entries(selection.handlers)) {
      const draftHandler=newChat.handlers[name]
      handlers[name]=(id,...args)=>allowed(id) && (source.model.sessions[id].draft
        ? draftHandler?.(id,...args) : handler(id,...args))
    }
  }
  const historySearch=localSearch(document,{ui,read:()=>source,handlers,render:draw,now})
  mounted.add(document)
  const view = createView(document,refs,{
    actions:adapter.actions, chatBlocks:adapter.chatBlocks, agents:[{id:'codex'}], ...newChat?.view,
    queueOwner:owner,queueScope,guardQueue:true,guardHistory:demoHistory,
    panelTarget:id=>has(id)?source.model.sessions[id]:null,guardPanels:true,
    panelScope:id=>({generation,revision:source.model.sessions[id]?.permissionRevision??0,
      gate:allowed(id)?'Open':has(id)?'Unavailable':'Denied'}),
    answerTarget:id=>has(id)?source.model.sessions[id]:null,
    answerLabels:true,
    answerScope:session=>({generation,revision:session.permissionRevision??0,
      gate:allowed(session.id)?'Open':'Denied'}),
    answerPort:commitAnswer,
    now,handlers, onHandoff:mailbox?.onHandoff, onUncertain:mailbox?.onUncertain,
    openSettings:unavailable, openDaemonSettings
  })
  document.addEventListener('click', event=>{
    const link = event.target.closest('a[href]')
    if (link?.matches('.side-chat-recipient[href]') && ui.sidePanel && has(ui.sidePanel.id)) {
      event.preventDefault()
      handlers.onSelect(ui.sidePanel.id)
      return
    }
    if (link && link.getAttribute('href')!=='#' && !link.getAttribute('href').startsWith('#s=')) {
      event.preventDefault()
      unavailable()
    }
  })
  mailbox?.connect(draw)
  publish()
  draw()
  if (demoHistory) timeline=timelineDemo({trace:historyDemo,read:()=>source.model,ui,
    port:refs.main.querySelector('.log'),mailbox,draw,now,allowed})
  document.documentElement.setAttribute('data-booted','1')
  window.addEventListener('pagehide',event=>{
    if (!event.persisted) {
      historySearch.destroy()
      settings?.destroy()
      for (const id of Object.keys(source.model.sessions)) {
        newChat?.discard(id)
        selection?.discard(id)
      }
      adapter.destroy()
      view.disposeEditor()
      simulation?.stop()
      timeline?.stop()
      owner.dispose()
      mailbox?.close()
    }
  })
  return {
    update(snapshot) {
      if (!valid(snapshot) || snapshot.generation!==generation || snapshot.revision<=source.revision)
        return false
      const next=structuredClone(snapshot)
      timeline?.stop()
      timeline=null
      const removed=new Set(Object.keys(source.model.sessions).filter(id=>
        !Object.hasOwn(next.model.sessions,id) ||
        next.model.sessions[id].incarnation!==source.model.sessions[id].incarnation))
      const focused=document.activeElement
      const hadFocus=focused && focused!==document.body
      source=next
      revision++
      if (removed.size) historySearch.dialog.invalidate()
      else if (historySearch.dialog.isOpen()) historySearch.dialog.request()
      if (removed.size) {
        for (const id of removed) {
          delete ui.pins[id]
          owner.discard(id)
          newChat?.discard(id)
          selection?.discard(id)
          mailbox?.discard(id)
        }
        if (removed.has(ui.selected)) adapter.select(scope(),{reset:true})
        view.discardPreview(removed)
        if (removed.has(ui.split?.id)) ui.split=null
        if (removed.has(ui.sidePanel?.id) || removed.has(ui.sidePanel?.source)) ui.sidePanel=null
      }
      ui.projects=source.projects
      if (!has(ui.selected)) {
        ui.selected=has(source.selected) ? source.selected : ''
        ui.pane=ui.selected ? 'chat' : 'list'
      }
      publish()
      draw()
      owner.drain()
      if (removed.size && hadFocus && (!focused.isConnected || focused.closest('[hidden]')) &&
          (document.activeElement===document.body || document.activeElement===focused))
        refs.side.querySelector('.search input')?.focus({preventScroll:true})
      return true
    }
  }
}
// Opt-in deterministic exercise. Real transitions in the local model,
// no HTTP or persistent state. The ordinary demo has no timer.
function simulateTurn({trace,session,signal,mailbox,drain}) {
  let timer = null
  const echoes = new Set()
  function schedule() {
    const target = session(trace)
    if (timer || !target || target.archived) return
    const turn = target.messages.findLast(m=>m.role==='user')?.turn
    const incarnation = target.incarnation
    timer = setTimeout(()=>{
      timer = null
      const live=session(trace)
      if (!live || live.archived || live.incarnation!==incarnation ||
          live.messages.findLast(m=>m.role==='user')?.turn!==turn) return
      if (live.state==='answering') signal(trace,'agent_done',{turn})
      drain()
    }, 3200)
  }
  function submitted(id,card) {
    if (id!==trace || !card) return
    const incarnation=session(id)?.incarnation
    // Allow the queue to seal its local receipt before projecting an echo.
    const task=setTimeout(()=>{
      echoes.delete(task)
      const target=session(id)
      if (!target || target.archived || target.incarnation!==incarnation) return
      const saved=mailbox.items(id).find(item=>item===card && item.state==='accepted')
      if (!saved || !mailbox.echo(id,saved.id)) return
      const turn=saved.clientTurn
      signal(id,'user_message',{turn,text:saved.text},saved.images)
      signal(id,'agent_chunk',{turn,text:'Сообщение принято в этом примере.'})
      clearTimeout(timer)
      timer=null
      schedule()
    },120)
    echoes.add(task)
  }
  return {queued:id=>{if (id===trace) schedule()},submitted,
    stop(){clearTimeout(timer);timer=null;for (const task of echoes) clearTimeout(task);echoes.clear()}}
}
