import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,policy} from './support.mjs'
import {basis,binding,envelope,storageKey} from './command.mjs'
import {deliveryEvent} from './service.mjs'
import {desk,initial,task,yes,deferred} from './test-support.mjs'

const ctxFor=intent=>intent==='Leave'?{manual:null}:intent==='Close'?
  {route:'interactive',manual:null,task:task()}:{}
async function issued(intent='Start',overrides={}) {
  const d=desk(ctxFor(intent))
  const ui=d.mount(overrides)
  assert.equal(await ui.ready(),'Idle')
  if (intent==='Save') ui.input('save this')
  assert.equal(await ui.request(intent,yes),'Sent')
  return {...d,ui,c:d.log[0]}
}

test('host authority distinguishes draft text, legacy, readiness and task identity',()=>{
  const s=initial()
  const e={base:'A',revision:1,text:'B'}
  assert.equal(basis('Save',s,e),'Edited')
  assert.equal(basis('Save',{...s,revision:2},e),'Conflict')
  assert.equal(basis('Start',s),'Ready')
  assert.equal(basis('Leave',{...s,manual:null}),'Legacy')
  assert.equal(basis('Close',{...s,manual:null,task:task()}),'Active')
  for (const text of ['',' ','\n\t','\u00a0','\ud800','Я'.repeat(32769)]) {
    assert.equal(basis('Start',{...s,manual:text}),'Invalid')
    assert.equal(basis('Leave',{...s,manual:text}),'Invalid')
  }
  for (const text of ['','Я'.repeat(32768),'😀'.repeat(16384)])
    assert.equal(basis('Save',s,{...e,text}),'Edited')
  for (const text of [42,'Я'.repeat(32769),'😀'.repeat(16385),'\ud800'])
    assert.equal(basis('Save',s,{...e,text}),'Invalid')
  for (const bad of [{idle:false},{archived:true},{revision:0},{revision:1.5}]) {
    for (const intent of ['Start','Save','Leave','Close'])
      assert.equal(basis(intent,initial({...ctxFor(intent),...bad}),intent==='Save'?e:null),'Invalid')
  }
  for (const bad of [{route:'interactive'},{accepts:false},{queued:true}])
    for (const intent of ['Start','Leave'])
      assert.equal(basis(intent,initial({...ctxFor(intent),...bad})),'Invalid')
  for (const bad of [{id:''},{number:''},{opening:0},{closeable:false},{state:'done'},{state:'ready'},
    {current:false},{finish:true},{stale:true}])
    assert.equal(basis('Close',{...s,manual:null,task:{...task(),...bad}}),'Invalid')
  for (const name of Object.keys(binding(s))) {
    assert.equal(binding({...s,[name]:undefined}),null)
    assert.equal(binding({...s,[name]:' '}),null)
  }
  assert.notEqual(storageKey(s),storageKey({...s,trace:'other'}))
  assert.notEqual(storageKey({...s,account:'a|b',trace:'s'}),storageKey({...s,account:'a',trace:'b|s'}))
})

test('all four commands keep the original wire shape, id, stage and exact text',jsOnly,async()=>{
  for (const [intent,kind,input] of [
    ['Start','task_draft_start',{base:'A',legacy:false,confirmed:true}],
    ['Leave','task_draft_start',{base:null,legacy:true,confirmed:true}],
    ['Save','task_draft_save',{base:'A',text:'save this'}],
    ['Close','route_task_close',{}]
  ]) {
    const d=await issued(intent)
    const c=d.c
    assert.ok(Object.isFrozen(c) && Object.isFrozen(c.owner))
    assert.deepEqual(envelope(c,7,9),{id:'id-1',step:7,time:9,trace:'s',kind,input})
    assert.equal(d.ui.state().flow,'Pending')
    assert.equal(await d.ui.request(intent,yes),'Wait')
    const result=d.service.apply(c)
    assert.deepEqual(d.service.apply(c),result)
    assert.equal(d.service.effects().length,1)
    assert.equal(await d.ui.observe(c.id),intent==='Start'?'Observed':'ObservedChange')
    assert.equal(await d.ui.request(intent,yes),'Check')
    assert.equal(await d.ui.check(),intent==='Start'?'Started':'Completed')
    assert.equal(d.ui.state().turn,intent==='Start'?'turn-1':'')
    assert.equal(d.log.length,1)
    assert.equal(d.service.effects()[0].turn,intent==='Start'?'turn-1':null)
    assert.deepEqual(d.journal.saved,intent==='Start'?['Ready','Waiting','Observed','Started']:
      ['ReadyChange','WaitingChange','ObservedChange','Completed'])
  }
})

