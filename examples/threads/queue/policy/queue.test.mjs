import {test} from 'node:test'
import assert from 'node:assert/strict'
import {jsOnly,cliOnly,readTree,loadDecision,loadSession,product,decisionCase,matrix} from '../../source/support.mjs'

const dir='../queue/policy/'
const variants={
  Flag:'No Yes',Phase:'Clear Preparing Deferred',Intent:'Automatic Now Edit',Address:'Current Stale Denied',
  Lane:'Idle AgentCancelled Busy Other',Window:'Open Hold',Turn:'Fresh Used',
  Owner:'Current Changed Denied',Match:'Same Changed',Content:'Empty Present',Activity:'Busy Free',Status:'Held Other'
}

const examples=[
  ['gate',384,'Window',{recent:'Flag',restore:'Flag',history:'Flag',paused:'Flag',question:'Flag',
    workspace:'Flag',manual:'Flag',handoff:'Phase'},f=>{
    const reason=['recent','restore','history','paused','question','workspace','manual'].findIndex(k=>f[k]==='Yes')
    return reason>=0?['Hold',reason+1]:f.handoff==='Clear'?['Open',9]:['Hold',8]
  }],
  ['choose',1152,'QueueAction',{intent:'Intent',address:'Address',interrupt:'Flag',delivery:'Flag',
    lane:'Lane',window:'Window',paused:'Flag',turn:'Turn'},f=>{
    if (f.address!=='Current') return ['Stop',1]
    if (f.intent==='Edit') return ['Return',2]
    if (f.interrupt==='Yes'||f.delivery==='Yes') return ['Stop',3]
    if (f.intent==='Now') return f.lane==='Busy'?['Urgent',4]:['Send',5]
    if (f.paused==='Yes'||f.turn==='Used'||f.window!=='Open') return ['Stop',6]
    return ['Idle','AgentCancelled'].includes(f.lane)?['Send',7]:['Stop',8]
  }],
  ['restore',192,'DraftMove',{owner:'Owner',stamp:'Match',text:'Content',files:'Content',
    upload:'Activity',composition:'Activity',reservation:'Status'},f=>{
    const allow=[f.owner==='Current',f.reservation==='Held',f.stamp==='Same',
      f.upload==='Free'&&f.composition==='Free',f.text==='Empty'&&f.files==='Empty']
    return allow.every(Boolean)?['Transfer',6]:['Keep',allow.indexOf(false)+1]
  }]
]
for (const [id,count,variant,fields,oracle] of examples) {
  const rows=product(Object.fromEntries(Object.entries(fields).map(([k,type])=>[k,variants[type].split(' ')])))
  test(id+' all combinations, first true row and closed input',jsOnly,()=>{
    const decide=loadDecision(readTree(dir+id))
    assert.equal(new Set(rows.map(f=>JSON.stringify(f))).size,count)
    const paths=new Set()
    for (const f of rows) {
      const [name,row]=oracle(f)
      paths.add(row)
      const result={$variant:variant,name}
      assert.deepEqual(decide(f),result)
      assert.deepEqual(decide.explain(f),{fork:'Decide',row,end:'End'+name,result})
    }
    assert.equal(paths.size,{gate:9,choose:8,restore:6}[id])
    for (const key of Object.keys(fields)) {
      const partial={...rows[0]}
      delete partial[key]
      for(const bad of [partial,{...rows[0],[key]:null},{...rows[0],[key]:'misspelled'}]) {
        assert.throws(()=>decide(bad),TypeError)
        assert.throws(()=>decide.explain(bad),TypeError)
      }
    }
    assert.throws(()=>decide({...rows[0],extra:true}),TypeError)
  })
  test(id+' native corpus and intentionally wrong end',cliOnly,t=>{
    const wrong=matrix(t,dir+id,rows.map(f=>decisionCase(f,fields,variant,oracle(f)[0])))
    const [first]=oracle(rows[0])
    const [other]=rows.map(oracle).find(([n])=>n!==first)
    const output=wrong(0,steps=>{steps[0].expect.state='End'+other})
    assert.ok(output.includes('expected End'+other+', got End'+first))
  })
}

const paths={Queued:[],Reserved:['claim'],Sending:['claim','dispatch'],Checking:['claim','dispatch','lost'],
  Restoring:['claim','returning'],Handed:['claim','dispatch','stored'],Restored:['claim','returning','edited'],
  Revoked:['revoke']}
const edges={Queued:{claim:'Reserved',revoke:'Revoked'},
  Reserved:{dispatch:'Sending',returning:'Restoring',cancel:'Queued',revoke:'Revoked'},
  Sending:{release:'Queued',stored:'Handed',lost:'Checking',revoke:'Revoked'},
  Restoring:{edited:'Restored',release:'Queued',revoke:'Revoked'},
  Checking:{stored:'Handed',absent:'Queued',revoke:'Revoked'}}
const events=['claim','dispatch','returning','cancel','release','lost','stored','absent','edited','revoke']
function scenario(path) {
  let state='Queued', reservation=''
  return path.map((signal,i)=>{
    const from=state, next=edges[state]?.[signal]
    const row=next?Object.keys(edges[state]).indexOf(signal)+1:null
    const value=signal==='claim'?'claim-'+i:undefined
    if (row) {
      if (signal==='claim') reservation=value
      state=next
    }
    const snapshot={state,data:{reservation},answer:edges[state]?null:state}
    return {signal,value,row,from,snapshot}
  })
}
const cases=Object.values(paths).flatMap(path=>events.map(name=>scenario([...path,name])))
cases.push(scenario(['claim','cancel','claim','dispatch','lost','absent','claim','returning','edited']),
  scenario(['claim','dispatch','lost','cancel','claim','stored','release','revoke']))
test('80 item transitions and two multi-step lifetimes across restart',jsOnly,()=>{
  const items=loadSession(readTree(dir+'item'))
  assert.equal(cases.length,82)
  for (const path of cases) {
    let run=items.create()
    for (const {signal,value,from,row,snapshot} of path) {
      run=items.resume(JSON.parse(JSON.stringify(run.checkpoint())))
      assert.deepEqual(run.transition(signal,value),{status:row?'applied':'ignored',row,from,snapshot})
    }
  }
})
test('native reservations, cancellation, reclaims and restart before all inputs',cliOnly,t=>{
  const wrong=matrix(t,dir+'item',cases.map(path=>[{do:'feed',event:{kind:'start'}},
    ...path.flatMap(({signal:name,value:input,snapshot})=>{
      const {state,data,answer}=snapshot
      return [{do:'restart'},{do:'feed',event:{kind:'signal',name,input},
        expect:{state,data,...(answer?{outcome:'answer:'+answer}:{})}}]
    })]))
  assert.match(wrong(cases.length-1,steps=>{steps.at(-1).expect.state='Queued'}),/expected Queued, got Handed/)
})
