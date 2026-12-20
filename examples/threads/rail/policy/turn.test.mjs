import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,matrix,product,readTree} from '../../source/support.mjs'

const base='../rail/policy/turn'
const variants={
  owner:['Current','Replaced','Closed'],access:['Allowed','Denied','Unknown'],
  target:['Same','Changed','Unproved'],prior:['Missing','Open','Closed','Evicted'],
  incoming:['Open','Closed','Invalid'],body:['Same','Different'],edge:['Same','Different']
}
const fields={owner:'Owner',access:'Access',target:'Target',prior:'Prior',incoming:'Incoming',
  body:'Body',edge:'Edge'}
const actions=['Drop','Purge','Block','Refresh','Check','Store','Seal','Keep']
const cases=product(variants)

function expected({owner,access,target,prior,incoming,body,edge}) {
  if (owner!=='Current') return ['Drop',1]
  if (access==='Denied') return ['Purge',2]
  if (access==='Unknown') return ['Block',3]
  if (target!=='Same') return ['Refresh',4]
  if (prior==='Evicted') return ['Drop',5]
  if (incoming==='Invalid') return ['Check',6]
  if (prior==='Missing') return ['Store',7]
  if (body==='Different') return ['Check',8]
  if (prior!==incoming) return prior==='Open'?['Seal',9]:['Keep',10]
  return edge==='Same'?['Keep',12]:['Check',11]
}

test('TurnRange has the agreed input vocabulary and destinations',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.machine,tree.revision,tree.alula_version,tree.initial,tree.ends.result],
    ['TurnRange',1,'0.34','Decide','TurnAction'])
  assert.deepEqual(tree.input.fields,Object.entries(fields).map(([name,type])=>({name,type})))
  assert.deepEqual(tree.types.variants.map(v=>[v.name,v.cases.map(c=>c.name)]),
    [...Object.entries(fields).map(([name,type])=>[type,variants[name]]),['TurnAction',actions]])
  assert.deepEqual(tree.states.slice(1).map(s=>s.name),actions.map(a=>'End'+a))
})

test('1296 input combinations and all twelve first matches',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  assert.equal(cases.length,1296)
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,1296)
  const counts={},rows=new Set()
  for (const c of cases) {
    const actual=decide(c)
    const [name,row]=expected(c)
    assert.deepEqual(actual,{$variant:'TurnAction',name})
    assert.deepEqual(decide.explain(c),{fork:'Decide',row,end:'End'+name,result:actual})
    rows.add(row)
    counts[actual.name]=(counts[actual.name]??0)+1
    if (name==='Seal') {
      assert.equal(c.prior,'Open')
      assert.equal(c.incoming,'Closed')
      assert.equal(c.body,'Same')
    }
    if (name==='Store' || name==='Seal') {
      assert.deepEqual([c.owner,c.access,c.target],['Current','Allowed','Same'])
      assert.notEqual(c.incoming,'Invalid')
      assert.notEqual(c.prior,'Evicted')
    }
  }
  assert.deepEqual(counts,{Drop:876,Purge:144,Block:144,Refresh:96,Check:22,Store:8,Seal:2,Keep:4})
  assert.equal(rows.size,12)
})

test('both public calls reject incompatible inputs',jsOnly,()=>{
  const decide=loadDecision(readTree(base)),valid=cases[0]
  const invalid=[{...valid,extra:true}]
  for (const [k,type] of Object.entries(fields)) {
    const missing={...valid}
    delete missing[k]
    invalid.push(missing)
    for (const v of [null,undefined,'Future',k==='owner'?'Allowed':'Current',{$variant:type,name:valid[k]}])
      invalid.push({...valid,[k]:v})
  }
  for (const c of invalid) for (const run of [decide,decide.explain]) assert.throws(()=>run(c),TypeError)
})

test('the table detects a stale reopen, lost conflict, invalid new range and overwritten body',jsOnly,()=>{
  for (const [index,to,n] of [[9,'Store',2],[10,'Keep',2],[5,'Store',12],[7,'Seal',8]]) {
    const tree=readTree(base)
    tree.states[0].rows[index].to='End'+to
    const decide=loadDecision(tree)
    assert.equal(cases.filter(c=>decide(c).name!==expected(c)[0]).length,n)
  }
})

test('native TurnRange with isolated outcome and state failures',cliOnly,t=>{
  const wrong=matrix(t,base,cases.map(c=>decisionCase(c,fields,'TurnAction',expected(c)[0])))
  const index=cases.findIndex(c=>expected(c)[0]==='Seal')
  const state=wrong(index,steps=>{steps[0].expect.state='EndKeep'})
  assert.match(state,/state: expected EndKeep, got EndSeal/)
  assert.doesNotMatch(state,/outcome:/)
  const answer=wrong(index,steps=>{steps[0].expect.outcome='answer:{"$variant":"TurnAction","name":"Store"}'})
  assert.match(answer,/outcome: expected .+"name":"Store".+, got .+"name":"Seal"/)
  assert.doesNotMatch(answer,/state:/)
})
