// One-line text and search inputs: publish finished values and plain Enter only.
// This layer knows nothing about requests, candidate lists or form submission:
// the host keeps the value, sends it wherever it wants and handles submit.
const bindings=new WeakMap()

function fail(message){throw new TypeError('bindField: '+message)}

// Duck-typed on purpose: the node may come from another window or an iframe.
function isField(node){
  return !!node && typeof node==='object' && node.nodeType===1 && node.tagName==='INPUT'
    && (node.type==='text'||node.type==='search')
    && typeof node.addEventListener==='function' && typeof node.removeEventListener==='function'
}

// One state per node outlives every handle, so rebinding in the middle of an
// IME composition keeps the composing flag and only swaps the callbacks.
export function bindField(input,options={}){
  if(!options || typeof options!=='object' || Array.isArray(options)) fail('expected options')
  const {change,commit}=options
  if(!isField(input)) fail('expected an <input> element with type text or search')
  for(const [name,fn] of [['change',change],['commit',commit]])
    if(fn!==undefined && typeof fn!=='function') fail(name+' must be a function when given')

  // Everything is checked before the current binding is touched.
  let state=bindings.get(input)
  if(!state){
    state={owner:null,change,commit,composing:false,trailing:null}
    // Flags of a single event are read from that event only. `composing` is
    // set by compositionstart alone and cleared by compositionend or blur.
    const active=event=>state.owner!==null && !event.defaultPrevented && !input.disabled && !input.readOnly
    state.on={
      compositionstart(){
        state.composing=true
        state.trailing=null
        return
      },
      compositionend(event){
        // The composition is over even when the callbacks must stay silent.
        state.composing=false
        state.trailing=input.value
        if(active(event)) state.change?.(input.value,event)
        return
      },
      input(event){
        if(!active(event)) return
        if(event.isComposing===true || state.composing) return
        // Some browsers deliver one `input` after compositionend with the text
        // that was just published; only that exact value (empty included) is
        // swallowed. Any other event or a later keystroke clears it first.
        if(state.trailing!==null){
          const done=state.trailing
          state.trailing=null
          if(input.value===done) return
        }
        state.change?.(input.value,event)
        return
      },
      keydown(event){
        state.trailing=null
        const ime=event.isComposing===true || event.keyCode===229
        // Enter belongs to the IME while it composes, whatever the flags say.
        if(ime || state.composing) return
        if(!active(event)) return
        if(event.key!=='Enter' || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return
        if(!state.commit) return
        // Held Enter repeats the keydown. Every repeat is prevented as well,
        // so the native form is not submitted a second time; only the first
        // press calls commit.
        event.preventDefault()
        if(!event.repeat) state.commit(input.value,event)
        return
      },
      blur(){
        // Chromium ends the composition before blur; if a browser skips
        // compositionend, plain typing afterwards must still be published.
        state.composing=false
        state.trailing=null
        return
      },
      focus(){state.trailing=null;return},
      pointerdown(){state.trailing=null;return},
    }
    bindings.set(input,state)
    for(const [type,listener] of Object.entries(state.on)) input.addEventListener(type,listener)
  }

  const self={}
  state.owner=self
  state.change=change
  state.commit=commit
  return Object.freeze({destroy(){
    // A newer binding owns the node now, or this handle already ran: nothing to do.
    if(state.owner!==self) return
    state.owner=null
    state.composing=false
    state.trailing=null
    bindings.delete(input)
    for(const [type,listener] of Object.entries(state.on)) input.removeEventListener(type,listener)
  }})
}
