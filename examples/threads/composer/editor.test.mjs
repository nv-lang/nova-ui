import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {trackDrafts} from '../../../client/drafts.js'
import {compileEditor} from './editor.mjs'

const js = process.env.ALULA_JS
const load = async name => import(pathToFileURL(join(js,'src', name+'.mjs')).href)
const api = js && {trackDrafts,loadDecision:(await load('index')).loadDecision,
  loadSession:(await load('session')).loadSession}
const check = (name,body) => test(name,{skip:!js && 'Set ALULA_JS to test the editor integration'},body)
const table = name => JSON.parse(readFileSync(new URL(name+'/'+name+'.json',import.meta.url)))
const trees = {route:table('route'),receipt:table('receipt'),attempt:table('attempt')}
const policy = api && compileEditor(api,trees)
const file = id => Object.freeze({id,name:'same.png'})
const draft = (text,...files) => ({text,files})
const whenever = (initial = draft('A')) => {
  const values = new Map([['one',initial],['two',draft('B')]])
  const reports = [], writes = []
  const read = key => values.get(key)
  const editor = policy.open({read, notify:r=>reports.push(r),
    apply(key,{text,files,removed,cleared}) {
      if (!removed && !cleared) return
      writes.push(key)
      values.set(key,{text,files})
    }})
  function change(key,value) { editor.edit(key); values.set(key,value) }
  return {reports,writes,editor,change,values,read,send:(key='one')=>editor.begin(key,read(key))}
}

check('the bootstrap rejects an incompatible tree before any command is sent', () => {
  const corrupt = [
    x => { x.receipt.states[0].rows[4].cond.right.name = 'Other' },
    x => { x.receipt.machine = 'Other' },
    x => { x.route.types.variants[0].cases.push({name:'Extra'}) },
    x => { x.attempt.states[0].rows[0].to = 'Missing' },
    x => { x.attempt.machine = 'Other' },
    x => { x.receipt.types.variants[0].cases[0].name = 'Unknown' }
  ]
  for (const edit of corrupt) {
    const inputs = structuredClone(trees)
    edit(inputs)
    assert.throws(() => compileEditor(api,inputs),TypeError)
  }
  const reordered = structuredClone(trees)
  reordered.route.types.variants.reverse()
  reordered.receipt.input.fields.reverse()
  assert.doesNotThrow(() => compileEditor(api,reordered))
})

check('an unconfirmed handoff waits for its receipt, a second receipt cannot clear the new editor', () => {
  const {send,read,change,writes,editor} = whenever()
  const first = send()
  assert.equal(first.inspect(),'Waiting')
  assert.throws(() => first.settle('sent'),TypeError)
  assert.equal(first.settle('Unknown').action,'Wait')
  assert.equal(first.inspect(),'Unknown')
  assert.equal(editor.owner('one'),first)
  assert.equal(first.settle('Unknown').action,'Wait')
  assert.equal(read('one').text,'A')
  assert.deepEqual(writes,[])
  assert.equal(first.settle('Accepted').action,'Remove')
  assert.equal(first.inspect(),'Accepted')
  assert.equal(editor.owner('one'),undefined)
  change('one',draft('brand new'))
  assert.equal(first.settle('Accepted').action,'Ignore')
  assert.equal(first.settle('Rejected').action,'Ignore')
  assert.equal(read('one').text,'brand new')
  assert.deepEqual(writes,['one'])
})

check('text edits, file replacements and new files are independent, even on an inactive thread', () => {
  const a=file('one'),b=file('two'),c=file('two'),extra=file('three')
  const {send,read,change,values} = whenever(draft('A',a,b))
  const left=send(),right=send('two')
  change('one',draft('B',a,b))
  change('one',draft('A',extra,c,a))
  assert.equal(right.settle('Rejected').action,'Retain')
  const report=left.settle('Accepted')
  assert.equal(report.action,'Retain')
  assert.equal(report.removed,1)
  assert.equal(read('one').files[1],c)
  assert.deepEqual(read('one'),draft('A',extra,c))
  assert.deepEqual(read('two'),draft('B'))
  const next = send()
  values.set('one',draft('A',extra,c,a))
  assert.equal(next.settle('Accepted').removed,2)
  assert.deepEqual(read('one'),draft('',a))
})

check('loss of access, same ID replacement and supersession cannot turn a late receipt into a write', () => {
  for (const order of ['old-first','new-first']) {
    const {send,read,editor,change,writes,reports}=whenever()
    const revoked = send()
    editor.discard('one')
    assert.equal(revoked.inspect(),'Revoked')
    assert.equal(revoked.settle('Accepted').action,'Ignore')
    assert.equal(reports.at(-1).receipt,'Accepted')
    assert.equal(reports.at(-1).state,'Revoked')
    change('one',draft('A'))
    assert.equal(revoked.settle('Accepted').action,'Ignore')
    const old=send(), next=send()
    if (order==='old-first') assert.equal(old.settle('Accepted').action,'Ignore')
    assert.equal(next.settle('Rejected').action,'Retain')
    if (order==='new-first') assert.equal(old.settle('Accepted').action,'Ignore')
    assert.equal(read('one').text,'A')
    assert.deepEqual(writes,[])
    const pending=send()
    editor.destroy()
    assert.equal(pending.settle('Accepted').action,'Ignore')
    assert.throws(()=>send(),/disposed/)
    assert.deepEqual(writes,[])
  }
})

check('a synchronous revocation after planning stops the DOM write and URL release', () => {
  let reads=0
  const original = draft('original',file('X'))
  const editor=policy.open({
    read(key) {
      if (++reads===2) editor.discard(key)
      return original
    },
    apply() { assert.fail('stale draft applied') }
  })
  const result=editor.begin('id', original).settle('Accepted')
  assert.equal(reads,2)
  assert.equal(result.applied,false)
  assert.equal(editor.owner('id'),undefined)
})
