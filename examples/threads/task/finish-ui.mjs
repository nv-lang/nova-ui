import {binding,sameBinding} from './command.mjs'
import {finishSubject,finishTarget,questionEvent} from './finish.mjs'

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
  const answers=new Map()
  const live=()=>sameBinding(owner,source()) && source().access==='Allowed'
  const stamp=()=>live()?finishTarget(source())?.stamp:null
  const key=()=>JSON.stringify([sequence,owner,stamp(),source()?.detailsRevision,review?.request,review?.state])
  const signature=()=>JSON.stringify([key(),busy,failed])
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
    if (!value || !live()) return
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
    if (open()) feed(trace,'question_request',questionEvent(review))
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
      const value=await operation(valid)
      if (!valid()) return null
      const latest=value??await service.inspect()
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
      }
    }
  }
  function activate() {
    owner=binding(source())
    review=null
    sequence++
    busy=failed=false
    plan='Apply'
    if (live() && source().task?.fingerprint) return perform(()=>service.inspect())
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
    const stale=review?.state==='Open' && !open()
    if (!stale && !failed && review && review.target.subject!==finishSubject(source())) return []
    const text=failed?'Результат не получен. Проверьте состояние.':
      stale?reasons.Changed:reasons[review?.reason]??outcome[review?.state]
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
        perform(valid=>stale?service.expire(review.request,valid):service.inspect())
      })
      return [p,retry]
    }
    return [p]
  }
  const answer={
    answerTarget:id=>live() && id===owner.trace?project(session()):null,
    answerScope:()=>({generation:key(),revision:source()?.revision,gate:open()?'Open':'Denied'}),
    answerPort({ticket},current) {
      if (!open() || !current() || ticket.trace!==owner.trace || ticket.payload.request!==review.request)
        return false
      const mode=plan
      plan='Apply'
      return perform(valid=>{
        if (!current()) return null
        wire('question_answer',ticket.payload,ticket.attempt)
        return service.answer(ticket,()=>valid() && current(),mode)
      },ticket)
    }
  }
  return Object.freeze({activate,signature,attach,notice,answer,project,
    state:()=>live()?structuredClone(review):null,setPlan:value=>{plan=value},
    refresh:()=>perform(()=>service.inspect())})
}
