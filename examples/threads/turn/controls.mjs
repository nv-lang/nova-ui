import {samePage,sameTurn,scopeKey,capture} from './command.mjs'

const labels={
  StopReady:'Проверяю возможность остановки.',
  StopWaiting:'Ожидание подтверждения остановки.',
  StopChecking:'Исход отмены неизвестен.',
  StopObserved:'Ход завершён, исход отмены неизвестен.',
  Stopped:'Остановка подтверждена.',
  SteerReady:'Проверяю возможность уточнения.',
  SteerWaiting:'Ожидание ответа на уточнение.',
  SteerChecking:'Агент не подтвердил уточнение. Текст сохранён.',
  SteerObserved:'Ход завершён без подтверждения уточнения.',
  Accepted:'Агент принял уточнение.',
  Refused:'Команда отклонена.',
  Withdrawn:'Команда снята до отправки.',
  Unsent:'Команда не отправлена.'
}

export function turnControls({control,current,run,drain,error,recheck}) {
  let field,shown='',box
  const state=control.snapshot
  function key() {
    const s=current(),a=capture(s)
    return a && s.access==='Allowed' && s.ready?JSON.stringify(a):''
  }
  const editorKey=()=>{
    const s=current()
    return s?.access==='Allowed' && capture(s)?scopeKey(s):''
  }
  function act(stamp,intent) {
    const view=state()
    if (!view || stamp!==key() || !(intent==='Cancel'?view.canStop:view.canSteer)) return
    run(control.submit(view.who,intent))
  }
  function live(trace,entry) {
    const who=control.address()
    return who?.trace===trace && entry.owner===key() && !!entry.owner &&
      state()?.rows.some(row=>row.scope===entry.scope && row.id===entry.id && row.revision===entry.revision)
  }
  const queueOwner={
    restore(trace,entry,before,read,put) {
      if (live(trace,entry)) run(control.edit(control.address(),entry,{before,live:read,put}))
    },
    now(trace,entry) {
      if (live(trace,entry)) run(control.now(control.address(),entry))
    }
  }

  // The host retains the native toolbar. Extra feedback appears in the
  // existing notices area only once there is something to report.
  function notice(parent) {
    const view=state(),id=key()
    const doc=parent.ownerDocument
    const stop=view?.stop,steer=view?.steer
    const text=[]
    if (error()) text.push('Не удалось проверить запись. Проверьте состояние перед новым действием.')
    if (view) {
      if (stop) text.push(labels[stop.state])
      if (steer && (!stop || !steer.complete)) text.push(labels[steer.state])
      if (view.pause) text.push('Очередь приостановлена.')
      if (view.edit) text.push('Сообщение сохранено для редактирования.')
    }
    const signature=JSON.stringify([id,text,view?.pause,view?.edit,view?.stop?.request,view?.steer?.request])
    if (shown===signature) return
    shown=signature
    box?.remove()
    if (!text.length) return
    box=doc.createElement('div')
    box.className='turn-notice muted'
    box.setAttribute('role','status')
    box.textContent=text.join(' ')
    function button(name,label,fn) {
      const b=doc.createElement('button')
      b.type='button'
      b.className='link-btn turn-'+name
      b.textContent=label
      b.addEventListener('click',()=>{
        if (!id || key()!==id || signature!==shown || !b.isConnected) return
        run(fn())
      })
      box.append(' ',b)
    }
    if (view?.pause) button('resume','Возобновить очередь',async()=>{
      if (await control.resume(view.who,view.pause)) await drain(view.who)
    })
    if (view?.edit) button('return','Вернуть в пустое поле',()=>
      control.takeDraft(view.who,view.edit,{before:field.draft(),live:field.draft,put:field.put}))
    if (error() || [stop,steer].some(r=>r && !r.complete &&
        (r.state.endsWith('Observed') || r.state.endsWith('Checking'))))
      button('check','Проверить состояние',recheck)
    parent.append(box)
  }
  const turn={key,editorKey,state,act,notice,attach(port){field=port},
    allowSend:()=>{
      const view=state(),s=current()
      return !!view && !s?.editor?.composing && !s?.editor?.command &&
        (s.running?view.canQueue:!view.interrupt)
    }}
  return {turn,queueOwner,guardQueue:true,queueScope:trace=>({key:key(),allowed:!!key() && current()?.trace===trace}),
    read:()=>field?.read(),
    clear(c) {
      const s=current()
      return !!field && sameTurn(c.owner,s) && samePage(c.owner,s) && s.editor.trace===s.trace && field.clear()
    }}
}
