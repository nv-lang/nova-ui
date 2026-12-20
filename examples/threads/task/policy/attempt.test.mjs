import test from 'node:test'
import assert from 'node:assert/strict'
import {cliOnly,loadSession,matrix} from '../../source/support.mjs'
import {jsOnly,policy,trees} from '../support.mjs'

const commands={save:'Save',overwrite:'Save',beginTask:'Start',leave:'Leave',close:'Close'}
const names=[...Object.keys(commands),'confirm','cancel','dispatch','unsent','lost','queued','observed',
  'accepted','committed','refused']
const settled={accepted:'Started',refused:'Refused'}
const changed={committed:'Completed',refused:'Refused'}
const rules={
  Draft:{save:'ReadyChange',overwrite:'AskingChange',beginTask:'Asking',leave:'AskingChange',close:'AskingChange',cancel:'Cancelled'},
  Asking:{confirm:'Ready',cancel:'Cancelled'},
  Ready:{dispatch:'Waiting',cancel:'Cancelled'},
  Waiting:{unsent:'Unsent',lost:'Checking',queued:'Deferred',observed:'Observed',...settled},
  Deferred:{lost:'Checking',observed:'Observed',accepted:'Started',refused:'Refused'},
  Checking:{queued:'Deferred',observed:'Observed',...settled},
  Observed:{lost:'Checking',queued:'Deferred',...settled},
  AskingChange:{confirm:'ReadyChange',cancel:'Cancelled'},
  ReadyChange:{dispatch:'WaitingChange',cancel:'Cancelled'},
  WaitingChange:{unsent:'Unsent',lost:'CheckingChange',observed:'ObservedChange',...changed},
  CheckingChange:{observed:'ObservedChange',...changed},
  ObservedChange:{lost:'CheckingChange',...changed}
}
const sent=['beginTask','confirm','dispatch']
const ways={
  Draft:[],Asking:['beginTask'],Ready:['beginTask','confirm'],Waiting:sent,Deferred:[...sent,'queued'],
  Checking:[...sent,'lost'],Observed:[...sent,'observed'],
  AskingChange:['overwrite'],ReadyChange:['save'],WaitingChange:['save','dispatch'],
  CheckingChange:['save','dispatch','lost'],ObservedChange:['save','dispatch','observed'],
  Cancelled:['close','cancel'],Unsent:[...sent,'unsent'],Started:[...sent,'accepted'],
  Completed:['leave','confirm','dispatch','committed'],Refused:[...sent,'refused']
}
const pairs=Object.keys(ways).flatMap(from=>names.map(name=>({from,name,path:[...ways[from],name]})))
const payload=name=>commands[name]?'event-7':name==='accepted'?'turn-9':undefined
const initial=()=>({state:'Draft',answer:null,data:{operation:'',attempt:'',turnId:''}})
function step({state:from,data},name) {
  const row=Object.keys(rules[from]??{}).indexOf(name)+1
  const state=rules[from]?.[name]??from
  const values={...data}
  if (row && commands[name]) Object.assign(values,{operation:commands[name],attempt:payload(name)})
  if (row && name==='accepted') values.turnId=payload(name)
  return {from,status:row?'applied':'ignored',row:row||null,
    snapshot:{data:values,state,answer:rules[state]?null:state}}
}

test('TaskAttempt has twelve ongoing states, five outcomes and only three identifiers',()=>{
  const tree=trees().attempt
  assert.deepEqual(tree.states.map(s=>[s.name,s.kind]),Object.keys(ways).map(k=>[k,rules[k]?'appeal':'end']))
  assert.deepEqual(tree.parties[0].signals.map(s=>[s.name,s.fields?.[0]?.name]),
    names.map(k=>[k,commands[k]?'id':k==='accepted'?'turn':undefined]))
  assert.deepEqual(tree.data.map(d=>[d.name,d.type,d.initial.expr.value]),
    ['operation','attempt','turnId'].map(k=>[k,'str','']))
  assert.equal(pairs.length,255)
})

function walk(path,factory=policy.attempt) {
  let run=factory.create(),expected=initial()
  const restart=()=>{
    run=factory.resume(JSON.parse(JSON.stringify(run.checkpoint())))
    assert.deepEqual(run.snapshot(),expected)
  }
  for (const name of path) {
    restart()
    const result=step(expected,name)
    assert.deepEqual(run.transition(name,payload(name)),result)
    expected=result.snapshot
  }
  restart()
  return run
}

