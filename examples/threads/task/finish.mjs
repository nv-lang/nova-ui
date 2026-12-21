// An isolated, conditional owner-action port. A question and its answer
// share the synthetic task source's journal row. No Git or agent is invoked.
import {binding,identifier,sameBinding} from './command.mjs'

import {startRoute,validateRoute,advanceRoute,actions} from './stages.mjs'

const labels={
  Keep:'Оставить как есть',Merge:'Слить изменения',Close:'Принять результат и закрыть задачу',
  Fast:'Быстрая задача',Full:'Полный путь'
}
const ready=['Keep','Merge','Close'],early=['Keep','Merge','Fast','Full']
const version=n=>Number.isSafeInteger(n) && n>0

// Bind both the offer and its visible answer to the same grant and task.
// The local opening is checked by each page, independently of this row.
export function finishSubject(s) {
  const t=s?.task
  return JSON.stringify([s?.account,s?.trace,s?.instance,s?.project,s?.daemon,s?.registration,
    s?.grant,t?.id,t?.opening,t?.number])
}

// The server identity deliberately excludes the local opening: two pages
// can see one question. Each page checks its own opening before sending.
export function finishTarget(s) {
  const t=s?.task
  const gate=t?.state==='ready'?'Ready':t?.state==='active' && t.finish===true?'Early':'Unavailable'
  if (!binding(s) || !version(s.revision) || s.access!=='Allowed' || s.archived!==false ||
      s.idle!==true || s.accepts!==true || s.queued!==false || s.detailsBlocked || gate==='Unavailable' ||
      t.current!==true || t.stale || t.job || t.running || !version(t.opening) ||
      ![s.route,t.id,t.number,t.title,t.worktree,t.branch,t.fingerprint,t.repository].every(identifier))
    return null
  const prefix='Как завершить задачу '+t.number+' «'+t.title+'»? '
  const title=prefix+(t.kind==='child' && t.parentBranch
    ?'Цель слияния: ветка эпика '+t.parentBranch+'.'
    :'Слияние отправит изменения в origin/main. Маршрут запустит оставшиеся шаги проверки.')
  const options=(gate==='Ready'?ready:early).map(k=>labels[k])
  const subject=finishSubject(s)
  const stamp=JSON.stringify([subject,s.revision,s.route,t.state,t.kind,t.parent,t.parentBranch,
    t.worktree,t.branch,t.repository,t.fingerprint,title,options])
  return {stamp,subject,gate,title,options}
}

// The answer refers to the resulting version, including changes made by
// the simulated service itself. A later snapshot is not that same result.
export function finishSnapshot(s) {
  const t=s?.task
  return JSON.stringify([s?.revision,s?.route,t?.id,t?.opening,t?.number,t?.state,t?.branch,
    t?.repository,t?.worktree,t?.fingerprint,t?.artifact,t?.job,t?.running,t?.title])
}

export function questionEvent(review) {
  const {request,target}=review
  return {request,persistent:true,questions:[{question:target.title,options:target.options.map(label=>({label}))}]}
}

function selected(input) {
  const {skipped,cancelled,answers}=input
  if (skipped===true || cancelled===true) return 'Skip'
  if ((skipped!==undefined && skipped!==false) || (cancelled!==undefined && cancelled!==false) ||
      !Array.isArray(answers) || answers.length!==1) return 'Invalid'
  const item=answers[0]
  if (item?.index!==0 || !Array.isArray(item.selected) || item.selected.length!==1 ||
      (item.other!==undefined && item.other!=='')) return 'Invalid'
  return Object.keys(labels).find(k=>item.selected[0]===labels[k])??'Invalid'
}

