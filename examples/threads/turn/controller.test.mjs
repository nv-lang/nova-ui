import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly} from './support.mjs'
import {tab,is,database} from './test-support.mjs'
import {gate,ticket,binding,threadKey} from './command.mjs'

const terminal=(p,kind='agent_done')=>p.push(kind)
const count=(p,kind)=>p.sent.filter(x=>x.kind===kind).length

test('only a fully identified current streaming turn may be interrupted',jsOnly,async()=>{
  for (const patch of [{turn:''},{turn:' '},{dispatch:''},{epoch:0},{instance:''},{registration:''},
    {step:0},{step:undefined},{running:false},{workspace:true},{archived:true},{interrupt:true},
    {access:'Unknown'},{access:'Denied'},{ready:false},{restoring:true}]) {
    const p=await tab(database(),patch)
    await p.stop()
    assert.deepEqual(p.sent,[],JSON.stringify(patch))
    assert.ok(!p.state()?.pause)
  }
  const p=await tab()
  assert.equal(await p.stop(),'Issued')
  const request=p.state().stop.request
  assert.deepEqual(p.sent,[{id:request,trace:'s',step:12,kind:'cancel',input:{turn:'t1'}}])
  assert.equal(p.state().pause,request)
  assert.equal(await p.stop(),'Wait')
  assert.equal(await p.steer(),'Wait')
  assert.equal(p.sent.length,1)
})

test('steering trims once, measures UTF-8 bytes, and excludes commands, files and IME',jsOnly,async()=>{
  const p=await tab()
  for (const patch of [{composing:true},{files:1},{files:-1},{busy:true},{command:true},
    {text:' \n '},{text:'\ud800'},{text:'я'.repeat(32768)+'x'},{revision:-1},{revision:NaN}]) {
    const editor=p.s.editor
    p.s.editor={...editor,...patch}
    assert.equal(gate(p.s),'StopOnly')
    assert.equal(await p.steer(),'Invalid')
    p.s.editor=editor
  }
  for (const change of [{question:true},{steering:false}]) {
    const other=await tab(database(),change)
    assert.equal(await other.steer(),'Invalid')
    assert.equal(await other.stop(),'Issued')
  }
  assert.deepEqual(p.sent,[])
  const text='я'.repeat(32768)
  p.edit('  '+text+'\t')
  assert.equal(await p.steer(),'Issued')
  const id=p.state().steer.request
  assert.deepEqual(p.sent,[{id,trace:'s',step:0,kind:'steer_current',input:{dispatch:'d1',request:id,text}}])
  assert.equal(await p.steer(),'Wait')
  assert.throws(()=>ticket(p.s,'Steer','',0),TypeError)
  assert.throws(()=>binding({...ticket(p.s,'Steer','valid',0),raw:'\ud800'}),TypeError)
})

test('queued and injected mean receipt of the correction, never an extra FIFO item',jsOnly,async()=>{
  const p=await tab()
  for (const outcome of ['queued','injected']) {
    p.edit('поправка')
    assert.equal(await p.steer(),'Issued')
    const request=p.state().steer.request
    assert.equal(await p.receipt(outcome),'AcceptClear')
    assert.equal(p.state().steer.state,'Accepted')
    assert.equal(p.s.editor.text,'')
    assert.equal(await p.receipt(outcome,request),'Drop')
    assert.equal(p.state().rows.length,0)
    assert.equal(p.state().handed,0)
  }
  assert.equal(new Set(p.sent.map(e=>e.id)).size,2)
  assert.equal(p.clears.length,2)
})

test('a foreign trace, request, dispatch, generation or command cannot consume a reservation',jsOnly,async()=>{
  const p=await tab()
  await p.steer()
  const {request}=p.state().steer
  const actual={kind:'steer_receipt',trace:'s',input:{request,outcome:'queued'}}
  for (const [origin,event] of [
    [p.owner(),{...actual,trace:'other'}],[{...p.owner(),opening:2},actual],
    [{...p.owner(),grant:2},actual],[{...p.owner(),registration:'other'},actual],
    [p.owner(),{...actual,input:null}]
  ]) assert.equal(await p.c.receive(origin,event),'Drop')
  for (const extra of [{turn:''},{dispatch:'other'},{epoch:2},{request:'other'},{request:undefined}])
    assert.equal(await p.receipt('injected',request,extra),'Drop')
  assert.equal(await p.c.confirm(p.owner(),request,'Stopped'),'Drop')
  assert.equal(p.state().steer.state,'SteerWaiting')
  await p.stop()
  assert.equal(await p.receipt('injected',p.state().stop.request),'Drop')
  assert.equal(p.state().stop.state,'StopWaiting')
  assert.equal(await p.receipt('queued',request),'AcceptKeep')
  assert.equal(p.state().steer.state,'Accepted')
  assert.equal(p.state().pause,p.state().stop.request)
  assert.equal(p.clears.length,0)
})

