import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mergeRowPage} from '../../../client/index.js'
import {earlierPages} from './pages.mjs'
import {policy,jsOnly} from './support.mjs'

const item=(id,position,revision=1)=>({id,revision,position,value:{role:'user',text:'same',turn:id}})
const rowIds=rows=>rows.map(r=>r.id)
const page=(rows,next='older',base='anchor')=>({rows,next,base})
const baseContext={scope:'workspace:a:1',base:'anchor',opening:'open-1',allowed:true}
function fixture(options={}) {
  const f={saves:[],renders:[],purges:[],now:{...baseContext}}
  f.pages=earlierPages({...policy,mergeRowPage},{...baseContext,initial:[item('temp',4),item('recent',5)],cursor:'first',
    current:()=>f.now,save:(p,ticket)=>{ f.saves.push([p,ticket]); return true },
    apply:rows=>f.renders.push(rows),discard:scope=>f.purges.push(scope),...options})
  return f
}

test('overlap, replacement and cursor commit as a unit before render',jsOnly,async()=>{
  let f=fixture()
  const pages=f.pages
  const first=pages.request()
  assert.equal(pages.phase(),'Reading')
  assert.equal(pages.request(),null)
  assert.equal(pages.retry(first),true)
  assert.equal(pages.phase(),'Waiting')
  const second=pages.request()
  assert.equal(second.attempt,2)
  assert.equal(await pages.receive(first,page([])),'Drop')
  assert.equal(f.saves.length,0)
  assert.equal(await pages.receive({...second},page([
    item('middle',3),{...item('permanent',4),previousId:'temp'},item('recent',5)
  ])),'Merge')
  assert.deepEqual(rowIds(f.renders[0]),['middle','permanent','recent'])
  assert.equal(f.saves[0][0].cursor,'older')
  assert.equal(await pages.receive(second,page([])),'Drop')
  const same=pages.request()
  const changes=[item('early',1),{...item('middle',2,2),value:{role:'user',text:'revised'}},
    {id:'recent',revision:3,position:5,deleted:true},item('permanent',4)]
  assert.equal(await pages.receive(same,page(changes,'even-older')),'Merge')
  const saved=pages.checkpoint()
  assert.deepEqual(rowIds(pages.rows()),['early','middle','permanent'])
  assert.equal(saved.rows.find(r=>r.id==='recent').value,undefined)
  f.renders[1].length=0
  f.saves[1][0].rows[0].value.text='local'
  changes[1].value.text='mutated input'
  assert.deepEqual(saved,pages.checkpoint())
  f=fixture({point:JSON.parse(JSON.stringify(saved))})
  assert.equal(await f.pages.receive(same,page(changes)),'Drop')
  const next=f.pages.request()
  assert.equal(next.cursor,'even-older')
  assert.equal(await f.pages.receive(next,page([item('temp',4),item('recent',5),item('middle',3)],'first')),'Finish')
  assert.deepEqual(rowIds(f.pages.rows()),['early','middle','permanent'])
  assert.equal(f.pages.rows()[1].value.text,'revised')
  assert.equal(f.pages.request(),null)
  assert.equal(f.saves.length,1)
})

test('new instance never consumes an old reply even after reuse of the same opening',jsOnly,async()=>{
  const first=fixture()
  const old=first.pages.request()
  const f=fixture({point:first.pages.checkpoint()})
  const fresh=f.pages.request()
  assert.notEqual(old.instance,fresh.instance)
  assert.equal(old.attempt,fresh.attempt)
  for(const wrong of [old,...Object.keys(fresh).map(key=>({...fresh,[key]:'wrong'}))])
    assert.equal(await f.pages.receive(wrong,page([],null)),'Drop')
  assert.equal(f.saves.length,0)
  assert.equal(await f.pages.receive(fresh,page([],'first')),'Finish')
  assert.equal(f.pages.request(),null)
  assert.equal(f.saves.length,1)
  const restored=fixture({point:f.pages.checkpoint()})
  assert.equal(restored.pages.request(),null)
})

