import {capture,editorState,id,sameGrant,samePage,sameTurn,steerProof,version} from './command.mjs'
import {complete,latest,lookup,ready} from './records.mjs'

const addressed=(input,c)=>['turn','dispatch','epoch'].every(k=>
  !Object.hasOwn(input,k) || input[k]===c.owner[k])

// The frame comes from the trusted fixture at receipt, before any callbacks.
// Its page + opening identify the connection; a terminal event additionally
// needs a proven epoch. A real cancel notice carries no attempt identifier.
export function turnEvents({current,clear,newId},ledger,records) {
  async function fact(who,request,proof,match) {
    let finding
    const applied=await ledger.change(who,(book,s)=>{
      const r=lookup(book,request)
      if (!r?.issued || !sameGrant(who,r.command.owner) || !match(r.command)) return false
      finding=records.observe(book,r,s,proof)
      return !['Drop','Wait'].includes(finding)
    })
    if (!applied) return 'Drop'
    if (finding==='AcceptClear') {
      const c=lookup(applied,request).command
      // Another tab may have cancelled between the receipt commit and
      // its completion callback. A newer edit can arrive at either await.
      const row=await ledger.load(who)
      const s=current()
      if (!row || row.book.fence!==c.fence || row.book.head.ended || row.book.head.interrupt ||
          !sameTurn(c.owner,row.book.head) || !sameGrant(c.owner,row.book.head) ||
          latest(row.book,c.owner,'Steer')?.command.request!==request ||
          editorState(c,s)!=='Same' || clear(c)!==true) return 'AcceptKeep'
    }
    return finding
  }
  const timeout=(who,request)=>fact(who,request,'Absent',()=>true)

  // This stronger receipt belongs to the test service alone. A hub event
  // with source=owner is evidence about the turn, not the sender.
  function confirm(who,request,outcome) {
    if (!['Stopped','Refused'].includes(outcome)) return Promise.resolve('Drop')
    return fact(who,request,outcome,c=>c.intent==='Cancel' && sameTurn(c.owner,who))
  }
  async function receive(origin,event) {
    const who=capture(current())
    if (!who || !samePage(origin,who) || !ledger.allowed(who) ||
        event?.trace!==who.trace || !event.input || typeof event.input!=='object') return 'Drop'
    const {kind,input}=structuredClone(event)
    if (kind==='steer_receipt' && id(input.request))
      return fact(who,input.request,steerProof(input),c=>c.intent==='Steer' && addressed(input,c))
    if (!id(origin.turn) || !id(origin.dispatch) || input.turn!==origin.turn ||
        !addressed(input,{owner:origin})) return 'Drop'
    if (kind==='turn_stop_failed') {
      const applied=await ledger.change(who,(book,s)=>{
        const r=latest(book,origin,'Cancel')
        return r?.issued && records.observe(book,r,s,'Absent')==='Check'
      })
      return applied?'Check':'Drop'
    }
    if (!['cancel','agent_done','agent_refused'].includes(kind)) return 'Drop'
    const manual=kind==='cancel' && input.source==='owner'?newId():null
    const changed=await ledger.change(who,(book,s)=>{
      let touched=false
      if (sameTurn(origin,book.head) && !book.head.ended) {
        book.head.ended=true
        book.head.endKind=kind
        if (kind==='cancel') book.head.cancelSource=['agent','owner'].includes(input.source)?input.source:''
        // History may be the first evidence of a manual stop missed
        // during reconnect. A duplicate after explicit resume is inert.
        if (manual && !book.pause) {
          book.pause=manual
          book.queue.paused=true
        }
        touched=true
      }
      for (const row of book.records) {
        if (complete(row) || !sameTurn(row.command.owner,origin) || !sameGrant(row.command.owner,who)) continue
        if (ready(row)) {
          records.advance(row,'withdraw')
          touched=true
        } else if (records.observe(book,row,s,'Ended')==='Observe') touched=true
      }
      return touched
    })
    return changed?'Observe':'Drop'
  }

  // The replay position is supplied by the fixture. A new connection must
  // establish its own ordering before applying a pending/manual snapshot.
  async function barrier(origin,{pending,manual,serial}) {
    if (!version(serial) || typeof pending!=='boolean' || typeof manual!=='boolean') return false
    const mark=manual?newId():null
    return !!await ledger.change(origin,book=>{
      if (!sameTurn(origin,book.head) || serial<=book.head.barrier) return false
      book.head.barrier=serial
      book.head.interrupt=pending
      if (manual) {
        book.queue.paused=true
        book.pause=mark
      }
      return true
    },{valid:s=>sameTurn(origin,s)})
  }
  return {receive,confirm,timeout,barrier}
}
