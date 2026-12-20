import assert from 'node:assert/strict'
import {test} from 'node:test'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {jsOnly,readTree,loadDecision,loadSession} from '../source/support.mjs'
import {policies} from '../create/interface.mjs'
import {compileQueue,observeQueue} from './queue-policy.mjs'
import {queueRecords} from './queue-records.mjs'
import {pageQueue} from './page-queue.mjs'

const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
const machines=Object.fromEntries(['gate','choose','restore','item'].map(n=>[n,readTree('../queue/policy/'+n)]))
const compiler=policies({loadDecision,loadSession,assertContract})
const policy=ALULA_JS?compileQueue(compiler,machines):null

function lab() {
  const data={
    session:{id:'A',state:'answering',messages:[]}, owner:{key:'gen/A/v1',allowed:true},
    sent:[],cards:[],unknown:[],outcome:true,
    ui:{restoreQueued:new Set(),historyPending:new Set(),interruptPending:new Set(),handoffStatus:new Map()}
  }
  let id=0,seq=0
  const queue=pageQueue(policy,{
    ui:data.ui,read:()=>data.session,scope:()=>data.owner,delivery:()=>data.cards,
    identifier:()=>'q'+(++id),attempt:()=>'a'+(++seq),render(){},
    send(...args) { data.sent.push(args);return data.outcome },
    beforeEffect(...args) {data.hook?.(...args)},uncertain:ticket=>data.unknown.push(ticket)
  })
  return Object.assign(data,{queue,rows:()=>queue.items('A'),
    push:(...args)=>queue.enqueue('A',...args),
    auto(turn) {
      if (turn!=null) data.session.messages.push({role:'user',turn})
      data.session.state='idle'
      queue.drain()
    }})
}
const draft=()=>({address:'gen/A/v1',revision:1,text:'',files:0,uploading:false,composing:false,allowed:true})
const image=(id,value)=>({id,name:'same.png',blob:new Blob([value])})
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('the consumer refuses renamed actions before opening a queue',jsOnly,()=>{
  const bad=structuredClone(machines)
  bad.item.parties[0].signals[0].name='wrong'
  assert.throws(()=>compileQueue(compiler,bad),TypeError)
})

test('automatic dispatch consumes at most one entry per previous user turn',jsOnly,()=>{
  const a=lab()
  for (const text of ['one','two','three']) assert.ok(a.push(text))
  assert.equal(a.sent.length,0)
  a.auto()
  a.auto()
  a.session.messages.push({role:'agent',turn:'x'})
  a.queue.drain()
  assert.deepEqual(a.sent,[['A','one',[],false,false,'q1']])
  a.auto('next')
  a.auto('next')
  a.session.state='cancelled'
  a.session.cancelSource='owner'
  a.session.messages.push({role:'user',turn:'3'})
  a.queue.drain()
  assert.equal(a.sent.length,2)
  a.session.cancelSource='agent'
  a.queue.drain()
  assert.deepEqual(a.sent.map(s=>s.at(-1)),['q1','q2','q3'])
})

test('every native hold is live, a stale address or an archive stops even manual sends',jsOnly,()=>{
  for (const reason of ['restoreQueued','historyPending','interruptPending','providerPaused','pendingQuestion',
    'workspaceState','manualDraft','preparing','deferred','paused','fresh','allowed','archived','sending',
    'uploading','retrying','accepted','unknown','missing','stale']) {
    const a=lab()
    a.push('todo')
    const [ticket]=a.rows()
    a.session.state='idle'
    if (a.ui[reason]) a.ui[reason].add('A')
    else if (reason==='manualDraft') a.session.routeState={manualDraft:''}
    else if (['preparing','deferred'].includes(reason)) a.ui.handoffStatus.set('A',{phase:reason})
    else if (reason==='paused') a.queue.pause('A')
    else if (reason==='allowed') a.owner.allowed=false
    else if (reason==='missing') a.session=null
    else if (reason==='stale') a.owner.key='gen/A/v2'
    else if (['sending','uploading','retrying','accepted','unknown'].includes(reason)) a.cards.push({state:reason})
    else a.session[reason]=true
    a.queue.drain(reason==='fresh'?new Set(['A']):undefined)
    assert.equal(a.sent.length,0,reason)
    if (['archived','allowed','missing','stale','interruptPending','unknown'].includes(reason))
      assert.equal(a.queue.now('A',ticket),false,reason)
  }
})

test('return transfers exact mutable file records, immutable bytes, order and slash mode',jsOnly,async()=>{
  const a=lab()
  const files=[image('left','x'),image('right','y')]
  a.push('/help',files,true)
  files[0].blob=new Blob(['changed'])
  files.reverse()
  a.rows()[0].images[1].id='left'
  a.rows()[0].images[1].blob=new Blob(['z'])
  let received
  const [row]=a.rows()
  const apply=(...args)=>{received=args;return true}
  assert.ok(a.queue.restore('A',row,draft(),draft,apply))
  assert.equal(received[0],'/help')
  assert.deepEqual(received[1].map(i=>i.id),['left','right'])
  assert.deepEqual(await Promise.all(received[1].map(i=>i.blob.text())),['x','y'])
  assert.equal(received[2],true)
  assert.equal(a.queue.now('A',row),false)
  assert.equal(a.queue.restore('A',row,draft(),draft,apply),false)
  a.auto()
  assert.equal(a.sent.length,0)
})

test('send and retry cannot mutate the queued image through an alias',jsOnly,async()=>{
  const a=lab(),attachment=image('left','original')
  a.push('files',[attachment],true)
  attachment.blob=new Blob(['after'])
  a.rows()[0].images[0].blob=new Blob(['later'])
  a.outcome=false
  a.auto()
  assert.equal(await a.sent[0][2][0].blob.text(),'original')
  a.sent[0][2][0].blob=new Blob(['alias'])
  a.auto()
  assert.equal(await a.sent[1][2][0].blob.text(),'original')
  assert.equal(a.sent[1][4],true)
})

