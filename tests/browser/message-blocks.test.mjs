import {test} from 'node:test'
import assert from 'node:assert/strict'
import {messageBlocks} from '../../client/message-blocks.js'

const doc = {
  createElement(tag) {
    return {tag,nodeType:1,children:[],dataset:{},setAttribute(k,v){this[k]=v},
      append(...nodes){ this.children.push(...nodes) },replaceChildren(...nodes){ this.children=nodes }}
  }
}
const scope={generation:'first',threadId:'t1'}
const source='::counter[<b>]{id:demo}'
const grant=(id='a:1',label='A')=>({id,source,revision:2,blocks:[{kind:'counter',id:'demo',data:{label}}]})
const snapshot=(revision,messages)=>({version:1,...scope,revision,messages})
const message=(extra={})=>({...scope,id:'a:1',role:'agent',complete:true,source,...extra})

function setup() {
  const disclosures=[]
  const registry=messageBlocks(doc,{...scope,disclose(open,event){
    disclosures.push([open,event])
    return open?'Hide':'Show'
  }, renderers:{counter:{
    decode(data){
      if (typeof data.label !== 'string') throw TypeError('Invalid label')
      return {label:data.label}
    },
    render(doc,data){
      const element=doc.createElement('span')
      element.textContent=data.label
      return element
    }
  }}})
  return {registry,disclosures}
}

test('two messages share a directive but never its data or state',()=>{
  const {registry,disclosures}=setup()
  const data=grant()
  registry.publish(snapshot(1,[data,grant('a:2','B')]))
  data.blocks[0].data.label='changed'
  const first=registry.forMessage(message())
  const one=first.render(source)
  const two=registry.forMessage(message({id:'a:2'})).render(source)
  assert.equal(first.render(source),null)
  assert.equal(one.children[0].textContent,'<b>')
  assert.equal(one.children[1].textContent,'A')
  assert.equal(two.children[1].textContent,'B')
  one.children[0].onclick()
  assert.deepEqual(disclosures,[[false,'Toggle']])
  assert.equal(one.children[1].hidden,false)
  assert.equal(two.children[1].hidden,true)
  registry.publish(snapshot(2,[grant()]))
  assert.equal(registry.forMessage(message()).render(source),one)
  assert.equal(two.children.length,0)
})

test('an exact completed agent message in its original scope is required',()=>{
  const {registry}=setup()
  registry.publish(snapshot(4,[grant()]))
  for(const invalid of [{role:'user'},{role:'service_note'},{id:'other'},{threadId:'t2'},
    {generation:'another'},{complete:false},{complete:'true'},{source:source+'!'}])
    assert.equal(registry.forMessage(message(invalid)),null)
  for(const bogus of [snapshot(3,[]),snapshot(4,[]),{...snapshot(5,[]),generation:'other'},
    {...snapshot(5,[]),threadId:'t2'}]) assert.equal(registry.publish(bogus),false)
  assert.ok(registry.forMessage(message()).render(source))
})

test('withdrawal invalidates previously saved contexts, controls and handlers',()=>{
  const {registry,disclosures}=setup()
  registry.publish(snapshot(1,[grant()]))
  const context=registry.forMessage(message())
  const node=context.render(source)
  const button=node.children[0]
  const retained=button.onclick
  registry.publish(snapshot(2,[]))
  retained()
  assert.equal(button.onclick,null)
  assert.equal(context.render(source),null)
  assert.deepEqual(disclosures,[])
  assert.equal(node.children.length,0)
  registry.destroy()
  assert.equal(registry.publish(snapshot(3,[grant()])),false)
})

test('malformed, duplicate or oversized entries leave a native paragraph',()=>{
  const good=grant()
  const block=good.blocks[0]
  const invalid=[
    [grant(),grant()],[{...good,blocks:[block,block]}],[{...good,extra:true}],
    [{...good,blocks:[{...block,action:'move'}]}],[{...good,blocks:[{...block,data:{}}]}],
    [{...good,blocks:[{...block,kind:'foreign'}]}],
    [{...good,blocks:Array.from({length:13},(_,i)=>({...block,id:i?'k'+i:'demo'}))}],
    [{...good,revision:1.1}],[{...good,revision:-1}]
  ]
  for(const messages of invalid){
    const {registry}=setup()
    registry.publish(snapshot(1,messages))
    assert.equal(registry.forMessage(message())?.render(source)??null,null)
  }
})

test('a semantic change without a new revision clears the old view',()=>{
  const {registry}=setup()
  registry.publish(snapshot(1,[grant()]))
  const node=registry.forMessage(message()).render(source)
  registry.publish(snapshot(2,[grant('a:1','changed')]))
  assert.equal(registry.forMessage(message()),null)
  assert.equal(node.children.length,0)
})
