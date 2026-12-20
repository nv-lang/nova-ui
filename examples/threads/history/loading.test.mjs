import assert from 'node:assert/strict'
import {test} from 'node:test'
import {historyLoader} from './loading.mjs'
import {policy,jsOnly,prepare,trees} from './support.mjs'

const event=(id,trace='A')=>({id,trace,kind:'user_message',input:{text:id}})
const list=f=>f.io.read().sessions.A.messages
const settle=()=>new Promise(resolve=>setImmediate(resolve))

function testHost() {
  const ui={historyPending:new Set(['A','B']),historyPreview:new Set(),restoreQueued:new Map(),selected:'A'}
  const gates={A:{key:'A/open',allowed:true},B:{key:'B/open',allowed:true}}
  const initialModel=()=>({sessions:{},seen:{},catalog:{}})
  const f={ui,gates,sent:[],http:[],log:[],proofs:[],connected:true}
  const initial={...initialModel(),sessions:{A:{messages:[],incarnation:'1',indexTaskTitle:'keep'},B:{messages:['own']}}}
  const ports={
    model:initial,ui,initialModel,access:trace=>gates[trace],
    reduce(model,e) {
      if (model.seen[e.id]) return model
      const prev=model.sessions[e.trace]?.messages??[]
      return {...model,seen:{...model.seen,[e.id]:true},sessions:{...model.sessions,
        [e.trace]:{...model.sessions[e.trace],messages:[...prev,e.id]}}}
    },
    parseRouteState:route=>({route}),
    render:()=>f.log.push('render'),drain:()=>f.log.push('drain'),
    delivery:{reconcile:()=>f.log.push('reconcile')},
    discard:trace=>f.log.push('purge '+trace),flash:text=>f.log.push(text),t:key=>key,
    observe(trace,events,m,scope) {
      assert.equal(m,f.io.read())
      f.proofs.push([scope,trace,events.map(e=>e.id)])
      f.log.push('observe')
    },
    makeEvent:(kind,trace,step,input)=>({kind,trace,step,input}),
    transport:{send:e=>{ f.sent.push(e); return f.connected }},
    fetch:(url,params)=>new Promise(resolve=>f.http.push({url,params,
      respond:data=>resolve({ok:!!data,json:async()=>data})})),AbortSignal
  }
  f.ports=ports
  f.io=historyLoader(policy,ports)
  f.reply=f.io.socket()
  return f
}

test('an incompatible machine is rejected before an opening can start',jsOnly,()=>{
  for (const field of ['response','projection','opening','page']) {
    const input=trees()
    input[field].machine+='Other'
    assert.throws(()=>prepare(input),TypeError)
  }
})

for (const kind of ['full','delta','unchanged']) test('warm + preview then '+kind+' publishes evidence exactly once',jsOnly,async()=>{
  const f=testHost(), {io,ui}=f
  ui.restoreQueued.set('A',{})
  io.request('A')
  io.request('A')
  assert.equal(io.phase('A'),'Warming')
  assert.equal(f.http.length,1)
  assert.equal(f.http[0].url,'/api/session-history/A')
  assert.equal(f.http[0].params.cache,'no-store')
  f.http[0].respond({entries:[event('one'),event('one'),event('two')],route:'agent'})
  await settle()
  assert.equal(io.phase('A'),'Reading')
  assert.deepEqual(f.sent.map(e=>e.kind),['session_warm','session_history_get'])
  assert.deepEqual(f.sent[1].input,{count:3,last:'two',delta:true})
  assert.deepEqual(list(f),['one','two'])
  assert.equal(f.proofs.length,0)
  assert.equal(io.read().sessions.A.route,'agent')
  const page=kind==='unchanged'?[]:[event('two'),event('three'),event('other','B')]
  assert.equal(f.reply('A',page,kind==='unchanged',kind==='delta'?3:0),true)
  assert.equal(f.reply('A',page,false,0),false)
  assert.deepEqual(list(f),kind==='full'?['two','three']:kind==='delta'?['one','two','three']:['one','two'])
  assert.deepEqual(io.read().sessions.B.messages,['own'])
  assert.equal(io.read().sessions.A.indexTaskTitle,'keep')
  assert.equal(io.read().sessions.A.incarnation,'1')
  assert.deepEqual(f.log.slice(-4),['observe','reconcile','drain','render'])
  assert.equal(f.proofs.length,1)
  assert.deepEqual(f.proofs[0].slice(0,2),['A/open','A'])
  assert.equal(io.waitingRoute.has('A'),true)
  for (const s of [ui.historyPending,ui.historyPreview,io.requestedHistory,io.attemptedPreview,
    io.requestedPreview,io.previewVersion,io.warmedHistory]) assert.equal(s.has('A'),false)
})

test('A → B → A holds the old trace slot until the ignored reply, without echoing local ids',jsOnly,async()=>{
  const f=testHost(), {io,ui}=f
  io.request('A')
  f.http[0].respond(null)
  await settle()
  const old=io.ticket('A')
  io.cancel('A')
  ui.selected='B'
  io.request('B')
  f.http[1].respond(null)
  await settle()
  ui.selected='A'
  io.request('A')
  f.http[2].respond(null)
  await settle()
  const gets=()=>f.sent.filter(e=>e.trace==='A' && e.kind==='session_history_get')
  assert.equal(gets().length,1)
  assert.equal(io.ticket('A'),null)
  io.request('A')
  assert.equal(gets().length,1)
  assert.equal(f.reply('B',[event('b','B')],false,0),true)
  assert.equal(f.reply('A',[event('old')],false,0),false)
  assert.deepEqual(list(f),[])
  assert.equal(gets().length,2)
  assert.deepEqual(gets().map(e=>e.input),[{},{}])
  assert.equal(io.receive('A',[event('old')],false,0,old),false)
  assert.equal(f.reply('A',[event('fresh')],false,0),true)
  assert.deepEqual(list(f),['fresh'])
  assert.deepEqual(io.read().sessions.B.messages,['b'])
})