test('no client id, no transition, state or dispatch',jsOnly,async()=>{
  for (const value of [null,undefined,'',' ','\t',3]) {
    const d=desk()
    let created=0,asked=0
    const p={...policy,attempt:{...policy.attempt,create:()=>{created++;return policy.attempt.create()}}}
    const {taskController}=await import('./controller.mjs')
    const ui=taskController(p,{current:d.current,journal:d.journal,newId:()=>value,send:c=>d.log.push(c)})
    await ui.ready()
    await assert.rejects(ui.request('Start',()=>{asked++;return true}),TypeError)
    assert.deepEqual([created,asked,d.log.length,d.journal.rows.size],[0,0,0,0])
  }
})

test('two clicks, a reentrant receipt in send and a later duplicate open one turn',jsOnly,async()=>{
  const d=desk()
  let early,seen,ui
  ui=d.mount({send(c) {
    d.log.push(c)
    seen=d.journal.saved.slice()
    early=ui.receive(d.service.apply(c).delivery)
    return true
  }})
  await ui.ready()
  const first=ui.request('Start',yes)
  assert.equal(await ui.request('Start',yes),'Wait')
  assert.equal(await first,'Sent')
  assert.deepEqual(seen,['Ready','Waiting'])
  assert.equal(await early,'Started')
  assert.equal(await ui.receive(d.service.lookup(d.log[0]).delivery),'Drop')
  assert.equal(await ui.request('Start',yes),'Invalid')
  assert.equal(d.log.length,1)
})

test('captured command and consent are retired on owner, revision, eligibility or local edit change',jsOnly,async()=>{
  for (const change of [{instance:'s-2'},{opening:3},{account:'other'},{daemon:'d'},{registration:'local-2'},
      {trace:'b'},{project:'Beta'},{access:'Denied'},{access:'Unknown'},{grant:2},{archived:true},
      {idle:false},{accepts:false},{queued:true},{manual:'B'},{route:'interactive'},{revision:3},{local:true}]) {
    const d=desk(),ui=d.mount(),ask=deferred(),started=deferred()
    await ui.ready()
    const run=ui.request('Start',()=>{started.resolve();return ask.promise})
    await started.promise
    if (change.local) {ui.input('B');ui.input('A')}
    else d.change(change)
    ask.resolve(true)
    assert.equal(await run,'Refresh')
    assert.equal(d.log.length,0,JSON.stringify(change))
    assert.equal(d.journal.rows.size,0)
  }
  for (const [intent,change] of [['Start',{manual:'B'}],['Close',{task:{...task(),id:'B'}}],
      ['Close',{task:{...task(),opening:2}}],['Leave',{manual:''}]]) {
    const d=desk(ctxFor(intent)),ui=d.mount()
    await ui.ready()
    const op=ui.request(intent,yes)
    d.change(change)
    assert.equal(await op,'Refresh')
    assert.equal(d.log.length,0)
  }
})

