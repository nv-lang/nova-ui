import test from 'node:test'
import assert from 'node:assert/strict'
import {bindDraftForm} from '../../client/index.js'

function fixture() {
  const form=new EventTarget(), calls=[]
  const input=Object.assign(new EventTarget(),{form,value:''})
  const button=Object.assign(new EventTarget(),{form})
  const options={input,button,edit:(...args)=>calls.push(['edit',...args]),
    submit:(...args)=>calls.push(['submit',...args])}
  const api=bindDraftForm(form,options)
  const fire=(target,name,details={})=>{
    const event=Object.assign(new Event(name,{cancelable:true}),details)
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  function type(text,details={}) { input.value=text; fire(input,'input',details) }
  return {form,input,button,calls,api,fire,type,options}
}

test('native submission guards active owner, editable target and one binding per form',()=>{
  const {form,input,button,calls,api,fire,type,options}=fixture()
  assert.equal(bindDraftForm(form,options),api)
  assert.throws(()=>bindDraftForm(form,{...options,input:{form}}),TypeError)
  assert.throws(()=>bindDraftForm(form,{...options,input:{form:null}}),TypeError)
  assert.throws(()=>api.show('',3),TypeError)
  assert.equal(fire(form,'submit'),true)
  api.show('one','old')
  type('a')
  type('ab')
  fire(form,'submit',{submitter:{}})
  button.disabled=true
  type('new')
  fire(form,'submit')
  button.disabled=false
  fire(form,'submit',{submitter:button})
  assert.deepEqual(calls,[
    ['edit','one','a'],['edit','one','ab'],['edit','one','new'],['submit','one','new']
  ])
  input.disabled=true
  type('discarded')
  assert.equal(input.value,'new')
  api.show(null,'deleted')
  assert.equal(input.value,'')
  api.destroy()
  api.show('one','ignored')
  type('after')
  assert.equal(fire(form,'submit'),false)
  assert.equal(calls.length,4)
  assert.notEqual(bindDraftForm(form,options),api)
})

test('an old gesture never commits a replacement draft, even after A to B to A',()=>{
  const {input,button,calls,api,fire,type,form}=fixture()
  const cycle=()=>{api.show('B','two');api.show('A','replacement')}
  api.show('A','first')
  fire(input,'compositionstart')
  type('partial',{isComposing:true})
  api.show('A','first')
  assert.equal(input.value,'partial')
  fire(form,'submit')
  cycle()
  type('late',{isComposing:true})
  input.value='late final'
  fire(input,'compositionend')
  assert.equal(input.value,'replacement')
  assert.deepEqual(calls,[])
  fire(button,'keydown',{key:'Enter'})
  cycle()
  assert.equal(fire(button,'click',{detail:0}),true)
  fire(button,'pointerdown')
  cycle()
  assert.equal(fire(button,'click',{detail:1}),true)
  assert.equal(fire(button,'keydown',{key:'Enter',repeat:true}),true)
  assert.equal(fire(button,'keydown',{key:' ',keyCode:229}),true)
  assert.equal(fire(button,'click',{detail:0}),false)
  fire(input,'compositionstart')
  type('かな',{isComposing:true})
  fire(input,'compositionend')
  assert.deepEqual(calls,[['edit','A','かな']])
})
