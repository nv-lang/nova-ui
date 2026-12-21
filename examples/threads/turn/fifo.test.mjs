import test from 'node:test'
import assert from 'node:assert/strict'
import {tab} from './test-support.mjs'
import {jsOnly} from './support.mjs'

async function end(p) {
  await p.push('agent_done')
  p.s.running=false
}
const drain=p=>p.c.drain(p.owner())
const mark=(p,pending,manual,serial)=>p.c.barrier(p.owner(),{pending,manual,serial})
async function next(p) {
  Object.assign(p.s,{running:true,epoch:p.s.epoch+1,turn:'t'+(p.s.epoch+1),dispatch:'next'})
  await p.c.restore()
}
function draft(p) {
  const live=()=>({address:p.s.page,allowed:p.s.access==='Allowed',text:p.s.editor.text,
    revision:p.s.editor.revision,files:p.s.editor.files,uploading:p.s.editor.busy,composing:p.s.editor.composing})
  return {live,before:live(),put(text) {p.edit(text);return true}}
}

test('one durable manual pause survives a failed stop, reconnect, and a different turn ending',jsOnly,async()=>{
  const p=await tab()
  assert.equal(await p.enqueue(),true)
  await p.stop()
  const pause=p.state().pause
  await p.push('turn_stop_failed')
  await mark(p,true,false,1)
  await mark(p,false,false,2)
  await end(p)
  assert.equal(await drain(p),false)
  const q=await tab(p.db,{running:false})
  assert.equal(q.state().pause,pause)
  await next(q)
  await end(q)
  assert.equal(await drain(q),false)
  assert.equal(await q.c.resume(q.owner(),'wrong'),false)
  assert.equal(await q.c.resume(q.owner(),pause),true)
  assert.equal(await drain(q),true)
  assert.equal(await drain(q),false)
  assert.equal(q.handed.length,1)
  assert.equal(q.handed[0].command.text,'Это поправка')
  assert.equal(q.state().rows.length,0)
  assert.equal(q.state().handed,1)
})

test('a transient barrier delays a handoff without manufacturing or clearing a manual pause',jsOnly,async()=>{
  for (const manual of [false,true]) {
    const p=await tab()
    await p.enqueue()
    await mark(p,true,manual,1)
    const pause=p.state().pause
    await end(p)
    assert.equal(await drain(p),false)
    assert.equal(await mark(p,false,false,1),false)
    assert.equal(p.state().interrupt,true)
    assert.equal(await mark(p,false,false,2),true)
    assert.equal(p.state().pause,pause)
    assert.equal(await drain(p),!manual)
    if (manual) {
      assert.equal(await mark(p,true,true,3),true)
      assert.notEqual(p.state().pause,pause)
      assert.equal(await p.c.resume(p.owner(),pause),false)
    }
  }
})

test('a racing queue drain reads the shared pause and cannot cross a new barrier',jsOnly,async()=>{
  for (const manual of [true,false]) {
    const p=await tab()
    await p.enqueue()
    await end(p)
    const q=await tab(p.db,{running:false})
    const hold=p.block(b=>b.deliveries.length,'before')
    const sending=drain(p)
    await hold.reached
    await mark(q,!manual,manual,1)
    hold.resume()
    assert.equal(await sending,false)
    assert.equal(p.handed.length,0)
    assert.equal(p.state().rows.length,1)
  }
})

test('two pages hand off the oldest message once and keep the next for a different epoch',jsOnly,async()=>{
  const p=await tab()
  p.edit('first')
  await p.enqueue()
  p.edit('second')
  await p.enqueue()
  await end(p)
  const q=await tab(p.db,{running:false})
  const one=await Promise.all([drain(p),drain(q)])
  assert.deepEqual(one.sort(),[false,true])
  assert.equal(p.handed.length+q.handed.length,1)
  assert.equal(await drain(p),false)
  assert.equal(p.state().rows[0].text,'second')
  await next(p)
  await end(p)
  assert.equal(await drain(p),true)
  assert.deepEqual(p.book().deliveries.map(row=>row.command.text),['first','second'])
})

test('pending correction excludes a duplicate FIFO handoff and a queued receipt never enqueues',jsOnly,async()=>{
  const p=await tab()
  await p.steer()
  assert.equal(await p.enqueue(),false)
  await p.c.timeout(p.owner(),p.state().steer.request)
  assert.equal(await p.enqueue(),false)
  p.edit('новое')
  assert.equal(await p.receipt('queued'),'AcceptKeep')
  assert.equal(p.state().rows.length,0)
  assert.equal(await p.enqueue(),true)
  assert.equal(p.state().rows[0].text,'новое')
  assert.equal(await p.c.now(p.owner(),p.state().rows[0]),true)
  assert.equal(p.handed[0].action,'Urgent')
})

test('a queue item cannot overwrite a busy, composing or nonempty editor',jsOnly,async()=>{
  const p=await tab()
  await p.enqueue()
  const before=p.state().rows[0]
  for (const patch of [{text:'changed'},{text:'',composing:true},{text:'',busy:true},{text:'',files:1}]) {
    const old=p.s.editor
    p.s.editor={...old,...patch}
    assert.equal(await p.c.edit(p.owner(),before,draft(p)),false)
    assert.equal(p.state().rows.length,1)
    p.s.editor=old
  }
  p.edit('')
  assert.equal(await p.c.edit(p.owner(),before,draft(p)),true)
  assert.equal(p.s.editor.text,before.text)
  assert.equal(p.state().edit,null)
  assert.equal(p.state().rows.length,0)
  assert.equal(await p.c.now(p.owner(),before),false)
  assert.equal(p.handed.length,0)
})

