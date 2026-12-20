import assert from 'node:assert/strict'
import {test} from 'node:test'
import {historyEvidence} from './evidence.mjs'
import {historyCards} from './cards.mjs'
import {policy,jsOnly} from './support.mjs'

const scope='account:g:project:trace:1',trace='trace'
const card={trace,scope,id:'a',clientTurn:'local',attemptKey:'attempt',state:'unknown'}
const accepted={trace,kind:'message_delivery',id:'receipt',input:{client_id:'a',accepted:true,turn:'s'}}
const messages=[{role:'user',turn:'s',text:'one'}]
function sample() {
  const f={retired:false,owner:scope,saved:null,removed:[],purged:[],write:()=>true}
  f.open=()=>historyCards((context,point)=>historyEvidence(policy,context,point),{
    trace,scope,current:()=>f.owner,load:()=>f.saved,
    save(address,snapshot) {
      assert.deepEqual(address,{scope,trace})
      if (!f.write() || f.retired || f.owner!==scope) return false
      f.saved=JSON.parse(JSON.stringify(snapshot))
      return true
    },
    remove:t=>f.removed.push(t),
    purge:address=>{f.retired=true;f.purged.push(address);f.saved=null}
  })
  return f
}

for (const failure of ['false','throw']) test('card ownership survives storage '+failure,jsOnly,()=>{
  const f=sample(),host=f.open()
  assert.equal(host.refresh([card],messages),true)
  const point=f.saved
  f.write=()=>{if (failure==='throw') throw Error('quota');return false}
  const act=()=>host.refresh([card],messages,[accepted])
  if (failure==='throw') assert.throws(act,/quota/)
  else assert.equal(act(),false)
  assert.equal(f.saved,point)
  assert.equal(host.origin('s'),undefined)
  assert.equal(host.items([card])[0].checking,true)
  f.write=()=>true
  host.refresh([card],messages)
  assert.deepEqual(f.removed,[])
  assert.equal(host.refresh([card],messages,[accepted]),true)
  assert.equal(host.origin('s'),'a')
  assert.deepEqual(f.removed,[{scope,id:'a',clientTurn:'local',attempt:'attempt'}])
  const restarted=f.open()
  restarted.refresh([],messages,[accepted])
  assert.equal(restarted.origin('s'),'a')
  assert.equal(f.removed.length,1)
})

test('card withdrawal during commit and repeated cleanup clear only the owner',jsOnly,()=>{
  const f=sample(),host=f.open()
  host.refresh([card],[])
  f.write=()=>{host.discard();return true}
  assert.equal(host.refresh([card],messages,[accepted]),false)
  assert.equal(host.origin('s'),undefined)
  assert.deepEqual(host.items([card]),[])
  assert.equal(host.refresh([card],messages),false)
  host.discard()
  assert.equal(f.saved,null)
  assert.deepEqual(f.purged,[{scope,trace}])
  assert.equal(f.removed.length,0)
})

test('a duplicate row never generates two removals and foreign cards are ignored',jsOnly,()=>{
  const f=sample(),host=f.open()
  const other=[{...card,trace:'B'},{...card,scope:'stale'}]
  assert.deepEqual(host.items(other),[])
  host.refresh([card,...other,card],messages,[accepted])
  assert.equal(f.removed.length,1)
  assert.equal(f.saved.items.length,1)
  f.owner='new'
  assert.equal(host.origin('s'),undefined)
  assert.deepEqual(host.items([card]),[])
  assert.equal(host.refresh([card],messages,[accepted]),false)
  assert.equal(f.removed.length,1)
  assert.equal(f.purged.length,0)
})
