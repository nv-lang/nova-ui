import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,policy,trees,prepare} from './support.mjs'
import {railReader} from './reader.mjs'

const facts=()=>({account:'a',trace:'s',project:'A',daemon:'local',instance:'s1',registration:'r1',
  opening:1,grant:1,mode:'interactive',task:'038',access:'Allowed'})
const ready={kind:'sessions_ready',sessions:[]}
const details=(message='A',number='038')=>({number,status:'done',stage:'',message,progress:'',review:'',log:''})
const task=(step,message,trace='s')=>({kind:'task_details',trace,input:details(message),step,time:1000-step})
const row=(n,thread='s',turn='u',task='038',branch='')=>({thread,name:thread,turn,task,branch,group:branch,
  agent:'a',model:'m',started:10,ended:11,attempts:[{attempt:'',sequence:1,total:n,final:true}]})
const usage=(step,rows,scope='thread',root=scope==='thread'?'s':'038')=>({
  kind:'usage_report',trace:'s',input:{scope,root,rows},step,time:1000-step})
function fixture({start=true,covers,change,origin,reply=()=>true}={}) {
  const live=facts(), sent=[], changes=[], timers=[]
  const reader=railReader(policy,{current:()=>live,covers,origin,
    send:message=>{sent.push(message);return reply(message)},
    arm:fire=>{
      const timer={fire,cancelled:false}
      timers.push(timer)
      return ()=>{timer.cancelled=true}
    },
    change:(topic,action)=>{changes.push([topic,action]);change?.(topic,action)}
  })
  const wire=reader.connect()
  if (start) wire.frame(ready)
  const move=next=>{Object.assign(live,next);reader.sync()}
  return {reader,live,sent,changes,timers,wire,move,...reader}
}
const ask=(f,topic,event)=>{assert.equal(f.request(topic),true);f.wire.frame(event)}
const message=f=>f.state('details').value?.message

test('the rail contracts reject valid replacements before any dispatch',jsOnly,()=>{
  assert.deepEqual(policy.read.describe().data,[])
  const turn=trees()
  turn.turn.revision++
  assert.throws(()=>prepare(turn),/\$\.revision/)
  const changed=trees()
  changed.read.data.push({name:'external',type:'str',initial:{expr:{op:'lit',value:''}}})
  assert.throws(()=>prepare(changed),/\$\.data/)
  const other=trees()
  other.reply.types.variants.at(-1).cases.push({name:'Other'})
  assert.throws(()=>prepare(other),/\$\.types\.variants/)
})

test('a details response must agree with the current task state when supplied',jsOnly,()=>{
  for (const expected of ['active','running','ready','finishing','done','bogus','']) {
    const f=fixture()
    f.move({taskState:expected})
    for (const [step,status] of ['done','active','running','ready','finishing','bogus',''].entries()) {
      const event=task(step+1,'unsafe unless compatible')
      event.input.status=status
      ask(f,'details',event)
      const live=['active','running']
      const ok=live.includes(expected)?live.includes(status):
        ['ready','finishing','done'].includes(expected) && expected===status
      assert.equal(f.state('details').state,ok?'Ready':'Check',expected+' / '+status)
      if (!ok) assert.equal(f.state('details').value,null)
    }
  }
  const f=fixture()
  f.move({taskState:'active'})
  f.request('details')
  f.move({taskState:'done'})
  f.request('details')
  f.wire.frame(task(1,'previous'))
  assert.equal(message(f),undefined)
  f.wire.frame(task(2,'current'))
  assert.equal(message(f),'current')
})

test('only the current socket after sessions_ready may issue a read',jsOnly,()=>{
  const f=fixture({start:false,covers:()=>true})
  f.request('thread')
  f.request('thread')
  f.request('task')
  f.request('details')
  assert.equal(f.state('details').state,'Reserved')
  f.wire.frame([{kind:'sessions_ready'},task(3)])
  assert.deepEqual(f.sent,[])
  const next=f.connect()
  f.wire.frame(ready)
  assert.deepEqual(f.sent,[])
  next.frame(ready)
  assert.deepEqual(f.sent,[
    {kind:'usage_report_get',trace:'s',input:{scope:'thread'}},
    {kind:'usage_report_get',trace:'s',input:{scope:'task'}},
    {kind:'task_details_get',trace:'s',input:{}}])
  next.frame(ready)
  assert.equal(f.sent.length,3)
  f.wire.frame(task(4))
  assert.equal(message(f),undefined)
  next.frame([task(5,'live'),usage(6,[row(5)],'task'),usage(7,[row(6)])])
  assert.equal(message(f),'live')
  assert.equal(f.state('task').serial,6)
  assert.equal(f.state('thread').serial,7)
  f.wire.stop()
  assert.equal(message(f),'live')
  next.stop()
  assert.equal(message(f),undefined)
  assert.throws(()=>f.request('machine'),TypeError)
  assert.throws(()=>f.state('usage_report'),TypeError)
})

