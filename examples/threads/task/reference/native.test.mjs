import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {repo,scratch} from '../../source/support.mjs'
import {createTaskReference} from './native.mjs'

const only={skip:!repo && 'Set CANOPUS to a repository containing bcc6b5fb'}
let clean
async function open(t,mutation) {
  if (mutation===undefined && clean) return clean
  const dir=scratch(t)
  const path=createTaskReference(repo,dir,{mutation})
  const code=readFileSync(path,'utf8')
  assert.throws(()=>createTaskReference(repo,dir),/empty directory/)
  assert.equal(readFileSync(path,'utf8'),code)
  const {taskHost}=await import(pathToFileURL(path))
  if (mutation===undefined) clean=taskHost
  return taskHost
}

const draft=(manualDraft='A',props={})=>({
  id:'s',projectId:'Alpha',route:'planning',routeState:{manualDraft},state:'idle',lastStep:18,...props
})
function host(factory,ok=true) {
  const events=[],flashes=[],asks=[]
  function h(doc,tag,attributes) {
    const handlers=new Map()
    return {...attributes,tag,value:'',textContent:attributes.text,
      addEventListener(name,fn) {
        assert.equal(handlers.has(name),false)
        handlers.set(name,fn)
      },
      fire(name='click') { return handlers.get(name)() }}
  }
  const view=factory({
    doc:{},h,t:key=>key,box:{},ctx:{newId:()=>'cmd-'+(events.length+1),now:()=>42},
    projectsUi:{confirm:options=>new Promise(answer=>asks.push({options,answer}))},
    transport:{send:event=>{events.push(event);return ok}},flash:key=>flashes.push(key)
  })
  const {text}=view.controls
  return {...view,...view.controls,events,flashes,asks,edit(value) { text.value=value; text.fire('input') }}
}
const event=(kind,input)=>({id:'cmd-1',trace:'s',step:19,kind,input,time:42})
const start=base=>event('task_draft_start',{base,legacy:base===null,confirmed:true})

const controls={
  async staleBase(factory) {
    const h=host(factory)
    h.show(draft())
    h.edit('edited')
    await h.save.fire()
    assert.deepEqual(h.events,[event('task_draft_save',{base:'A',text:'edited'})],'save.base')
  },
  wrongLegacy(factory) {
    const h=host(factory)
    h.show(draft(''))
    assert.equal(h.start.disabled,true)
    // Probe the app handler directly. The real button is disabled here.
    h.handlers.onStartTaskDraft('s','')
    assert.deepEqual(h.events,[start('')],'legacy.null')
  },
  async wrongStep(factory) {
    const h=host(factory)
    h.show(draft())
    const click=h.start.fire()
    h.asks[0].answer(true)
    await click
    assert.equal(h.events[0].step,19,'send.step')
  },
  async releaseOnlyRoute(factory) {
    const h=host(factory)
    h.show(draft())
    h.edit('B')
    await h.save.fire()
    assert.ok(h.pending('s'))
    h.receive({trace:'s',kind:'error',input:{code:'something_else'}})
    assert.equal(h.pending('s'),false,'pending.error')
  },
  sendNumber(factory) {
    const h=host(factory)
    const button=h.show(draft(null,{routeStep:-1,indexTaskState:'active',indexTaskNumber:'038'}))
    button.fire()
    assert.deepEqual(h.events,[event('route_task_close',{})],'close.trace')
  },
  wrongProposal(factory) {
    const h=host(factory)
    h.show(draft())
    assert.equal(h.handlers.onOwnerAction('s','finish_task'),true)
    assert.deepEqual(h.events,[event('owner_action',{action:'finish_task',proposal:0})],'finish.offer')
  },
  wrongRequest(factory) {
    const h=host(factory)
    h.show(draft())
    const answer={request:'mcp-7',answers:[{index:0,selected:['Принять результат и закрыть задачу']}]}
    assert.equal(h.handlers.onAnswer('s',structuredClone(answer)),true)
    assert.deepEqual(h.events,[event('question_answer',answer)],'finish.answer')
  },
  async staleEdit(factory) {
    const h=host(factory)
    h.show(draft())
    h.edit('mine')
    h.show(draft('their edit'))
    const click=h.save.fire()
    h.edit('another edit')
    h.asks[0].answer(true)
    await click
    assert.equal(h.events.length,0,'save.edit')
  }
}
for (const [name,check] of Object.entries(controls)) test('anchored control '+name,only,async t=>{
  await check(await open(t))
  const mutant=await open(t,name)
  const id={staleBase:'save.base',wrongLegacy:'legacy.null',wrongStep:'send.step',
    releaseOnlyRoute:'pending.error',sendNumber:'close.trace',staleEdit:'save.edit',
    wrongProposal:'finish.offer',wrongRequest:'finish.answer'}[name]
  await assert.rejects(async()=>check(mutant),err=>
    err.code==='ERR_ASSERTION' && err.message.split('\n')[0]===id)
})

test('an owner action and a reply are two separate operations with no direct close',only,async t=>{
  const factory=await open(t)
  for (const result of [true,false]) {
    const h=host(factory,result)
    h.show(draft())
    assert.equal(h.handlers.onOwnerAction('s','finish_task'),result)
    const answer={request:'mcp-7',skipped:false,answers:[{index:0,selected:['Слить изменения'],other:''}]}
    assert.equal(h.handlers.onAnswer('s',structuredClone(answer)),result)
    assert.deepEqual(h.events,[event('owner_action',{action:'finish_task',proposal:0}),
      {...event('question_answer',answer),id:'cmd-2'}])
  }
})

