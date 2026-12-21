import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,policy} from './support.mjs'
import {finishService,finishTarget,questionEvent} from './finish.mjs'
import {initial,memoryJournal,deferred} from './test-support.mjs'

const keep='Оставить как есть'
const merge='Слить изменения'
const close='Принять результат и закрыть задачу'
const fast='Быстрая задача'
const full='Полный путь'

function desk(early=false) {
  const journal=memoryJournal()
  let sequence=0
  const facts=initial({route:'interactive',manual:null,task:{
    id:'task-Alpha',opening:3,current:true,title:'Ревью',number:'038',state:early?'active':'ready',finish:early,
    branch:'feature/38',repository:'repo-A',fingerprint:'tree-7',worktree:'/workspace/38',
    documents:true,checked:true,artifact:'reviewed',reviewedArtifact:'reviewed'
  }})
  const current=()=>facts
  const mount=()=>finishService(policy,{journal,current,key:()=>facts.trace,local:()=>facts,
    newId:()=>String(++sequence)})
  const service=mount()
  return {journal,facts,mount,...service}
}
const ticket=(label,payload={},request='mcp-1')=>({trace:'s',attempt:'answer-A',
  payload:{request,answers:[{index:0,selected:[label]}],...payload}})

test('the finish offer is distinct from the three ready and four early answer options',jsOnly,async()=>{
  for (const early of [false,true]) {
    const d=desk(early)
    assert.equal(d.canAsk(d.facts),true)
    const value=await d.ask()
    const {review}=value
    assert.equal(review.state,'Open')
    assert.deepEqual(questionEvent(review),{request:'mcp-1',persistent:true,questions:[{
      question:'Как завершить задачу 038 «Ревью»? Слияние отправит изменения в origin/main. Маршрут запустит оставшиеся шаги проверки.',
      options:(early?[keep,merge,fast,full]:[keep,merge,close]).map(label=>({label}))
    }]})
    assert.equal(await d.ask(),null)
    assert.deepEqual(d.journal.saved,['Open'])
  }
  const d=desk()
  Object.assign(d.facts.task,{kind:'child',parent:'root',parentBranch:'topic/epic'})
  assert.equal(finishTarget(d.facts).title,'Как завершить задачу 038 «Ревью»? Цель слияния: ветка эпика topic/epic.')
})

test('only a changed offer can be expired, and only by its current owner',jsOnly,async()=>{
  const d=desk(),{review}=await d.ask(),request=review.request
  assert.equal(await d.expire(request),null)
  assert.equal((await d.inspect()).version,1)
  d.facts.task.branch='changed'
  assert.equal(await d.expire('another'),null)
  assert.equal(await d.expire(request,()=>false),null)
  assert.equal((await d.expire(request)).review.state,'Expired')
  assert.equal(await d.expire(request),null)
  assert.deepEqual(d.journal.saved,['Open','Expired'])
})

test('closed, busy, unknown, stale and incomplete targets cannot open a finish question',jsOnly,async()=>{
  for (const patch of [{access:'Unknown'},{access:'Denied'},{idle:0},{idle:false},{archived:true},{accepts:false},
    {queued:true},{detailsBlocked:true},{trace:''},{revision:0},{project:''},{registration:''}]) {
    const d=desk()
    Object.assign(d.facts,patch)
    assert.equal(await d.ask(),null)
  }
  for (const patch of [{id:''},{current:false},{state:'active'},{state:'done'},{state:'finishing'},
    {state:'running'},{fingerprint:''},{number:''},{title:''},{opening:0},{worktree:''},{job:'busy'},
    {repository:''},{running:true},{stale:true}]) {
    const d=desk()
    Object.assign(d.facts.task,patch)
    assert.equal(await d.ask(),null)
  }
})

test('the only owner effects follow the current menu and a consumed request',jsOnly,async()=>{
  for (const [early,option,state,effects,taskState,route] of [
    [false,close,'Closed',['close'],'done','interactive'],
    [false,merge,'MergeRequested',['merge'],'ready','interactive'],
    [true,merge,'MergeRequested',['merge'],'active','interactive'],
    [true,fast,'FastRequested',['route_set:fast','route_run:fast'],'active','fast'],
    [true,full,'FullRequested',['route_set:full','route_run:full'],'active','full'],
    [true,close,'Rejected',[],'active','interactive'],
    [false,fast,'Rejected',[],'ready','interactive'],
    [false,full,'Rejected',[],'ready','interactive'],
    [false,keep,'Dismissed',[],'ready','interactive']
  ]) {
    const d=desk(early)
    await d.ask()
    const {review,data}=await d.answer(ticket(option))
    assert.deepEqual([review.state,review.effects,data.task.state,data.route],[state,effects,taskState,route])
    assert.deepEqual(d.journal.saved,['Open','Recorded',state])
    assert.equal(await d.answer(ticket(close)),null)
    assert.equal((await d.inspect()).review.state,state)
  }
})

