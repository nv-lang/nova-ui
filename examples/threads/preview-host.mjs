// Preview-only bridge. The host supplies an already authorized Canopus model,
// its projects, and a per-thread map of explicitly authorized message blocks.
import {createView} from './native/view.js'
import {createCanopusUI} from './assets/canopus-preview.mjs'

const mounted = new WeakSet()
function valid(snapshot) {
  return snapshot?.complete === true && typeof snapshot.generation === 'string' && snapshot.generation.length > 0 &&
    snapshot.generation.length <= 256 && Number.isSafeInteger(snapshot.revision) && snapshot.revision >= 0 &&
    snapshot.model?.sessions !== null && typeof snapshot.model?.sessions === 'object' &&
    !Array.isArray(snapshot.model.sessions) && Array.isArray(snapshot.projects) && snapshot.grants instanceof Map &&
    Object.entries(snapshot.model.sessions).every(([key,session])=>
      key && key.length<=256 && session?.id===key && Array.isArray(session.messages))
}

export function mountPreview(initial, {fixture = false, now = Date.now} = {}) {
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
              capability:fixture && action !== 'Child' ? 'Allowed' : 'Unavailable'}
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
  const handlers = {
    queued:()=>0, queuedItems:()=>[],
    onSelect(id) {
      if (!has(id)) return unavailable()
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
    onOpenSearch(){refs.side.querySelector('.search input')?.focus()},
    onCopy:unavailable, onBell:unavailable, onSound:unavailable,
    onNewToggle:unavailable, onSend:unavailable, onCancel:unavailable, onQueue:unavailable,
    onChoose:unavailable, onOpenSideChat:unavailable, onSwitchAgent:unavailable,
    onMachineGet:()=>{}, onRequestGet:()=>{}, onUsageReportGet(trace,scope) {
      queueMicrotask(()=>view.usageReceived(trace,{scope,rows:[]},now()))
      return true
    },
    onProjectsChanged:unavailable
  }
  mounted.add(document)
  const view = createView(document,refs,{
    actions:adapter.actions, chatBlocks:adapter.chatBlocks, agents:[{id:'codex'}],
    now,handlers, openSettings:unavailable, openDaemonSettings:unavailable
  })
  document.addEventListener('click', event=>{
    const link = event.target.closest('a[href]')
    if (link && link.getAttribute('href')!=='#' && !link.getAttribute('href').startsWith('#s=')) {
      event.preventDefault()
      unavailable()
    }
  })
  publish()
  draw()
  document.documentElement.setAttribute('data-booted','1')
  window.addEventListener('pagehide',event=>{if (!event.persisted) adapter.destroy()})
  return {
    update(snapshot) {
      if (!valid(snapshot) || snapshot.generation!==generation || snapshot.revision<=source.revision)
        return false
      const next=structuredClone(snapshot)
      const removed=new Set(Object.keys(source.model.sessions).filter(id=>!Object.hasOwn(next.model.sessions,id)))
      const focused=document.activeElement
      const hadFocus=focused && focused!==document.body
      source=next
      revision++
      if (removed.size) {
        for (const id of removed) delete ui.pins[id]
        view.discardPreview(removed)
      }
      ui.projects=source.projects
      if (!has(ui.selected)) {
        ui.selected=has(source.selected) ? source.selected : ''
        ui.pane=ui.selected ? 'chat' : 'list'
      }
      publish()
      draw()
      if (removed.size && hadFocus && (!focused.isConnected || focused.closest('[hidden]')) &&
          (document.activeElement===document.body || document.activeElement===focused))
        refs.side.querySelector('.search input')?.focus({preventScroll:true})
      return true
    }
  }
}
