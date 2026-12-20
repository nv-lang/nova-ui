import assert from 'node:assert/strict'
import {test} from 'node:test'
import {historyEvidence} from './evidence.mjs'
import {policy,jsOnly} from './support.mjs'

const scope='person/space/trace#1', trace='trace'
const context={scope,trace}
const ticket=(n,clientTurn='local-'+n)=>({scope,id:'send-'+n,attempt:'attempt-'+n,clientTurn})
const message=(turn,id)=>({role:'user',turn,text:'identical',images:[{id}]})
const receipt=(n,turn,info={})=>({trace,id:'receipt-'+n,kind:'message_delivery',
  input:{client_id:'send-'+n,turn,accepted:true,...info}})
const open=()=>historyEvidence(policy,context)
const restore=ledger=>historyEvidence(policy,context,JSON.parse(JSON.stringify(ledger.checkpoint())))

for (const first of ['receipt','history']) test('two equal texts and reversed rows, restart after '+first,jsOnly,()=>{
  let ledger=open()
  const a=ledger.add(ticket(1)), b=ledger.add(ticket(2))
  const rows=[message('y',2),message('x',1)]
  const ack=()=>ledger.observe(scope,[receipt(1,'x'),receipt(2,'y')])
  if (first==='receipt') assert.equal(ack(),true)
  const initial=ledger.project(scope,first==='history'?rows:[])
  for (const t of [a,b]) assert.equal(initial.action(t),'Keep')
  ledger=restore(ledger)
  assert.equal(ack(),first==='history')
  const final=ledger.project(scope,rows)
  assert.deepEqual(rows.map(m=>[final.origin(m.turn),m.images[0].id]),[['send-2',2],['send-1',1]])
  assert.deepEqual([final.action(a),final.action(b)],['Link','Link'])
  assert.equal(ledger.observe(scope,[receipt(1,'x'),receipt(1,'x')]),false)
  assert.equal(ledger.project(scope,[]).action(a),'Keep')
  assert.equal(restore(ledger).project(scope,rows).action(a),'Link')
  assert.equal(JSON.stringify(ledger.checkpoint()).includes('identical'),false)
})

test('no cross-scope, wrong clientTurn, fork or stale attempt is evidence',jsOnly,()=>{
  const ledger=open()
  const a=ledger.add(ticket(1))
  assert.equal(ledger.add({...a,attempt:'replacement'}),null)
  assert.equal(ledger.add({...a,command:true}),null)
  assert.equal(ledger.add({...ticket(2),scope:'other'}),null)
  const ack=receipt(1,'x')
  for (const wrong of [{...ack,trace:'other'},{...ack,id:'fork/ack'},{...ack,kind:'user_message'},
    receipt(1,'x',{attempt:'old'}),receipt(1,'x',{scope:'other'}),receipt(1,'x',{clientTurn:'local-2'}),
    receipt(1,'x',{command:true}),receipt(2,'x')])
    assert.equal(ledger.notice(a,wrong),false)
  assert.equal(ledger.observe('another account',[ack]),false)
  assert.equal(ledger.notice({...a,attempt:'new'},ack),false)
  assert.equal(ledger.project(scope,[message('x',1)]).action(a),'Keep')
  assert.equal(ledger.notice(a,ack),true)
  assert.equal(ledger.notice(a,receipt(1,'x',{clientTurn:'local-2'})),false)
  for (const extra of [{inherited:true},{id:'fork/abc'},{role:'agent'},{trace:'other'},{scope:'other'}])
    assert.equal(ledger.project(scope,[{...message('x',1),...extra}]).action(a),'Keep')
  const view=ledger.project(scope,[message('x',1)])
  assert.equal(view.action(a),'Link')
  for(const active of [null,'person/space/trace#2']) {
    assert.equal(ledger.project(active,[message('x',1)]).action(a),'Hidden')
    assert.equal(ledger.project(active,[message('x',1)]).origin('x'),undefined)
  }
  const point=ledger.checkpoint()
  for(const entry of [{...point,profile:'2'},{...point,scope:'other'},{...point,trace:'other'},
    {...point,items:[...point.items,...point.items]},{...point,items:[{...point.items[0],assigned:''}]}])
    assert.throws(()=>historyEvidence(policy,context,entry),TypeError)
  ledger.discard()
  assert.equal(view.action(a),'Hidden')
  assert.equal(view.origin('x'),undefined)
  assert.deepEqual(ledger.checkpoint().items,[])
  assert.equal(ledger.add(a),null)
  assert.equal(ledger.notice(a,ack),false)
})

test('the acceptance and assignment must come from one receipt in either order',jsOnly,()=>{
  const points=[]
  for (const reverse of [false,true]) {
    let ledger=open()
    const a=ledger.add(ticket(1))
    const parts=[receipt(1,''),receipt(1,'x',{accepted:false})]
    if (reverse) parts.reverse()
    for (const e of parts) {
      assert.equal(ledger.notice(a,e),true)
      ledger=restore(ledger)
      assert.notEqual(ledger.project(scope,[message('x',1)]).action(a),'Link')
    }
    points.push(ledger.checkpoint())
    assert.equal(ledger.project(scope,[message('x',1)]).action(a),'Check')
    assert.equal(ledger.notice(a,receipt(1,'x')),true)
    assert.equal(restore(ledger).project(scope,[message('x',1)]).action(a),'Link')
  }
  assert.deepEqual(points[0],points[1])
})