test('a replaced observation reserves no address before readiness',jsOnly,()=>{
  const f=fixture({start:false})
  f.request('details')
  f.move({opening:2,trace:'b'})
  f.request('thread')
  f.wire.frame(ready)
  assert.deepEqual(f.sent,[{kind:'usage_report_get',trace:'b',input:{scope:'thread'}}])
})

test('fresh serial and identical content advance once without redrawing, time is irrelevant',jsOnly,()=>{
  for (const topic of ['details','thread','task']) {
    const f=fixture({covers:()=>true})
    const event=(step,n)=>topic==='details'?task(step,String(n)):usage(step,[row(n)],topic)
    ask(f,topic,event(10,111))
    const external=f.state(topic)
    if (topic==='details') external.value.message='tampered'
    else external.value.rows[0].attempts[0].total=222
    const same=event(12,111)
    same.input=Object.fromEntries(Object.entries(same.input).reverse())
    ask(f,topic,same)
    ask(f,topic,event(11,222))
    ask(f,topic,event(12,111))
    assert.equal(f.state(topic).serial,12)
    assert.equal(f.state(topic).published,10)
    assert.deepEqual(f.state(topic).value,event(10,111).input)
    assert.deepEqual(f.changes,[[topic,'Publish']])
    ask(f,topic,event(12,333))
    assert.equal(f.state(topic).state,'Check')
    assert.equal(f.state(topic).value,null)
    ask(f,topic,event(12,111))
    assert.equal(f.state(topic).state,'Check')
    ask(f,topic,event(13,444))
    assert.equal(f.state(topic).state,'Ready')
    assert.deepEqual(f.state(topic).value,event(13,444).input)
    for (const bad of [0,-1,undefined,1.1,2**53,'16']) {
      ask(f,topic,event(bad,555))
      assert.equal(f.state(topic).state,'Check')
      assert.equal(f.state(topic).serial,13)
    }
  }
})

test('A to B to A holds old reads by kind and scope until consumed, without reading their payload',jsOnly,()=>{
  const f=fixture({covers:()=>true})
  for (const topic of ['details','thread','task']) f.request(topic)
  f.move({project:'B',opening:2,task:'039'})
  f.request('details')
  f.move({project:'A',opening:3,task:'038'})
  for (const topic of ['thread','task','details','details']) f.request(topic)
  assert.equal(f.sent.length,3)
  f.wire.frame([usage(11,[],'other'),{kind:'usage_report',trace:'s',input:{}},task(1,'foreign','other')])
  assert.equal(f.sent.length,3)
  assert.equal(f.state('details').pending,'Draining')
  let decoded=0
  const bad=()=>{decoded++;throw Error('must not decode')}
  f.wire.frame({kind:'task_details',trace:'s',get input(){return bad()}})
  assert.equal(f.sent.length,4)
  f.wire.frame({kind:'usage_report',trace:'s',input:{scope:'task',get rows(){return bad()}}})
  assert.equal(f.sent.length,5)
  assert.equal(f.state('thread').pending,'Draining')
  f.wire.frame(usage(13,[]))
  assert.equal(f.sent.length,6)
  assert.equal(decoded,0)
  assert.equal(message(f),undefined)
  assert.equal(f.state('task').value,null)
  assert.equal(f.state('thread').value,null)
  f.wire.frame([task(14,'latest'),usage(15,[]),usage(16,[],'task')])
  assert.equal(message(f),'latest')
  assert.equal(f.state('thread').serial,15)
  assert.equal(f.state('task').serial,16)
})

test('switching tasks does not split the details slot, a late empty answer cannot erase the new one',jsOnly,()=>{
  const f=fixture()
  f.request('details')
  f.move({task:'039'})
  f.request('details')
  assert.equal(f.sent.length,1)
  f.wire.frame([{kind:'task_details',trace:'s',input:{},step:50},task(51,'same frame')])
  assert.equal(f.sent.length,2)
  assert.equal(message(f),undefined)
  f.wire.frame({...task(52),input:details('current','039')})
  assert.equal(message(f),'current')
  f.wire.frame({kind:'task_details',trace:'s',input:{},step:2})
  assert.equal(message(f),'current')
})

