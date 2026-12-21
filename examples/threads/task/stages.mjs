// Demo catalog only. A real installation gets its ordered steps from the
// route document, and needs authoritative run and attempt identities.
const plans={
  fast:['changes','tests','result'],
  full:['plan','changes','tests','review','result']
}
const done=step=>['Done','Skipped'].includes(step.point.state)
const address=(run,n,attempt)=>JSON.stringify([run.id,run.subject,run.result,run.route,n,attempt])
function move(session,event,value) {
  if (session.transition(event,value).status!=='applied') throw new Error('Unexpected stage transition')
  return session.checkpoint()
}
function step(policy,run,n,attempt) {
  return {n,attempt,observation:'Pending',point:move(policy.watch.create(),'watch',address(run,n,attempt)),verdict:null}
}
export function startRoute(policy,review,route) {
  const run={id:review.answerId,subject:review.target.subject,result:review.result,route,serial:1}
  run.steps=plans[route].map((_,i)=>step(policy,run,i+1,1))
  return run
}
const mode=review=>review.state==='FastRequested'?'fast':review.state==='FullRequested'?'full':null
export function validateRoute(policy,review) {
  const run=review.run
  if (!run) return // older questions have no observation history
  const catalog=plans[mode(review)]
  const fail=()=>{throw new TypeError('Inconsistent route observation')}
  if (!catalog || run.id!==review.answerId || run.subject!==review.target.subject ||
      run.result!==review.result || run.route!==mode(review) || !Number.isSafeInteger(run.serial) ||
      run.serial<1 || !Array.isArray(run.steps) || run.steps.length!==catalog.length) fail()
  let pending=false
  for (let i=0;i<catalog.length;i++) {
    const row=run.steps[i]
    const {state,data}=policy.watch.resume(row.point).snapshot()
    if (row.n!==i+1 || !Number.isSafeInteger(row.attempt) || row.attempt<1 ||
        data.address!==address(run,row.n,row.attempt) || state==='Fresh' || row.observation!==state ||
        (pending && state!=='Pending') || (state==='Skipped' && !optional(run,row)) ||
        (state==='Done' && catalog[i]==='tests' ? !['green','red',null].includes(row.verdict) : row.verdict!==null))
      fail()
    if (!done(row)) pending=true
  }
}
const optional=(run,row)=>plans[run.route][row.n-1]==='review'
export const isTest=(run,row)=>plans[run.route][row.n-1]==='tests'
export const label=(run,row)=>({
  plan:'План',changes:'Проверка изменений',tests:'Тесты',review:'Дополнительное ревью',result:'Итог'
})[plans[run.route][row.n-1]]
export function actions(policy,run,row,{access,target}) {
  const first=run.steps.find(s=>!done(s))
  const intents=first===row?['Open','Pause','Resume','Complete','Skip']:
    run.steps.some(s=>s.point.state==='Running')?[]:['Reset']
  return intents.filter(intent=>policy.route({access,target,phase:row.point.state,
    intent,kind:optional(run,row)?'Optional':'Required'}).name===intent)
}

// Called on a private copy. The caller commits the whole observation in
// the same conditional transaction as the simulated recipient's action.
export function advanceRoute(policy,run,expected,intent,verdict,facts) {
  const {id,serial,n,attempt}=expected
  const row=run.steps[n-1]
  if (id!==run.id || serial!==run.serial || !row || n!==row.n || attempt!==row.attempt ||
      !actions(policy,run,row,facts).includes(intent)) return false
  const tests=intent==='Complete' && isTest(run,row)
  if (tests?!['green','red',null].includes(verdict):verdict!==null) return false
  if (intent==='Reset') {
    run.steps=run.steps.map(s=>s.n<n?s:step(policy,run,s.n,s.attempt+1))
  } else {
    const signal={Open:'opened',Pause:'paused',Resume:'opened',Complete:'finished',Skip:'skipped'}[intent]
    row.point=move(policy.watch.resume(row.point),signal)
    row.observation={Open:'Running',Resume:'Running',Pause:'Paused',Complete:'Done',Skip:'Skipped'}[intent]
    row.verdict=verdict
  }
  run.serial++
  return true
}