test('editor ABA, composition and ownership changes keep the new draft even on positive delivery',jsOnly,async()=>{
  for (const change of [
    p=>{const a=p.s.editor.text;p.edit('b');p.edit(a)},
    p=>p.s.editor.composing=true,p=>p.s.editor.files++,p=>p.s.editor.busy=true,
    p=>p.s.opening++,p=>p.s.question=true,p=>p.s.steering=false,
    p=>{p.s.epoch++;p.s.dispatch='d2'}
  ]) {
    const p=await tab()
    await p.steer()
    const text=p.s.editor.text
    change(p)
    await p.c.restore()
    assert.equal(await p.receipt('queued'),'AcceptKeep')
    assert.equal(p.s.editor.text,text)
    assert.equal(p.clears.length,0)
    assert.equal(p.book().records[0].point.state,'Accepted')
  }
})

test('a late notification of Accepted cannot erase a concurrent edit or a later cancellation',jsOnly,async()=>{
  for (const action of ['type','stop']) {
    const p=await tab(),q=await tab(p.db)
    await p.steer()
    const hold=p.block(is('Accepted'))
    const done=p.receipt('injected')
    await hold.reached
    if (action==='type') p.edit('другая правка')
    else assert.equal(await q.stop(),'Issued')
    hold.resume()
    assert.equal(await done,'AcceptKeep')
    assert.equal(p.clears.length,0)
  }
})

test('an explicit refusal preserves text, failed and absent receipts cannot reissue the same command',jsOnly,async()=>{
  for (const outcome of ['unavailable','promptRequired','failed','unknown','']) {
    const p=await tab(),text=p.s.editor.text
    await p.steer()
    const first=p.state().steer.request
    const refused=['unavailable','promptRequired'].includes(outcome)
    assert.equal(await p.receipt(outcome),refused?'Reject':'Check')
    assert.equal(p.s.editor.text,text)
    assert.equal(p.state().steer.state,refused?'Refused':'SteerChecking')
    const q=await tab(p.db)
    assert.equal(q.sent.length,0)
    assert.equal(await q.steer(),refused?'Issued':'Check')
    assert.equal(await q.c.timeout(q.owner(),first),'Drop')
    if (refused) {
      assert.notEqual(q.state().steer.request,first)
      assert.equal(q.state().steer.state,'SteerWaiting')
    } else {
      assert.equal(await q.receipt('injected',first),'AcceptKeep')
      assert.equal(q.state().steer.state,'Accepted')
    }
    assert.equal(q.clears.length,0)
  }
})

test('stop failure and end of the addressed turn are distinct from a stop receipt',jsOnly,async()=>{
  for (const kind of ['agent_done','agent_refused','cancel']) {
    const p=await tab()
    await p.stop()
    const {request}=p.state().stop
    assert.equal(await p.push('turn_stop_failed',{turn:'t2'}),'Drop')
    assert.equal(await p.push('turn_stop_failed',{reason:'still running'}),'Check')
    assert.equal(await p.c.timeout(p.owner(),request),'Drop')
    assert.equal(await p.stop(),'Check')
    assert.equal(await p.push(kind,{turn:''}),'Drop')
    assert.equal(await p.push(kind,{source:'owner'}),'Observe')
    assert.equal(await terminal(p,kind),'Drop')
    assert.equal(p.state().stop.state,'StopObserved')
    assert.equal(p.state().pause,request)
    assert.equal(await p.c.confirm(p.owner(),'wrong','Stopped'),'Drop')
    assert.equal(await p.c.confirm(p.owner(),request,'Stopped'),'Stopped')
    assert.equal(p.state().stop.state,'Stopped')
    assert.equal(p.sent.length,1)
  }
})

test('a delayed old terminal record settles only the old operation',jsOnly,async()=>{
  const p=await tab()
  const old=p.owner()
  await p.steer()
  const first=p.state().steer.request
  Object.assign(p.s,{turn:'t2',dispatch:'d2',epoch:2})
  await p.c.restore()
  assert.equal(await p.steer(),'Issued')
  assert.equal(await p.push('agent_done',{},old),'Observe')
  assert.equal(p.state().steer.state,'SteerWaiting')
  assert.equal(p.state().ended,false)
  assert.equal(await p.receipt('injected',first),'AcceptKeep')
  assert.equal(p.clears.length,0)
  assert.equal(await p.receipt('injected'),'AcceptClear')
})