test('declined dialogs and a clean save never require a second user decision',jsOnly,async()=>{
  for (const intent of ['Start','Leave','Close','Save']) {
    const d=desk(ctxFor(intent)),ui=d.mount()
    await ui.ready()
    if (intent==='Save') {ui.input('mine');d.change({revision:2,manual:'theirs'})}
    let asks=0
    assert.equal(await ui.request(intent,()=>{asks++;return false}),'Cancel')
    assert.equal(asks,1)
    assert.equal(d.log.length,0)
    assert.equal(d.journal.saved.length,0)
    assert.equal(ui.state().flow,'Free')
  }
  const d=desk(),ui=d.mount()
  await ui.ready()
  ui.input('  сохранить\n')
  assert.equal(await ui.request('Save',()=>{throw Error('unexpected')}),'Sent')
  assert.equal(d.log[0].text,'  сохранить\n')
})

test('Save tracks the original revision, not just the current characters',jsOnly,async()=>{
  const d=desk(),ui=d.mount()
  await ui.ready()
  ui.input('mine')
  d.change({revision:2,manual:'other'})
  d.change({revision:3,manual:'A'})
  assert.equal(ui.state().conflict,true)
  const ask=deferred(),started=deferred()
  const run=ui.request('Save',c=>{started.resolve(c);return ask.promise})
  assert.equal((await started.promise).revision,3)
  ui.input('next')
  ui.input('mine')
  ask.resolve(true)
  assert.equal(await run,'Refresh')
  assert.equal(d.log.length,0)
  const accepted=await ui.request('Save',yes)
  assert.equal(accepted,'Sent')
  const c=d.log[0]
  ui.input('after save')
  d.service.apply(c)
  assert.equal(await ui.observe(c.id),'ObservedChange')
  assert.equal(await ui.check(),'Completed')
  assert.equal(ui.state().text,'after save')
  assert.equal(ui.state().dirty,true)
  assert.equal(ui.state().conflict,true)
})

test('undo to the previous base while a Save is in flight remains a newer edit',jsOnly,async()=>{
  for (const lose of [false,true]) {
    const {ui,service,c,log}=await issued('Save')
    assert.ok(ui.input('A'))
    assert.ok(ui.state().dirty)
    service.apply(c)
    if (lose) await ui.lost(c.id)
    else await ui.observe(c.id)
    assert.equal(await ui.check(),'Completed')
    assert.equal(ui.state().text,'A')
    assert.ok(ui.state().dirty && ui.state().conflict)
    assert.equal(ui.state().actions.Save,'Confirm')
    assert.equal(ui.state().actions.Start,'Invalid')
    assert.equal(log.length,1)
    ui.input(c.text)
    assert.equal(ui.state().dirty,false)
  }
})

test('a consumed draft is locked until Start is refused or a new source is shown',jsOnly,async()=>{
  const {ui,service,c}=await issued()
  for (const step of ['Waiting','Deferred','Checking']) {
    if (step==='Deferred') await ui.receive(service.apply(c,'Queue').delivery)
    if (step==='Checking') await ui.lost(c.id)
    assert.equal(ui.state().state,step)
    assert.equal(ui.input('newer'),false)
    assert.equal(ui.state().text,c.base)
  }
  await ui.receive(service.finish(c,true).delivery)
  assert.equal(ui.state().state,'Refused')
  assert.ok(ui.input('newer'))
  assert.equal(ui.state().text,'newer')
})

test('the same saved text from another tab proves only a state, never authorship',jsOnly,async()=>{
  const d=await issued('Save')
  d.change({manual:d.c.text,revision:2})
  assert.equal(await d.ui.observe(d.c.id),'ObservedChange')
  assert.equal(await d.ui.check(),'ObservedChange')
  assert.equal(d.ui.state().dirty,true)
  assert.equal(await d.ui.request('Start',yes),'Check')
  assert.equal(d.log.length,1)
  assert.equal(d.service.effects().length,0)
})

