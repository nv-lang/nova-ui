import test from 'node:test'
import assert from 'node:assert/strict'
import {cliOnly,decisionCase,loadDecision,matrix,product} from '../../source/support.mjs'
import {jsOnly,policy,prepare,trees} from '../support.mjs'

function expectedPermit({owner,access,target,flow,intent,basis,consent}) {
  if (owner!=='Current') return ['Drop',1]
  if (access!=='Allowed') return access==='Denied'?['Purge',2]:['Block',3]
  if (target!=='Same') return ['Refresh',4]
  if (flow!=='Free') return flow==='Pending'?['Wait',6]:['Check',5]
  if (consent==='No') return ['Cancel',7]
  if (intent==='Save' && basis==='Edited') return ['Save',8]
  const [need,bad,row]={
    Save:['Conflict',9,14],Start:['Ready',10,15],Leave:['Legacy',11,16],Close:['Active',12,17]
  }[intent]
  if (basis!==need) return ['Invalid',bad]
  return consent==='Yes'?[intent,row]:['Confirm',13]
}

function expectedEvidence({owner,access,target,intent,proof,observation}) {
  if (owner!=='Current') return ['Drop',1]
  if (access==='Denied') return ['Purge',2]
  if (access==='Unknown') return ['Block',3]
  if (target!=='Same') return ['Check',4]
  if (proof==='Absent')
    return {Matches:['Observe',11],Unknown:['Wait',13],Other:['Check',12]}[observation]
  const outcomes={Conflict:['Check',5],Rejected:['Refuse',6]}
  if (intent==='Start') {
    outcomes.Delivery=['Started',7]
    outcomes.Queued=['Queue',9]
  } else outcomes.Committed=['Complete',8]
  return outcomes[proof]??['Check',10]
}

function expectedChoice({owner,access,target,stage,gate,choice}) {
  if (owner!=='Current') return ['Drop',1]
  if (access!=='Allowed') return access==='Denied'?['Purge',2]:['Block',3]
  if (target!=='Same') return ['Refresh',4]
  if (gate==='Unavailable') return ['Reject',5]
  if (stage==='Offer') return choice==='None'?['Ask',6]:['Reject',7]
  const menu={Skip:['Dismiss',8],Keep:['Dismiss',9],Merge:['MergeTask',10]}
  if (gate==='Ready') menu.Close=['CloseTask',11]
  else Object.assign(menu,{Fast:['FastRoute',12],Full:['FullRoute',13]})
  return menu[choice]??['Reject',14]
}

const common={owner:['Current','Replaced','Closed'],access:['Allowed','Denied','Unknown'],
  target:['Same','Changed','Unproved']}
const intent=['Save','Start','Leave','Close']
const tables={
  permit:{machine:'TaskPermit',variant:'TaskAction',rows:17,expected:expectedPermit,
    vocab:{...common,flow:['Free','Pending','Unknown'],intent,
      basis:['Edited','Conflict','Ready','Legacy','Active','Invalid'],consent:['Open','Yes','No']},
    count:5832,share:{Drop:3888,Purge:648,Block:648,Refresh:432,Check:72,Wait:72,Cancel:24,
      Invalid:38,Confirm:4,Save:3,Start:1,Leave:1,Close:1},
    swaps:[[4,5,144],[8,12,12],[12,14,5],[14,16,2]]},
  choice:{machine:'FinishChoice',variant:'FinishAction',rows:14,expected:expectedChoice,
    vocab:{...common,stage:['Offer','Answer'],gate:['Ready','Early','Unavailable'],
      choice:['None','Skip','Keep','Merge','Close','Fast','Full','Invalid']},
    count:1296,share:{Drop:864,Purge:144,Block:144,Refresh:96,Reject:37,Ask:2,Dismiss:4,
      MergeTask:2,CloseTask:1,FastRoute:1,FullRoute:1},
    swaps:[[4,5,18],[8,10,3],[9,12,3],[10,11,2]]},
  evidence:{machine:'TaskEvidence',variant:'TaskFinding',rows:13,expected:expectedEvidence,
    vocab:{...common,intent,proof:['Absent','Delivery','Committed','Rejected','Queued','Conflict'],
      observation:['Matches','Other','Unknown']},
    count:1944,share:{Drop:1296,Purge:216,Block:216,Check:181,Wait:4,Observe:4,Queue:3,
      Refuse:12,Complete:9,Started:3},
    swaps:[[6,7,12],[8,12,7],[10,11,8]]}
}

