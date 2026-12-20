import {test} from 'node:test'
import assert from 'node:assert/strict'
import {trackDrafts, attachmentPreviews, bindComposer, fitTextarea} from '../../client/index.js'

const file = (id, version = 1) => ({id, version, name:'same.png', blob:new Blob(['x'])})
const draft = (text = 'old', ...files) => ({text, files})
const ifSame = ({same}) => same

test('a text edit and an attachment edit are independent, including A to B to A', () => {
  const book = trackDrafts()
  const sent = file('sent'), extra = file('new')
  const start = draft('A',sent)
  const left = book.capture('one', start)
  const right = book.capture('two', start)
  book.edit('one')
  book.edit('one')
  const now = draft('A',sent,extra)
  assert.deepEqual(left.plan(now,ifSame)(now), {text:'A', files:[extra], cleared:false, removed:1})
  assert.deepEqual(right.plan(now,ifSame)(now), {text:'', files:[extra], cleared:true, removed:1})
  assert.equal(left.plan(now, ifSame), null)
  assert.equal(right.status().settled, true)
})

test('the host compares versions, not labels or order', () => {
  const book = trackDrafts({versionOf: image => image.version})
  const first = file('a'), second = file('b')
  const submission = book.capture('one', draft('message', first, second))
  const replacement = file('b',2), other = file('x')
  const latest = draft('changed', replacement, other, {...first})
  const facts = []
  const planned = submission.plan(latest, evidence => { facts.push(evidence); return evidence.same })
  assert.deepEqual(facts, [{part:'text',id:null,same:false}, {part:'file',id:'a',same:true}, {part:'file',id:'b',same:false}])
  assert.deepEqual(planned(latest), {text:'changed', files:[replacement, other], cleared:false, removed:1})
})

test('a change between planning and applying is checked again for each part', () => {
  const book = trackDrafts()
  const original = file('1'), replacement = file('1')
  const sent = draft('a',original)
  const commit = book.capture('a',sent).plan(sent,ifSame)
  book.edit('a')
  const latest = draft('a',replacement)
  assert.deepEqual(commit(latest), {text:'a', files:[replacement], cleared:false, removed:0})
  assert.equal(commit(latest), null)
})

test('the previous owner cannot apply after a new attempt or a lost scope', () => {
  const book = trackDrafts()
  const sent = draft()
  const first = book.capture('one',sent)
  const obsolete = first.plan(sent,ifSame)
  const second = book.capture('one',sent)
  assert.equal(first.status().latest,false)
  assert.equal(obsolete(sent),null)
  const late = second.plan(sent,ifSame)
  assert.equal(book.discard('one'),true)
  assert.equal(second.status().current,false)
  assert.equal(second.status().replaced,false)
  const current = book.capture('one',sent)
  assert.equal(second.status().replaced,true)
  assert.equal(late(sent),null)
  assert.equal(first.plan(sent,ifSame),null)
  assert.equal(current.status().current,true)
  book.destroy()
  assert.equal(current.plan(sent,ifSame),null)
})

test('revocation during a policy call invalidates the plan before commit', () => {
  const book = trackDrafts()
  const sent = draft('x',file('f'))
  const commit = book.capture('a',sent).plan(sent, () => { book.discard('a'); return true })
  assert.equal(commit(sent), null)
})

test('invalid captures and decisions leave the current owner usable', () => {
  const book = trackDrafts()
  const sent = draft('x',file('f'))
  const before = book.capture('a',sent)
  for (const bad of [null, {}, draft(2), draft('x',file('')), draft('x',file('f'),file('f'))])
    assert.throws(() => book.capture('a',bad), TypeError)
  assert.throws(() => before.plan(sent,() => 'yes'), TypeError)
  assert.equal(before.status().settled,false)
  assert.equal(before.plan(sent,ifSame)(sent).removed,1)
})

test('preview URLs are released once, only for the replaced or removed files', () => {
  let n = 0
  const released = []
  const cache = attachmentPreviews({
    createObjectURL() { return 'blob:' + ++n }, revokeObjectURL(url) { released.push(url) }
  })
  const a = file('a'), b = file('b')
  assert.equal(cache.source(a),'blob:1')
  assert.equal(cache.source(a),'blob:1')
  assert.equal(cache.source(b),'blob:2')
  assert.throws(() => cache.retain([a, a]), TypeError)
  assert.deepEqual(released,[])
  cache.retain([b])
  assert.deepEqual(released,['blob:1'])
  assert.equal(cache.source(b),'blob:2')
  const other = file('b')
  assert.equal(cache.source(other),'blob:3')
  cache.release(a.id)
  cache.clear()
  cache.clear()
  assert.deepEqual(released,['blob:1','blob:2','blob:3'])
})

