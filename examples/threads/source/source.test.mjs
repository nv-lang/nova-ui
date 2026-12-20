import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {repo,both,loadDecision,loadSession,readTree} from './support.mjs'
import {SHA} from '../create/reference/native.mjs'
import {policies} from '../create/interface.mjs'
import {compileSource} from './source-policy.mjs'
import {sourceProof} from './source-proof.mjs'
import {sourceRegistry} from './source-registry.mjs'
import {openSwitch} from './source-switch.mjs'
import {sourceReference} from './reference.mjs'
import {makeFixture,A,B,C,Pool} from './fixture.mjs'

let native,openReference,policy
const check=(name,run)=>test(name,both,run)
const tree=()=>({context:readTree('context/context'),route:readTree('policy/route'),attempt:readTree('policy/attempt')})
let contract
before(async()=>{
  if (both.skip) return
  const {assertContract}=await import(pathToFileURL(resolve(process.env.ALULA_JS,'src/contract.mjs')))
  contract=policies({loadDecision,loadSession,assertContract})
  policy=compileSource(contract,tree())
  const dir=mkdtempSync(join(tmpdir(),'native selection '))
  after(()=>rmSync(dir,{force:true,recursive:true}))
  const archive=join(dir,'web.tar')
  execFileSync('git',['-C',repo,'archive','--format=tar','-o',archive,SHA,'src/web'])
  execFileSync('tar',['-xf',archive],{cwd:dir})
  writeFileSync(join(dir,'package.json'),'{"type":"module"}')
  const service=join(dir,'src','source-native.mjs')
  const reference=join(dir,'original.mjs')
  sourceReference(repo,reference)
  // Files are in src/web in the archive. The browser prefix is native/.
  writeFileSync(service,readFileSync(new URL('./source-native.mjs',import.meta.url),'utf8').replaceAll("'./native/","'./web/"))
  native=(await import(pathToFileURL(service))).native
  openReference=(await import(pathToFileURL(reference))).openReference
})

const model=(patch={})=>({sessions:{A:{id:'A',agent:'codex',incarnation:'A1',state:'idle',
  route:'interactive',projectId:'p',source:A,lastStep:2,messages:[{role:'user',turn:'old'}],...patch}}})
function rig(mode='guarded',patch={},registry) {
  const env=makeFixture(native,model(patch))
  const driver=mode==='original'?openReference(env.ports):openSwitch(env.ports,policy,{guarded:mode==='guarded',registry})
  const pick=(source=B)=>driver.handlers.onSource('A',source)
  const send=(images=[],asText=false)=>driver.handlers.onSend('A','hello',images,false,asText)
  const notify=(kind,input,address,trace='A')=>{
    const e={kind,input,trace}
    if (mode!=='guarded') env.project(e)
    return driver.notice(e,address)
  }
  const state=()=>{
    const item=env.ui.handoffStatus.get('A')
    const handoff=item?{...item}:null
    if (handoff) delete handoff.finish
    return structuredClone({model:env.read(),probe:env.ui.modelProbes.get('A'),handoff,calls:env.calls,
      approvals:driver.approvals('A')})
  }
  const messages=()=>env.commands.filter(c=>c.command.kind==='user_message')
  const address=()=>driver.status('A')?.address
  return {...env,driver,pick,send,notify,state,messages,address}
}
const pair=patch=>[rig('original',patch),rig('candidate',patch)]
const equal=([left,right])=>assert.deepEqual(right.state(),left.state())
const tick=()=>new Promise(done=>setImmediate(done))
const images=()=>[{name:'one.png',blob:new Blob(['one'])},{name:'two.png',blob:new Blob(['two'])}]

check('the selection adapter detects incompatible expected arguments before effects',()=>{
  for(const edit of [
    t=>t.context.machine='Wrong',
    t=>t.attempt.revision=2,
    t=>t.route.types.variants[0].cases.push({name:'Unspecified'}),
    t=>t.attempt.parties[0].id='other'
  ]) {
    const changed=tree()
    edit(changed)
    assert.throws(()=>compileSource(contract,changed),TypeError)
  }
})

