import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {choiceForm} from '../../../client/choice-form.js'
import {policies} from '../create/interface.mjs'
import {readTree,loadDecision,loadSession,jsOnly} from '../source/support.mjs'
import {answerBook} from './answer-forms.mjs'
import {compileAnswers} from './answer-policy.mjs'
import {answerProof,projectAnswer} from './answer-proof.mjs'
import {grantModel} from './grant-model.mjs'

const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
const trees=()=>Object.fromEntries(['route','grant','attempt'].map(k=>[k,readTree('../ask/policy/'+k)]))
const compile=inputs=>compileAnswers(policies({loadDecision,loadSession,assertContract}),inputs)
const policy=ALULA_JS&&compile(trees())

function fixture({result=true,override,preflight}={}) {
  let counter=0
  const host={gate:'Open',generation:'one',account:'1',recipient:'user',revision:1}
  const session={id:'A',projectId:'project',incarnation:'a1',daemonId:'d',agent:'agent',
    messages:[{role:'agent',turn:'t',actual:{dispatchId:'unique'}}],source:{pool:'p',level:'one'}}
  const options=[{label:'allow'},{label:'decline'}]
  const question={request:'r',turn:'t',step:1,scope:'x',revision:1,expiresAt:100,toolCall:'c',
    persistent:true,questions:[{question:'Choose',options,multiSelect:false}]}
  const calls=[]
  const env={session,host,question,calls,now:1,result}
  const read=(trace,permission)=>{
    if (trace!==session.id) return null
    return projectAnswer(session,host,question,permission,question.questions)
  }
  const send=(trace,payload,row,current)=>{
    calls.push({trace,payload,row,current})
    return override?override(env,row,current):env.result
  }
  const open=()=>answerBook(policy,choiceForm,{read,send,unique:()=>String(++counter),
    now:()=>env.now,changed:()=>preflight?.(env)})
  const answer={request:'r',skipped:false,answers:[{index:0,selected:['allow'],other:''}]}
  return Object.assign(env,{answer,open,book:open()})
}

test('an unexpected answer contract fails during load',jsOnly,()=>{
  for (const name of ['route','grant','attempt']) {
    const other=trees()
    other[name].revision++
    assert.throws(()=>compile(other),TypeError)
  }
})

test('two views use one opening, rejection can retry, the old attempt cannot commit the new one',jsOnly,()=>{
  const h=fixture({result:false})
  const first=h.book.find('A')
  const second=h.book.find('A')
  assert.equal(first,second)
  assert.equal(first.dispatch(h.answer),false)
  first.input('choose',0,0)
  assert.equal(first.dispatch(h.answer),false)
  assert.equal(h.calls.length,1)
  assert.equal(first.action(),'Send')
  h.result=true
  assert.equal(second.dispatch(h.answer),true)
  assert.equal(first.action(),'Disabled')
  assert.equal(first.dispatch(h.answer),false)
  const [a,b]=h.calls
  assert.notEqual(a.row.ticket.attempt,b.row.ticket.attempt)
  assert.equal(h.book.receive({ticket:a.row.ticket,signal:'accept'}),false)
  assert.equal(first.state(),'Pending')
  assert.equal(h.book.receive({ticket:b.row.ticket,signal:'accept'}),true)
  assert.equal(first.state(),'Committed')
  assert.equal(h.book.receive({ticket:b.row.ticket,signal:'accept'}),false)
  assert.equal(h.calls.length,2)
})