test('both snapshots must name an empty current draft and the same revision',jsOnly,()=>{
  for(const change of [{revision:3},{address:'gen/B/v1'},{text:' '},{files:1},{uploading:true},
    {composing:true},{allowed:false}]) {
    for (const side of ['before','live']) {
      const a=lab()
      a.push('todo')
      const [row]=a.rows()
      const before=draft(), after=draft()
      Object.assign(side==='before'?before:after,change)
      assert.equal(a.queue.restore('A',row,before,()=>after,()=>assert.fail('overwrote a draft')),false)
      assert.equal(a.rows()[0].text,'todo')
      assert.equal(a.queue.now('A',row),false)
    }
  }
})

test('a reservation excludes drain, double activation and re-entrant draft transfer',jsOnly,()=>{
  for (const win of ['Now','Edit','Automatic']) {
    const a=lab()
    a.push('one')
    const [row]=a.rows()
    let writes=0
    const restore=()=>a.queue.restore('A',row,draft(),draft,()=>{writes++;return true})
    a.hook=()=>{
      a.queue.drain()
      assert.equal(restore(),false)
      assert.equal(a.queue.now('A',row),false)
    }
    if (win==='Edit') assert.ok(restore())
    else if (win==='Now') assert.ok(a.queue.now('A',row))
    else a.auto()
    assert.equal(a.sent.length,win==='Edit'?0:1)
    assert.equal(writes,win==='Edit'?1:0)
    assert.equal(a.rows().length,0)
    if (win==='Now') assert.equal(a.sent[0][3],true)
  }
})

test('revalidate before the actual handoff, including archived with an unchanged key',jsOnly,()=>{
  for (const change of [a=>a.owner.allowed=false,a=>a.owner.key+='B',a=>a.session.archived=true,
    a=>a.ui.interruptPending.add('A'),a=>a.cards.push({state:'unknown'}),a=>a.session.messages.push({role:'user',turn:'x'})]) {
    const a=lab()
    a.push('1')
    a.hook=()=>change(a)
    a.auto()
    assert.equal(a.sent.length,0)
  }
})

test('a lost result blocks automatic, manual and editor paths until authoritative reconciliation',jsOnly,async()=>{
  for (const applied of [true,false]) {
    const a=lab()
    a.push('late')
    a.outcome=Promise.reject(Error('lost acknowledgement'))
    a.auto()
    await tick()
    const [checking]=a.rows()
    assert.equal(checking.checking,true)
    a.auto('another')
    assert.equal(a.queue.now('A',checking),false)
    assert.equal(a.queue.restore('A',checking,draft(),draft,()=>assert.fail()),false)
    const [receipt]=a.unknown
    assert.throws(()=>receipt.resolve(null),TypeError)
    assert.ok(receipt.resolve(applied))
    assert.equal(receipt.resolve(!applied),false)
    assert.equal(a.rows().length,applied?0:1)
    assert.equal(a.sent.length,1)
    if (!applied) {
      assert.equal(a.queue.now('A',checking),false)
      a.outcome=true
      assert.ok(a.queue.now('A',a.rows()[0]))
    }
  }
})

test('a late callback cannot release the new incarnation of the same external ID',jsOnly,async()=>{
  const a=lab()
  a.push('old')
  let finish
  a.outcome=new Promise(resolve=>{finish=resolve})
  a.auto()
  a.queue.discard('A')
  a.session.state='answering'
  a.owner.key='gen/A/v2'
  a.push('new')
  finish(false)
  await tick()
  assert.deepEqual(a.rows().map(x=>x.text),['new'])
})

test('guard FIFO, version, owner, attempt key and the barrier of another acquisition',jsOnly,()=>{
  const records=queueRecords(policy),book=records.blank('scope')
  const f=turn=>observeQueue({trace:'A',ui:{},address:'Current',session:{
    id:'A',state:'idle',messages:[{role:'user',turn}]}})
  for (const id of ['a','b']) records.append(book,id,{text:'same',images:[image('x','x')]})
  const [head,tail]=records.observe(book)
  const auto=(row,turn,key)=>records.claim(book,row,'Automatic',f(turn),key)
  book.rows.reverse()
  assert.equal(auto(head,'1','first'),null)
  book.rows.reverse()
  assert.equal(auto(tail,'1','first'),null)
  assert.ok(records.edit(book,tail,{text:'same',images:[]}))
  assert.equal(records.claim(book,tail,'Now',f('1'),'stale'),null)
  const first=auto(head,'1','first')
  assert.ok(records.advance(book,first,'dispatch'))
  const copy=JSON.parse(JSON.stringify(first))
  for (const property of Object.keys(copy)) assert.equal(records.advance(book,{...copy,[property]:0},'release'),false)
  book.rows.reverse()
  const second=auto(records.observe(book)[0],'2','second')
  assert.ok(second)
  assert.ok(records.advance(book,Object.fromEntries(Object.entries(copy).reverse()),'release'))
  assert.equal(book.sentAt.key,'second')
  assert.ok(records.advance(book,second,'dispatch'))
  assert.ok(records.advance(book,second,'stored',{cardId:'local',clientTurn:'turn'}))
  assert.deepEqual(book.receipts,[{id:'b',revision:2,key:'second',state:'Handed',cardId:'local',clientTurn:'turn'}])
  assert.equal(auto(records.observe(book)[0],'2','next'),null)
  assert.equal(records.advance(book,first,'stored'),false)
})
