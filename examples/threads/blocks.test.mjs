import assert from 'node:assert/strict'
import {test} from 'node:test'
import {blocks} from '../../client/blocks.js'

// Stands in for the DOM text node the browser would create.
globalThis.document={createTextNode:data=>({nodeType:3,data})}
const card={nodeType:1,name:'card'}
const calls=[]
const render=blocks({
  thread:args=>{calls.push(args);return card},
  empty:()=>undefined,
  broken:()=>{throw new Error('renderer failed')},
})
const run=(source,extra={})=>render({version:1,messageId:'m1',blockId:'b1',source,...extra})

test('a valid card reaches only its registered renderer',() => {
  calls.length=0
  for(const id of ['demo','Chat_2','a-b','x'.repeat(80)]){
    const source=`::thread[Другой поток]{id:${id}}`
    assert.equal(run(source),card)
    assert.deepEqual(calls.pop(),{key:'["m1","b1"]',label:'Другой поток',id})
  }
  for(const label of ['','<img src=x>','a[b','a{id:x}','т '.repeat(60)]){
    assert.equal(run(`::thread[${label}]{id:demo}`),card)
    assert.equal(calls.pop().label,label)
  }
})

test('a quoted id is the same id as a bare one',() => {
  calls.length=0
  assert.equal(run('::thread[Другой поток]{id:"demo"}'),card)
  assert.deepEqual(calls.pop(),{key:'["m1","b1"]',label:'Другой поток',id:'demo'})
  assert.equal(run('::thread[L]{id:"Chat_2-a"}'),card)
  assert.equal(calls.pop().id,'Chat_2-a')
  assert.equal(run('::thread[L]{id:"'+'x'.repeat(80)+'"}'),card)
  assert.equal(calls.pop().id.length,80)
})

test('the key is made from messageId and blockId',() => {
  calls.length=0
  run('::thread[L]{id:demo}',{messageId:'m2',blockId:'b2'})
  assert.deepEqual(calls,[{key:'["m2","b2"]',label:'L',id:'demo'}])
})

test('invalid sources come back as exact text without calling a renderer',() => {
  const count=calls.length
  const invalid=[
    // unknown renderer, renderer without a result, renderer that throws
    '::vote[L]{id:demo}','::threadx[L]{id:demo}','::empty[L]{id:demo}','::broken[L]{id:demo}',
    // id: missing, empty, bad alphabet, too long, spaces
    // quotes: unbalanced on either side, doubled id, wrong quote characters, quoted junk
    '::thread[L]{id:"demo}','::thread[L]{id:demo"}','::thread[L]{id:demo"}{id:"demo}','::thread[L]{id:""demo""}',
    '::thread[L]{id:demo,id:"demo"}','::thread[L]{id:"demo",id:demo}','::thread[L]{id:"demo",id:"demo"}',
    '::thread[L]{id:"demo}{id:demo"}','::thread[L]{id:"de\"mo"}',
    "::thread[L]{id:'demo'}",'::thread[L]{id:“demo”}','::thread[L]{id:"de mo"}','::thread[L]{id:" demo"}',
    '::thread[L]{id:""}','::thread[L]{id:"has.dot"}','::thread[L]{id:"'+'x'.repeat(81)+'"}','::thread[L]{id:"demo\\n"}',
    '::thread[L]{}','::thread[L]{id}','::thread[L]{id:}','::thread[L]{id:has.dot}','::thread[L]{id:../x}',
    '::thread[L]{id:DROP TABLE}','::thread[L]{id:демо}','::thread[L]{id: x}','::thread[L]{id:x }',
    '::thread[L]{id:x\n}','::thread[L]{id:'+'x'.repeat(81)+'}','::thread[L]{id:a;b}',
    // duplicate ids and extra fields
    '::thread[L]{id:demo,id:demo}','::thread[L]{id:demo id:demo}','::thread[L]{id:demo}{id:demo}',
    '::thread[L]{id:demo,label:x}','::thread[L]{id:demo,title:}','::thread[L]{label:x,id:demo}',
    '::thread[L]{ID:demo}','::thread[L]{thread:demo}',
    // broken scheme
    ':thread[L]{id:demo}',':::thread[L]{id:demo}','thread[L]{id:demo}','::thread[L]id:demo}','::thread[L](id:demo)',
    '::thread[L]{id:demo','::thread[L]{id:demo}}','::thread[L]','::thread{ id:demo}','::[L]{id:demo}',
    '::thread[L]{id:demo} trailing','lead ::thread[L]{id:demo}','::Thread[L]{id:demo}','::thread[L]{id:demo}{id:x}',
    // label: missing bracket, newline, control character, too long
    '::thread[L{id:demo}','::thread[a\nb]{id:demo}','::thread[a\x00b]{id:demo}','::thread['+'L'.repeat(121)+']{id:demo}',
    // other shapes
    '', 'plain text', 'id:demo', '::thread', null, undefined, 42, {}, ['::thread[L]{id:demo}']
  ]
  for(const source of invalid){
    let node
    assert.doesNotThrow(()=>{node=run(source)},String(source))
    const expected=typeof source==='string'?source:String(source)
    assert.deepEqual(node,{nodeType:3,data:expected})
  }
  assert.equal(calls.length,count)
})

test('a very long source comes back as exact text without calling a renderer',() => {
  const count=calls.length
  const long='::thread['+'L'.repeat(4096)+']{id:demo}'
  for(const source of [long,'x'.repeat(4097),'x'.repeat(1e6)]){
    assert.deepEqual(run(source),{nodeType:3,data:source})
  }
  assert.equal(run('x'.repeat(4096)).data.length,4096)
  assert.equal(calls.length,count)
})

test('an unsupported version or bad ids come back as text without calling a renderer',() => {
  const count=calls.length
  const source='::thread[L]{id:demo}'
  for(const extra of [
    {version:undefined},{version:null},{version:'1'},{version:2},{version:0},{version:1.5},
    {messageId:undefined},{messageId:''},{messageId:'m.x'},{messageId:1},{messageId:'x'.repeat(81)},
    {blockId:undefined},{blockId:''},{blockId:'b/x'},{blockId:{}},{blockId:'x'.repeat(81)}
  ]){
    assert.deepEqual(run(source,extra),{nodeType:3,data:source})
  }
  assert.deepEqual(render({source}),{nodeType:3,data:source})
  assert.equal(calls.length,count)
})
