import assert from 'node:assert/strict'
import test from 'node:test'
import {cliOnly,matrix} from '../../source/support.mjs'
import {jsOnly,policy,prepare,trees} from '../support.mjs'

const steps={
  Draft:{stop:'StopReady',steer:'SteerReady'},
  StopReady:{withdraw:'Withdrawn',dispatch:'StopWaiting'},
  StopWaiting:{unsent:'Unsent',lost:'StopChecking',ended:'StopObserved',stopped:'Stopped',refused:'Refused'},
  StopChecking:{unsent:'Unsent',ended:'StopObserved',stopped:'Stopped',refused:'Refused'},
  StopObserved:{unsent:'Unsent',stopped:'Stopped',refused:'Refused'},
  SteerReady:{withdraw:'Withdrawn',dispatch:'SteerWaiting'},
  SteerWaiting:{unsent:'Unsent',lost:'SteerChecking',ended:'SteerObserved',accepted:'Accepted',refused:'Refused'},
  SteerChecking:{unsent:'Unsent',ended:'SteerObserved',accepted:'Accepted',refused:'Refused'},
  SteerObserved:{unsent:'Unsent',accepted:'Accepted',refused:'Refused'}
}
const signals=['stop','steer','withdraw','dispatch','unsent','lost','ended','stopped','accepted','refused']
const paths={
  Draft:[],StopReady:['stop'],StopWaiting:['stop','dispatch'],
  StopChecking:['stop','dispatch','lost'],StopObserved:['stop','dispatch','ended'],
  SteerReady:['steer'],SteerWaiting:['steer','dispatch'],
  SteerChecking:['steer','dispatch','lost'],SteerObserved:['steer','dispatch','ended'],
  Withdrawn:['steer','withdraw'],Unsent:['stop','dispatch','unsent'],
  Stopped:['stop','dispatch','lost','ended','stopped'],Accepted:['steer','dispatch','ended','accepted'],
  Refused:['steer','dispatch','lost','refused']
}
const cases=Object.entries(paths).flatMap(([from,path])=>signals.map(name=>({from,name,path:[...path,name]})))
const command={stop:'Cancel',steer:'Steer'}
const initial=()=>({state:'Draft',data:{operation:'',binding:''},answer:null})
function next(before,name) {
  const from=before.state
  const input=command[name]?(from==='Draft'?'ticket-A':'ticket-B'):undefined
  const row=Object.keys(steps[from]??{}).indexOf(name)+1
  const state=steps[from]?.[name]??from
  const data=row && from==='Draft'?{operation:command[name],binding:input}:before.data
  const snapshot={state,data,answer:steps[state]?null:state}
  return {input,result:{status:row?'applied':'ignored',from,row:row||null,snapshot}}
}

test('TurnAttempt distinguishes the two commands at every nonterminal state',()=>{
  const tree=trees().attempt
  assert.equal(cases.length,140)
  assert.deepEqual(tree.states.map(s=>[s.name,s.kind]),Object.keys(paths).map(k=>[k,steps[k]?'appeal':'end']))
  assert.deepEqual(tree.parties[0].signals.map(s=>[s.name,(s.fields??[]).map(f=>[f.name,f.type])]),
    signals.map(k=>[k,command[k]?[['ticket','str']]:[]]))
  assert.deepEqual(tree.data.map(d=>[d.name,d.type,d.initial.expr.value]),[['operation','str',''],['binding','str','']])
})

test('all 140 state and signal pairs survive checkpoint serialization before and after the input',jsOnly,()=>{
  const factory=policy.attempt
  for (const {path} of cases) {
    let session=factory.create(),before=initial()
    for (const name of path) {
      session=factory.resume(JSON.parse(JSON.stringify(session.checkpoint())))
      assert.deepEqual(session.snapshot(),before)
      const {input,result}=next(before,name)
      assert.deepEqual(session.transition(name,input),result)
      before=result.snapshot
    }
    assert.deepEqual(factory.resume(session.checkpoint()).snapshot(),before)
  }
})

test('end of turn does not prove either operation and does not reset the delivery slot',jsOnly,()=>{
  for (const name of ['stop','steer']) {
    const session=policy.attempt.create()
    session.transition(name,'id-1')
    session.transition('dispatch')
    session.transition('lost')
    const other=policy.attempt.resume(session.checkpoint())
    const observed=session.transition('ended').snapshot
    assert.equal(observed.answer,null)
    for (const signal of ['stop','steer','dispatch','withdraw','lost',name==='stop'?'accepted':'stopped'])
      assert.deepEqual(session.transition(signal,command[signal]?'id-2':undefined).snapshot,observed)
    assert.equal(session.transition(name==='stop'?'stopped':'accepted').snapshot.answer,
      name==='stop'?'Stopped':'Accepted')
    assert.equal(other.transition('refused').snapshot.answer,'Refused')
  }
})

test('the public contract rejects renamed data, a changed order of effects is caught by behavior',jsOnly,()=>{
  const changed=trees()
  changed.attempt=JSON.parse(JSON.stringify(changed.attempt).replaceAll('"binding"','"payload"'))
  assert.throws(()=>prepare(changed),e=>e instanceof TypeError && e.message.includes('$.data'))
  const swapped=trees()
  const rows=swapped.attempt.states.find(s=>s.name==='SteerChecking').rows
  const ended=rows.find(r=>r.event.name==='ended'),accepted=rows.find(r=>r.event.name==='accepted')
  ;[ended.to,accepted.to]=[accepted.to,ended.to]
  const mutant=prepare(swapped).attempt
  assert.deepEqual(mutant.describe(),policy.attempt.describe())
  const pending=policy.attempt.create()
  pending.transition('steer','ticket')
  pending.transition('dispatch')
  pending.transition('lost')
  assert.throws(()=>mutant.resume(pending.checkpoint()))
  const run=mutant.create()
  run.transition('steer','ticket')
  run.transition('dispatch')
  run.transition('lost')
  assert.equal(run.transition('ended').snapshot.answer,'Accepted')
  assert.equal(pending.transition('ended').snapshot.answer,null)
})

test('native TurnAttempt checks 140 pairs across restarts and separate incorrect state and result',cliOnly,t=>{
  const expect=s=>({state:s.state,outcome:s.answer?'answer:'+s.answer:'none'})
  const samples=cases.map(({path})=>{
    let before=initial()
    const actions=[{do:'pump',expect:expect(before)}]
    for (const name of path) {
      actions.push({do:'restart',expect:expect(before)})
      const {input,result}=next(before,name)
      before=result.snapshot
      actions.push({do:'feed',event:{kind:'signal',name,input},expect:expect(before)})
    }
    return [...actions,{do:'restart',expect:expect(before)}]
  })
  const wrong=matrix(t,'../turn/policy/attempt',samples)
  const index=cases.findIndex(c=>c.from==='StopChecking' && c.name==='stopped')
  const state=wrong(index,s=>{s.at(-1).expect.state='Accepted'})
  assert.match(state,/state: expected Accepted, got Stopped/)
  assert.doesNotMatch(state,/outcome:/)
  const answer=wrong(index,s=>{s.at(-1).expect.outcome='answer:Accepted'})
  assert.match(answer,/outcome: expected answer:Accepted, got answer:Stopped/)
  assert.doesNotMatch(answer,/state:/)
})
