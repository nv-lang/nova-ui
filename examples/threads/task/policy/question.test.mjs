import test from 'node:test'
import assert from 'node:assert/strict'
import {cliOnly,loadSession,matrix} from '../../source/support.mjs'
import {jsOnly,policy,trees,prepare} from '../support.mjs'

const map={
  Draft:{offer:'Open'},
  Open:{take:'Recorded',expire:'Expired'},
  Recorded:{dismiss:'Dismissed',reject:'Rejected',closed:'Closed',mergeCalled:'MergeRequested',
    fastCalled:'FastRequested',fullCalled:'FullRequested',lost:'Unknown'}
}
const signals=Object.values(map).flatMap(row=>Object.keys(row))
const paths={Draft:[],Open:['offer'],Recorded:['offer','take'],Expired:['offer','expire']}
for (const [signal,end] of Object.entries(map.Recorded)) paths[end]=[...paths.Recorded,signal]
const cases=Object.entries(paths).flatMap(([from,path])=>signals.map(name=>({from,name,path:[...path,name]})))
const input=name=>name==='offer'?'mcp-7':name==='take'?'answer-9':undefined
const initial=()=>({state:'Draft',data:{requestId:'',answerId:''},answer:null})

function step(before,signal) {
  const from=before.state
  const row=Object.keys(map[from]??{}).indexOf(signal)+1
  const state=map[from]?.[signal]??from
  const data={...before.data}
  if (row && signal==='offer') data.requestId=input(signal)
  if (row && signal==='take') data.answerId=input(signal)
  return {from,row:row||null,status:row?'applied':'ignored',snapshot:{data,state,answer:map[state]?null:state}}
}

test('FinishQuestion assigns the question and the one recorded answer separately',()=>{
  const tree=trees().question
  assert.deepEqual(tree.states.map(s=>[s.name,s.kind]),Object.keys(paths).map(k=>[k,map[k]?'appeal':'end']))
  assert.deepEqual(tree.parties[0].signals.map(s=>[s.name,(s.fields??[]).map(f=>f.name)]),
    signals.map(k=>[k,input(k)?['id']:[]]))
  assert.deepEqual(tree.data.map(d=>[d.name,d.type,d.initial.expr.value]),[['requestId','str',''],['answerId','str','']])
  assert.equal(cases.length,110)
})

test('all 110 FinishQuestion pairs preserve both ids and never record two answers',jsOnly,()=>{
  const f=policy.question
  for (const {path} of cases) {
    let run=f.create(),expected=initial()
    for (const name of path) {
      run=f.resume(JSON.parse(JSON.stringify(run.checkpoint())))
      assert.deepEqual(run.snapshot(),expected)
      const result=step(expected,name)
      const value=name==='take' && expected.data.answerId?'different':input(name)
      assert.deepEqual(run.transition(name,value),result)
      expected=result.snapshot
    }
    assert.deepEqual(f.resume(run.checkpoint()).snapshot(),expected)
  }
})

test('a contract-compatible mutation cannot masquerade as a successful finish',jsOnly,()=>{
  const tree=trees().question
  const r=tree.states.find(s=>s.name==='Recorded').rows
  const lost=r.find(s=>s.event.name==='lost'),closed=r.find(s=>s.event.name==='closed')
  lost.to='Closed'
  closed.to='Unknown'
  const f=loadSession(tree)
  assert.deepEqual(f.describe(),policy.question.describe())
  const result=factory=>{
    const run=factory.create()
    run.transition('offer','mcp-7')
    run.transition('take','answer-9')
    return run.transition('lost').snapshot.answer
  }
  assert.equal(result(f),'Closed')
  assert.equal(result(policy.question),'Unknown')
  const changed=trees()
  changed.question=JSON.parse(JSON.stringify(changed.question).replaceAll('"answerId"','"answerID"'))
  assert.throws(()=>prepare(changed),e=>e instanceof TypeError && e.message.includes('$.data'))
})

test('native FinishQuestion checks every pair across restart with separate terminal controls',cliOnly,t=>{
  const expect=s=>({state:s.state,outcome:s.answer?'answer:'+s.answer:'none'})
  const samples=cases.map(({path})=>{
    let state=initial()
    const steps=[{do:'pump',expect:expect(state)}]
    for (const name of path) {
      steps.push({do:'restart',expect:expect(state)})
      state=step(state,name).snapshot
      steps.push({do:'feed',event:{kind:'signal',name,input:input(name)},expect:expect(state)})
    }
    return [...steps,{do:'restart',expect:expect(state)}]
  })
  const wrong=matrix(t,'../task/policy/question',samples)
  const i=cases.findIndex(c=>c.from==='Recorded' && c.name==='lost')
  const state=wrong(i,steps=>{steps.at(-1).expect.state='Closed'})
  assert.match(state,/state: expected Closed, got Unknown/)
  assert.doesNotMatch(state,/outcome:/)
  const answer=wrong(i,steps=>{steps.at(-1).expect.outcome='answer:Closed'})
  assert.match(answer,/outcome: expected answer:Closed, got answer:Unknown/)
  assert.doesNotMatch(answer,/state:/)
})
