import test from 'node:test'
import assert from 'node:assert/strict'
import {projectSetup} from './project.mjs'
import {policy,jsOnly} from './support.mjs'

const id='012345abcdef'
const form={name:'Новый проект',path:'/work/./app',canonical:'/work/app'}
const refused={ok:false,status:403,refused:true}
const pending=()=>Promise.withResolvers()
const bound={ok:true,body:{path:form.canonical}}
function lab(local=false) {
  const state={account:'user',trace:'A',instance:'thread1',daemon:local?'local':'host1',
    registration:'r1',revision:2,grant:'g1',opening:'o1',access:'Allowed'}
  const rows=new Map(),calls=[],versions=[]
  const faults={}
  const journal={
    async read(key){return structuredClone(rows.get(key)??null)},
    async commit(key,expected,value,current=()=>true) {
      const state=value.checkpoint.state
      faults.before?.(state)
      if (faults.error===state) throw Error('Storage failure')
      if ((rows.get(key)?.version??0)!==expected || !current()) return false
      rows.set(key,structuredClone({version:expected+1,value}))
      versions.push(state)
      faults.after?.(state)
      return true
    }
  }
  const peer={response:{id,ok:true},project:{ok:true,project:{id,folders:[{path:form.canonical}]}},
    checkout:{ok:true,body:{},revision:4},binding:bound}
  const action=(kind,result)=>(...args)=>{
    calls.push([kind,...args])
    return typeof peer[result]==='function'?peer[result](...args):peer[result]
  }
  const open=(options={})=>projectSetup(policy,{key:'intent1',journal,current:()=>state,
    post:action('POST','response'),put:action('PUT','binding'),project:action('GET','project'),
    checkouts:action('LIST','checkout'),...options})
  return {open,state,calls,faults,versions,peer,rows,stored:()=>rows.values().next().value,
    log:()=>calls.map(([kind])=>kind),count:k=>calls.filter(([kind])=>kind===k).length}
}

test('reserve first, retain the ID before bind, keep separate keys and local outcomes',jsOnly,async()=>{
  const a=lab(),first=a.open(),other=a.open()
  const input={...form}
  const one=first.create(input),two=other.create({...form,path:'/other'})
  input.path='/swapped'
  assert.deepEqual(await first.create(form),{action:'Wait'})
  const result=await one
  assert.equal(result.state,'Bound')
  assert.equal(result.confirmed,true)
  assert.deepEqual(result.form,form)
  assert.deepEqual(await two,{action:'Check'})
  assert.deepEqual(a.versions,['CreatingRemote','Created','Binding','Bound'])
  assert.deepEqual(a.calls,[['POST',form,false],['GET',id],['LIST',id],['PUT',id,'host1',form.canonical,undefined]])
  assert.deepEqual(await a.open().create(form),{action:'Check'})
  a.peer.checkout={ok:true,body:{host1:{path:form.canonical}}}
  assert.equal((await a.open().inspect()).action,'Use')
  assert.equal(a.count('POST'),1)
  assert.equal(a.count('PUT'),1)
  const b=lab(true)
  const local=await b.open().create(form)
  assert.equal(local.state,'LocalReady')
  assert.equal((await b.open().inspect()).action,'Use')
  assert.deepEqual(b.log(),['POST','GET'])
  b.peer.project.project.folders=[{path:'/different'}]
  assert.equal((await b.open().inspect()).action,'Check')
})

test('incomplete creation never guesses by name or writes through a placeholder',jsOnly,async()=>{
  for (const local of [true,false]) for(const response of [
    null,{}, {ok:false,status:500},()=>{throw Error('lost')},
    ...[null,undefined,'',' ','undefined','null','../id','1234','abcdef01234Z','abcdef012345\n',1].map(id=>({ok:true,id}))
  ]) {
    const a=lab(local)
    a.peer.response=response
    const result=await a.open().create(form)
    assert.equal(result.state,local?'UnknownLocal':'UnknownRemote')
    assert.equal(result.projectId,'')
    a.state.opening='o2'
    for(const fn of ['inspect','repair','create']) assert.equal((await a.open()[fn](form)).action,'Check')
    assert.deepEqual(a.log(),['POST'])
  }
  const a=lab()
  a.peer.response=refused
  assert.equal((await a.open().create(form)).state,'Rejected')
  assert.deepEqual(a.log(),['POST'])
  await assert.rejects(a.open({key:'other'}).create({...form,repository:'clone'}),TypeError)
})