const rejected=reason=>({signal:'reject',reason,effects:[]})
function resolve(action,s,plan) {
  if (action==='Dismiss') return {signal:'dismiss',effects:[]}
  if (action==='Refresh') return rejected('Changed')
  if (action==='Reject') return rejected('Invalid')
  const t=s.task
  if (action==='CloseTask' || action==='MergeTask') {
    if (action==='MergeTask' && (t.artifact!==t.reviewedArtifact || !identifier(t.artifact)))
      return rejected('Artifact')
    if (t.documents!==true) return rejected('Documents')
    if (t.checked!==true) return rejected('Checks')
    if (action==='CloseTask')
      return {signal:'closed',patch:{task:{...t,state:'done',finish:false,closeable:false}},effects:['close']}
    return {signal:'mergeCalled',patch:{task:{...t,job:'merge'}},effects:['merge']}
  }
  if (action==='FastRoute' || action==='FullRoute') {
    const route=action==='FastRoute'?'fast':'full'
    const change='route_set:'+route
    // A refused route change must never run the previously active route.
    if (plan==='RouteRefused') return {...rejected('Route'),effects:[change]}
    return {signal:route+'Called',patch:{route,task:{...t,finish:false,running:true}},
      effects:[change,'route_run:'+route]}
  }
  return rejected('Unavailable')
}

function advance(run,signal,id) {
  const result=run.transition(signal,id)
  if (result.status!=='applied') throw new Error('Unexpected finish transition')
  return {state:result.snapshot.state,checkpoint:run.checkpoint()}
}