test('a wrong address leaves the question open, a bad local selection consumes it',jsOnly,async()=>{
  for (const patch of [{answers:[]},{answers:null},{answers:[{index:1,selected:[close]}]},
    {answers:[{index:0,selected:[close]},{index:0,selected:[close]}]},
    {answers:[{index:0,selected:[keep,close]}]},{answers:[{index:0,selected:[close],other:'text'}]},
    {answers:[{index:0,selected:[close+' ']}]},{answers:[{index:'0',selected:[close]}]},
    {skipped:true},{cancelled:true},{skipped:'true'}]) {
    const d=desk()
    await d.ask()
    assert.equal(await d.answer({...ticket(close),trace:'other'}),null)
    assert.equal(await d.answer(ticket(close,{},'mcp-other')),null)
    assert.deepEqual(d.journal.saved,['Open'])
    const {review}=await d.answer(ticket(close,patch))
    assert.deepEqual(review.effects,[])
    assert.equal(review.state,patch.skipped===true || patch.cancelled?'Dismissed':'Rejected')
    assert.equal(await d.mount().answer(ticket(close)),null)
    const next=await d.ask()
    assert.equal(next.review.request,'mcp-2')
    assert.equal(await d.answer(ticket(close)),null)
  }
})

test('two claimants and one question preserve only the winner, even for Keep or a malformed first answer',jsOnly,async()=>{
  for (const first of [merge,close,keep,'wrong']) {
    const d=desk(),q=d.mount()
    const offers=await Promise.all([d.ask(),q.ask()])
    assert.equal(offers.filter(Boolean).length,1)
    const entered=deferred(),release=deferred()
    d.journal.after=async()=>{
      d.journal.after=null
      entered.resolve()
      await release.promise
    }
    const result=d.answer(ticket(first))
    await entered.promise
    assert.equal((await q.inspect()).review.state,'Recorded')
    assert.equal(await q.answer({...ticket(close),attempt:'answer-B'}),null)
    assert.equal(await q.ask(),null)
    release.resolve()
    const row=await result
    assert.deepEqual(row.review.effects,first===merge?['merge']:first===close?['close']:[])
    assert.equal(row.review.answerId,'answer-A')
  }
})

test('a changed generation, task, title, project tree or offer cannot authorize an old choice',jsOnly,async()=>{
  for (const patch of [{id:'replaced'},{number:'039'},{opening:4},{title:'Changed'},{worktree:'other'},
    {branch:'other'},{parent:'other'},{parentBranch:'new'},{repository:'repo-B'},{fingerprint:'tree-8'},
    {state:'active',finish:true},{stale:true},{running:true},{job:'busy'}]) {
    const d=desk()
    await d.ask()
    Object.assign(d.facts.task,patch)
    const result=await d.answer(ticket(close))
    assert.equal(result.review.reason,'Changed')
    assert.deepEqual(result.review.effects,[])
  }
  const d=desk()
  await d.ask()
  d.facts.revision+=2
  const row=await d.answer(ticket(close))
  assert.equal(row.review.reason,'Changed')
  assert.deepEqual(row.review.effects,[])
})

test('a recorded answer, document rejection and a merge request do not prove completion',jsOnly,async()=>{
  for (const [option,patch,plan,reason] of [[merge,{artifact:'new'},'Apply','Artifact'],
    [close,{documents:false},'Apply','Documents'],[merge,{documents:false},'Apply','Documents'],
    [close,{checked:false},'Apply','Checks'],[merge,{checked:false},'Apply','Checks'],
    [close,{},'Restart','Restart'],[fast,{},'RouteRefused','Route']]) {
    const d=desk(option===fast)
    await d.ask()
    Object.assign(d.facts.task,patch)
    const {review,data}=await d.answer(ticket(option),()=>true,plan)
    assert.deepEqual([review.state,review.reason],['Rejected',reason])
    assert.deepEqual(review.effects,option===fast?['route_set:fast']:[])
    assert.notEqual(data.task.state,'done')
    assert.equal(data.route,'interactive')
    assert.equal(await d.answer(ticket(close)),null)
  }
  for (const plan of ['Crash','Lost']) {
    const d=desk()
    await d.ask()
    await d.answer(ticket(close),()=>true,plan)
    const next=d.mount(),{review,data}=await next.inspect()
    assert.equal(review.state,plan==='Crash'?'Recorded':'Unknown')
    assert.equal(data.task.state,'ready')
    assert.equal(await next.answer(ticket(close)),null)
    assert.equal(await next.ask(),null)
  }
})

test('a replacement or lost permission at either journal write cannot produce a finish effect',jsOnly,async()=>{
  for (const index of [1,2]) for (const field of ['grant','access','task']) {
    const d=desk()
    await d.ask()
    let writes=0
    d.journal.before=async()=>{
      if (++writes!==index) return
      if (field==='access') d.facts.access='Denied'
      if (field==='grant') d.facts.grant++
      if (field==='task') d.facts.task={...d.facts.task,id:'task-new'}
    }
    const result=await d.answer(ticket(close))
    const value=d.journal.rows.get('s').value
    assert.equal(value.data.task.state,'ready')
    if (index===1 && field==='task') {
      assert.deepEqual(value.review.effects,[])
      assert.equal(result.review.state,'Rejected')
    } else {
      assert.equal(value.review.effects,undefined)
      assert.equal(value.review.state,index===1?'Open':'Recorded')
      assert.equal(result?.review.state,index===2?'Recorded':undefined)
    }
  }
})

