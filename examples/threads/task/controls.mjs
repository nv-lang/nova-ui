// Bind the existing card and dialog supplied by createView. All decisions
// go through the controller for the specific opening that rendered a node.
import {bindComposer} from '../canopus-composer.mjs'
import {binding,sameBinding} from './command.mjs'

const hints={
  Loading:'Читаем журнал действий…',Unavailable:'Не удалось прочитать или записать журнал действий.',
  Occupied:'В этом потоке осталось незавершённое действие другой рабочей среды.',
  Waiting:'Ждём подтверждения запуска.',WaitingChange:'Ждём подтверждения действия.',
  Checking:'Исход запуска неизвестен. Проверьте состояние.',CheckingChange:'Исход действия неизвестен. Проверьте состояние.',
  Deferred:'Запуск ожидает бюджета или подготовки рабочей среды.',
  Observed:'Режим изменился. Открытие хода пока не подтверждено.',
  ObservedChange:'Состояние совпало. Подтверждение этой команды ещё не получено.',
  Unsent:'Команда не отправлена.',Refused:'Команда отклонена.',
  Started:'Ход открыт.',Completed:'Действие подтверждено.'
}

export function taskControls({current,controller,report}) {
  let ui,stamp,handle,bound,check,dialog
  const get=()=>controller()?.state()
  function signature() {
    const s=current(),v=get()
    if (!s || !v || v.state==='Closed') return ''
    return JSON.stringify([binding(s),s.revision,s.task?.id,s.task?.opening,s.task?.state,
      s.task?.closeable,v.flow,v.state,v.id])
  }
  function capture() {
    const s=current()
    return {owner:binding(s),revision:s?.revision,run:controller(),task:s?.task}
  }
  function valid(token,node,checkRevision=true) {
    const s=current()
    return Boolean(token.run && token.run===controller() && sameBinding(token.owner,s) &&
      s.access==='Allowed' && (!checkRevision || token.revision===s.revision) &&
      node.isConnected && token.run.state().state!=='Closed')
  }
  function confirm(c) {
    const {t,projectsUi}=ui
    const name={Save:'save',Start:'start',Leave:'leave'}[c.intent]
    const title=c.intent==='Close'?t('task.details_close'):t('taskDraft.'+name)
    const text=c.intent==='Close'?'Закрыть задачу №'+c.task.number+' в этом потоке?':
      t({Save:'taskDraft.conflict',Start:'taskDraft.confirm',Leave:'taskDraft.confirmLegacy'}[c.intent])
    const active=new AbortController()
    dialog=active
    return projectsUi.confirm({title,ok:title,cancel:t('session.delete_cancel'),text,signal:active.signal})
      .finally(()=>{ if (dialog===active) dialog=undefined })
  }
  function perform(action) {
    action.catch(error=>report(error))
  }
  function replaceControl(key) {
    const old=ui[key],next=old.cloneNode(true)
    old.replaceWith(next)
    ui[key]=next
    return next
  }
  function mount(token) {
    dialog?.abort()
    handle?.destroy()
    const text=replaceControl('text'),save=replaceControl('save'),start=replaceControl('start')
    bound=token
    if (!token.run) return
    const commit=()=>{if (valid(token,text) && !text.disabled) token.run.input(text.value)}
    handle=bindComposer(text,{button:save,submitKey:()=>false,
      edit:(value,event)=>{ if (!event.isComposing && !handle.composing) commit() },
      send:()=>{ if (valid(token,save) && !ui.card.hidden && !save.hidden) perform(token.run.request('Save',confirm)) }
    })
    text.addEventListener('compositionend',commit)
    start.addEventListener('click',()=>{
      if (!valid(token,start) || start.disabled || ui.card.hidden || handle.composing) return
      perform(token.run.request(current().manual===null?'Leave':'Start',confirm))
    })
  }

  function render(session,busy) {
    const token=capture(),s=current(),v=get()
    const active=v && v.state!=='Closed' && s?.trace===session.id && s.access==='Allowed'
    const previous=ui.text
    const keep=active && bound?.run===token.run && previous===ui.doc.activeElement && previous.value===v.text
    if (!bound || bound.run!==token.run || bound.revision!==token.revision) mount(token)
    const {text,save,start,card,box,hint,t}=ui
    if (!active) {
      // The previous chat's visibility affects the native fitInput() on
      // the next selection. Preserve its layout while the list is open.
      box.hidden=session.routeState?.manualDraft!=null || Boolean(session.workspaceState)
      card.hidden=true
      text.value=hint.textContent=''
      text.disabled=save.disabled=start.disabled=true
      check?.node.remove()
      check=undefined
      return
    }
    const manual=typeof s.manual==='string'
    const legacy=!manual && s.route==='planning'
    const review=v.canCheck && v.state!=='Loading'
    const changingClose=v.intent==='Close' && v.flow!=='Free'
    card.hidden=!manual && !legacy && !review && !changingClose
    text.hidden=save.hidden=!manual
    start.hidden=!card.hidden && !legacy && !manual
    text.disabled=s.archived || ['Loading','Occupied'].includes(v.state)
    if (!handle?.composing && text.value!==v.text) text.value=v.text
    if (keep && previous!==text && !text.hidden && !text.disabled) {
      text.focus({preventScroll:true})
      text.setSelectionRange(previous.selectionStart,previous.selectionEnd,previous.selectionDirection)
      text.scrollTop=previous.scrollTop
    }
    // The native modal owns focus until it closes. Keep its invoker
    // focusable underneath it. request() already holds the reservation.
    if (v.state!=='Deciding') {
      save.disabled=!['Save','Confirm'].includes(v.actions.Save)
      start.disabled=busy || s.archived || (!card.hidden && (legacy?v.actions.Leave:v.actions.Start)!=='Confirm')
    }
    start.textContent=t(legacy?'taskDraft.leave':'taskDraft.start')
    const ordinary=legacy?'legacy':v.conflict?'conflict':v.dirty?'unsaved':'saved'
    hint.textContent=v.dirty && new TextEncoder().encode(v.text).length>65536?
      'Текст задачи не должен превышать 64 КиБ.':
      (v.flow!=='Free' || ['Unsent','Refused'].includes(v.state)) && hints[v.state] || t('taskDraft.'+ordinary)
    box.hidden=manual || Boolean(session.workspaceState)
    if (check && (check.run!==token.run || check.id!==v.id || !review)) {
      check.node.remove()
      check=undefined
    }
    if (review && !check) {
      const node=ui.doc.createElement('button')
      node.className='route-btn task-check'
      node.type='button'
      node.textContent='Проверить состояние'
      node.addEventListener('click',()=>{
        if (check?.node===node && valid(token,node,false) && get().id===v.id) perform(token.run.check())
      })
      start.parentNode.append(node)
      check={node,run:token.run,id:v.id}
    }
  }
  function closeButton(node,session,task,status) {
    const token=capture(),s=current(),key=signature()
    node.disabled=!s || s.trace!==session.id || !token.task || task.id!==token.task.id ||
      task.number!==token.task.number || !['running','active'].includes(status) ||
      get()?.actions.Close!=='Confirm'
    node.addEventListener('click',()=>{
      if (!node.disabled && valid(token,node) && signature()===key) perform(token.run.request('Close',confirm))
    })
  }
  function link(node,session,open) {
    const token=capture(),source=session.routeState?.task
    node.addEventListener('click',()=>{
      if (!valid(token,node) || session.id!==current().trace || !source?.id ||
          source.id!==token.task?.id || source.number!==token.task.number ||
          token.task.opening!==current().task?.opening) return
      open(session)
    })
  }
  function number(node,session,open) {
    const s=current()
    const key=JSON.stringify([binding(s),s?.revision,s?.task?.id,s?.task?.opening])
    if (stamp===key) return node
    stamp=key
    const next=node.cloneNode(false)
    node.replaceWith(next)
    link(next,session,open)
    return next
  }
  return Object.freeze({attach(elements){ui=elements},render,closeButton,number,link,signature})
}
