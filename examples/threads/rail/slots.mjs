// One outstanding read per physical reply address, shared across panel openings.
// A read is reserved before dispatch. Only a matching reply can consume an
// uncertain send. The peer must not push or duplicate these two event kinds.
const key=(trace,topic)=>JSON.stringify([trace,topic])
const get=(topic,trace)=>topic==='details'
  ? {kind:'task_details_get',trace,input:{}}
  : {kind:'usage_report_get',trace,input:{scope:topic}}

// Inspect only the discriminator, never row contents, to drain a closed slot.
function topicOf(event) {
  if (event.kind==='task_details') return 'details'
  if (event.kind!=='usage_report') return
  const body=Object.getOwnPropertyDescriptor(event,'input')?.value
  const scope=body && Object.getOwnPropertyDescriptor(body,'scope')?.value
  return scope==='thread' || scope==='task'?scope:undefined
}

export function railSlots(factory,{current,send,arm,receive,unknown,observe,reset}) {
  const slots=new Map(), pending=new Map()
  let wire, pumping=false

  function apply(slot,signal) {
    const result=slot.session.transition(signal)
    if (result.status==='ignored') return
    const {state,answer}=result.snapshot
    if (answer && slots.get(slot.key)===slot) slots.delete(slot.key)
    if (state!=='Waiting') {
      const cancel=slot.cancel
      slot.cancel=null
      cancel?.()
    }
    return state
  }

  function replace(revoked=false) {
    pending.clear()
    for (const slot of [...slots.values()]) apply(slot,revoked?'revoke':'replace')
  }

  function expire(slot,signal) {
    if (slots.get(slot.key)!==slot || apply(slot,signal)!=='Draining') return
    if (current()===slot.owner) unknown(slot.topic)
  }

  function dispatch(slot) {
    slots.set(slot.key,slot)
    if (current()!==slot.owner || wire!==slot.wire || !wire.ready) {
      apply(slot,'replace')
      return
    }
    // No gap between permitting the send and being able to receive its reply.
    if (apply(slot,'dispatch')!=='Waiting') return
    let sent
    try { sent=send(get(slot.topic,slot.owner.trace)) } catch { sent=undefined }
    if (slots.get(slot.key)!==slot) return // synchronous reply or disconnect
    if (sent===false) {
      apply(slot,'unsent')
      if (current()===slot.owner) unknown(slot.topic)
    } else if (sent!==true) expire(slot,'unknown')
    else if (arm && slot.session.snapshot().state==='Waiting') {
      const cancel=arm(()=>expire(slot,'timeout'))
      if (slot.session.snapshot().state==='Waiting') slot.cancel=cancel
      else cancel?.()
    }
  }

  function flush() {
    if (pumping || !wire?.ready || wire.inside) return
    pumping=true
    try {
      while (wire?.ready && !wire.inside) {
        const entry=[...pending.values()].find(item=>!slots.has(item.key))
        if (!entry) break
        pending.delete(entry.key)
        dispatch({...entry,wire,session:factory.create()})
      }
    } finally { pumping=false }
  }

  function request(topic) {
    const owner=current()
    if (!owner || owner.access!=='Allowed' || (topic!=='thread' && !owner.task)) return false
    const id=key(owner.trace,topic), old=slots.get(id)
    if (old?.owner===owner && old.session.snapshot().state!=='Draining') return true
    pending.set(id,{key:id,owner,topic})
    flush()
    return true
  }

  function handle(link,event) {
    if (!event || typeof event!=='object') return
    if (event.kind==='sessions_ready' && Array.isArray(event.sessions)) {
      link.ready=true
      return
    }
    if (!link.ready || typeof event.trace!=='string') return
    const topic=topicOf(event)
    if (!topic) {
      if (event.kind!=='usage_report') observe(event,()=>link===wire)
      return
    }
    const slot=slots.get(key(event.trace,topic))
    if (!slot || slot.wire!==link) return
    const owner=current()
    if (slot.owner!==owner) apply(slot,'replace')
    if (apply(slot,'reply')==='Delivered' && slot.owner===owner && wire===link)
      receive(topic,owner,event,()=>wire===link && current()===owner)
  }

  function disconnect() {
    wire=undefined
    for (const slot of [...slots.values()]) apply(slot,'offline')
    reset()
  }

  function connect() {
    if (wire) disconnect()
    const link=wire={ready:false,inside:0}
    return Object.freeze({
      frame(events) {
        if (wire!==link) return
        link.inside++
        try {
          for (const e of Array.isArray(events)?events:[events]) {
            if (wire!==link) break
            handle(link,e)
          }
        } finally {
          link.inside--
          if (wire===link) flush()
        }
      },
      stop() { if (wire===link) disconnect() }
    })
  }

  function status(topic,owner) {
    const id=key(owner.trace,topic)
    const slot=slots.get(id)
    if (slot?.owner===owner) return slot.session.snapshot().state
    if (pending.get(id)?.owner===owner) return slot?'Draining':'Reserved'
    return null
  }
  return Object.freeze({request,connect,replace,status,ready:()=>wire?.ready===true})
}