test('no stale opening may send after changes to the principal, agent, operation or presentation',jsOnly,()=>{
  for (const mutate of [
    h=>h.session.id='B',h=>h.session.projectId='other',h=>h.session.incarnation='a2',
    h=>h.session.agent='someone',h=>h.session.daemonId='d2',h=>h.session.source.level='two',
    h=>h.session.messages[0].actual.dispatchId='other',
    h=>h.host.generation='two',h=>h.host.account='2',h=>h.host.recipient='user2',
    h=>h.host.revision++,h=>h.host.gate='Denied',h=>h.host.gate='Unavailable',
    h=>h.question.step++,h=>h.question.request='q',h=>h.question.turn='u',
    h=>h.question.revision++,h=>h.question.scope='other',h=>h.question.toolCall='d',
    h=>h.question.action='new',h=>h.question.detail='new',h=>h.now=100,
    h=>h.question.questions[0].options.reverse(),h=>h.question.questions[0].question='New?'
  ]) {
    const h=fixture()
    const f=h.book.find('A',true)
    f.input('choose',0,0)
    assert.equal(f.action(),'Send')
    mutate(h)
    assert.equal(f.dispatch(h.answer),false,String(mutate))
    assert.equal(f.dispatch({request:'r',skipped:true}),false,String(mutate))
    assert.equal(h.calls.length,0,String(mutate))
  }
  const h=fixture()
  const f=h.book.find('A')
  f.input('choose',0,0)
  h.session.pending={request:'priority'}
  assert.equal(f.dispatch(h.answer),false)
  h.book.refresh()
  h.session.pending=null
  assert.equal(h.book.find('A'),f)
  h.host.gate='Denied'
  h.book.refresh()
  h.host.gate='Open'
  assert.notEqual(h.book.find('A'),f)
  assert.equal(f.dispatch(h.answer),false)
})

test('even a synchronous redraw can revoke a selection before handoff',jsOnly,()=>{
  for (const preflight of [h=>h.host.gate='Denied',h=>h.now=101,h=>h.session.incarnation='a2']) {
    const h=fixture({preflight})
    const f=h.book.find('A')
    f.input('choose',0,0)
    assert.equal(f.dispatch(h.answer),false)
    assert.equal(h.calls.length,0)
  }
})

test('permission payload and scope are distinct from an ordinary answer, free text never grants',jsOnly,()=>{
  const h=fixture({result:false})
  const f=h.book.find('A',true)
  const ordinary=h.book.find('A')
  assert.notEqual(f.address,ordinary.address)
  assert.equal(f.action(),'Focus')
  f.input('choose',0,0)
  f.dispatch(h.answer)
  f.input('choose',0,1)
  assert.equal(f.dispatch(h.answer),false)
  f.input('edit',0,'allow')
  const text=structuredClone(h.answer)
  text.answers[0].selected=[]
  text.answers[0].other='allow'
  f.dispatch(text)
  f.dispatch({request:'r',skipped:true})
  assert.deepEqual(h.calls.map(x=>x.row.ticket.signal),['once','decline','skip'])
  for (const {payload} of h.calls) assert.equal(payload.permission_turn,'t')
  assert.equal(ordinary.state(),'Open')
})

test('after restart, only evidence for the original answer can settle an uncertain operation',jsOnly,()=>{
  const h=fixture({result:null})
  const first=h.book.find('A')
  first.input('edit',0,'  свободный ответ 🙂 ')
  h.answer.answers[0]={index:0,selected:[],other:'свободный ответ 🙂'}
  first.dispatch(h.answer)
  const saved=JSON.parse(JSON.stringify(h.calls[0].row))
  const {ticket}=saved
  assert.equal(first.action(),'Check')
  const next=h.open().find('A')
  assert.ok(next.restore(saved))
  assert.equal(next.state(),'Checking')
  assert.equal(next.receive({signal:'accept',ticket:{}}),false)
  assert.equal(next.receive({signal:'accept',ticket:{...ticket,payload:null}}),false)
  assert.equal(next.form.snapshot().answers[0].text,'  свободный ответ 🙂 ')
  assert.equal(next.dispatch(h.answer),false)
  for (const field of ['attempt','trace','address']) {
    const replaced={...ticket,[field]:'other'}
    assert.equal(next.receive({ticket:replaced,signal:'accept'}),false)
    assert.throws(()=>answerProof(policy.attempts).resume({...saved,ticket:replaced}),TypeError)
  }
  const another=structuredClone(saved)
  another.ticket.payload.answers[0].other='swapped'
  assert.throws(()=>h.open().find('A').restore(another),TypeError)
  assert.equal(next.receive({ticket:another.ticket,signal:'accept'}),false)
  assert.equal(next.receive({ticket,signal:'absent'}),true)
  assert.equal(next.state(),'Open')
  assert.equal(next.form.ready(),true)
  assert.equal(h.calls.length,1)
  h.session.incarnation='new'
  assert.equal(h.open().find('A').restore(saved),false)
})