test('a current identity is checked again at the synthetic write including a re-opened task',jsOnly,async()=>{
  for (const intent of ['Start','Save','Leave','Close']) {
    const changes=[{project:'Beta'},{instance:'b'},{access:'Denied'},{grant:2},{opening:3},
      {revision:3},{daemon:'other'},{registration:'remote-2'},{idle:false}]
    if (intent==='Close') changes.push({task:{...task(),id:'other'}},{task:{...task(),opening:2}},
      {task:{...task(),state:'ready'}},{task:{...task(),closeable:false}})
    for (const next of changes) {
      const d=await issued(intent)
      d.change(next)
      assert.equal(d.service.apply(d.c).outcome,'Refused')
      assert.equal(d.service.effects().length,0)
    }
  }
  for (const intent of ['Close','Leave','Start']) {
    const d=await issued(intent),first=d.service.apply(d.c)
    d.change({...ctxFor(intent),revision:3})
    if (intent==='Close') d.change({task:{...task(),opening:2}})
    assert.deepEqual(d.service.apply(d.c),first)
    assert.equal(d.service.effects().length,1)
    assert.equal(d.current().revision,3)
  }
})

test('task evidence rejects a committed Start and a delivered Save even after resume',jsOnly,async()=>{
  for (const intent of ['Start','Save']) {
    const d=await issued(intent)
    d.ui.retire()
    const ui=d.mount({lookup:command=>intent==='Start'?{command,outcome:'Committed'}:
      {command,delivery:deliveryEvent(command,{accepted:true,turn:'alien'})}})
    assert.match(await ui.ready(),/^Checking/)
    assert.match(await ui.check(),/^Checking/)
    assert.equal(ui.state().flow,'Unknown')
    assert.equal(ui.state().turn,'')
  }
})

test('provisional delivery and route observation wait for a positive addressed turn',jsOnly,async()=>{
  const d=await issued()
  const early=deliveryEvent(d.c,{accepted:false,turn:''})
  const final=deliveryEvent(d.c,{accepted:true,turn:'turn-9'})
  for (const e of [{...final,trace:'other'},deliveryEvent(d.c,{...final.input,client_id:'other'}),
      {kind:'route_state',trace:'s',input:{manual_draft:null}},
      {kind:'error',trace:'s',input:{code:'task_draft_refused'}},
      {kind:'error',trace:'s',input:{code:'budget_queue_unavailable',client_id:d.c.id}}]) {
    assert.equal(await d.ui.receive(e),'Drop')
    assert.equal(d.ui.state().state,'Waiting')
  }
  assert.equal(await d.ui.receive(early),'Wait')
  d.change({route:'interactive',manual:null,revision:2})
  assert.equal(await d.ui.observe(d.c.id),'Observed')
  assert.equal(await d.ui.receive(early),'Observed')
  assert.equal(await d.ui.receive(final),'Started')
  assert.equal(await d.ui.receive(early),'Drop')
  assert.equal(d.ui.state().turn,'turn-9')
  assert.equal(d.log.length,1)
})

test('queued starts, preparation, missing replies and an addressed refusal survive recovery',jsOnly,async()=>{
  for (const [plan,refuse] of [['Queue',false],['Prepare',false],['Queue',true]]) {
    const d=await issued()
    const record=d.service.apply(d.c,plan)
    assert.equal(await (record.delivery?d.ui.receive(record.delivery):d.ui.check()),'Deferred')
    assert.equal(await d.ui.request('Start',yes),'Wait')
    d.ui.retire()
    const next=d.mount()
    assert.equal(await next.ready(),'Deferred')
    assert.equal(await next.lost(d.c.id),'Checking')
    assert.equal(await next.check(),'Deferred')
    const terminal=d.service.finish(d.c,refuse)
    assert.equal(await next.receive(terminal.delivery),refuse?'Refused':'Started')
    assert.equal(next.state().reason,refuse?'NotSent':null)
    assert.equal(d.service.effects().length,refuse?0:1)
    assert.equal(d.log.length,1)
  }
  const d=await issued()
  assert.equal(await d.ui.lost(d.c.id),'Checking')
  assert.equal(await d.ui.receive(deliveryEvent(d.c,{accepted:false,not_sent:true})),'Refused')
  assert.equal(d.ui.state().reason,'NotSent')
})