for (const [key,{machine,variant,rows,expected,vocab,count,share,swaps}] of Object.entries(tables)) {
  const cases=product(vocab)
  const types=Object.fromEntries(Object.keys(vocab).map(name=>[name,name[0].toUpperCase()+name.slice(1)]))

  test(machine+' declares the host vocabulary and a total table',()=>{
    const tree=trees()[key]
    assert.deepEqual([tree.machine,tree.initial,tree.revision,tree.alula_version,tree.ends.result],
      [machine,'Decide',1,'0.34',variant])
    assert.deepEqual(tree.input.fields,Object.entries(types).map(([name,type])=>({name,type})))
    assert.deepEqual(tree.types.variants.map(type=>[type.name,type.cases.map(v=>v.name)]),
      [...Object.entries(types).map(([k,t])=>[t,vocab[k]]),[variant,Object.keys(share)]])
    assert.deepEqual(tree.states.slice(1).map(s=>s.name),Object.keys(share).map(k=>'End'+k))
    assert.equal(tree.states[0].rows.length,rows)
    assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,count)
  })

  test(machine+' checks all '+count+' combinations and each first match',jsOnly,()=>{
    const decide=policy[key],coverage=new Set(),actual={}
    for (const c of cases) {
      const [name,row]=expected(c)
      const result=decide(c)
      assert.deepEqual(result,{$variant:variant,name})
      assert.deepEqual(decide.explain(c),{fork:'Decide',row,end:'End'+name,result})
      coverage.add(row)
      actual[name]=(actual[name]??0)+1
      if (intent.includes(name) || ['Started','Complete','Queue','Observe','Refuse'].includes(name))
        assert.deepEqual([c.owner,c.access,c.target],['Current','Allowed','Same'])
      if (intent.includes(name)) {
        assert.equal(c.flow,'Free')
        assert.equal(name,c.intent)
        if (c.basis!=='Edited') assert.equal(c.consent,'Yes')
      }
      if (['CloseTask','MergeTask','FastRoute','FullRoute'].includes(name)) {
        assert.deepEqual([c.owner,c.access,c.target,c.stage],['Current','Allowed','Same','Answer'])
        assert.equal(c.choice,name.replace(/Task|Route/,''))
        assert.notEqual(c.gate,'Unavailable')
        if (name!=='MergeTask') assert.equal(c.gate,name==='CloseTask'?'Ready':'Early')
      }
      if (name==='Started') assert.deepEqual([c.intent,c.proof],['Start','Delivery'])
      if (name==='Complete') {
        assert.notEqual(c.intent,'Start')
        assert.equal(c.proof,'Committed')
      }
      if (name==='Observe') assert.equal(c.proof,'Absent')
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

  test(machine+' distinguishes changed guards with the contract intact',jsOnly,()=>{
    for (const [left,right,count] of swaps) {
      const tree=trees()[key],r=tree.states[0].rows
      const a=r[left],b=r[right]
      const old=a.to
      a.to=b.to
      b.to=old
      const decide=loadDecision(tree)
      assert.deepEqual(decide.describe(),policy[key].describe())
      assert.equal(cases.filter(c=>decide(c).name!==expected(c)[0]).length,count)
    }
  })

  test(machine+' native compile, matrix and separate end and answer controls',cliOnly,t=>{
    const wrong=matrix(t,'../task/policy/'+key,cases.map(c=>decisionCase(c,types,variant,expected(c)[0])))
    const effect={choice:'CloseTask',permit:'Start',evidence:'Started'}[key]
    const index=cases.findIndex(c=>expected(c)[0]===effect)
    const state=wrong(index,steps=>{steps[0].expect.state='EndDrop'})
    assert.match(state,new RegExp('state: expected EndDrop, got End'+effect+'\\b'))
    assert.doesNotMatch(state,/outcome:/)
    const answer=wrong(index,steps=>{
      steps[0].expect.outcome='answer:'+JSON.stringify({$variant:variant,name:'Drop'})
    })
    assert.match(answer,/outcome:/)
    assert.doesNotMatch(answer,/state:/)
  })
}

test('the host rejects a consistently renamed session field before a confirmation is opened',jsOnly,()=>{
  const wrong=trees()
  wrong.attempt=JSON.parse(JSON.stringify(wrong.attempt).replaceAll('"turnId"','"turnID"'))
  assert.throws(()=>prepare(wrong),e=>e instanceof TypeError && e.message.includes('$.data'))
})