test('two pages racing the same command have one recipient and one checkpoint',jsOnly,async()=>{
  for (const method of ['stop','steer']) {
    const p=await tab(),q=await tab(p.db)
    const outcomes=await Promise.all([p[method](),q[method]()])
    assert.equal(outcomes.filter(x=>x==='Issued').length,1)
    assert.equal(p.sent.length+q.sent.length,1)
    assert.equal(p.book().records.length,1)
    assert.equal(p.book().records[0].issued,true)
    assert.equal(p.book().queue.paused,method==='stop')
  }
})

test('a stop withdraws a ready steer and fences a dispatched but not delivered steer',jsOnly,async()=>{
  for (const phase of ['SteerReady','SteerWaiting']) {
    const p=await tab(),q=await tab(p.db)
    const pause=p.block(is(phase))
    const job=p.steer()
    await pause.reached
    assert.equal(await q.stop(),'Issued')
    pause.resume()
    assert.equal(await job,phase==='SteerReady'?'Withdrawn':'Unsent')
    assert.equal(p.sent.length,0)
    assert.equal(count(q,'cancel'),1)
    assert.equal(p.state().pause,q.state().stop.request)
    assert.equal(p.clears.length,0)
  }
})

test('a restored page may revoke Ready, but may neither spend nor revoke the Waiting winner',jsOnly,async()=>{
  for (const command of ['steer','stop']) for (const phase of ['Ready','Waiting']) {
    const p=await tab()
    const pause=p.block(is((command==='steer'?'Steer':'Stop')+phase))
    const job=p[command]()
    await pause.reached
    const q=await tab(p.db)
    assert.equal(p.sent.length+q.sent.length,0)
    assert.equal(await q[command](),phase==='Ready'?'Issued':'Check')
    pause.resume()
    assert.equal(await job,phase==='Ready'?'Withdrawn':'Issued')
    assert.equal(p.sent.length+q.sent.length,1)
    assert.equal(q.sent.length,Number(phase==='Ready'))
  }
})

test('every grant is rechecked under the write lock, including the recipient boundary',jsOnly,async()=>{
  for (const method of ['steer','stop']) for (const ordinal of [0,1,2]) {
    for (const change of [
      p=>p.s.access='Denied',p=>p.s.opening++,p=>p.s.grant++,p=>p.s.epoch++,
      p=>p.s.turn='t2',p=>p.s.dispatch='d2',p=>p.s.registration='new',p=>p.s.running=false,
      p=>p.s.project='other',p=>p.s.ready=false
    ]) {
      const p=await tab()
      let n=0
      p.hooks.before=()=>{if (n++===ordinal) change(p)}
      await p[method]()
      assert.deepEqual(p.sent,[])
      assert.equal(p.book().pause,null)
      assert.ok(p.book().records.every(r=>!r.issued))
    }
  }
})

test('text edited before either commit or just before delivery withdraws the correction',jsOnly,async()=>{
  for (const ordinal of [0,1,2]) {
    const p=await tab(),text=p.s.editor.text
    let n=0
    p.hooks.before=()=>{if (n++===ordinal) {p.edit('x');p.edit(text)}}
    await p.steer()
    assert.equal(p.sent.length+p.clears.length,0)
    assert.equal(p.state().steer?.state,[undefined,'Withdrawn','Unsent'][ordinal])
    assert.equal(p.state().canSteer,true)
  }
})

test('a stop cannot pause another turn when an earlier delivery is suspended at the recipient',jsOnly,async()=>{
  for (const patch of [{turn:'t2'},{dispatch:'d2'},{registration:'new'},{project:'other'},
    {instance:'i2'},{daemon:'other'},{}]) {
    const p=await tab()
    const lock=p.block(book=>book.records[0]?.issued,'before')
    const job=p.stop()
    await lock.reached
    const q=await tab(p.db,{...patch,epoch:2})
    lock.resume()
    await job
    assert.equal(p.sent.length,0)
    assert.equal(q.book().head.epoch,2)
    assert.equal(q.book().pause,null)
    assert.equal(p.state(),null)
    await p.c.restore()
    assert.equal(p.state(),null)
    assert.equal(await q.stop(),'Issued')
  }
})