test('contradictory status, invalid types and confirmations of another kind are never final',jsOnly,async()=>{
  for (const extra of [
    {accepted:'true',turn:'t'},{accepted:true,turn:1},{accepted:true,turn:'  '},{accepted:true},
    {accepted:true,not_sent:true,turn:'t'},{accepted:false,not_sent:true,turn:'t'},
    {accepted:true,budget_queued:true,turn:'t'},{accepted:false,not_sent:true,budget_queued:true},
    {accepted:false,not_sent:true,turn:null},{accepted:true,turn:'t',command:'stop'},
    {accepted:true,turn:'t',fork:true}
  ]) {
    const d=await issued()
    assert.equal(await d.ui.receive(deliveryEvent(d.c,extra)),'Checking',JSON.stringify(extra))
    assert.equal(d.ui.state().flow,'Unknown')
    assert.equal(d.ui.state().turn,'')
  }
})

test('two pages sharing a reservation send once even with concurrent confirmations',jsOnly,async()=>{
  const d=desk(),a=d.mount(),b=d.mount()
  await Promise.all([a.ready(),b.ready()])
  const result=await Promise.all([a.request('Start',yes),b.request('Start',yes)])
  assert.deepEqual(result.sort(),['Check','Sent'])
  assert.equal(d.log.length,1)
  const [c]=d.log
  d.service.apply(c)
  await Promise.all([a.check(),b.check()])
  for (const ui of [a,b]) assert.equal(ui.state().state,'Started')
  assert.equal(d.log.length,1)
  assert.equal(d.service.effects().length,1)
})

function pauseAfter(d,index) {
  const held=deferred(),start=deferred()
  d.journal.after=async()=>{
    if (d.journal.saved.length!==index) return
    d.journal.after=null
    start.resolve()
    await held.promise
  }
  return {paused:start.promise,release:held.resolve}
}

test('a suspended reservation is revoked without dispatch before a fresh explicit attempt',jsOnly,async()=>{
  for (const intent of ['Save','Start','Close','Leave']) {
    const d=desk(ctxFor(intent)),old=d.mount(),gate=pauseAfter(d,1)
    await old.ready()
    if (intent==='Save') old.input('a new draft')
    const issue=old.request(intent,yes)
    await gate.paused
    assert.equal(d.log.length,0)
    const other=d.mount()
    assert.equal(await other.ready(),'Cancelled')
    assert.equal(await other.check(),'Cancelled')
    assert.equal(other.state().flow,'Free')
    if (intent==='Save') assert.equal(other.state().text,'a new draft')
    assert.deepEqual(d.journal.saved,[intent==='Start'?'Ready':'ReadyChange','Cancelled'])
    assert.equal(d.log.length,0)
    assert.equal(await other.request(intent,yes),'Sent')
    gate.release()
    assert.equal(await issue,'Check')
    assert.equal(d.log.length,1)
    assert.equal(d.log[0].id,'id-2')
    assert.equal(d.journal.rows.get(storageKey(d.current())).version,4)
    assert.equal(old.state().id,'id-2')
    assert.equal(await old.request(intent,yes),'Wait')
  }
})

