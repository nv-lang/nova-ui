import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,matrix,product,readTree} from '../../source/support.mjs'

const base='../workspace/route/route'
const variants={
  owner:['Current','Replaced','Closed'],access:['Allowed','Denied','Unknown'],
  target:['Same','Changed','Unproved'],selection:['Valid','Missing','Stale'],
  channel:['Draft','Session','Remote'],request:['Free','Pending','Unknown']
}
const fields=Object.fromEntries(Object.keys(variants).map(k=>[k,k[0].toUpperCase()+k.slice(1)]))
const actions=['Drop','Block','Refresh','Invalid','Wait','Check','Preference','Signal','Branch']
const effects=['Preference','Signal','Branch']
const cases=product(variants)
// Written from the rule list, not from the machine: the result and the first row that selects it.
function oracle({owner,access,target,selection,channel,request}) {
  if (owner!=='Current') return ['Drop',1]
  if (access!=='Allowed') return ['Block',2]
  if (target!=='Same') return ['Refresh',3]
  if (selection==='Stale') return ['Refresh',4]
  if (selection!=='Valid') return ['Invalid',5]
  if (request==='Pending') return ['Wait',6]
  if (request==='Unknown') return ['Check',7]
  if (channel==='Draft') return ['Preference',8]
  if (channel==='Session') return ['Signal',9]
  return ['Branch',10]
}
const expectOf=([name])=>({$variant:'EnvironmentAction',name})
const clear={owner:'Current',access:'Allowed',target:'Same',selection:'Valid',channel:'Remote',request:'Free'}

test('tree and dictionary of EnvironmentRoute',()=>{
  const tree=readTree(base)
  assert.deepEqual([tree.kind,tree.machine,tree.revision,tree.alula_version],
    ['machine','EnvironmentRoute',1,'0.34'])
  const enums=Object.fromEntries(tree.types.variants.map(v=>[v.name,v.cases.map(c=>c.name)]))
  assert.deepEqual(enums,{...Object.fromEntries(Object.entries(fields).map(([k,t])=>[t,variants[k]])),EnvironmentAction:actions})
  assert.deepEqual(tree.input.fields,Object.entries(fields).map(([name,type])=>({name,type})))
  assert.deepEqual([tree.initial,tree.states[0].name,tree.states[0].kind],['Decide','Decide','fork'])
  assert.deepEqual(tree.states[0].rows.map(r=>r.n),[1,2,3,4,5,6,7,8,9,10])
  assert.deepEqual(tree.states[0].rows.map(r=>r.to),
    ['EndDrop','EndBlock','EndRefresh','EndRefresh','EndInvalid','EndWait','EndCheck',
      'EndPreference','EndSignal','EndBranch'])
  assert.deepEqual(tree.states.filter(s=>s.kind==='end').map(s=>s.name),actions.map(a=>'End'+a))
  assert.deepEqual(tree.ends,{result:'EnvironmentAction',rows:actions.map(a=>({
    state:'End'+a,n:1,when:{op:'lit',value:true},
    answer:{kind:'answer',value:{op:'variant',type:'EnvironmentAction',name:a}}}))})
})

test('729 inputs without repeats, every row through an independent oracle',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,729)
  assert.equal(new Set(actions.map(a=>'End'+a)).size,9)
  const rows=new Set()
  for(const input of cases) {
    const [name,row]=oracle(input)
    assert.deepEqual(decide(input),expectOf([name]),JSON.stringify(input))
    assert.deepEqual(decide.explain(input),{row,fork:'Decide',end:'End'+name,result:expectOf([name])},JSON.stringify(input))
    rows.add(row)
  }
  assert.deepEqual([...rows].sort((x,y)=>x-y),[1,2,3,4,5,6,7,8,9,10])
  // Counted from the rule list: each share is 3^(6-k) inputs.
  const share={Drop:2*243,Block:2*81,Refresh:2*27+9,Invalid:9,Wait:3,Check:3,
    Preference:1,Signal:1,Branch:1}
  const seen=Object.fromEntries(actions.map(a=>[a,0]))
  for(const input of cases) seen[decide(input).name]++
  assert.deepEqual(seen,share)
  assert.equal(Object.values(share).reduce((sum,n)=>sum+n,0),729)
})