function event(node, type, data={}) {
  const e = Object.assign(new Event(type, {cancelable:true}),data)
  node.dispatchEvent(e)
  return e.defaultPrevented
}

test('IME and keyboard input are bound once per pair, then detached', () => {
  const input = new EventTarget(), button = new EventTarget()
  const updates = [], sent = []
  const options = {button, send: value => sent.push(value), edit: value => updates.push(value)}
  const first = bindComposer(input,options)
  assert.equal(bindComposer(input,options),first)
  assert.throws(() => bindComposer(new EventTarget(),options),TypeError)
  input.value = 'input'
  event(input,'input')
  assert.deepEqual(updates,['input'])
  const enter = data => event(input,'keydown',{key:'Enter',...data})
  event(input,'compositionstart')
  assert.equal(first.composing,true)
  assert.equal(enter(),false)
  event(input,'compositionend')
  for (const data of [{keyCode:229},{isComposing:true},{shiftKey:true},{metaKey:true},{ctrlKey:true}])
    assert.equal(enter(data),false)
  assert.equal(enter(),true)
  button.disabled = true
  event(button,'click')
  button.disabled = false
  event(button,'click')
  assert.deepEqual(sent,['input','input'])
  first.destroy()
  first.destroy()
  enter()
  event(button,'click')
  assert.equal(sent.length,2)
  const next = bindComposer(input,options)
  first.destroy()
  enter()
  assert.equal(sent.length,3)
  next.destroy()
})

test('explicit composer replacement keeps the native composition and swaps the send button', () => {
  const input=new EventTarget(), firstButton=new EventTarget(), nextButton=new EventTarget()
  const log=[]
  const options=(button,key)=>({button,send:()=>log.push(key),edit:()=>log.push('edit-'+key)})
  const first=bindComposer(input,options(firstButton,'first'))
  event(input,'compositionstart')
  const next=bindComposer(input,{...options(nextButton,'next'),replace:true})
  assert.notEqual(first,next)
  assert.equal(next.composing,true)
  first.destroy()
  first.destroy()
  event(firstButton,'click')
  event(nextButton,'click')
  assert.equal(event(input,'keydown',{key:'Enter'}),false)
  assert.deepEqual(log,[])
  event(input,'compositionend')
  assert.equal(next.composing,false)
  event(input,'input')
  event(firstButton,'click')
  event(nextButton,'click')
  assert.equal(event(input,'keydown',{key:'Enter'}),true)
  assert.deepEqual(log,['edit-next','next','next'])
  const last=bindComposer(input,{...options(nextButton,'last'),replace:true})
  assert.notEqual(next,last)
  next.destroy()
  event(nextButton,'click')
  assert.deepEqual(log,['edit-next','next','next','last'])
  last.destroy()
})

test('invalid replacement or an occupied composer control leaves both owners intact', () => {
  const [a,b,c,d]=Array.from({length:4},()=>new EventTarget())
  const calls=[]
  const connect=(input,button,more={})=>bindComposer(input,{button,send:()=>calls.push(input),...more})
  const first=connect(a,b),second=connect(c,d)
  for (const [input,button,patch] of [[a,d,{}],[a,c,{}],[b,a,{}],[d,b,{}],
    [a,b,{edit:42}],[a,b,{replace:'true'}],[a,{},{}],[a,new EventTarget(),{replace:false}]])
    assert.throws(()=>connect(input,button,{replace:true,...patch}),TypeError)
  assert.equal(connect(a,b),first)
  assert.equal(connect(c,d),second)
  event(b,'click')
  event(d,'click')
  assert.deepEqual(calls,[a,c])
  first.destroy()
  second.destroy()
})

test('a host keyboard shortcut can consume Enter and a hidden field keeps natural sizing', () => {
  const input = new EventTarget()
  input.style = {}
  input.scrollHeight = 94
  let count = 0
  const editor = bindComposer(input,{button:new EventTarget(), send:() => count++,
    shortcut:e => e.preventDefault(), resize: el => fitTextarea(el)})
  assert.ok(event(input,'keydown',{key:'Enter'}))
  assert.equal(count,0)
  editor.sync()
  assert.equal(input.style.height,'94px')
  input.scrollHeight = 0
  editor.sync()
  assert.equal(input.style.height,'auto')
  editor.destroy()
})
