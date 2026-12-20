// A side editor shares the main draft for its trace. A split editor owns a
// separate draft store. Both use the same policy and handoff state machine.
export function panelForm(policy,bindDraftForm,{
  form,input,button,store,editor,read,handlers,uncertain=()=>{},onCommit=()=>{}
}) {
  let selected=null
  let sending=null
  let disposed=false
  const generations=new Map()
  const live=ref=>{
    if (disposed || !ref) return null
    const next=read(ref.id)
    return next.target==='Live' && ref.address===next.address?next:null
  }
  const owns=ref=>!!ref && selected===ref && !!live(ref)?.visible
  const choose=(info,text,intent)=>{
    const phase=editor().owner(info.id)?.inspect()
    const prior=phase==='Unknown'?'Unknown':sending || phase==='Waiting'?'Sending':'Free'
    return policy.choose({...info,prior,text},intent)
  }
  function display(info) {
    const text=store.get(info.id)??''
    const edit=choose(info,text,'Edit')
    form.hidden=edit==='Hide'
    input.disabled=edit!=='Edit'
    button.disabled=choose(info,text,'Enable')!=='Enable'
    binding.show(info.address,info.target==='Denied'?'':text)
  }
  function put(ref,text) {
    if (!owns(ref)) return
    editor().edit(ref.id)
    store.set(ref.id,text)
  }
  function restore(ref,text) {
    if (!owns(ref)) return
    put(ref,text)
    binding.show(ref.address,text)
    input.focus()
  }
  function submit(key,original) {
    const ref=selected
    if (!ref || ref.address!==key || !owns(ref)) return
    const {id}=ref
    const route=choose(read(id),original,'Submit')
    if (route!=='Queue' && route!=='Send') return
    const text=original.trim()
    const owner=editor().begin(id,{text:original,files:[]})
    sending=owner
    function finish(value) {
      const receipt=value===true?'Accepted':value===false?'Rejected':'Unknown'
      if (sending===owner) sending=null
      if (disposed) return
      if (!live(ref) && editor().owner(id)===owner) editor().discard(id)
      const status=owner.settle(receipt)
      if (status.action==='Ignore') return
      if (selected?.address===key && owns(selected)) display(read(id))
      if (status.action==='Wait' && editor().owner(id)===owner) {
        uncertain({trace:id,address:key,attempt:owner.id,resolve(answer) {
          if (typeof answer!=='boolean') throw TypeError('Expected confirmation of this handoff')
          finish(answer)
        }})
      }
      onCommit(id,status)
    }
    // Keep the synchronous Canopus call and defer its result to a microtask,
    // including a synchronous true. This preserves the shared submit lock.
    try {
      if (!owns(ref)) { finish(false); return }
      const result=route==='Queue'?handlers.onQueue(id,text,[],true)
        :handlers.onSend(id,text,[],false,true)
      Promise.resolve(result).then(finish,()=>finish(null))
    } catch {
      finish(null)
    }
  }
  const binding=bindDraftForm(form,{input,button,submit,edit(key,text) {
    if (selected?.address===key && owns(selected)) put(selected,text)
    else binding.show(null,'')
  }})

  function show(id) {
    const info=read(id)
    const previous=generations.get(id)
    if (previous && previous!==info.generation) discard(id)
    if (info.target==='Denied') {
      discard(id)
      display(info)
      return null
    }
    generations.set(id,info.generation)
    if (selected?.address!==info.address)
      selected=Object.freeze({id,address:info.address})
    display(info)
    return selected
  }
  function hide(scrub=false) {
    selected=null
    if (scrub) binding.show(null,'')
  }
  function discard(id) {
    if (selected?.id===id) hide(true)
    if (sending?.key===id) sending=null
    generations.delete(id)
    store.delete(id)
    editor().discard(id)
  }
  function destroy() {
    if (disposed) return
    disposed=true
    selected=sending=null
    generations.clear()
    binding.destroy()
  }
  return Object.freeze({show,hide,discard,owns,restore,destroy})
}