check('compare the real onSource and applyDeferredSource on all busy gates, pool and planning',async()=>{
  for(const route of ['planning','interactive']) for(const gate of ['free','answering','permission','workspace','question','restore','interrupt'])
    for(const source of [B,C,Pool,{family:'codex',model:'other'},A]) {
      const pages=pair({route})
      for(const env of pages) {
        if (gate==='answering'||gate==='permission') env.patch({state:gate})
        if (gate==='workspace') env.patch({workspaceState:'opening'})
        if (gate==='question') env.patch({pendingQuestion:{id:'1'}})
        if (gate==='restore') env.ui.historyPending.add('A')
        if (gate==='interrupt') env.ui.interruptPending.add('A')
        env.pick(source)
      }
      equal(pages)
      for(const env of pages) {
        env.patch({state:'idle',pendingQuestion:null,workspaceState:''})
        env.ui.historyPending.clear()
        env.ui.interruptPending.clear()
        env.driver.drain()
      }
      equal(pages)
      if (source===Pool) {
        for(const env of pages) {
          env.notify('session_source',Pool)
          assert.equal(await env.send(),true)
          assert.equal(env.messages().length,1)
        }
        equal(pages)
      }
    }
})

check('native direct session_agent rollback and cancelled model changes',()=>{
  for(const offline of [true,false]) {
    const pages=pair()
    for (const env of pages) {
      env.control.offline=offline
      env.driver.handlers.onSwitchAgent('A','nova')
      assert.equal(env.read().sessions.A.switchingTo,offline?'':'nova')
    }
    equal(pages)
  }
  const sessions=pair({state:'cancelled'})
  for(const env of sessions) env.pick({...A,model:'another'})
  equal(sessions)
  assert.equal(sessions[0].state().handoff.phase,'selected')
})

check('exact order and arguments through preparing, next choice, approval queue, cancel and late source',async()=>{
  for(const ending of ['notice','offline','timeout','error','lost','missing']) {
    const pages=pair()
    const waits=pages.map(env=>{
      env.pick()
      env.control.offline=ending==='offline'
      env.control.fail=ending==='lost'
      const pending=env.send(images(),true)
      return pending
    })
    await tick()
    equal(pages)
    for(const env of pages) {
      const [{command}]=env.messages()
      assert.deepEqual(command.input,{turn:'id-3',text:'hello',images:[{name:'one.png',n:1},{name:'two.png',n:2}],
        handoff:B,as_text:true})
      if (ending==='offline'||ending==='lost') continue
      env.driver.handlers.onApproval('A','codex','first')
      env.driver.handlers.onApproval('A','codex','second')
      env.pick(C)
      env.notify('handoff_progress',{phase:'compacting'})
      env.driver.handlers.onCancel('A')
      if (ending==='timeout') assert.ok(env.fire(370000))
      else if (ending==='notice') env.notify('session_source',B)
      else env.notify('error',ending==='missing'?{}:{client_id:command.id})
    }
    const results=await Promise.all(waits)
    equal(pages)
    assert.deepEqual(results,Array(2).fill(ending==='notice'))
    assert.equal(pages[0].messages().length,1)
  }
})

check('changing the selection during upload used to send the old source and both files',async()=>{
  const pages=pair()
  for (const env of pages) {
    env.control.pause=true
    env.pick(B)
    const sent=env.send(images())
    env.pick(C)
    env.control.pause=false
    env.release()
    await tick()
    assert.equal(env.calls.filter(c=>c[0]==='post').length,2)
    assert.equal(env.messages().length,1)
    assert.deepEqual(env.messages()[0].command.input.handoff,B)
    assert.deepEqual(env.state().handoff.source,B)
    env.notify('session_source',B)
    assert.equal(await sent,true)
  }
  equal(pages)
})

