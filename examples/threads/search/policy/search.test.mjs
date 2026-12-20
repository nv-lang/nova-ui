import test from 'node:test'
import assert from 'node:assert/strict'
import {decisionCase,jsOnly,cliOnly,loadDecision,loadSession,matrix,product,readTree} from '../../source/support.mjs'

const dir='../search/policy/'
const choices=product({
  kind:['Result','More','Dismiss'],permit:['Allowed','Denied','Unknown'],freshness:['Current','Stale'],
  page:['Ready','Loading','End'],mode:['Whole','Beside']
})
function choose({kind,permit,freshness,page,mode}) {
  if (freshness!=='Current') return ['Ignore',1]
  if (kind==='Dismiss') return ['Close',2]
  if (permit!=='Allowed') return ['Ignore',3]
  if (kind==='Result') return mode==='Beside'?['Pane',6]:['Thread',7]
  return page==='Ready'?['Load',4]:['Ignore',5]
}
test('a search choice depends on the live opening, rights and available cursor',jsOnly,()=>{
  const tree=readTree(dir+'choice')
  const fn=loadDecision(tree)
  assert.equal(new Set(choices.map(a=>JSON.stringify(a))).size,108)
  const rows=new Set()
  for(const facts of choices) {
    const [name,row]=choose(facts)
    const result={$variant:'Selection',name}
    assert.deepEqual(fn.explain(facts),{fork:'Decide',row,end:'End'+name,result})
    assert.deepEqual(fn(facts),result)
    rows.add(row)
  }
  assert.equal(rows.size,7)
  for(const k of Object.keys(choices[0])) {
    const partial={...choices[0]}
    delete partial[k]
    assert.throws(()=>fn(partial),TypeError)
    assert.throws(()=>fn({...partial,[k]:k}),TypeError)
  }
  assert.throws(()=>fn({...choices[0],allowed:true}),TypeError)
})
test('native search choices and wrong end control',cliOnly,t=>{
  const variant={kind:'Kind',permit:'Permit',freshness:'Freshness',page:'Page',mode:'Mode'}
  const wrong=matrix(t,dir+'choice',choices.map(f=>decisionCase(f,variant,'Selection',choose(f)[0])))
  assert.match(wrong(0,s=>{s[0].expect.state='EndPane'}),/expected EndPane, got EndThread/)
})

const steps={Idle:{read:'Reading',cancel:'Cancelled'},
  Reading:{wait:'Waiting',partial:'Indexing',complete:'Done',fail:'Failed',cancel:'Cancelled'},
  Waiting:{retry:'Reading',cancel:'Cancelled'}, Indexing:{retry:'Reading',cancel:'Cancelled'},
  Done:{},Failed:{},Cancelled:{}}
const paths=[[],['read'],['read','wait'],['read','partial'],['read','complete'],['read','fail'],['cancel']]
const signals=['read','wait','partial','complete','fail','retry','cancel']
function scenario(path) {
  let state='Idle'
  return path.map(signal=>{
    const from=state
    const row=Object.keys(steps[from]).indexOf(signal)+1
    if (row) state=steps[from][signal]
    const answer=Object.keys(steps[state]).length?null:state
    return {signal,from,row:row||null,snapshot:{state,data:{},answer}}
  })
}
const cases=paths.flatMap(path=>signals.map(signal=>scenario([...path,signal])))
cases.push(scenario(['read','wait','retry','partial','retry','complete','retry']),
  scenario(['read','partial','cancel','retry','complete']))
test('each page has an independent lifecycle and terminal cancellation across restart',jsOnly,()=>{
  assert.equal(cases.length,51)
  const pages=loadSession(readTree(dir+'page'))
  const pairs=new Set()
  for(const path of cases) {
    let run=pages.create()
    for(const {from,row,signal,snapshot} of path) {
      run=pages.resume(JSON.parse(JSON.stringify(run.checkpoint())))
      assert.deepEqual(run.transition(signal),{from,row,status:row?'applied':'ignored',snapshot})
      pairs.add(from+' '+signal)
    }
  }
  assert.equal(pairs.size,49)
})
test('native restart before each signal preserves all page outcomes',cliOnly,t=>{
  const scripts=cases.map(path=>[{do:'feed',event:{kind:'start'}},...path.flatMap(({signal:name,snapshot})=>{
    const {state,answer}=snapshot
    return [{do:'restart'},{do:'feed',event:{kind:'signal',name},
      expect:{state,...(answer?{outcome:'answer:'+answer}:{})}}]
  })])
  const wrong=matrix(t,dir+'page',scripts)
  assert.match(wrong(scripts.length-1,s=>{s.at(-1).expect.state='Done'}),/expected Done, got Cancelled/)
})