test('same client turn is never proof and contradictory receipts survive eviction',jsOnly,()=>{
  let ledger=open()
  const a=ledger.add(ticket(1)), row=message(a.clientTurn,1)
  assert.equal(ledger.project(scope,[row]).action(a),'Check')
  assert.equal(ledger.notice(a,receipt(1,a.clientTurn)),true)
  assert.equal(ledger.project(scope,[row]).action(a),'Link')
  assert.equal(ledger.notice(a,receipt(1,'other')),true)
  assert.equal(ledger.notice(a,receipt(1,'other')),false)
  assert.equal(restore(ledger).project(scope,[row]).action(a),'Check')
  ledger=open()
  const b=ledger.add(ticket(2,a.clientTurn))
  ledger.add(a)
  const ambiguous=ledger.project(scope,[row])
  assert.equal(ambiguous.changed,true)
  assert.equal(ambiguous.action(a),'Check')
  assert.equal(ambiguous.action(b),'Check')
  assert.equal(ambiguous.origin(row.turn),undefined)
  assert.equal(restore(ledger).project(scope,[]).action(a),'Check')
})

test('two cards claim one server turn or a row contradicts its address',jsOnly,()=>{
  const ledger=open()
  const a=ledger.add(ticket(1)), b=ledger.add(ticket(2))
  ledger.observe(scope,[receipt(1,'same'),receipt(2,'same')])
  const conflict=ledger.project(scope,[message('same',1)])
  assert.equal(conflict.action(a),'Check')
  assert.equal(conflict.action(b),'Check')
  assert.equal(conflict.origin('same'),undefined)
  for (const rows of [[{...message('x',1),client_id:'wrong'}],[message('x',1),message('x',2)],
    [message('x',1),message(a.clientTurn,1)]]) {
    const one=open()
    one.add(a)
    one.notice(a,receipt(1,'x'))
    assert.equal(one.project(scope,rows).changed,true)
    assert.equal(restore(one).project(scope,[message('x',1)]).action(a),'Check')
  }
})

test('command, budget queue, explicit refusal and preliminary receipt remain distinct',jsOnly,()=>{
  const ledger=open()
  const command=ledger.add({...ticket('cmd'),command:true})
  assert.equal(ledger.notice(command,receipt('cmd','',{command:true})),true)
  assert.equal(restore(ledger).project(scope,[]).action(command),'Dismiss')
  const a=ledger.add(ticket(1))
  assert.equal(ledger.notice(a,receipt(1,'x',{accepted:false,budget_queued:true})),true)
  assert.equal(ledger.project(scope,[message('x',1)]).action(a),'Check')
  assert.equal(ledger.notice(a,receipt(1,'x')),true)
  assert.equal(ledger.project(scope,[message('x',1)]).action(a),'Link')
  const b=ledger.add(ticket(2))
  assert.equal(ledger.notice(b,receipt(2,'',{accepted:false})),false)
  assert.equal(ledger.notice(b,receipt(2,'',{accepted:false,not_sent:true})),true)
  ledger.notice(b,receipt(2,'y'))
  assert.equal(ledger.project(scope,[message('y',2)]).action(b),'Check')
})

test('a self-contradictory delivery report cannot retire a card',jsOnly,()=>{
  for(const flags of [{not_sent:true},{not_sent:true,budget_queued:true}]) {
    const ledger=open()
    const a=ledger.add(ticket(1))
    ledger.notice(a,receipt(1,'x',flags))
    const saved=restore(ledger)
    assert.equal(saved.project(scope,[message('x',1)]).action(a),'Check')
    assert.equal(saved.project(scope,[]).action(a),'Check')
  }
})

test('native budget acceptance without a turn allows later real confirmation',jsOnly,()=>{
  const ledger=open(),a=ledger.add(ticket(1))
  assert.equal(ledger.notice(a,receipt(1,undefined,{budget_queued:true})),true)
  assert.equal(ledger.project(scope,[]).action(a),'Keep')
  assert.equal(ledger.project(scope,[message(a.clientTurn,1)]).action(a),'Check')
  const after=restore(ledger)
  assert.equal(after.notice(a,receipt(1,'x')),true)
  assert.equal(after.project(scope,[message('x',1)]).action(a),'Link')
})

test('a queued receipt with a tentative turn alone is not acceptance of that turn',jsOnly,()=>{
  const ledger=open(),a=ledger.add(ticket(1))
  assert.equal(ledger.notice(a,receipt(1,'x',{budget_queued:true})),true)
  const rows=[message('x',1)]
  assert.equal(restore(ledger).project(scope,rows).action(a),'Check')
  assert.equal(ledger.notice(a,receipt(1,'x')),true)
  assert.equal(ledger.project(scope,rows).action(a),'Link')
})
