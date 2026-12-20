import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,appendFileSync,rmSync} from 'node:fs'
import {after} from 'node:test'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createReference} from './reference/native.mjs'
import {compileFirst} from './first.mjs'

const {ALULA_JS:js,CANOPUS:repo} = process.env
const check = (name,run)=>test(name,{skip:(!js || !repo) && 'Requires CANOPUS and ALULA_JS'},run)
const tree = path=>JSON.parse(readFileSync(new URL(path+'.json',import.meta.url)))
const trees = {admission:tree('policy/admission'),request:tree('policy/request'),effect:tree('policy/effect'),
  workspace:tree('workspace/workspace')}
const load = name=>import(pathToFileURL(resolve(js,'src',name+'.mjs')))
let policy,native,build
if (js && repo) {
  const {loadDecision} = await load('index')
  const {loadSession} = await load('session')
  const {assertContract}=await load('contract')
  build = set=>compileFirst({loadDecision,loadSession,assertContract},set)
  policy = build(trees)
  const dir = mkdtempSync(join(tmpdir(),'first port '))
  after(()=>rmSync(dir,{force:true,recursive:true}))
  const path = createReference(repo,dir)
  appendFileSync(path,'\nexport {nameFromText,environmentDaemon,normalizeRoute,daemonTurnProblem,daemonAgentAllowed,hasDaemonSource}\n')
  native = {...await import(pathToFileURL(path)),placeholder:'sessions.new_name_placeholder'}
}
const tick = ()=>new Promise(done=>setImmediate(done))
const gate = ()=>Promise.withResolvers()
const data = ()=>({text:'First message 💡',images:[{id:'x',name:'a.png',file:new Blob(['pixels'])}],urgent:true,asText:true})
const local = {id:'local',status:'online',registration:'hub',transport:'local'}
const remote = {id:'r',status:'online',registration:'one',transport:'direct',agents:[{id:'c',available:true}]}
function fixture(overrides={}) {
  const draft = {id:'A',draft:true,agent:'c',route:'interactive',projectId:'p',project:'Project',folder:'/repo',
    ...overrides}
  const project = {id:'p',incarnation:'p1',defaultDaemon:'r',daemonSources:{local:'/repo',r:'/tmp/repo'},
    folders:[{path:'/repo',repo:true,branch:'main'},{path:'/plain',repo:false}]}
  return {draft,allowed:true,generation:'g',incarnation:'a1',version:1,catalogKey:'model/1',registry:'Known',
    checkout:'Ready',projects:[project],daemons:structuredClone([local,remote]),selectionAvailable:true,reuseAvailable:true}
}
function rig(live=fixture(),overrides={}) {
  const calls = []
  let counter=0
  const ids = ()=>'id-'+(++counter)
  const ports = {
    reserve(){ const clientTurn=ids(); return {clientTurn,id:ids()} },
    create(){return true}, handoff(){return true}, waitFor(){return false},...overrides
  }
  const run = policy.open({native,read:trace=>trace===live.draft?.id?live:null,
    ...Object.fromEntries(Object.entries(ports).map(([name,fn])=>[name,params=>{
      calls.push([name,params])
      return fn(params)
    }]))})
  const events = name=>calls.filter(([kind])=>kind===name).map(([,v])=>v)
  return {run,live,calls,events,order:()=>calls.map(([kind])=>kind),send:(cmd=data())=>run.send('A',cmd)}
}

function original(live,cmd) {
  const calls=[]
  const ui={projects:live.projects,availableDaemons:live.daemons,daemonsLoaded:true,historyPending:new Set(),
    interruptPending:new Set(),restoreQueued:new Set(),handoffStatus:new Map()}
  const host=native.nativeHost({
    ui,model:{sessions:{A:live.draft}},
    addDelivery(event){calls.push(event);return true},
    send(...args){calls.push(args);return true},
    watchCreated(){},
    sendMessage(...args){calls.push(args);return true}
  })
  assert.equal(host.send('A',cmd.text,cmd.images,cmd.urgent,cmd.asText),true)
  assert.equal(calls.length,3)
  return calls
}

