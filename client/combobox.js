// A headless binding for an editable combobox. The host owns the option
// nodes and their order. Read the active index only for the current list.
const combos=new WeakMap()
const alwaysActive=()=>true

export function bindCombobox(input,{rows,index,move,choose,dismiss,active=alwaysActive}) {
  const callbacks=[rows,index,move,choose,dismiss,active]
  if (!input?.addEventListener || !input.setAttribute ||
      !callbacks.every(f=>typeof f==='function'))
    throw TypeError('Expected a combobox and navigation callbacks')
  const bound=combos.get(input)
  if (bound && callbacks.every((fn,i)=>bound.callbacks[i]===fn)) return bound.api
  let composing=bound?.composing()??false, published=null
  bound?.api.destroy()
  const life=new AbortController()
  const attribute='aria-activedescendant'
  const previous=input.getAttribute?.(attribute)??null
  const on=(type,fn)=>input.addEventListener(type,fn,{signal:life.signal})
  on('compositionstart',()=>{ composing=true })
  on('compositionend',()=>{ composing=false })
  on('blur',()=>{ composing=false })
  on('keydown',event=>{
    const {key}=event
    if (event.defaultPrevented || input.disabled || !active() || life.signal.aborted ||
        composing || event.isComposing || event.keyCode===229) return
    if (key==='Escape') {
      event.preventDefault()
      event.stopPropagation()
      dismiss()
      return
    }
    if (!['ArrowUp','ArrowDown','Home','End','Enter'].includes(key)) return
    const all=rows()
    if (life.signal.aborted || !all.length) return
    const i=index()
    if (life.signal.aborted) return
    const valid=Number.isInteger(i) && i>=0 && i<all.length
    event.preventDefault()
    if (key==='Enter') {
      if (valid && !event.repeat) choose(all[i],event)
      return
    }
    if (key==='Home' || (!valid && key==='ArrowDown')) move(0)
    else if (key==='End' || !valid) move(all.length-1)
    else move((i+(key==='ArrowUp'?-1:1)+all.length)%all.length)
  })
  const api=Object.freeze({
    sync(id) {
      if (life.signal.aborted) return
      if (typeof id!=='string') throw TypeError('Expected option ID or empty string')
      input.setAttribute(attribute,id)
      published=id
    },
    destroy() {
      if (life.signal.aborted) return
      life.abort()
      combos.delete(input)
      if (published!==null && input.getAttribute?.(attribute)===published) {
        if (previous===null) input.removeAttribute(attribute)
        else input.setAttribute(attribute,previous)
      }
    }
  })
  combos.set(input,{api,callbacks,composing:()=>composing})
  return api
}