test('GET after a lost or malformed PUT proves the mapping, never the author',jsOnly,async()=>{
  for(const failure of [null,{ok:false,status:500},()=>{throw Error('lost')},
    {ok:true,body:{}},{ok:true,body:{path:'/wrong'}},{ok:true,body:null}]) {
    const a=lab()
    a.peer.binding=failure
    const result=await a.open().create(form)
    assert.equal(result.state,'Checking')
    assert.equal(result.projectId,id)
    assert.deepEqual(result.form,form)
    a.state.opening='restored'
    const controller=a.open({conditional:true})
    a.peer.checkout={ok:false,status:403}
    assert.equal((await controller.inspect()).assignment,'Unclear')
    a.peer.checkout={ok:true,body:{host2:{path:form.canonical}},revision:6}
    assert.equal((await controller.repair()).assignment,'Missing')
    a.peer.checkout.body.host1={path:'/another'}
    assert.equal((await controller.inspect()).state,'Conflict')
    a.peer.checkout.body.host1.path=form.canonical
    const found=await controller.inspect()
    assert.equal(found.action,'Use')
    assert.equal(found.state,'Verified')
    assert.equal(found.confirmed,false)
    a.peer.checkout.body.host1.path='/other'
    assert.equal((await controller.inspect()).action,'Conflict')
    assert.equal(a.count('PUT'),1)
    assert.equal(a.count('POST'),1)
  }
})

test('explicit repair uses a proved refusal and fresh conditional write to the same project',jsOnly,async()=>{
  const a=lab()
  a.peer.binding=refused
  const denied=await a.open().create(form)
  assert.equal(denied.state,'Unbound')
  assert.equal(denied.projectId,id)
  a.state.opening='new'
  a.peer.binding=bound
  assert.equal((await a.open().repair()).action,'Check')
  const safe=a.open({conditional:true})
  delete a.peer.checkout.revision
  assert.equal((await safe.repair()).action,'Check')
  a.peer.checkout.revision=6
  assert.equal((await safe.inspect()).action,'Check')
  assert.equal(a.count('PUT'),1)
  const outcomes=await Promise.all([safe.repair(),a.open({conditional:true}).repair()])
  assert.deepEqual(outcomes.map(r=>r.action).sort(),['Bound','Check'])
  assert.equal(a.count('PUT'),2)
  assert.deepEqual(a.calls.at(-1),['PUT',id,'host1',form.canonical,6])
  assert.equal(a.count('POST'),1)
  const b=lab()
  b.peer.checkout.body.host1={path:'/other'}
  assert.equal((await b.open().create(form)).action,'Conflict')
  assert.equal(b.count('PUT'),0)
})

test('attempt and generation remain pinned across every boundary, including before dispatch',jsOnly,async()=>{
  for (const [field,newValue,action] of [['grant','g2','Refresh'],['revision',3,'Refresh'],
      ['daemon','d2','Drop'],['registration','d2','Drop'],['instance','T2','Drop'],['opening','ABA','Drop'],
      ['trace','B','Drop'],['account','other','Drop'],['access','Denied','Block'],['access',null,'Block']]) {
    for (const stage of ['CreatingRemote','Created','Binding']) {
      const a=lab(),ctrl=a.open()
      a.faults.after=state=>{if(state===stage)a.state[field]=newValue}
      assert.deepEqual(await ctrl.create(form),{action},field)
      assert.equal(a.count('POST'),stage==='CreatingRemote'?0:1)
      assert.equal(a.count('PUT'),0)
    }
  }
  const a=lab(),ctrl=a.open(),defer=pending(),entered=pending()
  a.peer.response=()=>{entered.resolve();return defer.promise}
  const answer=ctrl.create(form)
  await entered.promise
  ctrl.close()
  defer.resolve({ok:true,id})
  assert.deepEqual(await answer,{action:'Drop'})
  assert.deepEqual(a.log(),['POST'])
  assert.equal(a.stored().value.checkpoint.data.projectId,id)
  assert.deepEqual(await ctrl.inspect(),{action:'Drop'})
  assert.equal((await a.open().inspect()).action,'Check')
  assert.equal(a.count('PUT'),0)
})