check('compare the entire session_created payload and reserved first call to the pinned handler',async()=>{
  let count=0
  for (const daemonId of ['','local','r'])
    for (const worktree of [undefined,false,true])
      for (const folder of ['','/plain','/repo'])
        for (const route of ['interactive','planning'])
          for (const reuse of [false,true]) {
            const live = fixture({daemonId,folder,route,worktree,environmentPath:reuse?'/keep':'',
              sourceBranch:'origin/main',branch:'current',source:{family:'c',model:'m',effort:'low'},
              agentProfile:'p',lifecycleOwner:'root',approvals:{c:'read'}})
            const cmd=data()
            const [event,created,handed] = original(live,cmd)
            const {send,order,events}=rig(live)
            assert.equal(await send(cmd),true)
            assert.deepEqual(order(),['reserve','create','handoff'])
            const [saved]=events('reserve')
            const [actual]=events('create')
            const [out]=events('handoff')
            assert.equal(saved.text,event.input.text)
            assert.equal(await saved.images[0].file.text(),'pixels')
            assert.deepEqual(['session_created',actual.trace,0,actual.input],created)
            assert.equal(actual.input.creation_client,event.id)
            assert.deepEqual([out.trace,out.text,out.images,out.record,out.urgent,out.asText,''],handed)
            count++
          }
  assert.equal(count,108)
  for (const patch of [
    {project:'',projectId:'',folder:''},
    {source:{pool:'shared',level:'heavy'},parent:'B',daemonId:'local'},
    {originKind:'fork',sourceThread:'C',forkSequence:17},
    {originKind:'handoff',sourceThread:'D'}]) {
    const live=fixture(patch)
    const cmd={...data(),text:''}
    const [,[,,,input]]=original(live,cmd)
    const {send,events}=rig(live)
    assert.equal(await send(cmd),true)
    assert.deepEqual(events('create')[0].input,input)
  }
})

check('the application contract is checked before any send',()=>{
  for(const change of [
    t=>t.admission.machine='Other',
    t=>t.effect.revision++,
    t=>t.request.parties[0].id='other',
    t=>t.effect.parties[0].signals.find(s=>s.name==='begin').fields[0].name='other',
    t=>t.workspace.types.variants[0].cases.push({name:'Foreign'}),
    t=>t.effect.parties[0].signals.reverse() && t.effect.parties[0].signals.push({name:'newSignal'}),
    t=>t.request.input={fields:[]},
    t=>t.admission.states[0].rows[0].cond.right.name='Unsupported'
  ]) {
    const set = structuredClone(trees)
    change(set)
    assert.throws(()=>build(set),TypeError)
  }
})

check('each wait rechecks the actual draft, rights, implicit binding, project and selection',async()=>{
  for(const patch of [
    s=>s.allowed=false,s=>s.allowed=undefined,s=>s.version+=2,s=>s.generation='g2',s=>s.incarnation='A2',
    s=>s.catalogKey='model/2',s=>s.draft=null,s=>s.draft.archived=true,s=>s.draft.source={pool:'p',level:'light'},
    s=>s.draft.daemonId='local',s=>s.draft.agent='other',s=>s.daemons[1].agents=[],s=>s.daemons.pop(),
    s=>s.daemons[1].registration='new',s=>s.projects=[],s=>s.projects[0].incarnation='p2',
    s=>s.projects[0].defaultDaemon='local',s=>s.projects[0].folders=[],s=>s.daemons[1].status='offline',
    s=>s.reuseAvailable=false,s=>s.draft.environmentPath='',s=>s.selectionAvailable=false,
    s=>s.registry='Unavailable',s=>s.daemons[1].turn_compatibility={interactive:{message:'unavailable'}}
  ]) {
    const live=fixture({environmentPath:'/explicit'})
    live.registry='Loading'
    live.checkout='Working'
    const {send,order}=rig(live,{waitFor({phase}) {
      if (phase==='Loading') live.registry='Known'
      else if (phase==='Waiting') { patch(live); live.checkout='Ready' }
      else assert.fail(phase)
      return true
    }})
    assert.equal(await send(),false,String(patch))
    assert.deepEqual(order(),['waitFor','waitFor'],String(patch))
  }
})

check('loading and checkout preserve the captured files, single client and cancellation',async()=>{
  const live=fixture()
  live.registry='Loading'
  live.checkout='Working'
  const gates=[gate(),gate()]
  const {send,run,order,events}=rig(live,{waitFor:({phase})=>gates[phase==='Loading'?0:1].promise})
  const command=data()
  const pending=send(command)
  assert.equal(run.status('A').phase,'Loading')
  command.text='other'
  command.images[0].name='edited'
  assert.equal(await send(),false)
  live.registry='Known'
  gates[0].resolve(true)
  await tick()
  assert.equal(run.status('A').phase,'Waiting')
  live.checkout='Ready'
  gates[1].resolve(true)
  assert.equal(await pending,true)
  assert.equal(await send(),false)
  assert.equal(events('handoff')[0].text,data().text)
  assert.equal(events('handoff')[0].images[0].name,'a.png')
  assert.deepEqual(order(),['waitFor','waitFor','reserve','create','handoff'])
  const wait=gate()
  live.checkout='Working'
  const second=rig(live,{waitFor:()=>wait.promise})
  const late=second.send()
  assert.equal(second.run.cancel('A'),true)
  assert.equal(await late,false)
  live.checkout='Ready'
  wait.resolve(true)
  await tick()
  assert.deepEqual(second.order(),['waitFor'])
})