test('the initial session has no intent until the host supplies a signal',jsOnly,()=>{
  const run=policy.attempt.create()
  assert.deepEqual(run.snapshot(),initial())
  const saved=policy.attempt.resume(JSON.parse(JSON.stringify(run.checkpoint())))
  assert.deepEqual(saved.snapshot(),initial())
  assert.throws(()=>saved.transition('beginTask'),TypeError)
  assert.deepEqual(saved.snapshot(),initial())
  assert.deepEqual(saved.transition('beginTask','a01').snapshot,
    {state:'Asking',answer:null,data:{operation:'Start',attempt:'a01',turnId:''}})
  assert.equal(saved.transition('beginTask','other').status,'ignored')
  assert.equal(saved.snapshot().data.attempt,'a01')
  // A str may be empty. Requiring an actual client id is a host obligation.
  assert.equal(run.transition('beginTask','').status,'applied')
  assert.equal(run.snapshot().data.attempt,'')
})

test('255 state/signal pairs preserve the action, client id and turn through every restart',jsOnly,()=>{
  for (const {path} of pairs) walk(path)
  for (const first of Object.keys(commands)) {
    const path=[first,...(first==='save'?[]:['confirm']),'dispatch','lost','observed','dispatch','save','beginTask']
    const run=walk(path)
    assert.equal(run.snapshot().state,first==='beginTask'?'Observed':'ObservedChange')
    assert.equal(run.snapshot().data.operation,commands[first])
    assert.equal(run.snapshot().data.attempt,'event-7')
    const signal=first==='beginTask'?'accepted':'committed'
    assert.equal(walk([...path,signal,'lost','dispatch']).snapshot().state,settled[signal]??changed[signal])
  }
})

test('the attempt does not dispatch before confirmation, repeat after loss, or complete on a status',jsOnly,()=>{
  const held=walk(['overwrite','dispatch','observed'])
  assert.equal(held.snapshot().state,'AskingChange')
  const unknown=walk([...sent,'queued','lost','dispatch','observed','dispatch'])
  assert.equal(unknown.snapshot().answer,null)
  assert.equal(unknown.snapshot().state,'Observed')
  for (const [signal,value] of [['commit'],['accepted'],['accepted',{}],['lost','text']]) {
    const before=unknown.checkpoint()
    assert.throws(()=>unknown.transition(signal,value),TypeError)
    assert.deepEqual(unknown.checkpoint(),before)
  }
})

test('the session itself refuses a turn for Save and a generic commit for Start',jsOnly,()=>{
  for (const prefix of [['save'],['overwrite','confirm'],['leave','confirm'],['close','confirm']]) {
    for (const pause of [[],['lost'],['observed']]) {
      const attempt=walk([...prefix,'dispatch',...pause])
      assert.equal(attempt.transition('accepted','other-turn').status,'ignored')
      assert.equal(attempt.transition('queued').status,'ignored')
      assert.equal(attempt.snapshot().data.turnId,'')
      assert.equal(attempt.transition('committed').snapshot.answer,'Completed')
    }
  }
  for (const pause of [[],['lost'],['observed'],['queued']]) {
    const attempt=walk([...sent,...pause])
    assert.equal(attempt.transition('committed').status,'ignored')
    assert.equal(attempt.transition('accepted','turn').snapshot.answer,'Started')
  }
})

test('switching a lost command back to Ready would let one extra dispatch through',jsOnly,()=>{
  const tree=trees().attempt
  const row=tree.states.find(s=>s.name==='Waiting').rows.find(r=>r.event.name==='lost')
  row.to='Ready'
  const wrong=loadSession(tree)
  assert.deepEqual(wrong.describe(),policy.attempt.describe())
  const instance=walk(sent,wrong)
  instance.transition('lost')
  assert.equal(instance.transition('dispatch').status,'applied')
  assert.equal(walk([...sent,'lost']).transition('dispatch').status,'ignored')
})

test('native TaskAttempt verifies 255 restart paths, state and answer controls',cliOnly,t=>{
  const expect=s=>({state:s.state,outcome:s.answer?'answer:'+s.answer:'none'})
  const scenarios=pairs.map(({path})=>{
    let state=initial()
    // A free_input machine with no Input is already started. No synthetic user event.
    const steps=[{do:'pump',expect:expect(state)}]
    for (const name of path) {
      steps.push({do:'restart',expect:expect(state)})
      state=step(state,name).snapshot
      steps.push({do:'feed',event:{kind:'signal',name,input:payload(name)},expect:expect(state)})
    }
    return [...steps,{do:'restart',expect:expect(state)}]
  })
  const wrong=matrix(t,'../task/policy/attempt',scenarios)
  const i=pairs.findIndex(p=>p.from==='Checking' && p.name==='accepted')
  const state=wrong(i,steps=>{steps.at(-1).expect.state='Completed'})
  assert.match(state,/state: expected Completed, got Started/)
  assert.doesNotMatch(state,/outcome:/)
  const answer=wrong(i,steps=>{steps.at(-1).expect.outcome='answer:Completed'})
  assert.match(answer,/outcome: expected answer:Completed, got answer:Started/)
  assert.doesNotMatch(answer,/state:/)
})