test('late callbacks do not touch a reopened question, including an identical request',jsOnly,async()=>{
  let resolve
  const h=fixture({override:()=>new Promise(r=>{resolve=r})})
  const f=h.book.find('A')
  f.input('choose',0,0)
  f.dispatch(h.answer)
  const ticket=f.ticket()
  h.book.discard('A')
  const other=h.book.find('A')
  other.input('edit',0,'new')
  resolve(false)
  await Promise.resolve()
  assert.equal(h.book.receive({ticket,signal:'accept'}),false)
  assert.equal(other.state(),'Open')
  assert.equal(other.form.snapshot().answers[0].text,'new')
  assert.equal(h.calls.length,1)
})

test('persistent authority requires an explicit, matching, bounded grant and renewed authorization',jsOnly,()=>{
  const subject={account:'a',generation:'g',project:'p',trace:'t',incarnation:'i',agent:'x',
    recipient:'u',revision:'1',scope:'dir',action:'read',detail:'file'}
  let now=0
  let live={...subject,authority:'Granted'}
  const grants=grantModel(policy.permission,{now:()=>now,read:()=>live})
  assert.equal(grants.decide(subject,'Once','Single'),'AllowOnce')
  assert.equal(grants.use(subject),'Block')
  assert.equal(grants.decide(subject,'Remember','Explicit'),'Block')
  assert.equal(grants.decide(subject,'Remember','Missing',4),'Block')
  assert.equal(grants.decide(subject,'Remember','Explicit',4),'Store')
  assert.equal(grants.use(subject),'Reuse')
  for (const field of Object.keys(subject)) assert.equal(grants.use({...subject,[field]:'other'}),'Block')
  now=4
  assert.equal(grants.use(subject),'Block')
  assert.equal(grants.decide(subject,'Remember','Explicit',8),'Store')
  grants.revoke(subject.trace)
  assert.equal(grants.use(subject),'Block')
  assert.equal(grants.decide(subject,'Remember','Explicit',9),'Store')
  live.authority='Denied'
  assert.equal(grants.use(subject),'Block')
  live.authority='Granted'
  assert.equal(grants.use(subject),'Block')
  live.revision='2'
  assert.equal(grants.decide(subject,'Once','Single'),'Block')
})

test('a definitive negative receipt resolves uncertainty without renewing permission or undoing cancellation',jsOnly,()=>{
  for (const signal of ['cancel','expire']) {
    const h=fixture()
    const f=h.book.find('A',true)
    f.input('choose',0,0)
    f.dispatch(h.answer)
    const ticket=f.ticket()
    if (signal==='expire') h.now=h.question.expiresAt
    assert.equal(h.book.interrupt({...ticket,attempt:'wrong'},signal),false)
    assert.equal(h.book.interrupt(ticket,signal),true)
    assert.equal(f.state(),'Checking')
    assert.equal(f.receive({ticket,signal:'absent'}),true)
    assert.equal(f.state(),'Open')
    assert.equal(f.action(),'Disabled')
    assert.equal(f.dispatch(h.answer),false)
    const restored=h.open().find('A',true)
    const interrupted=answerProof(policy.attempts).interrupt(h.calls[0].row,signal)
    assert.ok(restored.restore(JSON.parse(JSON.stringify(interrupted))))
    assert.ok(restored.receive({ticket,signal:'absent'}))
    assert.equal(restored.dispatch(h.answer),false)
    assert.equal(h.calls.length,1)
  }
})