test('reopening a cancelled Save restores the edit without inheriting dispatch rights',jsOnly,async()=>{
  const d=desk({opening:3}),p=d.mount(),gate=pauseAfter(d,1)
  await p.ready()
  p.input('my text')
  const sending=p.request('Save',yes)
  await gate.paused
  d.change({opening:1})
  for (const opening of [1,2]) {
    d.change({opening})
    const q=d.mount()
    assert.equal(await q.ready(),'Cancelled')
    const s=q.state()
    assert.deepEqual([s.state,s.dirty,s.text,s.actions.Start],['Cancelled',true,'my text','Invalid'])
    assert.equal(await q.request('Start',yes),'Invalid')
  }
  gate.release()
  assert.equal(await sending,'Drop')
  assert.equal(d.log.length,0)
  for (const patch of [{grant:2},{instance:'other'},{daemon:'other'},{registration:'other'},{project:'other'}]) {
    const old={...d.current()}
    d.change(patch)
    const q=d.mount()
    await q.ready()
    assert.equal(q.state().dirty,false)
    assert.equal(q.state().text,'A')
    d.change(old)
  }
  d.change({revision:2,manual:'peer edit'})
  const q=d.mount()
  await q.ready()
  assert.equal(q.state().conflict,true)
  assert.equal(q.state().text,'my text')
  assert.equal(q.state().actions.Save,'Confirm')
  assert.equal(d.log.length,0)
})

test('a suspended admission winner can send exactly once after recovery of Waiting',jsOnly,async()=>{
  for (const intent of ['Start','Close','Save','Leave']) {
    const d=desk(ctxFor(intent)),old=d.mount(),gate=pauseAfter(d,2)
    await old.ready()
    if (intent==='Save') old.input('new text')
    const issue=old.request(intent,yes)
    await gate.paused
    const other=d.mount()
    const state=intent==='Start'?'Checking':'CheckingChange'
    assert.equal(await other.ready(),state)
    assert.equal(await other.check(),state)
    assert.equal(await other.request(intent,yes),'Check')
    assert.equal(d.log.length,0)
    gate.release()
    assert.equal(await issue,'Sent')
    assert.equal(d.log.length,1)
    const [c]=d.log
    d.service.apply(c)
    for (const page of [other,old,other])
      assert.equal(await page.check(),intent==='Start'?'Started':'Completed')
    assert.equal(d.service.effects().length,1)
    assert.equal(d.log.length,1)
  }
})

test('a contradictory report retires Close at either transaction boundary, even after recovery',jsOnly,async()=>{
  for (const index of [1,2]) for (const restored of [false,true]) {
    const d=desk(ctxFor('Close')),ui=d.mount()
    await ui.ready()
    const gate=pauseAfter(d,index)
    const issue=ui.request('Close',yes)
    await gate.paused
    d.change({detailsBlocked:true,detailsRevision:1})
    if (restored) d.change({detailsBlocked:false,detailsRevision:2})
    gate.release()
    assert.equal(await issue,'Refresh')
    assert.equal(d.log.length,0)
    assert.equal(ui.state().state,index===1?'Cancelled':'Unsent')
  }
})

test('after recovery only the unsuspended winner can attest that no call was made',jsOnly,async()=>{
  for (const report of [false,true]) {
    const d=desk(ctxFor('Close')),gate=pauseAfter(d,2)
    let calls=0
    const p=d.mount({send(){calls++;return false}})
    await p.ready()
    const start=p.request('Close',yes)
    await gate.paused
    const q=d.mount()
    assert.equal(await q.ready(),'CheckingChange')
    assert.equal(await q.check(),'CheckingChange')
    if (report) d.change({detailsBlocked:true,detailsRevision:1})
    gate.release()
    assert.equal(await start,report?'Refresh':'Refused')
    assert.equal(calls,report?0:1)
    assert.equal(await q.check(),'Refused')
    assert.equal(q.state().reason,'NotSent')
    assert.equal(q.state().flow,'Free')
    assert.equal(d.service.effects().length,0)
  }
})