test('storage failures and restart do not replay effects, including after a durable reserve',jsOnly,async()=>{
  for(const stage of ['CreatingRemote','Created','Binding','Bound']) {
    const a=lab()
    a.faults.error=stage
    await assert.rejects(a.open().create(form),/Storage failure/)
    const log=a.log()
    assert.equal(log.includes('POST'),stage!=='CreatingRemote')
    assert.equal(log.includes('PUT'),stage==='Bound')
    a.faults.error=null
    if (stage==='Bound') a.peer.checkout.body.host1={path:form.canonical}
    const after=await a.open().inspect()
    assert.equal(after.action,stage==='CreatingRemote'?'Missing':stage==='Bound'?'Use':'Check')
    if (stage!=='CreatingRemote') assert.deepEqual(await a.open().create(form),{action:'Check'})
    assert.equal(a.count('POST'),Number(stage!=='CreatingRemote'))
    assert.equal(a.count('PUT'),Number(stage==='Bound'))
  }
  const a=lab()
  a.faults.before=()=>{a.state.access='Denied'}
  assert.deepEqual(await a.open().create(form),{action:'Block'})
  assert.equal(a.rows.size,0)
  assert.deepEqual(a.log(),[])
})

test('recover the submitted form by intent without any side effect',jsOnly,async()=>{
  const a=lab()
  const first=a.open()
  assert.deepEqual(await first.saved(),{action:'Missing'})
  a.peer.binding=null
  await first.create(form)
  const log=a.log()
  first.close()
  assert.deepEqual(await first.saved(),{action:'Drop'})
  a.state.opening='new'
  const recovered=await a.open().saved()
  assert.equal(recovered.state,'Checking')
  assert.equal(recovered.projectId,id)
  assert.deepEqual(recovered.form,form)
  assert.ok(Object.isFrozen(recovered.form))
  assert.deepEqual(await a.open({key:'another'}).saved(),{action:'Missing'})
  a.state.access='Denied'
  assert.deepEqual(await a.open().saved(),{action:'Block'})
  assert.deepEqual(a.log(),log)
  const b=lab()
  b.state.access='Allowed'
  assert.deepEqual(await b.open({journal:{commit:async()=>({ok:true})}}).create(form),{action:'Check'})
  assert.deepEqual(b.log(),[])
})

test('a concurrent assignment between GET and a conditional repair cannot be overwritten',jsOnly,async()=>{
  const a=lab()
  a.peer.binding=refused
  const initial=await a.open().create(form)
  assert.equal(initial.state,'Unbound')
  assert.equal(a.count('POST'),1)
  const client=a.open({conditional:true})
  let observed
  a.peer.binding=(projectId,daemon,path,expected)=>{
    observed={projectId,daemon,path,expected}
    // A different client changes the revision immediately before the write.
    a.peer.checkout={ok:true,revision:5,body:{host1:{path:'/other'}}}
    return expected===5?bound:{ok:false,status:412,refused:true}
  }
  const stale=await client.repair()
  assert.deepEqual(observed,{projectId:id,daemon:'host1',path:form.canonical,expected:4})
  assert.equal(stale.state,'Unbound')
  const result=await client.inspect()
  assert.equal(result.action,'Conflict')
  assert.equal(a.peer.checkout.body.host1.path,'/other')
  assert.equal((await client.repair()).action,'Conflict')
  assert.equal(a.count('PUT'),2)
  assert.equal(a.count('POST'),1)
})

test('a stale inspection cannot publish or release a write, even across an identical path',jsOnly,async()=>{
  const a=lab()
  a.peer.binding=null
  await a.open().create(form)
  const entered=pending(),defer=pending()
  a.peer.checkout=()=>{entered.resolve();return defer.promise}
  const earlier=a.open().inspect()
  await entered.promise
  a.peer.checkout={ok:true,body:{host1:{path:'/other'}}}
  assert.equal((await a.open().inspect()).state,'Conflict')
  defer.resolve({ok:true,body:{host1:{path:form.canonical}}})
  assert.deepEqual(await earlier,{action:'Check'})
  assert.equal(a.stored().value.checkpoint.state,'Conflict')
  a.peer.project.project.id='other'
  const before=a.count('LIST')
  assert.equal((await a.open().inspect()).action,'Check')
  assert.equal(a.count('LIST'),before)
  a.stored().value.checkpoint.data.projectId='null'
  await assert.rejects(a.open().inspect(),/Invalid project binding/)
  a.stored().value.address.registration='r2'
  await assert.rejects(a.open().inspect(),/Wrong project intent/)
  assert.equal(a.count('PUT'),1)
})