test('no effect without rights, a current opening and target, a valid selection and a free request',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  const name=input=>decide(input).name
  const barred=c=>c.owner!=='Current'||c.access!=='Allowed'||c.target!=='Same'||
    c.selection!=='Valid'||c.request!=='Free'
  // Across every input, each barrier alone already excludes all three effects.
  const barriers={owner:c=>c.owner!=='Current',access:c=>c.access!=='Allowed',target:c=>c.target!=='Same',
    selection:c=>c.selection!=='Valid',stale:c=>c.selection==='Stale',missing:c=>c.selection==='Missing',
    pending:c=>c.request==='Pending',unknown:c=>c.request==='Unknown'}
  for(const input of cases) {
    const tag=JSON.stringify(input)
    if (barred(input)) assert.ok(!effects.includes(name(input)),tag)
    for(const [label,is] of Object.entries(barriers))
      if (is(input)) assert.ok(!effects.includes(name(input)),label+' '+tag)
  }
  assert.equal(cases.filter(c=>!barred(c)).length,3)
  // The only three effects are the Free request, one per channel.
  assert.deepEqual(cases.filter(c=>effects.includes(name(c))),
    [{...clear,channel:'Draft'},{...clear,channel:'Session'},{...clear,channel:'Remote'}])
  assert.deepEqual(['Draft','Session','Remote'].map(channel=>
    name({...clear,channel})),['Preference','Signal','Branch'])
  // A lost branch is a refresh before any request is considered.
  for(const request of variants.request) for(const channel of variants.channel)
    assert.equal(name({...clear,selection:'Stale',request,channel}),'Refresh')
})

test('strict input: missing, unknown, null, mistyped and extra values fail on every field',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  for(const k of Object.keys(fields)) {
    const missing={...clear}
    delete missing[k]
    for (const bad of [missing,{...missing,[k]:'Future'},{...missing,[k]:null},{...missing,[k]:undefined}]) {
      assert.throws(()=>decide(bad),TypeError,k)
      assert.throws(()=>decide.explain(bad),TypeError,k)
    }
  }
  // A valid name of another type is not a value of this field.
  const strangers={owner:'Allowed',access:'Same',target:'Valid',selection:'Draft',
    channel:'Free',request:'Current'}
  for(const [k,value] of Object.entries(strangers)) {
    for (const bad of [{...clear,[k]:value},{...clear,[k]:{$variant:fields[k],name:clear[k]}}]) {
      assert.throws(()=>decide(bad),TypeError,k)
      assert.throws(()=>decide.explain(bad),TypeError,k)
    }
  }
  const extra={...clear,extra:'Same'}
  assert.throws(()=>decide(extra),TypeError)
  assert.throws(()=>decide.explain(extra),TypeError)
})

test('mutants load and change the observed decision',jsOnly,()=>{
  const swap=(rows,a,b)=>{for(const key of ['cond','to']) [rows[a][key],rows[b][key]]=[rows[b][key],rows[a][key]]}
  const mutations={
    // The unknown-request barrier never fires: the three unknown inputs go on to the channels.
    'unknown barrier removed'({rows}){rows[6].cond.right.name='Pending'},
    // Staleness outranks missing rights.
    'stale before rights'({rows}){swap(rows,1,3)},
    // An incomplete choice is routed like a valid one: row 5 only repeats the
    // already passed staleness test, so its end stays reachable by form.
    'missing accepted as valid'({rows}){rows[4].cond.op='==';rows[4].cond.right.name='Stale'},
    // The draft preference and the session signal exchange their effects.
    'effects swapped'({rows}){[rows[7].to,rows[8].to]=[rows[8].to,rows[7].to]}
  }
  const counts={}
  for(const [label,change] of Object.entries(mutations)) {
    const tree=readTree(base)
    const state=tree.states[0]
    change(state)
    state.rows.forEach((row,i)=>{row.n=i+1})
    const mutated=loadDecision(tree)
    const different=cases.filter(c=>mutated(c).name!==oracle(c)[0]).length
    counts[label]=different
    assert.ok(different>0,label+' is not loaded as a visible change')
    if (label==='missing accepted as valid') {
      // The incomplete choice with a free request now reaches all three effects,
      // exactly as the valid choice does.
      assert.deepEqual(variants.channel.map(channel=>mutated({...clear,selection:'Missing',channel}).name),effects)
      assert.deepEqual(variants.channel.map(channel=>mutated({...clear,channel}).name),effects)
      assert.deepEqual(cases.filter(c=>mutated(c).name!==oracle(c)[0]).map(c=>c.selection),
        Array(9).fill('Missing'))
    }
  }
  // Every count is the number of inputs the rule list sends to another result.
  assert.deepEqual(counts,{'unknown barrier removed':3,'stale before rights':2*27+2*2*2*9,
    'missing accepted as valid':9,'effects swapped':2})
})

test('real EnvironmentRoute compiler, 729 native files in one call and controlled wrong state and answer',
  cliOnly,t=>{
    const wrong=matrix(t,base,cases.map(input=>decisionCase(input,fields,'EnvironmentAction',oracle(input)[0])))
    const first=name=>cases.findIndex(c=>oracle(c)[0]===name)
    assert.match(wrong(first('Invalid'),steps=>{steps[0].expect.state='EndWait'}),
      /state: expected EndWait, got EndInvalid/)
    assert.match(wrong(first('Preference'),steps=>{steps[0].expect.outcome='answer:{"$variant":"EnvironmentAction","name":"Block"}'}),
      /outcome: expected .+"name":"Block".+, got .+"name":"Preference"/)
  })
