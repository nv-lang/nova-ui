import {binding,sameBinding} from './command.mjs'
import {finishSubject,finishSnapshot,finishTarget,questionEvent} from './finish.mjs'

import {label,isTest} from './stages.mjs'

const unknown='Ответ записан. Результат действия пока не подтверждён.'
const outcome={
  Expired:'Вопрос устарел. Откройте его заново.',
  Recorded:unknown,Unknown:unknown,
  Dismissed:'Задача оставлена без изменений.',
  Closed:'Задача закрыта в примере.',
  MergeRequested:'Имитатор принял запрос на слияние. Репозиторий не менялся.',
  FastRequested:'Имитатор принял запуск быстрой проверки.',
  FullRequested:'Имитатор принял запуск полного пути.'
}
const reasons={
  Changed:'Условия изменились. Откройте вопрос заново.',
  Restart:'Решение устарело после перезапуска. Откройте вопрос заново.',
  Invalid:'Нужен один вариант из предложенного списка.',
  Artifact:'Артефакт изменился после проверки.',
  Checks:'Не пройдена проверка задачи.',
  Documents:'Нужно проверить документы.',
  Route:'Маршрут не изменён. Проверка не запущена.'
}

export function finishControls({service,source,session,feed,log,now,newId,draw,paint,report}) {
  let owner,review,busy=false,sequence=0,plan='Apply',failed=false
  let seen=-1,refreshing=0,again=false
  const answers=new Map()
  const live=()=>sameBinding(owner,source()) && source().access==='Allowed'
  const stamp=()=>live()?finishTarget(source())?.stamp:null
  const key=()=>JSON.stringify([sequence,owner,stamp(),source()?.detailsRevision,review?.request,review?.state,review?.run?.serial])
  const sameSubject=()=>review?.target.subject===finishSubject(source())
  const historical=()=>Boolean(review?.result && review.result!==finishSnapshot(source()))
  // Once Closed, finishTarget is empty. Keep the visible outcome current
  // even if a contradictory snapshot reuses the same revision.
  const signature=()=>JSON.stringify([key(),busy,failed,sameSubject(),historical()])
  const open=()=>!failed && live() && service.matchesQuestion(source(),review)
  function project(s) {
    const here=live() && s.id===owner.trace
    const subject=here?finishSubject(source()):null
    const pending=here && open() && s.pendingQuestion?.request===review.request
    const messages=s.messages.filter(m=>m.role!=='answer' || !answers.has(m.request) ||
      answers.get(m.request)===subject)
    return {...s,messages,pendingQuestion:pending?s.pendingQuestion:null}
  }
  function publish(value,ticket) {
    if (!value || !live() || value.version<seen) return
    seen=value.version
    const trace=owner.trace
    if (value.data.revision>source().revision) paint(trace,value.data)
    review=value.review
    const prior=session().pendingQuestion?.request
    if (prior && (prior!==review?.request || review.state!=='Open')) {
      if (ticket && ticket.attempt===review?.answerId && ticket.payload.request===prior) {
        answers.set(prior,review.target.subject)
        feed(trace,'question_answer',ticket.payload)
      } else feed(trace,'question_resolved',{request:prior})
    }
    if (open() && prior!==review.request) feed(trace,'question_request',questionEvent(review))
  }

  async function perform(operation,ticket) {
    if (!live() || busy) return false
    const address=key(),generation=sequence
    const valid=()=>generation===sequence && live() && key()===address
    busy=true
    failed=false
    draw()
    try {
      if (!valid()) return false
      const value=operation?await operation(valid):null
      if (!valid()) return null
      // An IDB completion notification can arrive after another page has
      // already answered. Do not display the original write as current.
      const latest=await service.inspect()
      if (!valid()) return null
      publish(latest,ticket)
      return ticket && value?.review?.answerId===ticket.attempt?{ticket,signal:'accept'}:null
    } catch (error) {
      if (generation===sequence && live()) {
        failed=true
        report(error)
      }
      return null
    } finally {
      if (generation===sequence) {
        busy=false
        draw()
        if (again) void reconcile()
      }
    }
  }
  // A nudge is not a receipt. Reads may overlap or be delayed, and a new
  // opening may already own the page when an old read returns.
  async function reconcile() {
    if (!live() || !source().task?.fingerprint) return
    if (busy || refreshing===sequence) { again=true;return }
    const generation=sequence
    refreshing=generation
    again=false
    try {
      const latest=await service.inspect()
      if (generation!==sequence || !live()) return
      if (busy) { again=true;return }
      if (latest && latest.version>seen) {
        failed=false
        publish(latest)
        draw()
      }
    } catch (error) {
      if (generation===sequence && live()) {
        failed=true
        report(error)
        draw()
      }
    } finally {
      if (generation===sequence) {
        refreshing=0
        if (again && !busy) void reconcile()
      }
    }
  }
  function activate() {
    owner=binding(source())
    review=null
    sequence++
    seen=-1
    busy=failed=again=false
    plan='Apply'
    if (live() && source().task?.fingerprint) return perform()
  }
  function wire(kind,input,id=newId()) {
    log({id,kind,input,trace:owner.trace,step:session().lastStep+1,time:now()})
  }
  function attach(node,s) {
    const captured=key()
    node.disabled=busy || failed || !live() || !service.canAsk(source(),review)
    node.addEventListener('click',()=>{
      if (busy || node.disabled || !live() || s.id!==owner.trace || captured!==key() ||
          !node.isConnected || !service.canAsk(source(),review)) return
      perform(valid=>{
        wire('owner_action',{action:'finish_task',proposal:0})
        return service.ask(valid)
      })
    })
  }
  function notice(doc) {
    if (!live()) return []
    const stale=!failed && review?.state==='Open' && !service.matchesQuestion(source(),review)
    if (!stale && !failed && review && !sameSubject()) return []
    const text=failed?'Результат не получен. Проверьте состояние.':
      stale?reasons.Changed:historical()?'Предыдущий ответ относится к другой версии задачи.':
      reasons[review?.reason]??outcome[review?.state]
    if (!text) return []
    const p=doc.createElement('p')
    p.className='finish-result'
    p.setAttribute('role','status')
    p.textContent=text
    if (stale || failed || ['Recorded','Unknown'].includes(review?.state)) {
      const retry=doc.createElement('button')
      retry.type='button'
      retry.className='link-btn finish-check'
      retry.disabled=busy
      retry.textContent=stale?'Снять устаревший вопрос':'Проверить состояние'
      const captured=key()
      retry.addEventListener('click',()=>{
        if (busy || !live() || captured!==key() || !retry.isConnected) return
        perform(stale?valid=>service.expire(review.request,valid):null)
      })
      return [p,retry]
    }
    if (!failed && !historical() && review?.run) return [p,routePanel(doc,review.run)]
    return [p]
  }

  function routePanel(doc,run) {
    const panel=doc.createElement('div')
    panel.className='stage-watch'
    const titles={Pending:'Ожидает',Running:'В работе',Paused:'Приостановлен',Skipped:'Пропущен',Done:'Завершён'}
    const labels={Open:'Начать этап',Pause:'Приостановить',Resume:'Продолжить',
      Complete:'Завершить этап',Skip:'Пропустить',Reset:'Сбросить с этого этапа'}
    const captured=key()
    const list=doc.createElement('ol')
    panel.append(list)
    for (const row of run.steps) {
      const item=doc.createElement('li')
      const name=label(run,row)
      item.textContent=name+' · '+titles[row.point.state]
      if (row.point.state==='Done' && isTest(run,row))
        item.append(row.verdict==='green'?' · прошли':row.verdict==='red'?' · ошибки':' · нет результата')
      list.append(item)
      for (const intent of service.choices(run,row)) {
        const tests=intent==='Complete' && isTest(run,row)
        for (const verdict of tests?['green','red',null]:[null]) {
          const button=doc.createElement('button')
          button.type='button'
          button.className='route-btn'
          button.dataset.action=intent
          button.disabled=busy
          button.textContent=tests?({green:'Тесты прошли',red:'Есть ошибки'})[verdict]??'Без результата':labels[intent]
          const ticket={id:run.id,serial:run.serial,n:row.n,attempt:row.attempt}
          const valid=()=>live() && !busy && !failed && key()===captured && !historical() && button.isConnected
          button.addEventListener('click',()=>{
            if (!valid()) return
            if (intent==='Reset' && (!doc.defaultView.confirm('Сбросить этап «'+name+'» и все следующие?') || !valid())) return
            perform(alive=>service.stage(ticket,intent,verdict,alive))
          })
          item.append(' ',button)
        }
      }
    }
    const summary=doc.createElement('span')
    summary.className='muted'
    summary.setAttribute('role','status')
    summary.textContent=run.steps.every(s=>['Done','Skipped'].includes(s.point.state))?
      'Этапы закончены. Закрытие задачи не подтверждено.':'Этапы имитатора. Реальные проверки не запускаются.'
    panel.append(summary)
    return panel
  }
  const answer={
    answerTarget:id=>live() && id===owner.trace?project(session()):null,
    answerScope:()=>({generation:key(),revision:source()?.revision,gate:open()?'Open':'Denied'}),
    answerPort({ticket},current) {
      if (!open() || !current() || ticket.trace!==owner.trace || ticket.payload.request!==review.request)
        return false
      const mode=plan
      plan='Apply'
      return perform(async valid=>{
        if (!current()) return null
        const prior=await service.inspect()
        if (!valid() || !current() || prior?.review?.request!==ticket.payload.request ||
            !service.matchesQuestion(source(),prior.review)) return null
        wire('question_answer',ticket.payload,ticket.attempt)
        return service.answer(ticket,()=>valid() && current(),mode)
      },ticket)
    }
  }
  return Object.freeze({activate,reconcile,signature,attach,notice,answer,project,
    state:()=>live()?structuredClone(review):null,setPlan:value=>{plan=value},
    refresh:()=>perform()})
}
