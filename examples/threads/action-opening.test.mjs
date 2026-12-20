import test from 'node:test'
import assert from 'node:assert/strict'
import {actionOpening} from '../../client/action-opening.js'

function setup(){
  const data={generation:'first',revision:0,facts:()=>({lifecycle:'Live',capability:'Allowed'})}
  const open=()=>actionOpening(()=>data, x=>x.target==='Current' && x.capability==='Allowed'?'Show':'Hide','Move','x')
  return {data,open}
}

test('a ticket cannot be consumed twice, including from inside a callback',()=>{
  const ticket=setup().open()
  assert.equal(ticket.invoke(meta=>{
    assert.deepEqual(meta,{id:'x',action:'Move',generation:'first',revision:0})
    assert.equal(ticket.invoke(assert.fail),false)
  }),true)
  assert.equal(ticket.invoke(assert.fail),false)
})

test('check generation, revision and related targets before any callback',()=>{
  for(const update of [{generation:'second'},{revision:1},{facts:id=>null},
    {facts:(_,key)=>({lifecycle:'Live',capability:key==='z'?'Denied':'Allowed'})}]){
    const {data,open}=setup()
    const ticket=open()
    Object.assign(data,update)
    assert.equal(ticket.invoke(assert.fail,['y','z']),false)
  }
})

test('a hidden control stays inert after restoration, malformed revisions fail closed',()=>{
  const {data,open}=setup()
  const original=data.facts
  data.facts=()=>null
  const hidden=open()
  data.facts=original
  assert.equal(hidden.invoke(assert.fail),false)
  for(const revision of [-1,0.5,undefined,null,Number.MAX_SAFE_INTEGER+1]){
    data.revision=revision
    assert.throws(open,TypeError)
  }
})

test('re-check the entire target set between synchronous steps',()=>{
  for(const update of [{generation:'other'},{revision:1},
    {facts:(_action,id)=>id==='third'?null:{lifecycle:'Live',capability:'Allowed'}}]){
    const {data,open}=setup()
    const ticket=open()
    let writes=0
    assert.equal(ticket.invoke((_,ready)=>{
      writes++
      assert.equal(ready(),true)
      Object.assign(data,update)
      if(ready()) writes++
    },['second','third']),true)
    assert.equal(writes,1)
    assert.equal(ticket.invoke(assert.fail),false)
  }
})
