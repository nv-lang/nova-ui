import test from 'node:test'
import assert from 'node:assert/strict'
import {choiceForm} from '../../client/index.js'

const single={count:3,multiple:false}
const multi={count:12,multiple:true}
test('only a single radio field opts into preselection',()=>{
  assert.deepEqual(choiceForm([single],{preselect:true}).snapshot().answers[0].picked,[0])
  for(const fields of [[single,single],[multi],[{...single,count:0}]]) {
    const form=choiceForm(fields,{preselect:true})
    assert.equal(form.ready(),false)
    assert.deepEqual(form.snapshot().answers[0].picked,[])
  }
})
test('one option replaces text but the prior free answer survives returning to it',()=>{
  const f=choiceForm([single])
  const original=f.snapshot()
  f.edit(0,'  ')
  assert.equal(f.ready(),false)
  f.edit(0,'текст 💬')
  assert.equal(f.ready(),true)
  assert.equal(f.snapshot().cursor[0],3)
  f.choose(0,2)
  assert.deepEqual(f.snapshot().answers[0],{picked:[2],other:false,text:'текст 💬'})
  f.move(0,2,1)
  assert.deepEqual(f.snapshot().answers[0],{picked:[],other:true,text:'текст 💬'})
  assert.equal(f.move(0,3,1).cursor[0],0)
  assert.equal(f.move(0,0,-1).cursor[0],3)
  assert.equal(original.answers[0].text,'')
  assert.throws(()=>original.answers[0].picked.push(0),TypeError)
})
test('multiple choices retain numeric order while moving the cursor and editing text',()=>{
  const f=choiceForm([single,multi,single])
  for (const i of [11,2,5,9,5]) f.choose(1,i)
  f.edit(1,'保留')
  f.move(1,12,1)
  assert.deepEqual(f.snapshot().answers[1],{picked:[2,9,11],other:true,text:'保留'})
  assert.equal(f.snapshot().cursor[1],0)
  assert.equal(f.missing(1),2)
  f.visit(2)
  f.choose(2,1)
  assert.equal(f.missing(),0)
  f.choose(0,0)
  assert.equal(f.missing(),-1)
  assert.equal(f.ready(),true)
  const locked=f.sent()
  assert.equal(f.choose(0,1),locked)
  assert.equal(f.edit(1,'other'),locked)
  assert.equal(f.move(1,2,1),locked)
  assert.equal(f.ready(),false)
  f.sent(false)
  assert.equal(f.ready(),true)
})
test('the specification is copied and invalid coordinates cannot select another field',()=>{
  const spec={...single}
  const f=choiceForm([spec])
  spec.count=70
  const before=f.snapshot()
  for (const bad of [-1,0.5,4,'0',null,undefined]) {
    assert.equal(f.choose(0,bad),before)
    assert.equal(f.cursor(0,bad),before)
    assert.equal(f.choose(bad,0),before)
    assert.equal(f.visit(bad),before)
  }
  for(const fields of [[],null,[{}],[{count:1,multiple:0}],[{count:-1,multiple:true}],new Array(1)])
    assert.throws(()=>choiceForm(fields),TypeError)
  assert.throws(()=>f.edit(0,1),TypeError)
  assert.throws(()=>f.sent(null),TypeError)
})

test('closed questions wrap over actual options and never gain a free answer',()=>{
  for (const multiple of [true,false]) {
    const field={count:3,multiple,freeText:false}
    const f=choiceForm([field,{count:0,multiple:false,freeText:true}])
    field.freeText=true
    const first=f.snapshot()
    assert.equal(f.cursor(0,3),first)
    assert.equal(f.choose(0,3),first)
    assert.equal(f.edit(0,'unavailable'),first)
    assert.equal(f.move(0,3,-1),first)
    assert.equal(f.move(0,0,-1).cursor[0],2)
    assert.deepEqual(f.snapshot().answers[0].picked,multiple?[]:[2])
    assert.equal(f.move(0,2,1).cursor[0],0)
    if (multiple) f.choose(0,0)
    f.edit(1,'open')
    assert.deepEqual(f.snapshot().answers[0],{picked:[0],text:'',other:false})
    assert.equal(f.ready(),true)
  }
  for (const freeText of [null,0,'false',{}])
    assert.throws(()=>choiceForm([{...multi,freeText}]),TypeError)
  assert.throws(()=>choiceForm([{count:0,multiple:true,freeText:false}]),TypeError)
  const one=choiceForm([{count:1,multiple:false,freeText:false}],{preselect:true})
  assert.equal(one.move(0,0,-1).cursor[0],0)
  assert.deepEqual(one.snapshot().answers[0].picked,[0])
})
