import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,cliOnly,loadSession,matrix,readTree} from '../../source/support.mjs'

const base='../rail/policy/read'
const signals=['dispatch','reply','replace','revoke','unknown','timeout','unsent','offline']
const ends=['Delivered','Discarded','Cancelled','Abandoned']
const rules={
  Reserved:{dispatch:'Waiting',replace:'Cancelled',revoke:'Cancelled',unsent:'Cancelled',offline:'Abandoned'},
  Waiting:{reply:'Delivered',replace:'Draining',revoke:'Draining',unknown:'Draining',timeout:'Draining',
    unsent:'Cancelled',offline:'Abandoned'},
  Draining:{reply:'Discarded',unsent:'Cancelled',offline:'Abandoned'}
}
const ways={
  Reserved:[],Waiting:['dispatch'],Draining:['dispatch','timeout'],
  Delivered:['dispatch','reply'],Discarded:['dispatch','revoke','reply'],
  Cancelled:['replace'],Abandoned:['dispatch','offline']
}
const pairs=Object.keys(ways).flatMap(from=>signals.map(name=>({from,name})))
const snapshot=state=>({state,data:{},answer:ends.includes(state)?state:null})
const copy=s=>JSON.parse(JSON.stringify(s))

function predict(from,name) {
  const row=Object.keys(rules[from]??{}).indexOf(name)+1
  return {from,status:row?'applied':'ignored',row:row||null,snapshot:snapshot(rules[from]?.[name]??from)}
}
function walk(factory,path) {
  let session=factory.create(), state='Reserved'
  for (const name of path) {
    session=factory.resume(copy(session.checkpoint()))
    assert.deepEqual(session.snapshot(),snapshot(state))
    const step=session.transition(name)
    assert.deepEqual(step,predict(state,name),state+' '+name)
    state=step.snapshot.state
  }
  const restored=factory.resume(copy(session.checkpoint()))
  assert.deepEqual(restored.snapshot(),snapshot(state))
  return restored
}

test('RailRead models one slot with no payload, address or permission data',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.machine,tree.revision,tree.alula_version,tree.data,tree.initial],
    ['RailRead',1,'0.34',[],'Reserved'])
  assert.deepEqual(tree.parties,[{name:'host',kind:'free_input',id:'host',signals:signals.map(name=>({name}))}])
  assert.deepEqual(tree.states.map(s=>[s.name,s.kind]),
    Object.keys(ways).map(name=>[name,ends.includes(name)?'end':'appeal']))
  assert.equal(tree.ends.result,'str')
  assert.equal(pairs.length,56)
})

test('the 56 state and signal pairs survive JSON checkpoints at both boundaries',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  for (const {from,name} of pairs) {
    const before=walk(factory,ways[from])
    assert.deepEqual(before.snapshot(),snapshot(from))
    assert.deepEqual(before.transition(name),predict(from,name))
    assert.deepEqual(factory.resume(copy(before.checkpoint())).snapshot(),predict(from,name).snapshot)
  }
})

test('dispatch is single-use and late replies release only the obsolete slot',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  for (const loss of ['timeout','unknown','replace','revoke']) {
    const draining=walk(factory,['dispatch',loss,'timeout','dispatch','revoke','replace','unknown'])
    const next=walk(factory,['dispatch'])
    assert.equal(draining.snapshot().state,'Draining')
    assert.equal(draining.transition('reply').snapshot.answer,'Discarded')
    assert.equal(next.snapshot().state,'Waiting')
    assert.equal(next.transition('reply').snapshot.answer,'Delivered')
    assert.equal(next.transition('reply').status,'ignored')
    assert.equal(walk(factory,['dispatch',loss,'offline','reply']).snapshot().answer,'Abandoned')
  }
  for (const path of [['replace'],['revoke'],['unsent'],['dispatch','unsent'],['dispatch','replace','unsent']])
    assert.equal(walk(factory,[...path,'dispatch','reply']).snapshot().answer,'Cancelled')
})

test('unknown signals, payloads and foreign checkpoints fail before advancing',jsOnly,()=>{
  const tree=readTree(base)
  const factory=loadSession(tree), waiting=walk(factory,['dispatch'])
  const checkpoint=copy(waiting.checkpoint())
  for (const args of [['ready'],['reply',{}],['reply',''],['offline',null]]) {
    assert.throws(()=>waiting.transition(...args),TypeError)
    assert.deepEqual(waiting.checkpoint(),checkpoint)
  }
  assert.throws(()=>factory.resume({...checkpoint,opening:'A'}))
  assert.throws(()=>factory.resume({...checkpoint,data:{serial:'1'}}))
  assert.throws(()=>loadSession({...tree,revision:2}).resume(checkpoint))
  assert.deepEqual(waiting.transition('reply'),predict('Waiting','reply'))
})

test('a premature release and swapped reply destinations change exactly their own cells',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  for (const edits of [
    [['Waiting','timeout','Cancelled']],
    [['Waiting','reply','Discarded'],['Draining','reply','Delivered']]
  ]) {
    const tree=readTree(base)
    for (const [from,name,to] of edits)
      tree.states.find(s=>s.name===from).rows.find(r=>r.event.name===name).to=to
    const mutant=loadSession(tree)
    assert.deepEqual(mutant.describe(),factory.describe())
    const paths={...ways,Draining:['dispatch','replace']}
    if (edits.length===2) [paths.Delivered,paths.Discarded]=[paths.Discarded,paths.Delivered]
    const changes=[]
    for (const {from,name} of pairs) {
      const instance=mutant.create()
      for (const signal of paths[from]) instance.transition(signal)
      assert.equal(instance.snapshot().state,from)
      const next=instance.transition(name)
      if (next.snapshot.state!==predict(from,name).snapshot.state) changes.push([from,name,next.snapshot.state])
      else assert.deepEqual(next,predict(from,name))
    }
    assert.deepEqual(changes,edits)
  }
})

test('native RailRead: 56 restart scenarios, state and answer checked separately',cliOnly,t=>{
  const native=state=>({state,outcome:ends.includes(state)?'answer:'+state:'none'})
  const scenarios=pairs.map(({from,name})=>{
    let state='Reserved'
    const steps=[{do:'feed',event:{kind:'start'},expect:native(state)}]
    for (const signal of [...ways[from],name]) {
      steps.push({do:'restart',expect:native(state)})
      state=predict(state,signal).snapshot.state
      steps.push({do:'feed',event:{kind:'signal',name:signal},expect:native(state)})
    }
    return [...steps,{do:'restart',expect:native(state)}]
  })
  const wrong=matrix(t,base,scenarios)
  const i=pairs.findIndex(p=>p.from==='Draining' && p.name==='reply')
  const state=wrong(i,steps=>{steps.at(-1).expect.state='Delivered'})
  assert.match(state,/state: expected Delivered, got Discarded/)
  assert.doesNotMatch(state,/outcome:/)
  const answer=wrong(i,steps=>{steps.at(-1).expect.outcome='answer:Delivered'})
  assert.match(answer,/outcome: expected answer:Delivered, got answer:Discarded/)
  assert.doesNotMatch(answer,/state:/)
})
