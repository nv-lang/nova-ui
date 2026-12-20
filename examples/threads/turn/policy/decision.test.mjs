import test from 'node:test'
import assert from 'node:assert/strict'
import {cliOnly,decisionCase,loadDecision,matrix,product} from '../../source/support.mjs'
import {policy,jsOnly,trees} from '../support.mjs'

// Independent inputs for the JS profile and the native runner. Written as
// rules, never read back from the tree under test.
function expectedPermit({owner,access,target,intent,stop,correction,gate}) {
  if (owner!=='Current') return ['Drop',1]
  if (access!=='Allowed') return access==='Denied'?['Purge',2]:['Block',3]
  if (target!=='Same') return ['Refresh',4]
  if (stop==='Pending') return ['Wait',5]
  if (stop==='Unknown') return ['Check',6]
  if (gate==='Unavailable') return ['Invalid',7]
  if (intent==='Cancel') return ['Cancel',8]
  if (correction==='Pending') return ['Wait',9]
  if (correction==='Unknown') return ['Check',10]
  return gate==='Both'?['Steer',11]:['Invalid',12]
}

function expectedEvidence({owner,access,target,intent,proof,editor}) {
  if (owner!=='Current') return ['Drop',1]
  if (access==='Denied') return ['Purge',2]
  if (access==='Unknown') return ['Block',3]
  if (target==='Changed') return ['Drop',4]
  if (target!=='Same') return ['Check',5]
  const early={Pending:['Wait',6],Ended:['Observe',7],Refused:['Reject',8]}[proof]
  if (early) return early
  if (intent==='Cancel') return proof==='Stopped'?['Stopped',9]:['Check',12]
  if (intent!=='Steer' || proof!=='Accepted') return ['Check',12]
  return editor==='Same'?['AcceptClear',10]:['AcceptKeep',11]
}

const common={owner:['Current','Replaced','Closed'],access:['Allowed','Denied','Unknown'],
  target:['Same','Changed','Unproved']}
const intent=['Cancel','Steer']
const tables={
  permit:{machine:'TurnPermit',variant:'TurnAction',rows:12,expected:expectedPermit,
    vocab:{...common,intent,stop:['Free','Pending','Unknown'],correction:['Free','Pending','Unknown'],
      gate:['Both','StopOnly','Unavailable']},
    count:1458,share:{Drop:972,Purge:162,Block:162,Refresh:108,Wait:20,Check:20,Invalid:7,Cancel:6,Steer:1},
    effects:['Cancel','Steer'],
    // A reserved cancellation outranks a pending or unknown correction, and no
    // cancellation passes the Unavailable gate.
    swaps:[[[8,9],8],[[8,10],8],[[6,8],24],[[7,8],12],[[10,11],3],[[11,12],2]]},
  evidence:{machine:'TurnEvidence',variant:'TurnFinding',rows:12,expected:expectedEvidence,
    vocab:{...common,intent,proof:['Pending','Absent','Ended','Stopped','Accepted','Refused','Conflict'],
      editor:['Same','Changed','Inactive']},
    count:1134,share:{Drop:798,Purge:126,Block:126,Check:60,Wait:6,Observe:6,Reject:6,Stopped:3,AcceptClear:1,AcceptKeep:2},
    effects:['Stopped','AcceptClear','AcceptKeep'],
    // Swap destinations while leaving both the guards and the vocabulary intact.
    // Editor identity includes its owner, dispatch and revision.
    swaps:[[[9,10],4],[[9,12],21],[[10,11],3],[[10,12],19],[[6,12],24]]}}

