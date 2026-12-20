import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,matrix,product,readTree} from '../../source/support.mjs'

const base='../workspace/policy/read'
const variants={
  stage:['Start','Reply','Reuse'],address:['Current','Replaced','Closed'],
  access:['Allowed','Denied','Unknown'],version:['Same','Changed'],
  outcome:['Missing','Complete','Empty','Truncated','Error','Invalid']
}
const fields=Object.fromEntries(Object.keys(variants).map(k=>[k,k[0].toUpperCase()+k.slice(1)]))
const actions=['Drop','Purge','Block','Refresh','Fetch','Show','Blank','Partial','Failure']
const cases=product(variants)
// Written from the rule list, not from the machine: the result and the first row that selects it.
function oracle({stage,address,access,version,outcome}) {
  if (address!=='Current') return ['Drop',1]
  if (access==='Denied') return ['Purge',2]
  if (access==='Unknown') return ['Block',3]
  if (version==='Changed') return ['Refresh',4]
  if (stage==='Start') return ['Fetch',5]
  if (stage==='Reuse'&&outcome==='Missing') return ['Fetch',6]
  if (outcome==='Complete') return ['Show',7]
  if (outcome==='Empty') return ['Blank',8]
  if (outcome==='Truncated') return ['Partial',9]
  return ['Failure',10]
}
const expectOf=([name])=>({$variant:'ReadAction',name})

test('tree and dictionary of WorkspaceRead',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.kind,tree.machine,tree.revision,tree.alula_version],
    ['machine','WorkspaceRead',1,'0.34'])
  const enums=Object.fromEntries(tree.types.variants.map(v=>[v.name,v.cases.map(c=>c.name)]))
  assert.deepEqual(enums,{...Object.fromEntries(Object.entries(fields).map(([k,t])=>[t,variants[k]])),ReadAction:actions})
  assert.deepEqual(tree.input.fields,Object.entries(fields).map(([name,type])=>({name,type})))
  assert.deepEqual([tree.initial,tree.states[0].name,tree.states[0].kind],['Decide','Decide','fork'])
  assert.deepEqual(tree.states[0].rows.map(r=>r.n),[1,2,3,4,5,6,7,8,9,10])
  assert.deepEqual(tree.states[0].rows.map(r=>r.to),
    ['EndDrop','EndPurge','EndBlock','EndRefresh','EndFetch','EndFetch','EndShow','EndBlank','EndPartial','EndFailure'])
  assert.deepEqual(tree.states.filter(s=>s.kind==='end').map(s=>s.name),actions.map(a=>'End'+a))
  assert.deepEqual(tree.ends,{result:'ReadAction',rows:actions.map(a=>({
    state:'End'+a,n:1,when:{op:'lit',value:true},
    answer:{kind:'answer',value:{op:'variant',type:'ReadAction',name:a}}}))})
})

test('324 inputs without repeats, every row through an independent oracle',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,324)
  assert.equal(new Set(actions.map(a=>'End'+a)).size,9)
  const rows=new Set()
  for(const input of cases) {
    const [name,row]=oracle(input)
    const result=expectOf([name])
    assert.deepEqual(decide(input),result,JSON.stringify(input))
    assert.deepEqual(decide.explain(input),{row,fork:'Decide',end:'End'+name,result},JSON.stringify(input))
    rows.add(row)
  }
  assert.equal(rows.size,10)
  // Counted from the rule list, one share per result.
  const share={Drop:2*3*3*2*6,Purge:3*2*6,Block:3*2*6,Refresh:3*6,Fetch:6+1,
    Show:2,Blank:2,Partial:2,Failure:2*2+1}
  const seen=Object.fromEntries(actions.map(a=>[a,0]))
  for(const input of cases) seen[decide(input).name]++
  assert.deepEqual(seen,share)
  assert.equal(Object.values(share).reduce((sum,n)=>sum+n,0),324)
  // Unknown rights never show, read or reuse a stored answer.
  for(const stage of ['Reply','Reuse']) for(const outcome of variants.outcome) {
    for(const version of variants.version) {
      const result=decide({stage,address:'Current',access:'Unknown',version,outcome}).name
      assert.equal(result,'Block',JSON.stringify({stage,version,outcome}))
    }
  }
  // The first matching row wins when several could match.
  for(const input of [
    {stage:'Start',address:'Current',access:'Allowed',version:'Same',outcome:'Missing'},
    {stage:'Start',address:'Current',access:'Allowed',version:'Same',outcome:'Complete'},
    {stage:'Reply',address:'Current',access:'Allowed',version:'Changed',outcome:'Complete'},
    {stage:'Reuse',address:'Replaced',access:'Denied',version:'Changed',outcome:'Missing'},
    {stage:'Reply',address:'Closed',access:'Unknown',version:'Same',outcome:'Empty'}]) {
    assert.deepEqual(decide.explain(input).row,oracle(input)[1],JSON.stringify(input))
  }
  assert.deepEqual(decide({stage:'Reply',address:'Current',access:'Allowed',version:'Same',outcome:'Error'}),
    {$variant:'ReadAction',name:'Failure'})
})

