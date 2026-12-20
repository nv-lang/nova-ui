import test from 'node:test'
import assert from 'node:assert/strict'
import {policy,jsOnly} from './support.mjs'
import {environmentRoute} from './environment.mjs'

const branch='refs/remotes/origin/feature/1'
const choice={sourceBranch:branch,worktree:true}
const git={ok:true,isRepo:true,sources:[branch,'refs/heads/main']}

function lab(extra={},slot={}) {
  const live={trace:'A',account:'me',instance:'first',opening:'1',revision:0,grant:'g',generation:1,
    project:'p1',folder:'/checkout',registration:'d1',tree:'tree1',head:'h1',base:'b1',
    worktree:true,draft:true,mode:'interactive',daemon:'local',reuse:'',enabled:true,access:'Allowed',...extra}
  const calls=[]
  const controls={current:()=>live,status:()=>slot.attempt?'Unknown':'Free',
    apply:(...args)=>calls.push(args),reserve:(ticket,selection)=>{
      if (slot.attempt) return false
      slot.attempt=structuredClone({ticket,selection,number:1})
      return slot.attempt
    }}
  const owner=()=>environmentRoute(policy.route,controls)
  return {live,calls,slot,owner,controls}
}

test('only the newest complete selection may change a preference or a remote branch',jsOnly,()=>{
  for(const daemon of ['local','host']) {
    const {owner,calls,slot}=lab({daemon}),route=owner()
    const old=route.open(),current=route.open()
    assert.equal(route.commit(old,choice,git),'Drop')
    assert.equal(route.commit(current,choice,{...git,sources:['refs/heads/main']}),'Refresh')
    for (const bad of [null,{}, {...choice,folder:'/elsewhere'}, {...choice,worktree:1},
      {...choice,sourceBranch:'feature/1'}]) assert.equal(route.commit(current,bad,git),'Invalid')
    assert.deepEqual(calls,[])
    assert.equal(route.commit(current,choice,git),daemon==='local'?'Preference':'Branch')
    assert.equal(route.commit(current,choice,git),'Drop')
    assert.equal(calls.length,1)
    assert.deepEqual(calls[0].slice(1),[current,choice,null])
    assert.equal(slot.attempt,undefined)
    assert.ok(Object.isFrozen(calls[0][2]))
  }
  for(const extra of [{reuse:'/a'},{daemon:'server',worktree:false},{daemon:'server',draft:false}]) {
    const {owner,calls}=lab(extra),api=owner()
    assert.equal(api.commit(api.open(),choice,git),'Invalid')
    assert.deepEqual(calls,[])
  }
})

test('one address includes instance, access revision, registration and Git base even at the same path',jsOnly,()=>{
  const changes={trace:'B',account:'her',instance:'v2',opening:'3',revision:2,grant:2,generation:2,
    project:'p2',folder:'/another',registration:'d2',tree:'replacement',head:'h2',base:'b2',
    draft:false,mode:'planning',daemon:'other',reuse:'/a',worktree:false,enabled:false,access:'Denied'}
  for (const [key,value] of Object.entries(changes)) {
    const {live,owner,calls}=lab(),route=owner(),current=route.open()
    live[key]=value
    const answer=route.commit(current,choice,git)
    assert.ok(['Block','Refresh','Drop'].includes(answer),key)
    assert.deepEqual(calls,[])
  }
  for(const extra of [{access:'Unknown'},{grant:undefined},{mode:'planning'},{folder:''},{registration:''}])
    assert.equal(lab(extra).owner().open(),null)
})

test('a pending attempt persists across presentations, a matching route alone is insufficient',jsOnly,()=>{
  const {calls,owner,slot,live}=lab({draft:false})
  const route=owner(),ticket=route.open()
  assert.equal(route.commit(ticket,choice,git),'Signal')
  assert.deepEqual(calls[0],['Signal',ticket,choice,slot.attempt])
  assert.deepEqual(slot.attempt.selection,choice)
  live.opening='3'
  Object.assign(live,{sourceBranch:branch,worktree:true,routeState:{useTree:true,sourceBranch:branch}})
  const reopened=lab({...live},JSON.parse(JSON.stringify(slot)))
  const next=reopened.owner()
  assert.equal(next.commit(next.open(),choice,git),'Check')
  assert.equal(reopened.calls.length,0)
  assert.equal(calls.length,1)
})

test('the host must reserve a live session signal and recheck it just before dispatch',jsOnly,()=>{
  for (const stop of ['Pending','Unknown','no storage','revoked','replaced']) {
    const {controls,live,owner,calls}=lab({draft:false})
    if (['Pending','Unknown'].includes(stop)) controls.status=()=>stop
    else controls.reserve=()=>{
      if (stop==='no storage') return null
      if (stop==='revoked') live.access='Denied'
      if (stop==='replaced') live.opening='next'
      return {number:1}
    }
    const route=owner(),ticket=route.open()
    assert.equal(route.commit(ticket,choice,git),({Pending:'Wait',Unknown:'Check','no storage':'Check',
      revoked:'Block',replaced:'Drop'})[stop])
    assert.equal(calls.length,0)
  }
})