test('a delayed queue return leaves a separate draft when the user typed or the tab closed',jsOnly,async()=>{
  for (const handoff of [1,2]) {
    const p=await tab()
    await p.enqueue()
    const row=p.state().rows[0]
    p.edit('')
    let n=0
    const hold=p.block(b=>b.queue.returned && ++n===handoff)
    const pending=p.c.edit(p.owner(),row,draft(p))
    await hold.reached
    p.edit('newer')
    hold.resume()
    assert.equal(await pending,true)
    assert.equal(p.s.editor.text,'newer')
    const q=await tab(p.db)
    q.edit('')
    const key=q.state().edit
    assert.ok(key)
    assert.equal(await q.c.takeDraft(q.owner(),key,draft(q)),true)
    assert.equal(q.s.editor.text,row.text)
    assert.equal(q.state().edit,null)
    assert.equal(q.handed.length,0)
  }
})

test('a new grant or instance cannot inherit pending text or replay an old button',jsOnly,async()=>{
  for (const patch of [{grant:2},{registration:'new',epoch:2},{instance:'different',epoch:2},
    {project:'another',epoch:2}]) {
    const p=await tab()
    await p.enqueue()
    const old=p.owner(),row=p.state().rows[0]
    const q=await tab(p.db,patch)
    assert.deepEqual(q.state().rows,[])
    assert.equal(await p.c.now(old,row),false)
    assert.equal(await q.c.now(q.owner(),row),false)
    assert.deepEqual(p.handed.concat(q.handed),[])
    await p.c.refresh()
    assert.equal(p.state(),null)
  }
})

test('direct urgent and idle messages each get one handoff and never consume the paused backlog',jsOnly,async()=>{
  const p=await tab()
  await p.enqueue()
  await mark(p,false,true,1)
  const deliver=(urgent,images=[])=>p.c.send(p.owner(),{text:p.s.editor.text.trim(),images},urgent)
  const pause=p.state().pause
  p.edit(' срочно ')
  assert.equal(await deliver(false),false)
  assert.equal(await deliver(true),true)
  p.edit('')
  p.s.editor.files=1
  assert.equal(await deliver(true),false)
  assert.equal(await deliver(true,[{id:'image'}]),true)
  assert.equal(await p.c.refresh().then(s=>s.rows.length),1)
  p.s.editor.files=0
  await end(p)
  p.edit('ещё один')
  assert.equal(await deliver(true),false)
  assert.equal(await deliver(false),true)
  assert.equal(await drain(p),false)
  assert.equal(p.state().pause,pause)
  assert.equal(p.state().rows[0].text,'Это поправка')
  assert.deepEqual(p.handed.map(h=>[h.action,h.command.text,h.command.images.length]),
    [['Urgent','срочно',0],['Urgent','',1],['Send','ещё один',0]])
  assert.equal(new Set(p.handed.map(h=>h.key)).size,3)
  const q=await tab(p.db,{running:false})
  assert.equal(q.state().handed,3)
  assert.equal(q.state().pause,pause)
  assert.equal(q.handed.length,0)
})

test('a missed manual barrier followed by an owner cancellation in history still requires resume',jsOnly,async()=>{
  const p=await tab()
  await p.enqueue()
  assert.equal(await p.push('cancel',{source:'owner'}),'Observe')
  Object.assign(p.s,{running:false,ownerCancelled:true})
  const q=await tab(p.db,{running:false,ownerCancelled:true})
  assert.equal(await drain(q),false)
  assert.equal(q.state().rows.length,1)
  const pause=q.state().pause
  assert.ok(pause)
  assert.equal(await q.c.resume(q.owner(),pause),true)
  assert.equal(await p.push('cancel',{source:'owner'}),'Drop')
  assert.equal(await drain(q),true)
  assert.equal(await drain(q),false)
  assert.equal(q.handed.length,1)
  assert.equal(p.handed.length,0)
})

test('neither a queued item from a foreign tree nor a duplicate or mismatched handoff is replayed',jsOnly,async()=>{
  for (const mutate of [
    b=>b.queue.rows[0].point.data.reservation='changed',
    b=>b.queue.rows[0].point.tree='changed',
    b=>b.queue.rows[0].revision=0,
    b=>b.queue.rows.push(b.queue.rows[0]),
    b=>b.deliveries.push(b.deliveries[0]),
    b=>b.deliveries[0].id='foreign',
    b=>b.deliveries[0].key='foreign'
  ]) {
    const p=await tab()
    await p.enqueue()
    p.edit('срочно')
    assert.equal(await p.c.send(p.owner(),{text:'срочно',images:[]},true),true)
    const count=p.db.history.length
    mutate(p.book())
    await assert.rejects(tab(p.db),TypeError)
    assert.equal(p.db.history.length,count)
    assert.equal(p.handed.length,1)
  }
})
