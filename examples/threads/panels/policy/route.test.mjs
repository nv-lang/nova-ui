import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,matrix,product,readTree} from '../../source/support.mjs'

const base='../panels/policy/route'
const variants={
  target:['Missing','Archived','Live','Denied','Unknown'],readiness:['Ready','Loading','Blocked'],
  busy:['Idle','Active'],question:['Pending','None'],prior:['Free','Sending','Unknown'],
  content:['Empty','Text'],intent:['Edit','Enable','Submit']
}
const fields=Object.fromEntries(Object.keys(variants).map(k=>[k,k[0].toUpperCase()+k.slice(1)]))
const cases=product(variants)
function oracle({intent,target,readiness,busy,question,content,prior}) {
  const live=target==='Live'
  if (!live) return target==='Missing'||target==='Unknown'?['Stop',2]:['Hide',1]
  if (intent==='Edit') return ['Edit',3]
  if (readiness!=='Ready') return ['Stop',4]
  if (prior==='Unknown') return ['Check',5]
  if (intent==='Enable') return ['Enable',6]
  if (content==='Empty'||prior!=='Free') return ['Stop',7]
  return busy==='Active'||question==='Pending'?['Queue',8]:['Send',9]
}

test('all panel controls, including edit during history loading and one shared in-flight submit',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,1080)
  const rows=new Set()
  for(const input of cases) {
    const [name,row]=oracle(input)
    const result={$variant:'PanelAction',name}
    assert.deepEqual(decide(input),result)
    assert.deepEqual(decide.explain(input),{row,fork:'Decide',end:'End'+name,result})
    rows.add(row)
  }
  assert.equal(rows.size,9)
  for(const k of Object.keys(fields)) {
    const missing={...cases[0]}
    delete missing[k]
    for (const bad of [missing,{...missing,[k]:'Future'},{...missing,[k]:null}]) {
      assert.throws(()=>decide(bad),TypeError)
      assert.throws(()=>decide.explain(bad),TypeError)
    }
  }
  for (const [a,b] of [[0,1],[2,3],[4,5],[5,6],[6,7]]) {
    const tree=readTree(base)
    const {rows}=tree.states[0]
    for (const key of ['cond','to']) [rows[a][key],rows[b][key]]=[rows[b][key],rows[a][key]]
    const mutated=loadDecision(tree)
    assert.ok(cases.some(c=>mutated(c).name!==oracle(c)[0]),[a,b].join('/'))
  }
})

test('real PanelRoute compiler, 1080 native requests and a controlled wrong result',cliOnly,t=>{
  const wrong=matrix(t,base,cases.map(input=>decisionCase(input,fields,'PanelAction',oracle(input)[0])))
  assert.match(wrong(0,steps=>{steps[0].expect.state='EndSend'}),/expected EndSend, got EndStop/)
})