test('a lost transaction completion grants no permit by inference, even after restart',jsOnly,async()=>{
  for (const phase of ['StopReady','StopWaiting','issued']) {
    const p=await tab()
    p.hooks.after=book=>{
      const r=book.records[0]
      if (phase==='issued'?r.issued:r.point.state===phase) throw Error('missing notification')
    }
    await assert.rejects(p.stop(),/missing notification/)
    assert.equal(p.sent.length,0)
    const q=await tab(p.db)
    assert.equal(q.state().stop.state,phase==='StopReady'?'Withdrawn':'StopChecking')
    assert.equal(q.state().stop.issued,phase==='issued')
    assert.equal(q.state().pause!==null,phase==='issued')
    if (phase!=='StopReady') assert.equal(await q.stop(),'Check')
    assert.equal(q.sent.length,0)
  }
})

test('the first matching proof can arrive synchronously from the synthetic recipient',jsOnly,async()=>{
  const p=await tab()
  let proof
  p.hooks.sent=e=>{proof=p.receipt('injected',e.id)}
  assert.equal(await p.steer(),'Issued')
  assert.equal(await proof,'AcceptClear')
  assert.equal(p.state().steer.state,'Accepted')
  assert.equal(p.clears.length,1)
})

test('a corrupt command, reservation, scope, version or checkpoint is refused before admission',jsOnly,async()=>{
  for (const change of [
    b=>b.scope='another',b=>b.head.grant++,b=>b.fence=-1,b=>b.pause='unpaused',
    b=>b.records.push(structuredClone(b.records[0])),b=>b.records[0].command.raw='not original',
    b=>b.records[0].command.owner.dispatch='d2',b=>b.records[0].point.data.operation='Cancel',
    b=>b.records[0].point.data.binding='other',b=>b.records[0].point.state='Draft',
    b=>b.records[0].issued=null
  ]) {
    const p=await tab()
    await p.steer()
    const row=p.db.rows.get(threadKey(p.s))
    change(row.value)
    await assert.rejects(p.c.restore(),TypeError)
    assert.equal(p.state(),null)
    assert.equal(p.sent.length,1)
  }
})

test('an older read cannot reinstate the editor after seeing a replacement epoch',jsOnly,async()=>{
  const p=await tab()
  const lock=p.block(()=>true,'read')
  const late=p.c.refresh()
  await lock.reached
  const q=await tab(p.db,{epoch:2,turn:'t2',dispatch:'d2'})
  await p.c.refresh()
  assert.equal(p.state(),null)
  lock.resume()
  await late
  assert.equal(p.state(),null)
  assert.equal(await p.stop(),'Drop')
  assert.equal(q.state().canStop,true)
})

test('a changed serial before recipient commit cannot pause the queue with an outdated step',jsOnly,async()=>{
  const p=await tab()
  p.hooks.before=book=>{if (book.records.at(-1)?.issued) p.s.step++}
  assert.equal(await p.stop(),'Unsent')
  assert.equal(p.sent.length,0)
  assert.equal(p.state().pause,null)
})

test('renewed access hides prior receipts but still permits a new correction after settlement',jsOnly,async()=>{
  const p=await tab()
  assert.equal(await p.steer(),'Issued')
  assert.equal(await p.receipt(),'AcceptClear')
  const q=await tab(p.db,{grant:2})
  assert.equal(q.state().steer,null)
  assert.equal(q.state().canSteer,true)
  assert.equal(await q.steer(),'Issued')
  assert.equal(await q.receipt('queued',p.sent[0].id),'Drop')
  assert.equal(await q.receipt(),'AcceptClear')
  assert.equal(p.sent.length,1)
  assert.equal(q.sent.length,1)
  p.edit('Нет полномочий')
  assert.equal(await p.steer(),'Drop')
  assert.equal(p.sent.length,1)
})

test('a checkpoint whose state belongs to the other operation cannot revive a command',jsOnly,async()=>{
  for (const [act,states] of [
    ['steer',['StopWaiting','StopChecking','StopObserved','Stopped']],
    ['stop',['SteerWaiting','SteerChecking','SteerObserved','Accepted']]
  ]) for (const state of states) {
    const p=await tab()
    assert.equal(await p[act](),'Issued')
    const n=p.db.history.length
    p.book().records[0].point.state=state
    await assert.rejects(p.c.restore(),/Inconsistent turn attempt/)
    assert.equal(p.db.history.length,n)
    assert.equal(p.state(),null)
    assert.equal(p.sent.length,1)
  }
})