test('strict input: missing, unknown, null, mistyped and extra values fail on every field',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  for(const k of Object.keys(fields)) {
    const missing={...cases[0]}
    delete missing[k]
    for (const bad of [missing,{...missing,[k]:'Future'},{...missing,[k]:null},{...missing,[k]:undefined}]) {
      assert.throws(()=>decide(bad),TypeError,k)
      assert.throws(()=>decide.explain(bad),TypeError,k)
    }
  }
  // A valid name of another type is not a value of this field.
  const strangers={stage:'Complete',address:'Denied',access:'Start',version:'Empty',outcome:'Changed'}
  for(const [k,value] of Object.entries(strangers)) {
    for (const bad of [{...cases[0],[k]:value},{...cases[0],[k]:{$variant:fields[k],name:cases[0][k]}}]) {
      assert.throws(()=>decide(bad),TypeError,k)
      assert.throws(()=>decide.explain(bad),TypeError,k)
    }
  }
  const extra={...cases[0],extra:'Same'}
  assert.throws(()=>decide(extra),TypeError)
  assert.throws(()=>decide.explain(extra),TypeError)
})

test('mutants load and change the observed decision',jsOnly,()=>{
  const mutations={
    // Staleness and revocation swapped.
    'drop/purge order'({rows}){for(const key of ['cond','to']) [rows[0][key],rows[1][key]]=[rows[1][key],rows[0][key]]},
    // The opening read outranks a changed version.
    'optional version'({rows}){for(const key of ['cond','to']) [rows[3][key],rows[4][key]]=[rows[4][key],rows[3][key]]},
    // Truncated answers fail and errors look partial.
    'lost truncated'({rows}){rows[8].cond.right.name='Error'},
    // A changed version outranks unknown rights.
    'changed before unknown'({rows}){for(const key of ['cond','to']) [rows[2][key],rows[3][key]]=[rows[3][key],rows[2][key]]},
    // Missing on Reuse no longer reads.
    'reuse without fetch'({rows}){rows[5].to='EndFailure'}
  }
  const counts={}
  for(const [name,change] of Object.entries(mutations)) {
    const tree=readTree(base)
    const state=tree.states[0]
    change(state)
    state.rows.forEach((row,i)=>{row.n=i+1})
    const mutated=loadDecision(tree)
    const different=cases.filter(c=>mutated(c).name!==oracle(c)[0]).length
    counts[name]=different
    assert.ok(different>0,name+' is not loaded as a visible change')
  }
  // Every count is the number of inputs the rule list sends to another result.
  assert.deepEqual(counts,{
    'drop/purge order':2*3*2*6,'optional version':6,'lost truncated':2+2,
    'changed before unknown':3*6,'reuse without fetch':1})
})

test('real WorkspaceRead compiler, 324 native files in one call and a controlled wrong result',cliOnly,t=>{
  const wrong=matrix(t,base,cases.map(input=>decisionCase(input,fields,'ReadAction',oracle(input)[0])))
  const shown=cases.findIndex(c=>oracle(c)[0]==='Show')
  assert.match(wrong(0,steps=>{steps[0].expect.state='EndPurge'}),/state: expected EndPurge, got EndFetch/)
  const bad=wrong(shown,steps=>{steps[0].expect.outcome='answer:{"$variant":"ReadAction","name":"Blank"}'})
  assert.match(bad,/outcome: expected .+"name":"Blank".+, got .+"name":"Show"/)
})