check('the guarded host stops before the next POST, reservation or wire event',async()=>{
  for (const change of [
    e=>e.pick(C), e=>{e.pick(C);e.pick(B)}, e=>e.driver.handlers.onCancel('A'),
    e=>e.control.allow=false,e=>e.control.permit='Unavailable',e=>e.control.rights++,
    e=>e.control.registration='different',e=>e.control.catalog='v2',e=>e.control.generation='g2',
    e=>e.control.removed=B.model,e=>e.patch({runtime:'replaced'}),e=>e.patch({projectId:'p2'}),
    e=>e.patch({incarnation:'A2'}),e=>e.patch({archived:true}),e=>e.patch({state:'permission'}),
    e=>e.patch({workspaceState:'closing'}),e=>e.ui.historyPending.add('A'),e=>e.ui.interruptPending.add('A')
  ]) {
    const env=rig()
    env.pick()
    env.control.pause=true
    const pending=env.send(images())
    assert.equal(await env.send(),false)
    change(env)
    env.control.pause=false
    env.release()
    assert.equal(await pending,false,String(change))
    assert.equal(env.calls.filter(c=>c[0]==='post').length,1,String(change))
    assert.equal(env.records.length,0)
    assert.equal(env.messages().length,0)
  }
  for (const change of [e=>e.control.allow=false,e=>e.pick(C),e=>e.control.registration='new']) {
    const env=rig()
    env.pick()
    env.control.afterStore=()=>change(env)
    assert.equal(await env.send(),false)
    assert.equal(env.records.length,1)
    assert.equal(env.messages().length,0)
    assert.equal(env.calls.at(-1)[0],'failed')
  }
})

check('a successful source change and message receipt are independent in both orders',async()=>{
  for (const accepted of [true,false]) for (const switched of [true,false])
    for (const first of ['source','message']) {
      const env=rig()
      env.pick()
      const pending=env.send()
      const a=env.address()
      const source=()=>switched?env.notify('session_source',B,a):env.notify('error',{client_id:a.client,operation:'source'},a)
      const message=()=>env.notify('message_delivery',{client_id:a.client,accepted},a)
      const [one,two]=first==='source'?[source,message]:[message,source]
      assert.equal(one(),true)
      assert.equal(one(),false)
      assert.equal(env.driver.status('A').answer,null)
      assert.equal(await env.send(),false)
      assert.equal(two(),true)
      assert.equal(await pending,accepted)
      assert.equal(two(),false)
      const expected=accepted ? switched?'Complete':'DeliveredOnly' : switched?'SelectedOnly':'Rejected'
      assert.equal(env.driver.status('A').answer,expected)
      assert.equal(env.messages().length,1)
    }
})

check('unrelated, duplicate and ambiguous receipts cannot release a later B selection',async()=>{
  const e=rig()
  e.pick()
  const send=e.send()
  const old=e.address()
  const message={client_id:old.client,accepted:true}
  for (const key of Object.keys(old)) {
    assert.equal(e.notify('message_delivery',message,{...old,[key]:'other'}),false,key)
    assert.equal(e.notify('session_source',B,{...old,[key]:'other'}),false,key)
  }
  assert.equal(e.notify('message_delivery',{accepted:true},old),false)
  assert.equal(e.notify('message_delivery',{client_id:old.client},old),false)
  assert.equal(e.notify('message_delivery',message,old,'B'),false)
  assert.equal(e.notify('session_source',{...B,client_id:'different'},old),false)
  assert.equal(e.notify('session_source',C,old),false)
  assert.equal(e.notify('session_source',B),false)
  assert.equal(e.notify('error',{},old),false)
  e.pick(C)
  e.pick(B)
  e.driver.handlers.onApproval('A','codex','allow')
  e.driver.handlers.onCancel('A')
  assert.equal(e.notify('session_source',B,old),true)
  assert.equal(e.notify('message_delivery',message,old),true)
  assert.equal(await send,true)
  assert.equal(e.events.length,0)
  assert.deepEqual(e.state().handoff,{phase:'deferred',source:B})
  assert.equal(e.commands.filter(c=>c.command.kind==='session_setting').length,0)
  e.driver.drain()
  const later=e.send()
  const address=e.address()
  assert.notEqual(address.revision,old.revision)
  assert.notEqual(address.client,old.client)
  assert.equal(e.notify('session_source',B,old),false)
  assert.equal(e.notify('message_delivery',message,address),false)
  assert.equal(e.driver.status('A').state,'Sent')
  assert.equal(e.notify('session_source',B,address),true)
  assert.equal(e.notify('message_delivery',{client_id:address.client,accepted:true},address),true)
  assert.equal(await later,true)
  assert.equal(e.messages().length,2)
})

