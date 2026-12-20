import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,cliOnly,loadSession,matrix,readTree} from '../../source/support.mjs'

const base='../workspace/setup/setup'
// The eleven signals in the declared order; created alone carries a string.
const signals=['local','remote','created','rejected','lost','bind','attached','observed','different','repair','cancel']
const ends=['Cancelled','Rejected','LocalReady','Bound','Verified']
// Written from the rule list, not from the machine: per state the listed rows in order.
const rules={
  Draft:{local:'CreatingLocal',remote:'CreatingRemote',cancel:'Cancelled'},
  CreatingLocal:{created:'LocalReady',rejected:'Rejected',lost:'UnknownLocal'},
  CreatingRemote:{created:'Created',rejected:'Rejected',lost:'UnknownRemote'},
  UnknownLocal:{created:'LocalReady',rejected:'Rejected'},
  UnknownRemote:{created:'Created',rejected:'Rejected'},
  Created:{bind:'Binding'},
  Binding:{attached:'Bound',rejected:'Unbound',lost:'Checking'},
  Checking:{attached:'Bound',observed:'Verified',different:'Conflict',rejected:'Unbound'},
  Unbound:{repair:'Binding',observed:'Verified',different:'Conflict'},
  Conflict:{observed:'Verified'}
}
const states=Object.keys(rules).concat(ends)
// One signal path to every state.
const ways={
  Draft:[],CreatingLocal:['local'],CreatingRemote:['remote'],UnknownLocal:['local','lost'],
  UnknownRemote:['remote','lost'],Created:['remote','created'],Binding:['remote','created','bind'],
  Checking:['remote','created','bind','lost'],Unbound:['remote','created','bind','rejected'],
  Conflict:['remote','created','bind','lost','different'],Cancelled:['cancel'],
  Rejected:['local','rejected'],LocalReady:['local','created'],Bound:['remote','created','bind','attached'],
  Verified:['remote','created','bind','lost','observed']
}
const fresh=()=>({state:'Draft',data:{projectId:''},answer:null})
// Synthetic ids only: the position of the signal in its path.
const idOf=(signal,index)=>signal==='created'?'synthetic-'+index:undefined
const args=step=>step.input===undefined?[step.name]:[step.name,step.input]
const copy=value=>JSON.parse(JSON.stringify(value))

// Independent oracle of one path: the status, the row and the snapshot after every step.
function predict(path) {
  let {state}=fresh(),projectId=''
  return path.map((signal,index)=>{
    const from=state,input=idOf(signal,index),before={state,data:{projectId},answer:ends.includes(state)?state:null}
    const listed=Object.keys(rules[state]??{})
    const pos=listed.indexOf(signal)
    if (pos>=0) {
      state=rules[state][signal]
      if (signal==='created') projectId=input
    }
    const snapshot={state,data:{projectId},answer:ends.includes(state)?state:null}
    return {name:signal,input,from,row:pos<0?null:pos+1,before,snapshot}
  })
}

// Runs a path through a JSON checkpoint before every step and after the last one.
function walk(factory,steps) {
  let instance=factory.create()
  const seen=[]
  for (const step of steps) {
    const before=instance.snapshot()
    instance=factory.resume(copy(instance.checkpoint()))
    assert.deepEqual(instance.snapshot(),before)
    const result=instance.transition(...args(step))
    assert.deepEqual(result,{from:step.from,row:step.row,snapshot:step.snapshot,status:step.row?'applied':'ignored'},
      step.from+' + '+step.name)
    seen.push(result)
  }
  instance=factory.resume(copy(instance.checkpoint()))
  return {instance,seen}
}
const run=(factory,path)=>walk(factory,predict(path))