test('replaced opening, account and withdrawal drop stale data and do not purge another owner',jsOnly,async()=>{
  for (const diff of [{scope:'workspace:b:1'},{scope:'workspace:a:2'},{opening:'open-2'},{allowed:false}]) {
    const f=fixture()
    const ticket=f.pages.request()
    Object.assign(f.now,diff)
    assert.equal(await f.pages.receive(ticket,page([item('old',1)])),diff.allowed===false?'Forget':'Drop')
    assert.equal(f.saves.length,0)
    assert.equal(f.purges.length,diff.allowed===false?1:0)
    assert.equal(f.pages.checkpoint(),null)
    assert.deepEqual(f.pages.rows(),[])
    Object.assign(f.now,baseContext)
    assert.equal(f.pages.request(),null)
  }
})

test('one page cannot advance on a failed save or publish after withdrawal',jsOnly,async()=>{
  let resolve
  const f=fixture({save:()=>new Promise(done=>{resolve=done})})
  const pages=f.pages
  const ticket=pages.request()
  const pending=pages.receive(ticket,page([item('old',1)]))
  assert.equal(pages.request(),null)
  assert.equal(pages.retry(ticket),false)
  assert.equal(await pages.receive(ticket,page([])),'Drop')
  resolve(false)
  assert.equal(await pending,'Retry')
  assert.equal(pages.checkpoint().cursor,'first')
  assert.deepEqual(rowIds(pages.rows()),['temp','recent'])
  const retry=pages.request()
  const late=pages.receive(retry,page([]))
  f.now.allowed=false
  resolve(true)
  assert.equal(await late,'Drop')
  assert.deepEqual(f.renders,[])
  assert.equal(f.purges.length,1)
})

test('restart after commit but before UI publication consumes the persisted cursor once',jsOnly,async()=>{
  let saved
  const f=fixture({save:p=>{saved=p;return true},apply:()=>{throw Error('crash after commit')}})
  await assert.rejects(f.pages.receive(f.pages.request(),page([item('older',1)])),/crash after commit/)
  const restarted=fixture({point:saved})
  assert.deepEqual(rowIds(restarted.pages.rows()),['older','temp','recent'])
  assert.equal(restarted.pages.request().cursor,'older')
  const throwing=fixture({save:()=>{throw Error('aborted')}})
  await assert.rejects(throwing.pages.receive(throwing.pages.request(),page([])),/aborted/)
  assert.equal(throwing.pages.phase(),'Waiting')
  assert.equal(throwing.pages.request().cursor,'first')
})

test('malformed page, stale prefix and invalid saved cursor are distinct failures',jsOnly,async()=>{
  const f=fixture()
  const initial=f.pages.checkpoint()
  for(const bad of [page([null]),page([item('x',-1)]),page([],''),{...page([]),scope:'other'},null]) {
    assert.equal(await f.pages.receive(f.pages.request(),bad),'Reject')
    assert.deepEqual(f.pages.checkpoint(),initial)
  }
  assert.equal(await f.pages.receive(f.pages.request(),page([],null,'old')),'Refresh')
  assert.equal(f.pages.request(),null)
  assert.equal(f.saves.length,0)
  for(const patch of [{profile:'wrong'},{scope:'other'},{base:'x'},{version:1},
    {cursor:'a',visited:['a'],version:1},{visited:['a','a'],version:2}])
    assert.throws(()=>fixture({point:{...initial,...patch}}),TypeError)
})

test('unknown access invalidates the pending read without purging committed history',jsOnly,async()=>{
  const f=fixture()
  const token=f.pages.request()
  f.now.allowed=null
  assert.equal(await f.pages.receive(token,page([item('secret',2)])),'Drop')
  assert.deepEqual(f.pages.rows(),[])
  assert.equal(f.saves.length+f.purges.length,0)
  f.now.allowed=true
  assert.equal(f.pages.request(),null)
})
