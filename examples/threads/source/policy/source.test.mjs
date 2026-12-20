import test from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,cliOnly,product,loadDecision,loadSession,readTree,decisionCase,matrix} from '../support.mjs'

const fields={
  permit:['Allowed','Denied','Unavailable','Stale'],intent:['Choose','Resume'],
  prior:['Idle','Preparing','Unknown'],readiness:['Ready','Busy','Interrupt'],transfer:['Required','Skip']
}
const facts=product(fields)
const types={permit:'Permit',intent:'Intent',prior:'Prior',readiness:'Readiness',transfer:'Transfer'}
function reference({permit,intent,prior,readiness,transfer}) {
  if (permit!=='Allowed') return permit==='Unavailable'?['Wait',2]:['Stop',1]
  if (intent==='Choose') {
    if (prior!=='Idle') return ['Remember',3]
    if (readiness==='Busy') return ['Defer',5]
  } else {
    if (prior!=='Idle') return ['Hold',4]
    if (readiness!=='Ready') return ['Hold',6]
  }
  return transfer==='Required'?['Select',7]:['Apply',8]
}

test('independent policy for a click and a deferred selection',jsOnly,()=>{
  const route=loadDecision(readTree('policy/route'))
  assert.equal(facts.length,144)
  const rows=Array(8).fill(0)
  for (const input of facts) {
    const [name,row]=reference(input)
    const result={$variant:'SourceAction',name}
    assert.deepEqual(route(input),result)
    assert.deepEqual(route.explain(input),{fork:'Decide',row,end:'End'+name,result})
    rows[row-1]++
  }
  assert.deepEqual(rows,[72,36,12,12,2,4,3,3])
  for(const k of Object.keys(fields)) {
    const missing={...facts[0]}
    delete missing[k]
    for (const v of [missing,{...missing,[k]:false},{...missing,[k]:0},{...missing,[k]:'Unexpected'}])
      assert.throws(()=>route(v),TypeError)
  }
  const mutant=readTree('policy/route')
  const rowsOf=mutant.states[0].rows
  for(const k of ['cond','to']) [rowsOf[1][k],rowsOf[2][k]]=[rowsOf[2][k],rowsOf[1][k]]
  const wrong=loadDecision(mutant)
  assert.equal(facts.filter(v=>wrong(v).name!==route(v).name).length,12)
})

const id='открытие/9'
const signals=['begin','reserve','issue','direct','abandon','doubt','switched','received','sourceDenied','messageDenied','absent']
const model={
  Chosen:{begin:'Preparing',abandon:'NotSent'},
  Preparing:{reserve:'Reserved',abandon:'NotSent'},
  Reserved:{issue:'Sent',direct:'Switching',abandon:'NotSent'},
  Sent:{switched:'AwaitMessage',received:'AwaitSource',sourceDenied:'NoSource',
        messageDenied:'NoMessage',doubt:'Checking',absent:'Rejected'},
  Checking:{switched:'AwaitMessage',received:'AwaitSource',sourceDenied:'NoSource',
            messageDenied:'NoMessage',absent:'Rejected'},
  AwaitMessage:{received:'Complete',messageDenied:'SelectedOnly'},
  AwaitSource:{switched:'Complete',sourceDenied:'DeliveredOnly'},
  NoSource:{received:'DeliveredOnly',messageDenied:'Rejected'},
  NoMessage:{switched:'SelectedOnly',sourceDenied:'Rejected'},
  Switching:{switched:'Selected',sourceDenied:'Rejected',doubt:'CheckingSource',absent:'Rejected'},
  CheckingSource:{switched:'Selected',sourceDenied:'Rejected',absent:'Rejected'},
  NotSent:{},Rejected:{},Complete:{},SelectedOnly:{},DeliveredOnly:{},Selected:{}
}

const paths=new Map([['Chosen',[]]])
for (const [state,path] of paths)
  for (const [signal,goal] of Object.entries(model[state]))
    if (!paths.has(goal)) paths.set(goal,[...path,signal])
const scenarios=[...paths.values()].flatMap(path=>signals.map(last=>{
  let state='Chosen'
  let attempt=''
  return [...path,last].map(signal=>{
    const from=state
    const next=model[state][signal]
    const value=signal==='begin'?id:undefined
    if (next && value) attempt=value
    const row=next ? Object.keys(model[state]).indexOf(signal)+1 : null
    state=next||state
    const answer=Object.keys(model[state]).length ? null : state
    return {from,row,signal,value,snapshot:{state,data:{attempt},answer}}
  })
}))

test('one attempt, 17 states and 11 signals including resume at every step',jsOnly,()=>{
  assert.equal(paths.size,17)
  assert.equal(scenarios.length,187)
  const machine=loadSession(readTree('policy/attempt'))
  for(const events of scenarios) {
    let run=machine.create()
    for(const {from,row,signal,value,snapshot} of events) {
      run=machine.resume(JSON.parse(JSON.stringify(run.checkpoint())))
      assert.deepEqual(run.transition(signal,value),{status:row?'applied':'ignored',from,row,snapshot})
    }
  }
})

test('a partial proof or a repeated proof cannot stand in for a second result',jsOnly,()=>{
  const machine=loadSession(readTree('policy/attempt'))
  for(const source of ['switched','sourceDenied']) for(const message of ['received','messageDenied']) {
    const expected=source==='switched' ? message==='received'?'Complete':'SelectedOnly'
      : message==='received'?'DeliveredOnly':'Rejected'
    const pending=machine.create()
    pending.feed('begin',id)
    pending.feed('reserve')
    pending.feed('issue')
    for(const [first,second] of [[source,message],[message,source]]) {
      const run=machine.resume(pending.checkpoint())
      run.feed('doubt')
      assert.equal(run.transition(first).snapshot.answer,null)
      for (const again of [first,'issue','direct','abandon','absent'])
        assert.equal(run.transition(again).status,'ignored')
      const resumed=machine.resume(run.checkpoint())
      assert.equal(resumed.transition(second).snapshot.answer,expected)
      assert.equal(run.snapshot().answer,null)
    }
    assert.equal(pending.snapshot().state,'Sent')
  }
})

test('the CLI checks 144 routing outcomes and an inverted final answer',cliOnly,t=>{
  const wrong=matrix(t,'policy/route',facts.map(input=>decisionCase(input,types,'SourceAction',reference(input)[0])))
  assert.match(wrong(0,steps=>{steps[0].expect.state='EndApply'}),/expected EndApply, got EndSelect/)
})

test('the CLI checks 187 state and event pairs, with a restart before each signal',cliOnly,t=>{
  const cases=scenarios.map(steps=>[{do:'feed',event:{kind:'start'}},...steps.flatMap(({signal:name,value:input,snapshot})=>{
    const {state,data,answer}=snapshot
    return [{do:'restart'},{do:'feed',event:{kind:'signal',name,input},
      expect:{state,data,...(answer===null?{}:{outcome:'answer:'+answer})}}]
  })])
  const wrong=matrix(t,'policy/attempt',cases)
  const index=cases.findIndex(c=>c.at(-1).expect.state==='AwaitMessage')
  assert.ok(index>=0)
  assert.match(wrong(index,steps=>{steps.at(-1).expect.state='Complete'}),/expected Complete, got AwaitMessage/)
})
