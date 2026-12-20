import test from 'node:test'
import assert from 'node:assert/strict'
import {readTree,loadDecision,loadSession,cliOnly,jsOnly,product,matrix,decisionCase} from '../../source/support.mjs'

const dir='../ask/policy/'
const subjects={
  route:{
    fields:{gate:'Open Denied Unavailable',target:'Current Replaced Expired',
      submission:'Idle Pending Unknown Finished',intent:'Submit Skip',content:'Next Ready Missing'},
    type:'AnswerAction',count:216,rows:8,
    expected({gate,target,submission,intent,content}) {
      if (gate==='Denied'||target==='Replaced') return ['Hide',1]
      if (gate!=='Open'||target!=='Current') return ['Disabled',2]
      if (submission==='Unknown') return ['Check',3]
      if (submission!=='Idle') return ['Disabled',4]
      if (intent==='Skip') return ['Skip',5]
      return {Next:['Next',6],Missing:['Focus',7],Ready:['Send',8]}[content]
    }
  },
  grant:{
    fields:{decision:'Once Remember Decline',authority:'Granted Denied Unknown',binding:'Same Changed',
      expiry:'Active Expired',consent:'Single Explicit Missing',lifetime:'Bound Unbounded',operation:'Create Use'},
    type:'GrantAction',count:432,rows:6,
    expected({decision,authority,binding,expiry,consent,lifetime,operation}) {
      const allowed=authority==='Granted' && binding==='Same' && expiry==='Active'
      if (!allowed) return ['Block',1]
      if (operation==='Create') {
        if (decision==='Decline') return ['Reject',2]
        if (decision==='Once'&&consent==='Single') return ['AllowOnce',3]
      }
      const remember=decision==='Remember' && consent==='Explicit' && lifetime==='Bound'
      if (!remember) return ['Block',4]
      return operation==='Use'?['Reuse',6]:['Store',5]
    }
  }
}
for(const [key,{type,count,fields,rows,expected}] of Object.entries(subjects)) {
  const cases=product(Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.split(' ')])))
  const types=Object.fromEntries(Object.keys(fields).map(k=>[k,k[0].toUpperCase()+k.slice(1)]))
  test(key+' covers every compound input, every priority and both JS paths',jsOnly,()=>{
    const decide=loadDecision(readTree(dir+key))
    assert.equal(new Set(cases.map(x=>JSON.stringify(x))).size,count)
    assert.equal(cases.length,count)
    const seen=new Set()
    for(const input of cases) {
      const [name,row]=expected(input)
      const result={$variant:type,name}
      assert.deepEqual(decide(input),result)
      assert.deepEqual(decide.explain(input),{fork:'Decide',row,end:'End'+name,result})
      seen.add(row)
    }
    assert.equal(seen.size,rows)
    for(const field of Object.keys(fields)) {
      const missing={...cases[0]}
      delete missing[field]
      for(const bad of [missing,{...missing,[field]:false},{...missing,[field]:0},{...missing,[field]:'Other'}]) {
        assert.throws(()=>decide(bad),TypeError)
        assert.throws(()=>decide.explain(bad),TypeError)
      }
    }
    const tree=readTree(dir+key)
    const [a,b]=tree.states[0].rows
    for(const field of ['cond','to']) [a[field],b[field]]=[b[field],a[field]]
    const wrong=loadDecision(tree)
    assert.ok(cases.some(input=>wrong(input).name!==decide(input).name))
  })
  test(key+' native runner agrees on all '+count+' cases, including a negative control',cliOnly,t=>{
    const wrong=matrix(t,dir+key,cases.map(input=>decisionCase(input,types,type,expected(input)[0])))
    const bad=key==='route'?'EndDisabled':'EndBlock'
    const report=wrong(0,steps=>{steps[0].expect.state=bad})
    assert.ok(report.includes('expected '+bad+', got End'+expected(cases[0])[0]))
  })
}

const expected={
  Open:{pick:'Open',edit:'Open',claim:'Open',answer:'Pending',skip:'Pending',once:'Pending',remember:'Pending',
        decline:'Pending',expire:'Expired',cancel:'Cancelled'},
  Pending:{accept:'Committed',reject:'Open',doubt:'Checking',expire:'Checking',cancel:'Checking'},
  Checking:{accept:'Committed',reject:'Open',absent:'Open'},
  Committed:{},Expired:{},Cancelled:{}
}
const signals=[...new Set(Object.values(expected).flatMap(x=>Object.keys(x)))]
const paths={Open:[],Pending:['once'],Checking:['answer','doubt'],Committed:['remember','accept'],
  Expired:['expire'],Cancelled:['cancel']}
const all=Object.values(paths).flatMap(steps=>signals.map(target=>{
  let at='Open'
  const data={choice:'',text:'',binding:'',mode:''}
  return ['pick','edit','claim',...steps,target].map(signal=>{
    const from=at
    const next=expected[from][signal]
    const row=next?Object.keys(expected[from]).indexOf(signal)+1:null
    const value=signal==='pick'?'option-2':signal==='edit'?'Ответ 💭':signal==='claim'?'id:1':undefined
    if (row) {
      at=next
      if (signal==='pick') data.choice=value
      if (signal==='edit') data.text=value
      if (signal==='claim') data.binding=value
      if (at==='Pending') data.mode=signal
    }
    return {signal,value,row,from,snapshot:{state:at,data:{...data},answer:Object.keys(expected[at]).length?null:at}}
  })
}))

test('restart and the next signal agree for all reachable state and signal pairs',jsOnly,()=>{
  assert.equal(all.length,84)
  const attempts=loadSession(readTree(dir+'attempt'))
  for(const scenario of all) {
    let run=attempts.create()
    for(const {signal,value,from,row,snapshot} of scenario) {
      run=attempts.resume(JSON.parse(JSON.stringify(run.checkpoint())))
      assert.deepEqual(run.transition(signal,value),{from,row,status:row?'applied':'ignored',snapshot})
    }
  }
})

test('real CLI restart through edits, distinct choices, timeout and late receipts',cliOnly,t=>{
  const cases=all.map(scenario=>[{do:'feed',event:{kind:'start'}},...scenario.flatMap(({signal:name,value:input,snapshot})=>{
    const {state,data,answer}=snapshot
    return [{do:'restart'},{do:'feed',event:{kind:'signal',name,input},
      expect:{state,data,...(answer?{outcome:'answer:'+answer}:{})}}]
  })])
  const wrong=matrix(t,dir+'attempt',cases)
  assert.match(wrong(0,steps=>{steps.at(-1).expect.state='Committed'}),/expected Committed, got Open/)
})
