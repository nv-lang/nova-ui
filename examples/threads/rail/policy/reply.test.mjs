import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,matrix,product,readTree} from '../../source/support.mjs'

const base='../rail/policy/reply'
const variants={
  owner:['Current','Replaced','Closed'], access:['Allowed','Denied','Unknown'],
  target:['Same','Changed','Unproved'], evidence:['Exact','Ambiguous','Invalid'],
  order:['First','Newer','Equal','Older','Unknown'], content:['Identical','Different']
}
const fields={owner:'Owner',access:'Access',target:'Target',evidence:'Evidence',order:'Order',content:'Content'}
const actions=['Drop','Purge','Block','Refresh','Check','Keep','Advance','Publish']
const cases=product(variants)
const clear={owner:'Current',access:'Allowed',target:'Same',evidence:'Exact',order:'Newer',content:'Different'}

// Zero-based index selects identical or different content.
const ordered={
  First:[['Publish',11],['Publish',11]], Newer:[['Advance',10],['Publish',11]],
  Equal:[['Keep',9],['Check',8]], Older:[['Drop',7],['Drop',7]], Unknown:[['Check',6],['Check',6]]
}
function expected({owner,access,target,evidence,order,content}) {
  if (owner!=='Current') return ['Drop',1]
  if (access==='Denied') return ['Purge',2]
  if (access==='Unknown') return ['Block',3]
  if (target!=='Same') return ['Refresh',4]
  if (evidence!=='Exact') return ['Check',5]
  return ordered[order][Number(content==='Different')]
}

test('RailReply has a single fork and a closed publication vocabulary',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.kind,tree.machine,tree.revision,tree.alula_version,tree.initial],
    ['machine','RailReply',1,'0.34','Decide'])
  assert.deepEqual(tree.input.fields,Object.entries(fields).map(([name,type])=>({name,type})))
  assert.deepEqual(tree.types.variants.map(v=>[v.name,v.cases.map(c=>c.name)]),
    [...Object.entries(fields).map(([name,type])=>[type,variants[name]]),['RailAction',actions]])
  assert.deepEqual(tree.states.map(s=>[s.name,s.kind]),[['Decide','fork'],...actions.map(a=>['End'+a,'end'])])
  assert.deepEqual(tree.states[0].rows.map(r=>[r.n,r.to]),
    ['Drop','Purge','Block','Refresh','Check','Check','Drop','Check','Keep','Advance','Publish']
      .map((name,i)=>[i+1,'End'+name]))
  assert.equal(tree.ends.result,'RailAction')
})

test('all 810 inputs choose the first matching row, result and end',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  assert.equal(cases.length,810)
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,810)
  const rows=new Set(), counts={}
  for (const input of cases) {
    const [name,row]=expected(input)
    const result={$variant:'RailAction',name}
    const actual=decide(input)
    const report=decide.explain(input)
    assert.deepEqual(actual,result,JSON.stringify(input))
    assert.deepEqual(report,{fork:'Decide',row,end:'End'+name,result},JSON.stringify(input))
    counts[actual.name]=(counts[actual.name]??0)+1
    rows.add(report.row)
  }
  assert.deepEqual(counts,{Drop:542,Purge:90,Block:90,Refresh:60,Check:23,Keep:1,Advance:1,Publish:3})
  assert.equal(rows.size,11)
  assert.deepEqual(cases.filter(c=>decide(c).name==='Publish'),[
    {...clear,order:'First',content:'Identical'},{...clear,order:'First'},clear])
  assert.deepEqual(cases.filter(c=>decide(c).name==='Advance'),[{...clear,content:'Identical'}])
})

test('strict input on both JS entry points',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  const invalid=[{...clear,extra:'x'}]
  for (const k of Object.keys(fields)) {
    const missing={...clear}
    delete missing[k]
    invalid.push(missing)
    const foreign=k==='owner'?'Same':'Current'
    for (const bad of [null,undefined,'Future',foreign,{$variant:fields[k],name:clear[k]}]) {
      invalid.push({...clear,[k]:bad})
    }
  }
  assert.equal(invalid.length,37)
  for (const input of invalid) for (const run of [decide,decide.explain])
    assert.throws(()=>run(input),TypeError)
})

test('five loadable mutations change exactly the predicted replies',jsOnly,()=>{
  const mutations=[
    ['purge on behalf of a replaced owner',180,rows=>{[rows[0],rows[1]]=[rows[1],rows[0]]}],
    ['publish late replies',2,rows=>{rows[6].cond.right.name='Unknown'}],
    ['equal serial conflict treated as a duplicate',1,rows=>{rows[7].cond.left.right.name='Older'}],
    ['advance lost for unchanged content',1,rows=>{rows[9].cond.left.right.name='Equal'}],
    ['ambiguous evidence accepted',7,rows=>{rows[4].cond.op='==';rows[4].cond.right.name='Invalid'}]
  ]
  for (const [label,n,mutate] of mutations) {
    const tree=readTree(base)
    const rows=tree.states[0].rows
    mutate(rows)
    rows.forEach((r,i)=>{r.n=i+1})
    const decide=loadDecision(tree)
    assert.equal(cases.filter(c=>decide(c).name!==expected(c)[0]).length,n,label)
  }
})

test('native RailReply compiler and 810 decisions with two isolated negative controls',cliOnly,t=>{
  const wrong=matrix(t,base,cases.map(input=>decisionCase(input,fields,'RailAction',expected(input)[0])))
  const i=cases.findIndex(c=>expected(c)[0]==='Advance')
  const state=wrong(i,steps=>{steps[0].expect.state='EndPublish'})
  assert.match(state,/state: expected EndPublish, got EndAdvance/)
  assert.doesNotMatch(state,/outcome:/)
  const result=wrong(i,steps=>{steps[0].expect.outcome='answer:{"$variant":"RailAction","name":"Keep"}'})
  assert.match(result,/outcome: expected .+"name":"Keep".+, got .+"name":"Advance"/)
  assert.doesNotMatch(result,/state:/)
})