for (const [key,{machine,variant,rows,expected,vocab,count,share,effects,swaps}] of Object.entries(tables)) {
  const cases=product(vocab)
  const types=Object.fromEntries(Object.keys(vocab).map(name=>[name,name[0].toUpperCase()+name.slice(1)]))

  test(machine+' declares the host vocabulary and a total table',()=>{
    const tree=trees()[key]
    assert.deepEqual([tree.machine,tree.initial,tree.revision,tree.alula_version,tree.ends.result],
      [machine,'Decide',1,'0.34',variant])
    assert.equal(tree.states[0].kind,'fork')
    assert.deepEqual(tree.input.fields,Object.entries(types).map(([name,type])=>({name,type})))
    assert.deepEqual(tree.data.map(d=>[d.name,d.type,d.initial]),Object.entries(types).map(([n,t])=>[n,t,{from_input:n}]))
    assert.deepEqual(tree.types.variants.map(type=>[type.name,type.cases.map(v=>v.name)]),
      [...Object.entries(types).map(([k,t])=>[t,vocab[k]]),[variant,Object.keys(share)]])
    assert.deepEqual(tree.states.slice(1).map(s=>[s.name,s.kind]),
      Object.keys(share).map(k=>['End'+k,'end']))
    assert.deepEqual(tree.states[0].rows.map(r=>r.n),Array.from({length:rows},(_,i)=>i+1))
    assert.equal(tree.states[0].rows.at(-1).else,true)
    assert.deepEqual(tree.ends.rows.map(r=>[r.state,r.answer.value.name]),
      Object.keys(share).map(k=>['End'+k,k]))
    assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,count)
  })

  test(machine+' checks all '+count+' combinations and each first match',jsOnly,()=>{
    const decide=policy[key],coverage=new Set(),actual={}
    for (const c of cases) {
      const [wanted,row]=expected(c),result={$variant:variant,name:wanted}
      const found=decide(c),name=found.name
      const here=c.owner==='Current' && c.access==='Allowed' && c.target==='Same'
      assert.deepEqual(found,result)
      assert.deepEqual(decide.explain(c),{fork:'Decide',row,end:'End'+name,result})
      coverage.add(row)
      actual[name]=(actual[name]??0)+1
      // No effect without the current owner, an allowed right and the same address.
      if (effects.includes(name)) assert.deepEqual([c.owner,c.access,c.target],['Current','Allowed','Same'])
      if (key==='permit' && effects.includes(name)) {
        assert.equal(c.stop,'Free')
        assert.equal(c.intent,name)
        // The cancellation outranks any correction, the steer needs a free one.
        if (name==='Cancel') assert.ok(['Both','StopOnly'].includes(c.gate))
        else {
          assert.equal(c.correction,'Free')
          assert.equal(c.gate,'Both')
        }
      }
      if (key==='permit' && name==='Invalid') {
        assert.equal(c.stop,'Free')
        if (c.gate!=='Unavailable') assert.deepEqual([c.gate,c.intent,c.correction],['StopOnly','Steer','Free'])
      }
      // A reserved or unknown stop admits no new command at all.
      if (key==='permit' && here && c.stop!=='Free') assert.equal(name,c.stop==='Pending'?'Wait':'Check')
      if (key==='permit' && name==='Wait') assert.ok(c.stop==='Pending'||c.correction==='Pending')
      if (key==='permit' && name==='Check') assert.ok(c.stop==='Unknown'||c.correction==='Unknown')
      if (key==='evidence' && name==='Stopped') assert.deepEqual([c.intent,c.proof],['Cancel','Stopped'])
      if (key==='evidence' && name.startsWith('Accept')) {
        assert.deepEqual([c.intent,c.proof],['Steer','Accepted'])
        assert.equal(c.editor==='Same',name==='AcceptClear')
      }
      if (key==='evidence' && ['Observe','Reject'].includes(name)) assert.equal(c.proof,name==='Observe'?'Ended':'Refused')
      // Absence, a conflict, an unaddressed stop and another operation's
      // acceptance never confirm anything; Ended observes with any intent.
      if (key==='evidence' && here && ['Absent','Conflict'].includes(c.proof)) assert.equal(name,'Check')
      if (key==='evidence' && here && c.proof==='Ended') assert.equal(name,'Observe')
      if (key==='evidence' && here && (c.intent==='Steer' && c.proof==='Stopped' ||
          c.intent==='Cancel' && c.proof==='Accepted')) assert.equal(name,'Check')
      if (key==='evidence' && name==='Check' && c.target==='Same')
        assert.ok(['Absent','Conflict'].includes(c.proof)||c.intent==='Cancel'&&c.proof==='Accepted'||c.intent==='Steer'&&c.proof==='Stopped')
    }
    assert.deepEqual(actual,share)
    assert.equal(coverage.size,rows)
  })

  test(machine+' refuses partial and untyped facts',jsOnly,()=>{
    const valid=cases[0],decide=policy[key],bad=[{...valid,extra:true}]
    for (const [k,type] of Object.entries(types)) {
      const missing={...valid}
      delete missing[k]
      bad.push(missing)
      for (const v of [null,undefined,'NotDeclared',k==='owner'?'Allowed':'Current',{$variant:type,name:valid[k]}])
        bad.push({...valid,[k]:v})
    }
    for (const c of bad) for (const fn of [decide,decide.explain]) assert.throws(()=>fn(c),TypeError)
  })

  test(machine+' separates every named guard with the contract intact',jsOnly,()=>{
    for (const [[left,right],count] of swaps) {
      const tree=structuredClone(trees()[key]),r=tree.states[0].rows
      const [a,b]=[left,right].map(n=>r[n-1]),old=a.to
      a.to=b.to
      b.to=old
      const decide=loadDecision(tree)
      assert.deepEqual(decide.describe(),policy[key].describe())
      assert.equal(cases.filter(c=>decide(c).name!==expected(c)[0]).length,count,left+'<->'+right)
    }
  })

  test(machine+' native compile, matrix and separate end and answer controls',cliOnly,t=>{
    const wrong=matrix(t,'../turn/policy/'+key,cases.map(c=>decisionCase(c,types,variant,expected(c)[0])))
    for (const effect of effects) {
      const index=cases.findIndex(c=>expected(c)[0]===effect)
      const state=wrong(index,steps=>{steps[0].expect.state='EndDrop'})
      assert.match(state,new RegExp('state: expected End\\w+, got End'+effect+'\\b'))
      assert.doesNotMatch(state,/outcome:/)
      const answer=wrong(index,steps=>{
        steps[0].expect.outcome='answer:'+JSON.stringify({$variant:variant,name:'Drop'})
      })
      assert.match(answer,/outcome:/)
      assert.doesNotMatch(answer,/state:/)
    }
  })
}