test('permissions and every identity coordinate are checked on reads and before showing cached text',jsOnly,()=>{
  for (const k of Object.keys(facts())) {
    const f=fixture()
    ask(f,'details',task(1,'secret'))
    f.request('details')
    f.live[k]=k==='access'?'Denied':k==='task'?'039':'other'
    assert.equal(message(f),undefined,k)
    f.wire.frame(task(2,'late'))
    Object.assign(f.live,facts())
    assert.equal(message(f),undefined,k)
    assert.equal(f.sent.length,2)
    ask(f,'details',task(3,'new'))
    assert.equal(message(f),'new',k)
  }
  for (const access of ['Denied','Unknown','other']) {
    const f=fixture()
    f.request('details')
    f.request('thread')
    f.live.access=access
    let reads=0
    f.wire.frame([{...task(2),get input(){reads++;return details('secret')}},
      {kind:'usage_report',trace:'s',input:{scope:'thread',get rows(){reads++;return []}}}])
    assert.equal(reads,0)
    assert.equal(f.request('thread'),false)
    assert.equal(f.state('details').state,access==='Denied'?'Denied':'Unknown')
    assert.deepEqual(f.changes,[['reset',access==='Denied'?'Purge':'Block']])
  }
})

test('wrong task, foreign thread root, malformed or mixed reports cannot reach the cache',jsOnly,()=>{
  const f=fixture()
  for (const bad of [{},null,[],details('other','039'),{...details(),stage:0},{...details(),progress:undefined}]) {
    ask(f,'details',{...task(1),input:bad})
    assert.equal(f.state('details').state,'Check')
    assert.equal(message(f),undefined)
  }
  const badRow=change=>usage(1,[{...row(1),...change}])
  const badSample=change=>badRow({attempts:[{...row(1).attempts[0],...change}]})
  for (const bad of [
    usage(1,[row(222)],'thread','other'),usage(1,[row(1,'b')]),
    usage(1,[row(1,'s','t','038','x')]),usage(1,[row(22,'child','c','039','child')]),
    usage(1,[row(1),row(1)]),usage(1,null),usage(1,['string']),badRow({turn:''}),
    badRow({started:0}),badRow({ended:9}),badRow({name:null}),badRow({attempts:{}}),
    badRow({attempts:[...row(1).attempts,...row(1).attempts]}),badSample({sequence:-1}),
    badSample({attempt:3}),badSample({final:'yes'}),badSample({total:-1}),badSample({thought:1.5}),
    badSample({cached:2**53})
  ]) {
    ask(f,'thread',bad)
    assert.equal(f.state('thread').state,'Check',JSON.stringify(bad))
    assert.equal(f.state('thread').value,null)
  }
  ask(f,'thread',usage(2,[row(101)]))
  assert.equal(f.state('thread').value.rows[0].attempts[0].total,101)
  // Both sources can have 038 or independent children called 039.
  // Neither the current project nor a matching wire root proves historical attribution.
  const alpha=[row(101),row(7,'a','u2'),row(13,'a','u3','039','039')]
  for (const rows of [alpha,[...alpha,row(222,'b')],[...alpha,row(44,'b','u4','039','039')],[]]) {
    ask(f,'task',usage(3,rows,'task'))
    assert.equal(f.state('task').value,null)
    assert.equal(f.state('task').state,'Check')
  }
  assert.ok(f.changes.every(([kind,result])=>result!=='Publish'||kind==='thread'))
})

test('only the authoritative source can attest task lineage and thread descendants',jsOnly,()=>{
  for (const topic of ['thread','task']) {
    const rows=[row(101),row(7,'child','u','039',topic==='thread'?'child':'039')]
    let checked=0
    const f=fixture({covers:(scope,report)=>{
      checked++
      assert.ok(Object.isFrozen(scope))
      assert.equal(scope.project,'A')
      assert.deepEqual(report.rows,rows)
      report.rows.pop()
      return true
    }})
    ask(f,topic,usage(1,rows,topic,'different'))
    assert.equal(checked,0)
    ask(f,topic,usage(2,rows,topic))
    assert.equal(checked,1)
    assert.deepEqual(f.state(topic).value.rows,rows)
    for (const result of [false,1,undefined,'true']) {
      const x=fixture({covers:()=>result})
      ask(x,topic,usage(3,rows,topic))
      assert.equal(x.state(topic).value,null)
    }
    const changed=fixture({covers:()=>{changed.live.access='Denied';return true}})
    ask(changed,topic,usage(4,rows,topic))
    assert.equal(changed.state(topic).state,'Denied')
    assert.deepEqual(changed.changes,[['reset','Purge']])
  }
})