const held=state=>['Open','Recorded','Unknown','MergeRequested','FastRequested','FullRequested'].includes(state)
export function finishService(policy,{journal,key,current,local,newId}) {
  const matches=(who,alive)=>{
    if (!alive()) return false
    const s=current()
    return sameBinding(who,s) && s.access==='Allowed'
  }
  function sameTarget(next,target) {
    return Boolean(next && target && next.stamp===target.stamp && next.subject===target.subject &&
      next.title===target.title && next.gate===target.gate &&
      JSON.stringify(next.options)===JSON.stringify(target.options))
  }
  const matchesQuestion=(s,review)=>review?.state==='Open' && sameTarget(finishTarget(s),review.target)
  function allowed(s,stage,target,choice='None') {
    const next=finishTarget(s)
    return policy.choice({owner:s?'Current':'Closed',access:s?.access??'Unknown',
      target:!target?'Unproved':sameTarget(next,target)?'Same':'Changed',
      gate:next?.gate??'Unavailable',stage,choice}).name
  }
  function canAsk(s,review) {
    return !held(review?.state) && allowed(s,'Offer',finishTarget(s))==='Ask'
  }
  function resume(review) {
    const run=policy.question.resume(review.checkpoint)
    const {state,data}=run.snapshot()
    if (state!==review.state || data.requestId!==review.request || !identifier(review.request) ||
        data.answerId!==(review.answerId??'') || !identifier(review.target?.stamp) ||
        !identifier(review.target.subject) ||
        !['Ready','Early'].includes(review.target.gate) || !Array.isArray(review.target.options))
      throw new TypeError('Inconsistent finish question')
    validateRoute(policy,review)
    return run
  }
  async function read(who,alive) {
    const row=await journal.read(key(who))
    if (!matches(who,alive)) return null
    const value=row?.value??{results:[]}
    const data=local(who.trace)
    if (!value.data || data.revision>value.data.revision) value.data=structuredClone(data)
    if (value.review) resume(value.review)
    return {value,version:row?.version??0}
  }
  async function inspect() {
    const who=binding(current())
    if (!who || current().access!=='Allowed') return null
    const row=await read(who,()=>true)
    return row?{...row.value,version:row.version}:null
  }
  async function ask(alive=()=>true) {
    const s=current(),who=binding(s),target=finishTarget(s)
    if (!who || !canAsk(s) || !alive()) return null
    const row=await read(who,alive)
    if (!row || held(row.value.review?.state) ||
        allowed({...current(),...row.value.data},'Offer',target)!=='Ask') return null
    const id=newId(),request='mcp-'+id
    if (!identifier(id) || request===row.value.review?.request)
      throw new TypeError('A fresh question id is required')
    const review={request,target,...advance(policy.question.create(),'offer',request)}
    const next={...row.value,review}
    const valid=()=>matches(who,alive) && allowed(current(),'Offer',target)==='Ask'
    return await journal.commit(key(who),row.version,next,valid)?next:null
  }

  async function expire(request,alive=()=>true) {
    const who=binding(current())
    if (!who || !matches(who,alive)) return null
    const row=await read(who,alive),asked=row?.value.review
    if (asked?.state!=='Open' || request!==asked.request) return null
    const next={...row.value,review:{...asked,...advance(resume(asked),'expire')}}
    const stale=()=>matches(who,alive) && !matchesQuestion(current(),asked)
    return stale() && await journal.commit(key(who),row.version,next,stale)?next:null
  }

  async function answer(ticket,alive=()=>true,plan='Apply') {
    if (!['Apply','Crash','Lost','Restart','RouteRefused'].includes(plan))
      throw new TypeError('Unexpected finish plan')
    // This method models the recipient. A foreign trace cannot take the slot.
    // A malformed choice with the right address DOES consume it.
    const s=current(),who=binding(s)
    if (!who || s.access!=='Allowed' || ticket?.trace!==who.trace || !identifier(ticket?.attempt) ||
        !identifier(ticket?.payload?.request) || !alive()) return null
    const {attempt,payload}=structuredClone(ticket)
    const row=await read(who,alive),asked=row?.value.review
    if (asked?.state!=='Open' || payload.request!==asked.request) return null
    const run=resume(asked)
    const review={...asked,answerId:attempt,...advance(run,'take',attempt)}
    const recorded={...row.value,review}
    if (!await journal.commit(key(who),row.version,recorded,()=>matches(who,alive))) return null
    // The first commit is the only evidence of consuming this request.
    // A crash here leaves Recorded. No page can replay the operation.
    if (plan==='Crash' || !matches(who,alive)) return recorded
    const present=current()
    const data=recorded.data.revision>present.revision?recorded.data:local(who.trace)
    const at={...present,...data}
    const action=allowed(at,'Answer',asked.target,selected(payload))
    const result=plan==='Lost'?{signal:'lost',effects:[]}:
      plan==='Restart'?rejected('Restart'):resolve(action,at,plan)
    const final={...review,...advance(run,result.signal),reason:result.reason??null,effects:result.effects}
    const updated=result.patch?{...data,...result.patch,revision:data.revision+1}:data
    const next={...recorded,data:updated,review:{...final,result:finishSnapshot(updated)}}
    if (['FastRequested','FullRequested'].includes(final.state))
      next.review.run=startRoute(policy,next.review,updated.route)
    const valid=()=>matches(who,alive) && (!result.effects.length ||
      (allowed(current(),'Answer',asked.target,selected(payload))===action &&
       resolve(action,current(),plan).signal===result.signal))
    if (!await journal.commit(key(who),row.version+1,next,valid)) return recorded
    return next
  }
  function currentRoute(s,run) {
    return !!run && s?.access==='Allowed' && s.archived===false && s.accepts===true &&
      !s.detailsBlocked && s.task?.current===true && !s.task.stale &&
      finishSubject(s)===run.subject && finishSnapshot(s)===run.result && s.route===run.route
  }
  function facts(s,run) {
    return {access:s?.access??'Unknown',target:!s?'Unproved':currentRoute(s,run)?'Same':'Changed'}
  }
  async function stage(expected,intent,verdict=null,alive=()=>true) {
    const who=binding(current())
    if (!who || !matches(who,alive) || !expected) return false
    const ticket=structuredClone(expected)
    const row=await read(who,alive)
    const run=row?.value.review?.run
    const valid=()=>matches(who,alive) && currentRoute(current(),run)
    if (!valid() || !currentRoute({...current(),...row.value.data},run) ||
        !advanceRoute(policy,run,ticket,intent,verdict,facts(current(),run))) return false
    validateRoute(policy,row.value.review)
    return journal.commit(key(who),row.version,row.value,valid)
  }
  const choices=(run,row)=>actions(policy,run,row,facts(current(),run))
  return Object.freeze({canAsk,matchesQuestion,inspect,ask,answer,expire,stage,choices})
}