check('timeout blocks a second message until the missing, correlated result arrives',async()=>{
  for(const lost of ['source','message','both']) {
    const e=rig()
    e.pick()
    const pending=e.send()
    const a=e.address()
    const source=()=>e.notify('session_source',B,a)
    const message=()=>e.notify('message_delivery',{client_id:a.client,accepted:true},a)
    if (lost==='message') source()
    if (lost==='source') message()
    assert.equal(e.fire(370000),true)
    assert.equal(await pending,null)
    e.pick(C)
    assert.equal(await e.send(),false)
    if (lost!=='message') assert.ok(source())
    if (lost!=='source') assert.ok(message())
    assert.equal(e.messages().length,1)
    assert.equal(e.driver.status('A').answer,'Complete')
    assert.deepEqual(e.state().handoff,{phase:'deferred',source:C})
    assert.deepEqual(e.calls.filter(([name])=>name==='resolved'),[['resolved','A',a.client,true]])
  }
})

check('two competing selections share a revision, and a revoked attempt cannot apply later approvals',async()=>{
  const registry=sourceRegistry(policy.attempts)
  const left=rig('guarded',{},registry)
  const right=rig('guarded',{},registry)
  left.pick()
  right.pick()
  assert.equal(await left.send(),false)
  assert.equal(left.messages().length,0)
  const pending=right.send()
  right.driver.handlers.onApproval('A','codex','mode')
  const addr=right.address()
  left.pick()
  assert.equal(await left.send(images()),false)
  assert.equal(left.records.length,0)
  assert.equal(left.calls.filter(c=>c[0]==='post').length,0)
  right.control.allow=false
  assert.ok(right.notify('session_source',B,addr))
  assert.ok(right.notify('message_delivery',{client_id:addr.client,accepted:true},addr))
  assert.equal(await pending,false)
  assert.equal(right.events.length,0)
  assert.equal(right.commands.filter(c=>c.command.kind==='session_setting').length,0)
  assert.equal(right.messages().length,1)
})

check('changing the active runtime during handoff revokes the projection of the old proof',async()=>{
  const e=rig()
  e.pick()
  const pending=e.send()
  const address=e.address()
  e.patch({runtime:'unexpected-replacement'})
  assert.ok(e.notify('session_source',B,address))
  assert.ok(e.notify('message_delivery',{client_id:address.client,accepted:true},address))
  assert.equal(await pending,false)
  assert.equal(e.driver.status('A').answer,'Complete')
  assert.deepEqual(e.events,[])
  assert.equal(e.read().sessions.A.agent,'codex')
})

check('restart cancels unissued reservations and reconciles issued commands by original address',()=>{
  const proof=sourceProof(policy.attempts)
  const address={generation:'g',trace:'a',incarnation:'t',project:'p',registration:'r',
    from:'a-1',to:'b-1',source:'B',catalog:'models',permission:2,revision:3,attempt:'x',client:'one'}
  const begin=proof.begin(address)
  const reserved=proof.advance(begin,'reserve')
  for (const row of [begin,reserved]) assert.equal(proof.recover(row).answer,'NotSent')
  const issued=proof.advance(reserved,'issue')
  const recovered=proof.recover(JSON.parse(JSON.stringify(issued)))
  assert.equal(recovered.checkpoint.state,'Checking')
  assert.equal(proof.advance(recovered,'issue'),null)
  const later={...address,attempt:'y',client:'two',revision:5}
  const changed=proof.observe(recovered,address,'switched')
  assert.equal(changed.answer,null)
  const again=proof.recover(structuredClone(changed))
  assert.equal(again.checkpoint.state,'AwaitMessage')
  assert.equal(proof.observe(again,address,'switched'),null)
  assert.equal(proof.observe(again,later,'received'),null)
  assert.equal(proof.observe(again,address,'received').answer,'Complete')
  assert.throws(()=>proof.recover({...issued,address:later}),TypeError)
  const fake=structuredClone(issued)
  fake.checkpoint.tree+=' '
  assert.throws(()=>proof.recover(fake),TypeError)
})
