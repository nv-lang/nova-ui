import {test} from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,cliOnly,loadDecision,loadSession,product,matrix,decisionCase,readTree} from '../../source/support.mjs'

const folder='../history/policy/'
const types={scope:'Scope',kind:'Kind',dataStatus:'Validity',base:'Baseline',cursor:'Cursor'}
const inputs=product({scope:['Current','Stale','Denied'],kind:['Preview','Delta','Unchanged','Full','Earlier'],
  dataStatus:['Invalid','Valid'],base:['Same','Different','Missing'],cursor:['Advance','Last','Repeated']})

function expected(f) {
  if (f.scope!=='Current') return f.scope==='Stale'?['Drop',2]:['Forget',1]
  if (f.dataStatus==='Invalid') return ['Reject',3]
  if (f.kind==='Full') return ['Replay',5]
  if (f.kind==='Preview') return ['Stage',4]
  if (f.base!=='Same') return ['Refresh',6]
  if (f.kind==='Earlier') return f.cursor==='Advance'?['Merge',9]:['Finish',10]
  return f.kind==='Unchanged'?['Keep',8]:['Append',7]
}
test('all 270 response kinds retain precedence and distinguish a repeated cursor',jsOnly,()=>{
  const choose=loadDecision(readTree(folder+'response'))
  assert.equal(new Set(inputs.map(f=>JSON.stringify(f))).size,270)
  const rows=new Set()
  for (const input of inputs) {
    const [name,row]=expected(input)
    const result={$variant:'HistoryAction',name}
    assert.deepEqual(choose(input),result)
    assert.deepEqual(choose.explain(input),{result,row,fork:'Decide',end:'End'+name})
    rows.add(row)
  }
  assert.equal(rows.size,10)
  for (const key of Object.keys(types)) {
    const f={...inputs[0]}
    delete f[key]
    for (const bad of [f,{...f,[key]:null},{...f,[key]:'typo'}]) {
      assert.throws(()=>choose(bad),TypeError)
      assert.throws(()=>choose.explain(bad),TypeError)
    }
  }
})
test('native history response corpus and bad outcome',cliOnly,t=>{
  const wrong=matrix(t,folder+'response',inputs.map(f=>decisionCase(f,types,'HistoryAction',expected(f)[0])))
  assert.match(wrong(0,steps=>{steps[0].expect.state='EndStage'}),/expected EndStage, got EndReject/)
})

const opens=['begin','warm','preview','bypass','request','unavailable','reload','publish','offline','resume','cancel','revoke']
const paths=[
  [],['begin'],['begin','warm'],['begin','preview'],['begin','bypass','request'],
  ['begin','offline'],['begin','bypass','request','publish'],['cancel'],['revoke']
]
function predict(path) {
  const targets=['Cancelled','Revoked']
  let state='Idle',opening=''
  return path.map((signal,index)=>{
    const from=state,value=signal==='begin'?'open-'+index:undefined
    const allowed={
      Idle:['begin'],Previewing:['warm','preview','bypass','offline'],
      Warming:['preview','bypass','offline'],Ready:['request','offline'],
      Reading:['unavailable','reload','publish','offline'],Interrupted:['resume']
    }[state]
    const pos=allowed?[...allowed,'cancel','revoke'].indexOf(signal):-1
    if (pos>=0) {
      state={begin:'Previewing',warm:'Warming',offline:'Interrupted',request:'Reading',
        publish:'Current',cancel:targets[0],revoke:targets[1]}[signal]??'Ready'
      if (signal==='begin') opening=value
    }
    const result=['Current',...targets].includes(state)?state:null
    const snapshot={state,data:{opening},answer:result}
    return {from,signal,value,row:pos===-1?null:pos+1,snapshot}
  })
}
const cases=paths.flatMap(p=>opens.map(s=>predict([...p,s])))
cases.push(predict(['begin','warm','preview','request','offline','publish','resume','request','publish']),
  predict(['begin','bypass','request','unavailable','request','reload','request','publish','cancel','revoke']))

test('history openings handle warm, disconnection, denial and retry through checkpoints',jsOnly,()=>{
  const factory=loadSession(readTree(folder+'opening'))
  assert.equal(cases.length,110)
  for (const sequence of cases) {
    let instance=factory.create()
    for (const {signal,value,from,row,snapshot} of sequence) {
      instance=factory.resume(JSON.parse(JSON.stringify(instance.checkpoint())))
      assert.deepEqual(instance.transition(signal,value),{from,row,snapshot,status:row?'applied':'ignored'})
    }
  }
})
test('restart before each signal in all 110 native opening scenarios',cliOnly,t=>{
  const wrong=matrix(t,folder+'opening',cases.map(sequence=>[{do:'feed',event:{kind:'start'}},
    ...sequence.flatMap(({signal:name,value:input,snapshot:{state,data,answer}})=>[
      {do:'restart'},{do:'feed',event:{kind:'signal',name,input},expect:{state,data,
        ...(answer?{outcome:'answer:'+answer}:{})}}
    ])]))
  assert.match(wrong(109,steps=>{steps.at(-1).expect.state='Reading'}),/expected Reading, got Current/)
})