test('a transaction with lost completion grants no authority to its sender',jsOnly,async()=>{
  for (const index of [1,2]) {
    const d=desk(),ui=d.mount()
    await ui.ready()
    d.journal.after=()=>{if (d.journal.saved.length===index) throw Error('completion lost')}
    assert.equal(await ui.request('Start',yes),'Unavailable')
    assert.equal(d.log.length,0)
    assert.equal(await ui.check(),index===1?'Cancelled':'Checking')
    assert.equal(d.log.length,0)
    if (index===2) assert.equal(await ui.request('Start',yes),'Check')
  }
})

test('loss before or after commit, quota abort and a denied opening cannot release work',jsOnly,async()=>{
  for (const when of ['before','after']) {
    const d=desk(),ui=d.mount()
    await ui.ready()
    d.journal[when]=()=>{d.change({access:'Denied'})}
    assert.equal(await ui.request('Start',yes),'Drop')
    assert.equal(d.log.length,0)
    assert.deepEqual(ui.state(),{state:'Closed',flow:'Unknown'})
    assert.equal(d.journal.rows.size,when==='before'?0:1)
    d.journal[when]=null
    d.change({access:'Allowed',grant:2,opening:2})
    assert.equal(await d.mount().ready(),when==='before'?'Idle':'Cancelled')
  }
  const d=desk(),ui=d.mount()
  await ui.ready()
  d.journal.before=()=>{throw Error('abort')}
  assert.equal(await ui.request('Start',yes),'Unavailable')
  assert.equal(ui.state().flow,'Unknown')
  assert.equal(d.log.length,0)
  d.journal.before=null
  assert.equal(await ui.check(),'Idle')
  assert.equal(await ui.request('Start',yes),'Sent')
  d.journal.before=()=>{throw Error('no space for receipt')}
  const receipt=d.service.apply(d.log[0])
  assert.equal(await ui.receive(receipt.delivery),'Unavailable')
  assert.equal(ui.state().state,'Unavailable')
  d.journal.before=null
  assert.equal(await ui.check(),'Started')
  assert.equal(d.log.length,1)
})

test('a thrown send cannot be retried. A definitive local false can be retried explicitly',jsOnly,async()=>{
  for (const thrown of [true,false]) {
    const d=desk()
    let sends=0
    const ui=d.mount({send:()=>{sends++;if (thrown) throw Error('maybe sent');return false}})
    await ui.ready()
    assert.equal(await ui.request('Start',yes),thrown?'Checking':'Unsent')
    assert.equal(await ui.request('Start',yes),thrown?'Check':'Unsent')
    assert.equal(sends,thrown?1:2)
  }
})

test('same trace, project and task after a new opening require an explicit scoped lookup',jsOnly,async()=>{
  const d=await issued()
  const event=d.service.apply(d.c).delivery
  d.change({opening:2,grant:2})
  assert.equal(await d.ui.receive(event),'Drop')
  const ui=d.mount()
  assert.equal(await ui.ready(),'Checking')
  assert.equal(await ui.receive(event),'Drop')
  assert.equal(await ui.check(),'Started')
  assert.equal(ui.state().turn,'turn-1')
  assert.equal(d.log.length,1)
})

test('a different project, daemon or registration cannot read an old text, submit or reconcile it',jsOnly,async()=>{
  for (const changed of [{project:'Beta'},{daemon:'remote'},{registration:'other'},{instance:'new'}]) {
    const d=await issued('Save')
    d.change({...changed,opening:3})
    let reads=0
    const other=d.mount({lookup:()=>{reads++}})
    await other.ready()
    await other.check()
    const s=other.state()
    assert.deepEqual([s.id,s.state,s.text,reads],[null,'Occupied','A',0])
    assert.equal(await other.request('Start',yes),'Check')
    assert.equal(d.log.length,1)
  }
})

test('an old timeout and a duplicate receipt do not complete a later attempt',jsOnly,async()=>{
  const d=await issued()
  const rejected=deliveryEvent(d.c,{accepted:false,not_sent:true})
  assert.equal(await d.ui.receive(rejected),'Refused')
  assert.equal(await d.ui.request('Start',yes),'Sent')
  assert.equal(await d.ui.lost(d.c.id),'Drop')
  assert.equal(await d.ui.receive(rejected),'Drop')
  assert.equal(d.ui.state().state,'Waiting')
  assert.notEqual(d.log[1].id,d.c.id)
})