test('false proves no send, throws and uncertain outcomes hold the slot, immediate answers win',jsOnly,()=>{
  for (const result of [false,undefined,'gone',new Error('interrupted')]) {
    let n=0
    const f=fixture({reply:()=>{
      if (++n>1) return true
      if (result instanceof Error) throw result
      return result
    }})
    f.request('details')
    assert.equal(f.state('details').state,'Unknown')
    f.request('details')
    assert.equal(f.sent.length,result===false?2:1)
    if (result!==false) {
      f.wire.frame(task(8,'drain'))
      assert.equal(message(f),undefined)
    }
    assert.equal(f.sent.length,2)
    f.wire.frame(task(9,'confirmed'))
    assert.equal(message(f),'confirmed')
  }
  for (const result of [true,false,undefined]) {
    const f=fixture({reply:()=>{f.wire.frame(task(22,'early'));return result}})
    f.request('details')
    assert.equal(message(f),'early')
    assert.equal(f.timers.length,0)
    assert.equal(f.state('details').pending,null)
    assert.deepEqual(f.changes,[['details','Publish']])
  }
})

test('a timeout never grants a second read, and a stale timer cannot cancel a successor',jsOnly,()=>{
  const f=fixture()
  f.request('thread')
  f.request('thread')
  const first=f.timers[0]
  first.fire()
  first.fire()
  assert.equal(first.cancelled,true)
  assert.equal(f.state('thread').state,'Unknown')
  assert.equal(f.state('thread').pending,'Draining')
  f.request('thread')
  assert.equal(f.sent.length,1)
  f.wire.frame([{kind:'thread_budget',trace:'s',step:0,input:{}},usage(10,[],'task')])
  assert.equal(f.sent.length,1)
  f.wire.frame(usage(11,[]))
  assert.equal(f.sent.length,2)
  first.fire()
  assert.equal(f.state('thread').pending,'Waiting')
  f.wire.frame(usage(12,[row(20)]))
  assert.equal(f.state('thread').serial,12)
  assert.equal(f.timers[1].cancelled,true)
  f.request('thread')
  f.timers[2].fire()
  f.request('thread')
  const next=f.connect()
  assert.equal(f.sent.length,3)
  f.wire.frame(usage(13,[]))
  next.frame(ready)
  assert.equal(f.sent.length,4)
  next.frame(usage(1,[row(7)]))
  assert.equal(f.state('thread').serial,1)
  assert.equal(f.state('thread').value.rows[0].attempts[0].total,7)
})

test('a retry from inside a frame suppresses the tail and invalidates pending reads',jsOnly,()=>{
  const events=[]
  let next
  let binding
  const f=fixture({origin:()=>({binding}),change:(topic,result)=>{
    if (topic!=='budget') return
    events.push(result)
    next=f.connect()
    f.request('details')
  }})
  binding=f.capture()
  f.request('details')
  const status={kind:'thread_budget',trace:'s',input:{mode:'off',limit:0,default_limit:0,total:1,
    enabled:false,unknown:false,queued:0},step:0}
  f.wire.frame([status,status,ready,task(90,'old')])
  assert.deepEqual(events,['Check'])
  assert.equal(message(f),undefined)
  assert.equal(f.sent.length,1)
  assert.equal(f.timers[0].cancelled,true)
  next.frame(ready)
  assert.equal(f.sent.length,2)
  f.wire.frame(task(101,'old again'))
  next.frame(task(2,'new'))
  assert.equal(message(f),'new')
})

test('a failed proof or a reconnect during decoding cannot publish the old result',jsOnly,()=>{
  const f=fixture({covers:()=>{throw Error('no authority')}})
  ask(f,'task',usage(1,[],'task'))
  assert.equal(f.state('task').state,'Check')
  const x=fixture({covers:()=>{x.connect();return true}})
  ask(x,'task',usage(2,[],'task'))
  assert.equal(x.state('task').value,null)
  assert.deepEqual(x.changes,[['reset','Disconnect']])
})

test('no task, incomplete address, replaced instance or changed grants prevent a queued retry',jsOnly,()=>{
  for (const live of [{access:'Denied'},{registration:''},{instance:null},{grant:NaN},{trace:123},{mode:undefined}]) {
    const f=fixture()
    f.request('details')
    f.move({opening:3})
    f.request('details')
    Object.assign(f.live,live)
    f.wire.frame(task(50,'old'))
    assert.equal(f.sent.length,1)
    assert.equal(f.request('details'),false)
    assert.equal(f.request('thread'),false)
  }
  const f=fixture()
  f.move({task:''})
  assert.equal(f.request('details'),false)
  assert.equal(f.request('task'),false)
  assert.equal(f.request('thread'),true)
})