test('tree of ProjectSetup: revision, one datum, one party, eleven signals, five ends',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.kind,tree.machine,tree.revision,tree.alula_version],
    ['machine','ProjectSetup',1,'0.34'])
  assert.deepEqual(tree.data,[{name:'projectId',type:'str',initial:{expr:{op:'lit',value:''}}}])
  assert.deepEqual(tree.parties,[{name:'host',id:'host',kind:'free_input',signals:[
    {name:'local'},{name:'remote'},{name:'created',fields:[{name:'value',type:'str'}]},
    {name:'rejected'},{name:'lost'},{name:'bind'},{name:'attached'},{name:'observed'},
    {name:'different'},{name:'repair'},{name:'cancel'}]}])
  // The real list of states with their kinds, in the compiled order: appeals, then ends.
  assert.deepEqual(tree.states.map(s=>[s.name,s.kind]),
    [...Object.keys(rules).map(name=>[name,'appeal']),...ends.map(name=>[name,'end'])])
  assert.deepEqual([tree.initial,tree.states.length,ends.length],['Draft',15,5])
  for (const [name,rows] of Object.entries(rules)) {
    const state=tree.states.find(s=>s.name===name)
    assert.deepEqual([state.kind,state.party,state.reads],['appeal','host',[]],name)
    // Every row names its signal, goes where the list says, and assigns only on created.
    assert.deepEqual(state.rows.map(r=>[r.n,r.event.name,r.to]),
      Object.entries(rows).map(([signal,to],i)=>[i+1,signal,to]),name)
    for (const row of state.rows) {
      const created=row.event.name==='created'
      assert.deepEqual(row.event,created?{kind:'signal',name:'created',bind:{value:'identity'}}:
        {kind:'signal',name:row.event.name},name)
      assert.deepEqual(row.actions??[],created?[{do:'assign',target:'projectId',value:{op:'name',name:'identity'}}]:[],name)
    }
  }
  assert.deepEqual(tree.states.filter(s=>s.kind==='end').map(s=>s.name),ends)
  assert.deepEqual(tree.ends,{result:'str',rows:ends.map(end=>({state:end,n:1,when:{op:'lit',value:true},
    answer:{kind:'answer',value:{op:'lit',value:end}}}))})
})

test('165 state and signal pairs through an independent table and JSON checkpoints',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  const pairs=new Set()
  for (const state of states) for (const signal of signals) {
    // The same state reached once by its path and once by a checkpoint of that path.
    const {instance}=run(factory,ways[state])
    assert.equal(instance.snapshot().state,state)
    const saved=copy(instance.checkpoint())
    const again=factory.resume(copy(saved))
    assert.deepEqual(again.snapshot(),instance.snapshot())
    const [step]=predict([...ways[state],signal]).slice(-1)
    const result=again.transition(...args(step))
    const listed=Object.keys(rules[state]??{}).indexOf(signal)+1
    assert.deepEqual(result,{from:state,row:listed||null,snapshot:step.snapshot,status:listed?'applied':'ignored'},
      state+' + '+signal)
    // Neither the saved point nor the session it came from moved.
    assert.deepEqual(instance.snapshot(),{state,data:saved.data,answer:ends.includes(state)?state:null})
    assert.deepEqual(factory.resume(saved).snapshot(),instance.snapshot())
    pairs.add(state+' '+signal)
  }
  assert.equal(pairs.size,165)
})

test('lost POST, late created, lost PUT, stale cancel, conflict and explicit repair',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  const statesOf=path=>run(factory,path).seen.map(r=>r.snapshot.state)
  // A lost POST is never repeated: local, remote and bind do nothing until a late created.
  const late=run(factory,['local','lost','local','remote','bind','created']).seen
  assert.deepEqual(late.map(r=>[r.status,r.row]),
    [['applied',1],['applied',3],['ignored',null],['ignored',null],['ignored',null],['applied',1]])
  assert.deepEqual(late.at(-1).snapshot,{state:'LocalReady',data:{projectId:'synthetic-5'},answer:'LocalReady'})
  // A lost PUT: the stale cancel and an unconsented repair change nothing, the attachment completes.
  assert.deepEqual(run(factory,['remote','created','bind','lost','cancel','repair','attached']).seen.slice(3).map(r=>[r.status,r.snapshot.state]),
    [['applied','Checking'],['ignored','Checking'],['ignored','Checking'],['applied','Bound']])
  assert.deepEqual(run(factory,['remote','created','bind','lost','cancel']).seen.slice(3).map(r=>[r.status,r.snapshot.state]),
    [['applied','Checking'],['ignored','Checking']])
  // The same lost PUT observed, or found occupied by another assignment before it is observed.
  assert.deepEqual(statesOf(['remote','created','bind','lost','observed']),['CreatingRemote','Created','Binding','Checking','Verified'])
  assert.deepEqual(statesOf(['remote','created','bind','lost','different','observed']),
    ['CreatingRemote','Created','Binding','Checking','Conflict','Verified'])
  assert.deepEqual(statesOf(['remote','created','bind','different']),['CreatingRemote','Created','Binding','Binding'])
  // A proven refusal without effect stays unbound until a separate repair is signalled.
  assert.deepEqual(statesOf(['remote','created','bind','rejected','rejected','repair','attached']),
    ['CreatingRemote','Created','Binding','Unbound','Unbound','Binding','Bound'])
  assert.deepEqual(run(factory,['local','rejected','created']).seen.slice(1).map(r=>r.snapshot.answer),['Rejected','Rejected'])
})