check('connect only once and retain explicit reuse even with a remote daemon',async()=>{
  for (const connected of [true,false]) {
    const live=fixture({daemonId:'r',environmentPath:'/explicit'})
    delete live.projects[0].daemonSources.r
    const {send,events,order}=rig(live,{waitFor({phase,daemonId}) {
      assert.equal(phase,'Connecting')
      assert.equal(daemonId,'r')
      if (connected) live.projects[0].daemonSources.r='/remote'
      return true
    }})
    assert.equal(await send(),connected)
    assert.equal(events('waitFor').length,1)
    if (connected) assert.equal(events('create')[0].input.environment_mode,'reuse')
    else assert.deepEqual(order(),['waitFor'])
  }
})

check('failing or stale local storage and changes between effects never advance the next effect',async()=>{
  for(const change of [()=>null,()=>{throw Error('full')},()=>({id:'',clientTurn:'t'})]) {
    const attempt=rig(fixture(),{reserve:change})
    assert.equal(await attempt.send(),false)
    assert.deepEqual(attempt.order(),['reserve'])
  }
  for(const stage of ['reserve','create','handoff']) {
    const live=fixture()
    const attempt=rig(live,{[stage](){live.allowed=false;return stage==='reserve'?{id:'x',clientTurn:'turn'}:true}})
    assert.equal(await attempt.send(),false)
    assert.equal(attempt.order().at(-1),stage)
  }
  for (const patch of [
    live=>live.daemons[1].registration='changed',
    live=>live.projects[0].incarnation='changed',
    live=>live.daemons[1].agents=[],
    live=>live.selectionAvailable=false
  ]) {
    const live=fixture()
    const attempt=rig(live,{handoff(){patch(live);return true}})
    assert.equal(await attempt.send(),false)
    const status=attempt.run.status('A')
    assert.equal(status.handoff,'Accepted')
    assert.equal(attempt.run.observe(status.evidence.registration.address,'accept'),false)
    assert.equal(attempt.run.observe(status.evidence.message.address,'accept'),false)
    assert.equal(await attempt.send(),false)
    assert.deepEqual(attempt.order(),['reserve','create','handoff'])
  }
  const refused=rig(fixture(),{create:()=>false})
  assert.equal(await refused.send(),false)
  assert.equal(refused.run.status('A'),null)
  assert.deepEqual(refused.order(),['reserve','create'])
})

check('unknown registration, early proof and independent effects never submit twice',async()=>{
  const lost=rig(fixture(),{create(){throw Error('lost')}})
  assert.equal(await lost.send(),null)
  const {registration:r,environment:w}=lost.run.status('A').evidence
  assert.equal(r.state,'Checking')
  assert.equal(w.state,'Checking')
  for (const k of Object.keys(r.address))
    assert.equal(lost.run.observe({...r.address,[k]:'wrong'},'accept'),false)
  assert.equal(lost.run.observe(r.address,'accept'),true)
  assert.equal(lost.run.observe(r.address,'accept'),false)
  assert.equal(lost.run.status('A').evidence.environment.state,'Checking')
  assert.equal(await lost.send(),false)
  assert.deepEqual(lost.order(),['reserve','create'])
  const early=rig(fixture(),{create({registration}) {
    assert.equal(early.run.observe(registration,'accept'),true)
    throw Error('response lost after notice')
  },handoff:()=>null})
  assert.equal(await early.send(),null)
  const status=early.run.status('A')
  assert.equal(status.evidence.registration.state,'Accepted')
  assert.equal(status.evidence.environment.state,'Pending')
  assert.equal(status.evidence.message.state,'Checking')
  assert.equal(status.handoff,'Unknown')
  const addresses = Object.values(status.evidence).map(x=>x.address)
  assert.equal(new Set(addresses.map(a=>a.operation)).size,3)
  assert.equal(early.run.observe(status.evidence.message.address,'absent'),true)
  assert.equal(early.run.status('A').evidence.environment.state,'Pending')
  assert.equal(await early.send(),false)
  assert.deepEqual(early.order(),['reserve','create','handoff'])
  early.live.incarnation='other'
  assert.equal(early.run.observe(addresses[1],'accept'),false)
  early.run.discard('A')
  assert.equal(early.run.status('A'),null)
})
