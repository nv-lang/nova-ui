import {draftFacts,observeQueue} from './queue-policy.mjs'
import {queueRecords} from './queue-records.mjs'

// In-memory host for the regular preview. The durable experiment uses the
// same records and policies, with a different commit boundary.
export function pageQueue(policy,{
  read,ui,scope,send,render,delivery,identifier,attempt,
  beforeEffect=()=>{},uncertain=()=>{},guarded=true
}) {
  const queues=new Map()
  const ownerOf=trace=>{
    const owner=scope(trace)
    const target=read(trace)
    return target?.id===trace && (!guarded || !target.archived) ? owner : null
  }
  const records=queueRecords(policy)
  function book(trace,create=false) {
    const owner=ownerOf(trace)
    const value=queues.get(trace)
    if (owner?.allowed!==true) return null
    if (value && value.scope===owner.key) return value
    if (!create || !owner.key) return null
    const next=records.blank(owner.key)
    queues.set(trace,next)
    return next
  }
  const items=trace=>{
    const list=book(trace)
    return list?records.observe(list):[]
  }
  const ticket=(id,revision,scope)=>Object.freeze({id,revision,scope})
  function snapshot(trace,list,justSent) {
    const subject=ownerOf(trace)
    return observeQueue({trace,ui,session:read(trace),justSent,previous:list.sentAt?.turn,
      paused:list.paused,address:subject?.allowed!==true?'Denied':list.scope===subject.key?'Current':'Stale',
      delivery:delivery(trace).some(c=>['sending','uploading','retrying','accepted'].includes(c.state) ||
        guarded && c.state==='unknown')})
  }
  function take(trace,expected,intent,justSent) {
    const list=book(trace)
    if (!list || !expected) return null
    return records.claim(list,expected,intent,snapshot(trace,list,justSent),attempt())
  }
  function valid(trace,list,claim) {
    return book(trace)===list && ownerOf(trace)?.allowed===true && records.owns(list,claim)
  }
  function issue(trace,expected,intent,justSent) {
    const list=book(trace)
    if (!list) return false
    const claim=take(trace,expected,intent,justSent)
    if (!claim) return false
    beforeEffect(trace,claim)
    const facts=snapshot(trace,list,justSent)
    const still=policy.action(intent,{...facts,used:list.sentAt?.key!==claim.key && facts.used})
    if (!valid(trace,list,claim) || still!==claim.action || facts.turn!==claim.turn) {
      records.advance(list,claim,'cancel')
      render()
      return false
    }
    if (!records.advance(list,claim,'dispatch')) return false
    const command=records.lookup(list,claim.id).command
    function settle(value) {
      if (book(trace)!==list || !records.owns(list,claim)) return false
      const known=records.lookup(list,claim.id).point.state==='Checking'
      const event=value===true?'stored':value===false?(known?'absent':'release'):'lost'
      const card=value===true && delivery(trace).find(c=>c.origin===claim.id)
      const changed=records.advance(list,claim,event,card?{cardId:card.id,clientTurn:card.clientTurn}:null)
      if (!changed) return false
      render()
      if (event==='lost') uncertain({trace,ticket:claim,resolve(answer) {
        if (typeof answer!=='boolean') throw TypeError('Expected an authoritative queue receipt')
        return settle(answer)
      }})
      return true
    }
    let result
    try {
      result=send(trace,command.text,command.images.map(image=>({...image})),claim.action==='Urgent',command.asText,claim.id)
    } catch { result=null }
    if (typeof result?.then==='function') Promise.resolve(result).then(settle,()=>settle(guarded?null:false))
    else settle(result)
    return true
  }
  function drain(justSent=new Set()) {
    for(const [trace,list] of queues) {
      const head=list.rows[0]
      if (head && !head.claim) issue(trace,ticket(head.id,head.revision,list.scope),'Automatic',justSent)
    }
  }
  function enqueue(trace,text,images=[],asText=false) {
    const list=book(trace,true)
    if (!list || scope(trace)?.allowed!==true || typeof text!=='string' ||
        !Array.isArray(images) || !text.trim()&&!images.length) return false
    records.append(list,identifier(),{text,images:images.slice(),asText})
    render()
    drain()
    return true
  }
  function restore(trace,expected,before,live,apply) {
    const list=book(trace)
    if (!list) return false
    const claim=take(trace,expected,'Edit')
    if (!claim) return false
    beforeEffect(trace,claim)
    const allowed=valid(trace,list,claim) && (!guarded || (
      before?.address===claim.scope && policy.canReturn(draftFacts(before,before,true)) &&
      policy.canReturn(draftFacts(before,live(),true))))
    if (!allowed) {
      records.advance(list,claim,'cancel')
      render()
      return false
    }
    const row=records.lookup(list,claim.id)
    if (!records.advance(list,claim,'returning')) return false
    const command=row.command
    let restored=false
    try { restored=apply(command.text,command.images.map(image=>({...image})),command.asText)===true }
    finally {
      if (!restored) {
        records.advance(list,claim,'release')
        render()
      }
    }
    if (!restored) return false
    records.advance(list,claim,'edited')
    render()
    return true
  }
  return Object.freeze({
    items,enqueue,drain,restore,
    now:(trace,expected)=>issue(trace,expected,'Now'),
    paused:trace=>!!book(trace)?.paused,
    pause(trace,value=true) { const list=book(trace,true); if (list) list.paused=value },
    discard:trace=>queues.delete(trace),
    dispose:()=>queues.clear()
  })
}