test('a stale grant cannot replay an offered question even when the task matches',jsOnly,async()=>{
  const d=desk()
  const {review}=await d.ask()
  d.facts.opening++
  assert.equal(finishTarget(d.facts).stamp,review.target.stamp)
  d.facts.grant++
  const next=await d.answer(ticket(close))
  assert.equal(next.review.state,'Rejected')
  assert.equal(d.matchesQuestion(d.facts,review),false)
  assert.deepEqual(next.review.effects,[])
  assert.equal(next.data.task.state,'ready')
})

test('an altered menu is not presented or used, even with the original stamp',jsOnly,async()=>{
  for (const patch of [{title:'other'},{gate:'Early'},{options:[keep,close,merge]}]) {
    const d=desk()
    await d.ask()
    const row=d.journal.rows.get('s')
    Object.assign(row.value.review.target,patch)
    assert.equal(d.matchesQuestion(d.facts,(await d.inspect()).review),false)
    const result=await d.answer(ticket(merge))
    assert.deepEqual(result.review.effects,[])
    assert.equal(result.review.state,'Rejected')
    assert.equal(result.review.reason,'Changed')
  }
})

async function routeDesk() {
  const d=desk(true)
  await d.ask()
  const result=await d.answer(ticket(full))
  Object.assign(d.facts,structuredClone(result.data))
  d.route=async()=>(await d.inspect()).review.run
  return d
}
const stageTicket=(run,n=1)=>({id:run.id,serial:run.serial,n,attempt:run.steps[n-1].attempt})

test('one writer per observation and no automatic reopening on late results',jsOnly,async()=>{
  const d=await routeDesk()
  const before=await d.route()
  const first=stageTicket(before)
  assert.equal(await d.stage(stageTicket(before,2),'Open'),false)
  assert.equal(await d.stage(first,'Skip'),false)
  const results=await Promise.all([d.stage(first,'Open'),d.mount().stage(first,'Open')])
  assert.deepEqual(results.sort(),[false,true])
  const running=stageTicket(await d.route())
  assert.equal(await d.stage(running,'Pause'),true)
  assert.equal(await d.stage(running,'Complete'),false)
  assert.equal(await d.stage(stageTicket(await d.route()),'Resume'),true)
  assert.equal(await d.stage(stageTicket(await d.route()),'Complete'),true)
  const done=stageTicket(await d.route())
  assert.equal(await d.stage(done,'Reset'),true)
  const next=await d.route()
  assert.equal(next.steps[0].attempt,2)
  assert.equal(await d.stage({...first,serial:next.serial},'Open'),false)
  assert.equal(await d.stage({...first,serial:next.serial,attempt:2,id:'other'},'Open'),false)
  assert.equal(next.steps[0].point.state,'Pending')
  assert.equal((await d.inspect()).review.state,'FullRequested')
})

test('old task, stale artifact and lost grant are checked before the conditional write',jsOnly,async()=>{
  for (const change of [s=>s.opening++,s=>s.grant++,s=>s.task.opening++,s=>s.task.id='different',
    s=>s.task.fingerprint='different',s=>s.access='Denied',s=>s.detailsBlocked=true,s=>s.route='fast']) {
    const d=await routeDesk()
    const ticket=stageTicket(await d.route())
    d.journal.before=()=>change(d.facts)
    assert.equal(await d.stage(ticket,'Open'),false)
    assert.equal(d.journal.rows.get('s').value.review.run.serial,1)
  }
})

test('an unknown command outcome cannot be resolved by replay or a reused step number',jsOnly,async()=>{
  const d=await routeDesk()
  const ticket=stageTicket(await d.route())
  d.journal.after=()=>{throw Error('lost notification')}
  await assert.rejects(d.stage(ticket,'Open'),/lost notification/)
  d.journal.after=null
  assert.equal(await d.mount().stage(ticket,'Open'),false)
  assert.equal((await d.route()).steps[0].point.state,'Running')
  assert.equal((await d.route()).serial,2)
  const raw=d.journal.rows.get('s').value.review.run
  raw.steps[0].point=raw.steps[1].point
  await assert.rejects(d.inspect(),TypeError)
})

test('a terminal checkpoint without a matching observation is not a completed stage',jsOnly,async()=>{
  const d=await routeDesk()
  const raw=d.journal.rows.get('s').value.review.run
  raw.steps[0].point.state='Done'
  await assert.rejects(d.inspect(),/Inconsistent route observation/)
  assert.equal(raw.serial,1)
  assert.equal(raw.steps[0].observation,'Pending')
})