test('withdrawal and late HTTP callbacks cannot clear the new attempt or another trace',jsOnly,async()=>{
  const f=testHost(), {io,ui}=f
  io.request('A')
  io.cancel('A')
  io.request('A')
  f.http[0].respond([event('old')])
  await settle()
  assert.deepEqual(list(f),[])
  assert.equal(io.requestedPreview.has('A'),true)
  f.http[1].respond(null)
  await settle()
  f.gates.A.allowed=false
  assert.equal(f.reply('A',[event('forbidden')],false,0),false)
  assert.equal(ui.historyPending.has('A'),false)
  assert.equal(ui.historyPending.has('B'),true)
  assert.deepEqual(f.log,['render','purge A'])
  assert.deepEqual(f.proofs,[])
  assert.deepEqual(list(f),[])
  assert.deepEqual(io.read().sessions.B.messages,['own'])
})

test('a previous socket cannot satisfy a new read even when the first got no answer',jsOnly,async()=>{
  const f=testHost(), {io}=f
  io.request('A')
  f.http[0].respond(null)
  await settle()
  io.ready(false)
  assert.equal(io.phase('A'),'Interrupted')
  io.ready(true)
  const fresh=io.socket()
  io.request('A')
  assert.equal(f.reply('A',[event('late')],false,0),false)
  assert.equal(fresh('A',[event('current')],false,0),true)
  assert.deepEqual(list(f),['current'])
  assert.deepEqual(f.sent.map(e=>e.kind),['session_warm','session_history_get','session_history_get'])
})

test('an unproven prefix cannot authorize a delta or unchanged response',jsOnly,async()=>{
  for (const cause of ['count','modified','last','missing','unchanged']) {
    const f=testHost(), {io}=f
    io.request('A')
    f.http[0].respond(['missing','unchanged'].includes(cause)?null:[event('one')])
    await settle()
    if (cause==='modified') io.read().sessions.A.messages=['replaced']
    if (cause==='last') io.previewVersion.get('A').last='old'
    assert.equal(f.reply('A',[event('stale')],cause==='unchanged',cause==='count'?2:cause==='unchanged'?0:1),false)
    assert.equal(io.phase('A'),'Ready')
    assert.deepEqual(f.proofs,[])
    io.request('A')
    assert.deepEqual(f.sent.at(-1).input,{})
    assert.equal(f.reply('A',[event('new')],false,0),true)
    assert.deepEqual(list(f),['new'])
  }
})

test('transport refusal, invalid replay and unknown trace never drain or resend a message',jsOnly,async()=>{
  const f=testHost(), {io}=f
  f.connected=false
  io.request('A')
  f.http[0].respond(null)
  await settle()
  assert.equal(io.phase('A'),'Ready')
  f.connected=true
  for(const bad of [[null],null,[],[event('foreign','B')]]) {
    io.request('A')
    assert.equal(f.reply('A',bad,false,0),false)
    assert.equal(io.phase('A'),'Ready')
    assert.deepEqual(list(f),[])
  }
  assert.equal(f.log.filter(v=>v==='loading.history_error').length,4)
  assert.equal(f.log.includes('drain'),false)
  assert.equal(f.sent.some(e=>e.kind==='user_message'),false)
})

test('an incomplete projection blocks loading without treating it as a withdrawal',jsOnly,async()=>{
  const f=testHost(),{io,gates,ui}=f
  gates.A.allowed=undefined
  io.request('A')
  assert.equal(f.http.length,0)
  assert.equal(ui.historyPending.has('A'),true)
  gates.A.allowed=true
  io.request('A')
  f.http[0].respond(null)
  await settle()
  const original=io.read()
  io.replace({...original,sessions:{B:original.sessions.B}})
  assert.equal(f.reply('A',[event('late')],false,0),false)
  assert.equal(ui.historyPending.has('A'),true)
  assert.equal(f.log.includes('purge A'),false)
  io.replace(original)
  io.request('A')
  f.http[1].respond(null)
  await settle()
  assert.equal(f.reply('A',[event('fresh')],false,0),true)
  assert.deepEqual(list(f),['fresh'])
})

test('the consumed preview is a snapshot and malformed offsets cannot authorize replay',jsOnly,async()=>{
  for (const from of [-1,1.5,'1',NaN,false]) {
    const f=testHost(),{io}=f
    io.request('A')
    const input=[event('preview')]
    f.http[0].respond(input)
    await settle()
    input.push(event('added'))
    assert.equal(f.reply('A',[event('replacement')],false,from),false)
    assert.deepEqual(list(f),['preview'])
    assert.equal(f.proofs.length,0)
    assert.equal(io.phase('A'),'Ready')
  }
  const f=testHost()
  const input=[event('original')]
  f.io.request('A')
  f.http[0].respond(input)
  await settle()
  input.push(event('other'))
  assert.equal(f.reply('A',[],true,0),true)
  assert.deepEqual(f.proofs,[['A/open','A',['original']]])
})

test('an indeterminate send keeps the wire slot until a reply or a new socket',jsOnly,async()=>{
  const f=testHost(),{io}=f
  io.request('A')
  f.http[0].respond(null)
  await settle()
  assert.equal(f.reply('A',null,false,0),false)
  let tries=0
  f.ports.transport.send=()=>{tries++;throw Error('disconnected after write')}
  assert.throws(()=>io.request('A'),/disconnected/)
  io.request('A')
  assert.equal(tries,1)
  assert.equal(f.reply('A',[event('done')],false,0),true)
  assert.deepEqual(list(f),['done'])
})
