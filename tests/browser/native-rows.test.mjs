import test from 'node:test'
import assert from 'node:assert/strict'
import {nativeRows} from '../../client/native-rows.js'

// Minimal child-list operations. The browser suite also checks real fragments.
function element(text, nodeType=1) {
  return {
    nodeType, text, children:[], parentNode:null,
    get firstElementChild() {return this.children[0] ?? null},
    get nextElementSibling() {
      const peers=this.parentNode.children
      return peers[peers.indexOf(this)+1] ?? null
    },
    insertBefore(child,next) {
      child.remove()
      this.children.splice(next ? this.children.indexOf(next) : this.children.length,0,child)
      child.parentNode=this
    },
    remove() {
      if (!this.parentNode) return
      const peers=this.parentNode.children
      peers.splice(peers.indexOf(this),1)
      this.parentNode=null
    },
    replaceChildren(content) {
      for (const c of [...this.children]) c.remove()
      for (const c of content.nodeType===11 ? [...content.children] : [content])
        this.insertBefore(c,null)
    }
  }
}

function fragment(text) {
  const f=element('',11)
  for (const label of [text,'more']) f.insertBefore(element(label),null)
  return f
}

test('a host can update several siblings in the same native shell',()=>{
  const root=element('list')
  const server=element('a')
  root.insertBefore(server,null)
  const list=nativeRows(root,{key:r=>r.key,readKey:n=>n.text,
    shell:r=>element(r.key),render:r=>r.content})
  const first=fragment('A')
  list.update(2,[{key:'a',content:first},{key:'b',content:element('B')}])
  assert.equal(first.children.length,0)
  assert.equal(root.firstElementChild,server)
  assert.deepEqual(server.children.map(e=>e.text),['A','more'])
  assert.equal(list.update(1,[]),false)
  const b=root.children[1]
  list.update(3,[{key:'b',content:fragment('B2')},{key:'a',content:fragment('A2')}])
  assert.equal(root.firstElementChild,b)
  assert.equal(root.children[1],server)
  assert.deepEqual(server.children.map(e=>e.text),['A2','more'])
  const shared=fragment('invalid')
  for (const content of [shared,element('text',3),{nodeType:11,host:root},root,b]) {
    assert.throws(()=>list.update(4,[{key:'a',content:shared},{key:'b',content}]),TypeError)
    assert.equal(list.revision,3)
    assert.equal(root.firstElementChild,b)
    assert.equal(server.children[0].text,'A2')
    assert.equal(shared.children.length,2)
  }
  list.update(4,[])
  assert.equal(root.children.length,0)
  list.destroy()
  assert.throws(()=>list.update(5,[]),/Disposed/)
})
