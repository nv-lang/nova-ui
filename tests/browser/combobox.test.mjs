import test from 'node:test'
import assert from 'node:assert/strict'
import {bindCombobox,bindDialog} from '../../client/index.js'

function fire(input,type,properties={}) {
  const event=Object.assign(new Event(type,{cancelable:true}),properties)
  input.dispatchEvent(event)
  return event.defaultPrevented
}

test('combobox uses the current result and cannot activate an expired index or a held Enter',()=>{
  const input=new EventTarget()
  const attrs=new Map()
  input.setAttribute=(k,v)=>attrs.set(k,v)
  let active=true, i=-1, dismissals=0
  const rows=['first','second','last'], accepted=[]
  const options={rows:()=>rows,index:()=>i,active:()=>active,move:n=>{i=n},
    choose:(row,e)=>accepted.push([row,e.ctrlKey]),dismiss:()=>{dismissals++}}
  const combo=bindCombobox(input,options)
  assert.equal(bindCombobox(input,options),combo)
  assert.throws(()=>bindCombobox(input,{}),TypeError)
  const key=(key,more)=>fire(input,'keydown',{key,...more})
  combo.sync('option-1')
  assert.equal(attrs.get('aria-activedescendant'),'option-1')
  assert.throws(()=>combo.sync({}),TypeError)
  assert.ok(key('ArrowDown'))
  assert.equal(i,0)
  key('ArrowUp')
  assert.equal(i,2)
  key('ArrowDown')
  assert.equal(i,0)
  key('End')
  rows.pop()
  key('Enter')
  assert.deepEqual(accepted,[])
  key('End')
  assert.equal(i,1)
  key('Enter',{ctrlKey:true})
  key('Enter',{repeat:true})
  fire(input,'compositionstart')
  assert.equal(key('Enter'),false)
  assert.equal(key('Escape'),false)
  fire(input,'compositionend')
  key('Enter',{keyCode:229})
  key('Enter',{isComposing:true})
  key('Home')
  assert.equal(i,0)
  assert.ok(key('Escape'))
  active=false
  key('Enter')
  key('Escape')
  assert.deepEqual(accepted,[['second',true]])
  assert.equal(dismissals,1)
  combo.destroy()
  const next=bindCombobox(input,options)
  active=true
  combo.destroy()
  key('Escape')
  assert.equal(dismissals,2)
  next.destroy()
  assert.equal(key('Escape'),false)
})

test('explicit replacement updates only this combobox and preserves an active composition',()=>{
  const input=Object.assign(new EventTarget(),{setAttribute(){}})
  const hits=[]
  const options={rows:()=>['row'],index:()=>0,move(){},choose:()=>hits.push('old'),dismiss(){}}
  const first=bindCombobox(input,options)
  assert.equal(bindCombobox(input,{...options}),first)
  fire(input,'compositionstart')
  const changed={...options,choose:()=>hits.push('new')}
  assert.equal(bindCombobox(input,changed),first)
  assert.throws(()=>bindCombobox(input,{...changed,replace:'yes'}),TypeError)
  assert.throws(()=>bindCombobox(input,{...changed,replace:true,rows:null}),TypeError)
  const second=bindCombobox(input,{...changed,replace:true})
  assert.notEqual(second,first)
  first.destroy()
  assert.equal(fire(input,'keydown',{key:'Enter'}),false)
  fire(input,'compositionend')
  assert.equal(fire(input,'keydown',{key:'Enter'}),true)
  const last=bindCombobox(input,{...options,replace:true,index:()=>{
    second.destroy()
    bindCombobox(input,{...options,replace:true})
    return 0
  }})
  assert.equal(fire(input,'keydown',{key:'Enter'}),false)
  last.destroy()
  assert.equal(fire(input,'keydown',{key:'Enter'}),true)
  assert.deepEqual(hits,['new','old'])
  bindCombobox(input,options).destroy()
})

test('dialog cycles visible controls and does not steal focus from another surface',()=>{
  const doc={defaultView:{getComputedStyle:()=>({visibility:'visible'})},body:{}}
  function control() {
    return {tabIndex:0,isConnected:true,closest:()=>null,matches:()=>false,
      getClientRects:()=>[{}],focus(){doc.activeElement=this}}
  }
  const opener=control(),first=control(),last=control(),other=control()
  const items=[first,last,{...control(),disabled:true},{...control(),getClientRects:()=>[]},
    {...control(),closest:()=>({})},{...control(),tabIndex:-1}]
  const panel=Object.assign(new EventTarget(),{contains:e=>items.includes(e),querySelectorAll:()=>items})
  const nodes=new Set()
  const root=Object.assign(new EventTarget(),{ownerDocument:doc,contains:e=>e===panel || items.includes(e),
    remove:()=>nodes.delete(root)})
  const host={append:node=>nodes.add(node)}
  let dismissed=0
  const options={panel,initial:first,host,dismiss:()=>{dismissed++}}
  const dialog=bindDialog(root,options)
  assert.equal(bindDialog(root,options),dialog)
  assert.throws(()=>bindDialog(root,{...options,initial:last}),TypeError)
  opener.focus()
  assert.equal(dialog.open(),true)
  assert.equal(dialog.open(),false)
  assert.equal(doc.activeElement,first)
  assert.ok(fire(panel,'keydown',{key:'Tab',shiftKey:true}))
  assert.equal(doc.activeElement,last)
  assert.ok(fire(panel,'keydown',{key:'Tab'}))
  assert.equal(doc.activeElement,first)
  const list=control()
  panel.contains=e=>items.includes(e) || e===list
  list.compareDocumentPosition=e=>e===first ? 2 : 4
  list.focus()
  assert.equal(fire(panel,'keydown',{key:'Tab'}),false)
  assert.equal(fire(panel,'keydown',{key:'Tab',shiftKey:true}),false)
  last.focus()
  assert.ok(fire(root,'mousedown'))
  assert.equal(dismissed,1)
  dialog.close()
  assert.equal(doc.activeElement,opener)
  dialog.open()
  other.focus()
  dialog.close()
  assert.equal(doc.activeElement,other)
  opener.focus()
  dialog.open()
  opener.isConnected=false
  dialog.destroy()
  assert.notEqual(doc.activeElement,opener)
  assert.equal(nodes.size,0)
  assert.equal(dialog.open(),false)
  fire(root,'mousedown')
  assert.equal(dismissed,1)
})
