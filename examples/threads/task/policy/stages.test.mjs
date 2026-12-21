import test from 'node:test'
import assert from 'node:assert/strict'
import {cliOnly,decisionCase,loadDecision,matrix,product} from '../../source/support.mjs'
import {jsOnly,policy,trees} from '../support.mjs'

const vocab={
  access:['Allowed','Denied','Unknown'],target:['Same','Changed','Unproved'],
  phase:['Pending','Running','Paused','Done','Skipped'],
  intent:['Open','Pause','Resume','Complete','Skip','Reset'],kind:['Required','Optional']
}
const cases=product(vocab)
function expectRoute({access,target,phase,intent,kind}) {
  if (access!=='Allowed') return 'Block'
  if (target!=='Same') return 'Refresh'
  if (intent==='Skip' && kind==='Required') return 'Reject'
  return {Open:'Pending',Pause:'Running',Resume:'Paused',Complete:'Running',Skip:'Pending',Reset:'Done'}[intent]===phase?
    intent:'Reject'
}

test('RoutePermit covers all 540 inputs including required steps and noncurrent snapshots',jsOnly,()=>{
  assert.equal(new Set(cases.map(c=>JSON.stringify(c))).size,540)
  const rows=new Set()
  for (const c of cases) {
    const expected=expectRoute(c)
    const decision=policy.route.explain(c)
    assert.equal(decision.result.name,expected)
    assert.equal(decision.end,'End'+expected)
    rows.add(decision.row)
  }
  assert.equal(rows.size,9)
  const tree=trees().route
  const r=tree.states[0].rows
  ;[r[0].to,r[6].to]=[r[6].to,r[0].to]
  const mutant=loadDecision(tree)
  assert.equal(cases.filter(c=>mutant(c).name!==expectRoute(c)).length,361)
})

test('native RoutePermit agrees with the independent oracle',cliOnly,t=>{
  const types={access:'Access',target:'Target',phase:'Phase',intent:'Intent',kind:'Kind'}
  const wrong=matrix(t,'../task/policy/route',cases.map(c=>decisionCase(c,types,'RouteAction',expectRoute(c))))
  assert.match(wrong(cases.findIndex(c=>expectRoute(c)==='Block'),s=>{s[0].expect.state='EndOpen'}),/state: expected EndOpen, got EndBlock/)
})

const states={
  Fresh:{watch:'Pending'},Pending:{opened:'Running',finished:'Done',skipped:'Skipped'},
  Running:{paused:'Paused',finished:'Done'},Paused:{opened:'Running',finished:'Done'},Done:{},Skipped:{}
}
const paths=[[],['watch'],['watch','opened'],['watch','opened','paused'],['watch','finished'],['watch','skipped']]
const trials=paths.flatMap(path=>['watch','opened','finished','paused','skipped'].map(s=>[...path,s]))
const input=s=>s==='watch'?'run/1/1':undefined
test('StageWatch checks every state and signal across restoration, including a direct result',jsOnly,()=>{
  for (const path of trials) {
    let state='Fresh',run=policy.watch.create()
    for (const signal of path) {
      run=policy.watch.resume(structuredClone(run.checkpoint()))
      const next=states[state][signal]
      const response=run.transition(signal,input(signal))
      assert.equal(response.status==='applied',!!next)
      state=next??state
      assert.equal(run.snapshot().state,state)
      assert.equal(run.snapshot().data.address,state==='Fresh'?'':'run/1/1')
    }
  }
})
test('native StageWatch sees the same 30 pairs and terminal answers',cliOnly,t=>{
  const samples=trials.map(path=>{
    let state='Fresh'
    const expect=()=>({state,outcome:['Done','Skipped'].includes(state)?'answer:'+state:'none'})
    const steps=[{do:'pump',expect:expect()}]
    for (const name of path) {
      steps.push({do:'restart',expect:expect()})
      state=states[state][name]??state
      steps.push({do:'feed',event:{kind:'signal',name,input:input(name)},expect:expect()})
    }
    return steps
  })
  const wrong=matrix(t,'../task/policy/watch',samples)
  assert.match(wrong(0,s=>{s.at(-1).expect.state='Done'}),/state: expected Done, got Pending/)
})
