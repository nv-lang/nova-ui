// Bind a native form without taking over Enter in the textarea. Owners give
// each draft a key. A new activation invalidates unfinished gestures from the
// previous one, even on A -> B -> A.
const bindings=new WeakMap()

export function bindDraftForm(form,{input,button,edit,submit}) {
  if (!form || !input || !button || input===button || input.form!==form || button.form!==form ||
      typeof edit!=='function' || typeof submit!=='function')
    throw TypeError('Expected a form, attached controls and edit and submit callbacks')
  const bound=bindings.get(form)
  if (bound) {
    if (bound.input!==input || bound.button!==button) throw TypeError('Form already bound')
    return bound.api
  }
  const life=new AbortController()
  let active=null
  let composition=null
  let pressed=null
  let pointer=null
  let last=''
  const on=(target,type,listener)=>target.addEventListener(type,listener,{signal:life.signal})
  function restore() { if (input.value!==last) input.value=last }
  function notify() {
    if (!active || input.disabled) { restore(); return }
    last=input.value
    edit(active.key,last)
  }
  on(input,'compositionstart',()=>{ composition=active })
  on(input,'input',event=>{
    if (composition || event.isComposing) {
      if (composition!==active || input.disabled) restore()
      return
    }
    notify()
  })
  on(input,'compositionend',()=>{
    const owner=composition
    composition=null
    if (owner && owner===active && !input.disabled) notify()
    else restore()
  })
  on(button,'pointerdown',()=>{ pointer=active })
  on(button,'pointercancel',()=>{ pointer=null })
  on(button,'keydown',event=>{
    if (event.key!=='Enter' && event.key!==' ') return
    if (event.repeat || event.keyCode===229 || event.isComposing || composition) {
      event.preventDefault()
      return
    }
    pressed=active
  })
  on(button,'click',event=>{
    const owner=event.detail?pointer:pressed
    pointer=pressed=null
    if ((owner && owner!==active) || composition) event.preventDefault()
  })
  on(form,'submit',event=>{
    const prevented=event.defaultPrevented
    event.preventDefault()
    if (prevented || !active || composition || input.disabled || button.disabled ||
        (event.submitter && event.submitter!==button)) return
    submit(active.key,input.value)
  })

  function show(key,text) {
    if (life.signal.aborted) return
    if ((key!==null && (typeof key!=='string'||!key)) || typeof text!=='string')
      throw TypeError('Expected a draft key or null and text')
    if (key!==active?.key) active=key===null?null:{key}
    last=active?text:''
    if (!composition || composition!==active) restore()
  }
  function destroy() {
    if (life.signal.aborted) return
    life.abort()
    bindings.delete(form)
    active=composition=pressed=pointer=null
    last=''
  }
  const api=Object.freeze({show,destroy})
  bindings.set(form,{input,button,api})
  return api
}