test('manual, empty and legacy buttons preserve the distinction at the app boundary',only,async t=>{
  const factory=await open(t)
  for (const base of ['A',' ', '',null]) {
    const h=host(factory)
    h.show(draft(base))
    assert.equal(h.card.hidden,false)
    assert.equal(h.text.hidden,base===null)
    assert.equal(h.save.hidden,base===null)
    assert.equal(h.start.disabled,base!==null && !base.trim())
    assert.equal(h.start.textContent,base===null?'taskDraft.leave':'taskDraft.start')
    if (h.start.disabled) continue
    const click=h.start.fire()
    assert.equal(h.asks[0].options.text,base===null?'taskDraft.confirmLegacy':'taskDraft.confirm')
    assert.deepEqual(h.events,[])
    h.asks[0].answer(true)
    await click
    assert.deepEqual(h.events,[start(base)])
    assert.equal(h.pending('s'),true)
    assert.ok(h.start.disabled)
  }
  const h=host(factory)
  h.show(draft(null,{route:'interactive'}))
  assert.ok(h.card.hidden)
  for (const state of ['answering','permission']) {
    h.show(draft('A',{state}))
    assert.equal(h.start.disabled,true)
    h.edit('B')
    assert.equal(h.save.disabled,false)
  }
})

test('only refusal to send flashes and leaves the editor free',only,async t=>{
  const factory=await open(t)
  for (const action of ['save','start']) {
    const h=host(factory,false)
    h.show(draft())
    if (action==='save') h.edit('B')
    const click=h[action].fire()
    if (action==='start') h.asks[0].answer(true)
    await click
    assert.equal(h.events.length,1)
    assert.deepEqual(h.flashes,['conn.send_failed'])
    assert.equal(h.pending('s'),false)
    assert.equal(h[action].disabled,false)
  }
})

test('same trace route and unrelated error release pending, delivery does not',only,async t=>{
  const factory=await open(t)
  for (const [kind,trace,input,pending] of [
    ['route_state','s',{},false],['error','s',{code:'unrelated'},false],
    ['route_state','other',{},true],['error','s',{turn:'t'},true],
    ['message_delivery','s',{client_id:'cmd-1',accepted:true,turn:'t'},true]
  ]) {
    const h=host(factory)
    h.show(draft())
    h.edit('B')
    await h.save.fire()
    h.receive({trace,kind,input})
    assert.equal(h.pending('s'),pending)
  }
})

test('save conflict asks for confirmation against the latest text',only,async t=>{
  const factory=await open(t)
  for (const [answer,current] of [[true,'B'],[false,'B'],[true,'C']]) {
    const h=host(factory)
    h.show(draft())
    h.edit('mine')
    h.show(draft('B'))
    assert.equal(h.hint.textContent,'taskDraft.conflict')
    const click=h.save.fire()
    h.show(draft(current))
    h.asks[0].answer(answer)
    await click
    assert.deepEqual(h.events,answer && current==='B'?[event('task_draft_save',{base:'B',text:'mine'})]:[])
  }
})

test('a start dialog can outlive a project or planning generation with identical text',only,async t=>{
  const factory=await open(t)
  for (const base of ['A',null]) {
    for (const mode of ['project','round trip','text','trace','cancel']) {
      const h=host(factory)
      h.show(draft(base))
      const click=h.start.fire()
      h.show(draft('B',{id:'b'}))
      h.show(draft(mode==='text'?'changed':base,{id:mode==='trace'?'b':'s',
        projectId:mode==='project'?'Beta':'Alpha',registration:2}))
      h.asks[0].answer(mode!=='cancel')
      await click
      assert.deepEqual(h.events,['project','round trip'].includes(mode)?[start(base)]:[])
    }
  }
})

test('the original editor and pending reservation are keyed by trace only',only,async t=>{
  const h=host(await open(t))
  h.show(draft())
  h.edit('mine')
  h.show(draft('new project',{projectId:'Beta'}))
  assert.equal(h.text.value,'mine')
  assert.equal(h.hint.textContent,'taskDraft.conflict')
  h.show(draft('mine'))
  assert.equal(h.save.disabled,true)
  h.edit('mine again')
  await h.save.fire()
  h.show(draft('third',{projectId:'Gamma'}))
  assert.equal(h.text.disabled,true)
})

test('close from route and index uses the same trace, including a retained old button',only,async t=>{
  const factory=await open(t)
  for (const source of ['index','route']) {
    const h=host(factory)
    const row=number=>source==='index'?{indexTaskNumber:number,indexTaskState:'active',routeStep:-1}:
      {routeState:{task:{number,state:'running'}}}
    const old=h.show(draft(null,row('038')))
    const next=h.show(draft(null,row('039')))
    old.fire()
    next.fire()
    assert.deepEqual(h.events.map(e=>[e.trace,e.kind,e.input]),Array(2).fill(['s','route_task_close',{}]))
    assert.equal(h.show(draft(null,{...row('039'),taskDetails:{number:'039',status:'done'}})),false)
    assert.equal(h.show(draft()),false)
  }
})