test('two interleaved openings and two restores of one checkpoint',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  const left=predict(['local','lost','created']),right=predict(['remote','created','bind','lost','observed'])
  const a=factory.create(),b=factory.create()
  const turns=[[a,left[0]],[b,right[0]],[a,left[1]],[b,right[1]],[a,left[2]],[b,right[2]],[b,right[3]],[b,right[4]]]
  for (const [instance,step] of turns) {
    const other=instance===a?b:a
    const otherBefore=other.snapshot()
    const restored=factory.resume(copy(instance.checkpoint()))
    assert.deepEqual(restored.transition(...args(step)),{from:step.from,row:step.row,snapshot:step.snapshot,
      status:step.row?'applied':'ignored'})
    instance.transition(...args(step))
    // The opening that did not move keeps its own state, data and answer.
    assert.deepEqual(other.snapshot(),otherBefore)
  }
  assert.deepEqual(a.snapshot(),{state:'LocalReady',data:{projectId:'synthetic-2'},answer:'LocalReady'})
  assert.deepEqual(b.snapshot(),{state:'Verified',data:{projectId:'synthetic-1'},answer:'Verified'})
  assert.deepEqual([a,b].map(i=>i.snapshot()),[left.at(-1).snapshot,right.at(-1).snapshot])
  // Two restores of one save walk apart; the save and its source stay put.
  const source=run(factory,ways.Binding).instance
  const save=copy(source.checkpoint())
  const one=factory.resume(copy(save)),two=factory.resume(copy(save))
  one.transition('lost')
  two.transition('attached')
  assert.deepEqual(one.snapshot(),{state:'Checking',data:{projectId:'synthetic-1'},answer:null})
  assert.deepEqual(two.snapshot(),{state:'Bound',data:{projectId:'synthetic-1'},answer:'Bound'})
  assert.deepEqual([source.snapshot(),factory.resume(save).snapshot()],
    [{state:'Binding',data:{projectId:'synthetic-1'},answer:null},{state:'Binding',data:{projectId:'synthetic-1'},answer:null}])
  assert.deepEqual(save.data,{projectId:'synthetic-1'})
})

test('invalid JS fields and signals throw before any change',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  const bad=[['bogus'],[],[null],[''],['created'],['created',null],['created',undefined],['created',7],
    ['created',{}],['created',['x']]]
  for (const state of states) {
    const {instance}=run(factory,ways[state])
    const before=instance.snapshot()
    const calls=[...bad,...signals.filter(s=>s!=='created').map(name=>[name,'x'])]
    for (const call of calls) {
      assert.throws(()=>instance.transition(...call),TypeError,state+' '+JSON.stringify(call))
      assert.throws(()=>instance.feed(...call),TypeError,state+' '+JSON.stringify(call))
    }
    assert.deepEqual(instance.snapshot(),before)
    // A saved record with a wrong datum, state, profile or tree is refused (not a TypeError).
    const saved=copy(instance.checkpoint())
    for (const change of [{data:{projectId:7}},{data:{}},{data:{projectId:'',extra:''}},{state:'Nowhere'},
      {profile:'alula/session/2'},{tree:'other'}]) {
      assert.throws(()=>factory.resume({...copy(saved),...change}),Error,state+' '+JSON.stringify(change))
    }
    assert.deepEqual(factory.resume(copy(saved)).snapshot(),before)
  }
  assert.throws(()=>loadSession({...copy(readTree(base)),alula_version:'0.35'}),TypeError)
  // Another revision is a valid tree; its save is bound to it and is refused here.
  const next=loadSession({...copy(readTree(base)),revision:2})
  assert.throws(()=>factory.resume(copy(next.create().checkpoint())),Error)
  assert.throws(()=>next.resume(copy(factory.create().checkpoint())),Error)
})

test('duplicate signals and every signal at every end are ignored',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  for (const end of ends) {
    const {instance}=run(factory,ways[end])
    const before=instance.snapshot()
    // A repeated terminal signal, then the whole alphabet including a late created.
    for (const signal of signals) {
      assert.deepEqual(instance.transition(...args({name:signal,input:idOf(signal,9)})),
        {from:end,row:null,snapshot:before,status:'ignored'},end+' + '+signal)
    }
    assert.deepEqual(instance.snapshot(),before)
  }
  // A second created is ignored where the first one already counted.
  for (const path of [['remote','created'],['remote','created','bind'],['local','created']]) {
    const first=run(factory,path).instance
    const before=first.snapshot()
    assert.deepEqual(first.transition('created','synthetic-9'),{from:before.state,row:null,snapshot:before,status:'ignored'})
  }
  // A lost answer twice keeps one unknown state; it is never a refusal.
  assert.deepEqual(run(factory,['remote','lost','lost']).seen.map(r=>r.snapshot.state),
    ['CreatingRemote','UnknownRemote','UnknownRemote'])
})

