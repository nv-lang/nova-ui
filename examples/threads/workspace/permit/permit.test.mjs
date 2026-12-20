import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,matrix,product,readTree} from '../../source/support.mjs'

const base='../workspace/permit/permit'
const variants={
  operation:['Create','Bind','Repair','Inspect','Select'],owner:['Current','Replaced','Closed'],
  access:['Allowed','Denied','Unknown'],target:['Same','Changed','Unproved'],
  request:['Free','Pending','Unknown'],
  assignment:['Initial','Missing','Conditional','Matching','Other','Unclear']
}
const fields=Object.fromEntries(Object.keys(variants).map(k=>[k,k[0].toUpperCase()+k.slice(1)]))
const actions=['Drop','Block','Refresh','Wait','Read','Check','Conflict','Post','Put','Use']
const cases=product(variants)
// Written from the rule list, not from the machine: the result and the first row that selects it.
function oracle({operation,owner,access,target,request,assignment}) {
  if (owner!=='Current') return ['Drop',1]
  if (access!=='Allowed') return ['Block',2]
  if (target!=='Same') return ['Refresh',3]
  if (request==='Pending') return ['Wait',4]
  if (operation==='Inspect') return ['Read',5]
  if (request==='Unknown') return ['Check',6]
  if (assignment==='Other') return ['Conflict',7]
  if (operation==='Create'&&assignment==='Initial') return ['Post',8]
  if (operation==='Bind'&&assignment==='Missing') return ['Put',9]
  if (operation==='Bind'&&assignment==='Conditional') return ['Put',10]
  if (operation==='Repair'&&assignment==='Conditional') return ['Put',11]
  if (operation==='Select'&&assignment==='Matching') return ['Use',12]
  return ['Check',13]
}
const expectOf=([name])=>({$variant:'ProjectAction',name})
const writes=['Post','Put','Use']

test('tree and dictionary of ProjectPermit',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.kind,tree.machine,tree.revision,tree.alula_version],
    ['machine','ProjectPermit',1,'0.34'])
  const enums=Object.fromEntries(tree.types.variants.map(v=>[v.name,v.cases.map(c=>c.name)]))
  assert.deepEqual(enums,{...Object.fromEntries(Object.entries(fields).map(([k,t])=>[t,variants[k]])),ProjectAction:actions})
  assert.deepEqual(tree.input.fields,Object.entries(fields).map(([name,type])=>({name,type})))
  assert.deepEqual([tree.initial,tree.states[0].name,tree.states[0].kind],['Decide','Decide','fork'])
  assert.deepEqual(tree.states[0].rows.map(r=>r.n),[1,2,3,4,5,6,7,8,9,10,11,12,13])
  assert.deepEqual(tree.states[0].rows.map(r=>r.to),
    ['EndDrop','EndBlock','EndRefresh','EndWait','EndRead','EndCheck','EndConflict',
      'EndPost','EndPut','EndPut','EndPut','EndUse','EndCheck'])
  assert.deepEqual(tree.states.filter(s=>s.kind==='end').map(s=>s.name),actions.map(a=>'End'+a))
  assert.deepEqual(tree.ends,{result:'ProjectAction',rows:actions.map(a=>({
    state:'End'+a,n:1,when:{op:'lit',value:true},
    answer:{kind:'answer',value:{op:'variant',type:'ProjectAction',name:a}}}))})
})

test('2430 inputs without repeats, every row through an independent oracle',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,2430)
  assert.equal(new Set(actions.map(a=>'End'+a)).size,10)
  const rows=new Set()
  for(const input of cases) {
    const [name,row]=oracle(input)
    assert.deepEqual(decide(input),expectOf([name]),JSON.stringify(input))
    assert.deepEqual(decide.explain(input),{row,fork:'Decide',end:'End'+name,result:expectOf([name])},JSON.stringify(input))
    rows.add(row)
  }
  assert.equal(rows.size,13)
  // Counted from the rule list, one share per result.
  const share={Drop:2*5*3*3*3*6,Block:5*2*3*3*6,Refresh:5*2*3*6,Wait:5*6,
    Read:12,Check:4*6+15,Conflict:4,Post:1,Put:3,Use:1}
  const seen=Object.fromEntries(actions.map(a=>[a,0]))
  for(const input of cases) seen[decide(input).name]++
  assert.deepEqual(seen,share)
  assert.equal(Object.values(share).reduce((sum,n)=>sum+n,0),2430)
})

