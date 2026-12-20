// Bind the existing card and dialog supplied by createView. All decisions
// go through the controller for the specific opening that rendered a node.
import {bindComposer} from '../canopus-composer.mjs'
import {binding,sameBinding} from './command.mjs'

const hints={
  Loading:'Читаем журнал действий…',Unavailable:'Не удалось прочитать или записать журнал действий.',
  Occupied:'В этом потоке осталось незавершённое действие другой рабочей среды.',
  Ready:'Другая вкладка готовит запуск.',ReadyChange:'Другая вкладка готовит действие.',
  Cancelled:'Действие отменено до отправки. Чтобы продолжить, выберите действие заново.',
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
    active.intent=c.intent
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
    // Buttons belong to the current revision. Focus, selection and the
    // browser's ongoing composition belong to this opening of the editor.
    const retain=token.run && token.run===bound?.run
    if (!retain) handle?.destroy()
    const text=retain?ui.text:replaceControl('text')
    const save=replaceControl('save'),start=replaceControl('start')
    bound=token
    if (!token.run) return
    const commit=origin=>{
      if (valid(token,text,false) && !text.disabled) token.run.input(text.value,origin)
    }
    if (!retain) {
      let origin
      text.addEventListener('compositionstart',()=>{
        if (!valid(token,text,false)) return
        const s=current()
        origin={base:s.manual,revision:s.revision}
      })
      text.addEventListener('compositionend',()=>{commit(origin);origin=undefined})
      text.addEventListener('blur',()=>{origin=undefined})
    }
    handle=bindComposer(text,{button:save,replace:true,submitKey:()=>false,
      edit:(value,event)=>{ if (!event.isComposing && !handle.composing) commit() },
      send:()=>{ if (valid(token,save) && !ui.card.hidden && !save.hidden) perform(token.run.request('Save',confirm)) }
    })
    start.addEventListener('click',()=>{
      if (!valid(token,start) || start.disabled || ui.card.hidden || handle.composing) return
      perform(token.run.request(current().manual===null?'Leave':'Start',confirm))
    })
  }

  function render(session,busy) {
    const token=capture(),s=current(),v=get()
    if (dialog?.intent==='Close' && s?.detailsBlocked) dialog.abort()
    const active=v && v.state!=='Closed' && s?.trace===session.id && s.access==='Allowed'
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
    const changingClose=v.intent==='Close' && (v.flow!=='Free' || v.state==='Cancelled')
    card.hidden=!manual && !legacy && !review && !changingClose
    text.hidden=save.hidden=!manual
    start.hidden=!card.hidden && !legacy && !manual
    text.disabled=v.locked
    if (!handle?.composing && text.value!==v.text) text.value=v.text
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
      (v.flow!=='Free' || ['Cancelled','Unsent','Refused'].includes(v.state)) && hints[v.state] || t('taskDraft.'+ordinary)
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