test('an empty created is a valid signal in JS and leaves the id empty',jsOnly,()=>{
  const factory=loadSession(readTree(base))
  // The machine cannot refuse an empty id: the host must prove it before the signal.
  for (const state of ['CreatingLocal','CreatingRemote','UnknownLocal','UnknownRemote']) {
    const instance=run(factory,ways[state]).instance
    // Local openings end at once; remote ones go on to the binding.
    const target=state.endsWith('Local')?'LocalReady':'Created'
    assert.deepEqual(instance.transition('created',''),{from:state,row:1,
      snapshot:{state:target,data:{projectId:''},answer:target==='LocalReady'?'LocalReady':null},status:'applied'},state)
    // Without the value the call is not a signal at all.
    assert.throws(()=>instance.transition('created'),TypeError,state)
    assert.throws(()=>instance.feed('created'),TypeError,state)
  }
  // The empty id survives a JSON checkpoint like any other value.
  const empty=factory.resume(copy(run(factory,ways.UnknownRemote).instance.checkpoint()))
  empty.transition('created','')
  const point=copy(empty.checkpoint())
  assert.deepEqual(factory.resume(point).snapshot(),{state:'Created',data:{projectId:''},answer:null})
})

test('the Checking repair mutant is valid and differs on exactly one transition',jsOnly,()=>{
  const tree=readTree(base)
  tree.states.find(s=>s.name==='Checking').rows.push({n:5,event:{kind:'signal',name:'repair'},to:'Binding'})
  const mutant=loadSession(tree),clean=loadSession(readTree(base))
  // The mutant is a valid machine of the same public contract.
  assert.deepEqual(mutant.describe(),clean.describe())
  const changed=[]
  for (const state of states) for (const signal of signals) {
    const [step]=predict([...ways[state],signal]).slice(-1)
    const one=run(clean,ways[state]).instance.transition(...args(step))
    const two=run(mutant,ways[state]).instance.transition(...args(step))
    if (JSON.stringify(one)!==JSON.stringify(two)) changed.push(state+' + '+signal)
  }
  assert.deepEqual(changed,['Checking + repair'])
  assert.deepEqual(run(mutant,ways.Checking).instance.transition('repair'),
    {from:'Checking',row:5,snapshot:{state:'Binding',data:{projectId:'synthetic-1'},answer:null},status:'applied'})
  // The repair of Unbound keeps its row and the refusal of Checking is not moved.
  assert.equal(run(mutant,ways.Unbound).instance.transition('repair').row,1)
  assert.equal(run(mutant,ways.Checking).instance.transition('rejected').row,4)
  // Once repaired by the mutant, the machine can be bound after a lost PUT without consent.
  const after=run(mutant,ways.Checking).instance
  after.transition('repair')
  assert.equal(after.transition('attached').snapshot.answer,'Bound')
})

test('real ProjectSetup compiler, 165 native restart scenarios and controlled wrong files',cliOnly,t=>{
  // One file per pair; a restart directly before every checked signal and after the last one.
  const native=s=>({state:s.state,data:s.data,outcome:s.answer===null?'none':'answer:'+s.answer})
  const scenarios=states.flatMap(state=>signals.map(signal=>{
    const path=predict([...ways[state],signal]),last=path.at(-1).snapshot
    const steps=path.flatMap(step=>[
      {do:'restart',expect:native(step.before)},
      {do:'feed',event:{kind:'signal',name:step.name,...(step.input===undefined?{}:{input:step.input})},
        expect:native(step.snapshot)}])
    return [{do:'feed',event:{kind:'start'},expect:native(fresh())},...steps,{do:'restart',expect:native(last)}]
  }))
  assert.equal(scenarios.length,165)
  const index=(state,signal)=>states.indexOf(state)*signals.length+signals.indexOf(signal)
  const wrong=matrix(t,base,scenarios)
  // A wrong answer and a wrong state fail on their own: Verified and Conflict after a lost PUT.
  const id=index('Checking','observed')
  // Each wrong file differs in one field only: the other field is never reported.
  const answer=wrong(id,steps=>{steps.at(-1).expect.outcome='answer:Bound'})
  assert.match(answer,/outcome: expected answer:Bound, got answer:Verified/)
  assert.doesNotMatch(answer,/state:/)
  assert.match(answer,/1 difference/)
  const state=wrong(id,steps=>{steps.at(-1).expect.state='Conflict'})
  assert.match(state,/state: expected Conflict, got Verified/)
  assert.doesNotMatch(state,/outcome:/)
  assert.match(state,/1 difference/)
})