test('no write or use without rights, a current address and a proved send',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  const name=input=>decide(input).name
  // Missing rights never write, use or read.
  for(const operation of variants.operation) for(const owner of variants.owner) for(const target of variants.target)
    for(const request of variants.request) for(const assignment of variants.assignment) {
      for(const access of ['Denied','Unknown']) {
        const input={operation,owner,access,target,request,assignment}
        assert.ok(!writes.includes(name(input))&&name(input)!=='Read',JSON.stringify(input))
      }
    }
  // A replaced or closed owner never writes, uses or reads, even with rights and the same address.
  for(const operation of variants.operation) for(const owner of ['Replaced','Closed'])
    for(const target of variants.target) for(const request of variants.request)
    for(const assignment of variants.assignment) {
      const input={operation,owner,access:'Allowed',target,request,assignment}
      assert.ok(!writes.includes(name(input))&&name(input)!=='Read',JSON.stringify(input))
    }
  // An unproved or replaced address never writes, uses or reads.
  for(const operation of variants.operation) for(const target of ['Changed','Unproved'])
    for(const request of variants.request) for(const assignment of variants.assignment) {
      const input={operation,owner:'Current',access:'Allowed',target,request,assignment}
      assert.ok(!writes.includes(name(input))&&name(input)!=='Read',JSON.stringify(input))
    }
  // A pending or unknown send never writes or uses, and is never retried.
  for(const operation of variants.operation) for(const request of ['Pending','Unknown'])
    for(const assignment of variants.assignment) {
      const input={operation,owner:'Current',access:'Allowed',target:'Same',request,assignment}
      assert.ok(!writes.includes(name(input)),JSON.stringify(input))
      assert.equal(name(input),operation==='Inspect'&&request==='Unknown'?'Read':
        request==='Pending'?'Wait':'Check',JSON.stringify(input))
    }
  // Across every input, missing rights, a foreign owner or a stale address exclude all four.
  assert.equal(cases.filter(c=>c.access!=='Allowed'||c.owner!=='Current'||c.target!=='Same').length,2430-90)
  for(const input of cases) {
    if (input.access!=='Allowed'||input.owner!=='Current'||input.target!=='Same') {
      assert.ok(!writes.includes(name(input))&&name(input)!=='Read',JSON.stringify(input))
    }
  }
  // Inspect reads only with the current owner, rights and address, once the send is
  // free or its outcome is unknown; nothing else reads.
  for(const input of cases) {
    assert.equal(name(input)==='Read',input.operation==='Inspect'&&input.owner==='Current'&&
      input.access==='Allowed'&&input.target==='Same'&&input.request!=='Pending',JSON.stringify(input))
  }
  // Repair needs the conditional check; a missing first binding is not enough.
  const repair=Object.fromEntries(variants.assignment.map(assignment=>[assignment,
    name({operation:'Repair',owner:'Current',access:'Allowed',target:'Same',request:'Free',assignment})]))
  assert.deepEqual(repair,{Initial:'Check',Missing:'Check',Conditional:'Put',
    Matching:'Check',Other:'Conflict',Unclear:'Check'})
  // Every permit goes only to its own operation and assignment.
  const clear={owner:'Current',access:'Allowed',target:'Same',request:'Free'}
  assert.deepEqual(cases.filter(c=>writes.includes(name(c))).map(c=>c.operation+' '+c.assignment),
  ['Create Initial','Bind Missing','Bind Conditional','Repair Conditional','Select Matching'])
  assert.deepEqual([['Create','Initial'],['Bind','Missing'],['Bind','Conditional'],['Repair','Conditional'],
    ['Select','Matching']].map(([operation,assignment])=>
    name({...clear,operation,assignment})),['Post','Put','Put','Put','Use'])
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
  const strangers={operation:'Allowed',owner:'Same',access:'Pending',target:'Repair',
    request:'Initial',assignment:'Current'}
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
    // The freshness gate outranks missing rights.
    'freshness before access'({rows}){for(const key of ['cond','to']) [rows[1][key],rows[2][key]]=[rows[2][key],rows[1][key]]},
    // Inspect with an unknown send checks instead of reading.
    'unknown before inspect'({rows}){for(const key of ['cond','to']) [rows[4][key],rows[5][key]]=[rows[5][key],rows[4][key]]},
    // An unclear assignment conflicts and a foreign assignment only checks.
    'conflict on unclear'({rows}){rows[6].cond.right.name='Unclear'},
    // Repair is permitted on a missing first binding.
    'repair on missing'({rows}){rows[10].cond.right.right.name='Missing'},
    // The first binding selects instead of writing.
    'bind without put'({rows}){rows[8].to='EndUse'},
    // Select is permitted on an unclear assignment.
    'select on unclear'({rows}){rows[11].cond.right.right.name='Unclear'}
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
    'freshness before access':5*2*2*3*6,'unknown before inspect':6,'conflict on unclear':4+4,
    'repair on missing':1+1,'bind without put':1,'select on unclear':1+1})
})

test('real ProjectPermit compiler, 2430 native files in one call and a controlled wrong result',cliOnly,t=>{
  const wrong=matrix(t,base,cases.map(input=>decisionCase(input,fields,'ProjectAction',oracle(input)[0])))
  const first=name=>cases.findIndex(c=>oracle(c)[0]===name)
  assert.match(wrong(first('Block'),steps=>{steps[0].expect.state='EndRefresh'}),
    /state: expected EndRefresh, got EndBlock/)
  assert.match(wrong(first('Put'),steps=>{steps[0].expect.outcome='answer:{"$variant":"ProjectAction","name":"Use"}'}),
    /outcome: expected .+"name":"Use".+, got .+"name":"Put"/)
})