test('a missing result or a mismatched ledger entry cannot free the reservation',jsOnly,async()=>{
  const d=await issued('Close')
  const target=d.c
  const checks=[null,{command:{...target,id:'other'}},{command:{...target,revision:9}},
    {command:{...target,task:{...target.task,opening:8}}},
    {command:{...target,owner:{...target.owner,project:'Beta'}}}]
  for (const bad of checks) {
    const ui=d.mount({lookup:()=>bad && {...bad,outcome:'Committed'}})
    await ui.ready()
    assert.equal(await ui.check(),'CheckingChange')
    assert.equal(await ui.request('Close',yes),'Check')
  }
  assert.equal(d.log.length,1)
})

test('crash restores a pending edit and refuses a forged checkpoint, id, target or action',jsOnly,async()=>{
  const d=await issued('Save')
  const ui=d.mount()
  assert.equal(await ui.ready(),'CheckingChange')
  assert.equal(ui.state().text,'save this')
  assert.equal(ui.state().dirty,true)
  const key=storageKey(d.current())
  const pristine=d.journal.rows.get(key)
  for (const damage of [
    r=>{r.command.owner.trace='other'},r=>{r.command.intent='Leave'},
    r=>{r.command.id=' '},r=>{r.command.text=null},r=>{r.command.revision=0},
    r=>{r.checkpoint.tree+='!'},r=>{r.checkpoint.data.attempt='not ours'},
    r=>{r.checkpoint.data.operation='Start'},r=>{r.checkpoint.data.turnId='t'},
    r=>{r.checkpoint.state='Draft'},r=>{r.checkpoint.state='Checking'},r=>{r.reason='Rejected'}
  ]) {
    const row=structuredClone(pristine)
    damage(row.value)
    d.journal.rows.set(key,row)
    const next=d.mount()
    assert.equal(await next.ready(),'Unavailable')
    assert.equal(await next.request('Start',yes),'Check')
    assert.deepEqual(d.journal.rows.get(key),row)
  }
  assert.equal(d.log.length,1)
})

test('an id provider cannot silently retarget a click by changing the same object',jsOnly,async()=>{
  const d=desk(),ui=d.mount({newId:()=>{
    Object.assign(d.current(),{revision:2,manual:'other draft'})
    return 'id-after-change'
  }})
  await ui.ready()
  let dialogs=0
  assert.equal(await ui.request('Start',()=>{dialogs++;return true}),'Refresh')
  assert.equal(dialogs,0)
  assert.equal(d.log.length,0)
  assert.equal(d.journal.saved.length,0)
})

test('local edits made while the durable reservation completes suppress the send',jsOnly,async()=>{
  const d=desk(),ui=d.mount()
  await ui.ready()
  ui.input('B')
  d.journal.after=()=>{if (d.journal.saved.length===2) {d.journal.after=null;ui.input('C')}}
  assert.equal(await ui.request('Save',yes),'Refresh')
  assert.deepEqual(d.journal.saved,['ReadyChange','WaitingChange','Unsent'])
  assert.equal(ui.state().text,'C')
  assert.equal(ui.state().dirty,true)
  assert.equal(d.log.length,0)
})

test('an addressed not_sent result retains the same meaning when read from the operation ledger',jsOnly,async()=>{
  const d=await issued()
  d.service.apply(d.c,'Restore')
  d.ui.retire()
  const other=d.mount()
  assert.equal(await other.ready(),'Checking')
  assert.equal(await other.check(),'Refused')
  assert.equal(other.state().reason,'NotSent')
  assert.equal(d.service.effects().length,0)
})
