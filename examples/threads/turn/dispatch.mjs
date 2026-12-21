// Only the caller which won dispatch may present the command to the
// synthetic recipient. Reading another page's Waiting row grants no rights.
import {capture,editorState,envelope,gate,samePage,sameGrant,sameTurn,ticket,version} from './command.mjs'
import {complete,latest,lookup,ready} from './records.mjs'

function present(c,s) {
  if (!samePage(c.owner,s) || !sameTurn(c.owner,s) || s.access!=='Allowed' ||
      gate(s)==='Unavailable' || s.ended===true) return false
  return c.intent==='Steer'?editorState(c,s)==='Same':version(s.step)
}

export function turnDispatch({current,newId,issued},ledger,records) {
  const active=new Set()
  async function release(who,request) {
    // Only the original sender knows that it did not cross the recipient
    // boundary. Do not infer this from an empty read by a recovering page.
    return ledger.change(who,book=>{
      const r=lookup(book,request)
      if (!r || r.issued || complete(r)) return false
      records.advance(r,ready(r)?'withdraw':'unsent')
      return true
    })
  }
  async function start(who,intent,before) {
    const live=current()
    if (!ledger.allowed(who) || !sameTurn(who,live) || !capture(live)) return 'Drop'
    const source={...live,editor:{...live.editor}}
    if (gate(source)==='Unavailable' || intent==='Steer' && gate(source)!=='Both') return 'Invalid'
    const token=JSON.stringify([who,intent])
    if (active.has(token)) return 'Wait'
    active.add(token)
    try {
      let result='Drop'
      const request=newId()
      const reserved=await ledger.change(who,(book,s)=>{
        result=records.decision(book,who,s,intent)
        if (result!==intent) return false
        const previous=latest(book,who,intent)?.command
        const visible=previous && sameGrant(who,previous.owner)?previous.request:null
        if (visible!==before) {
          result='Refresh'
          return false
        }
        // Bind the exact editor observed at the click, before any reads.
        const c=ticket(source,intent,request,book.fence)
        if (!present(c,s)) return false
        records.reserve(book,c)
        return true
      },{valid:s=>sameTurn(who,s) && gate(s)!=='Unavailable' &&
        (intent!=='Steer' || (gate(s)==='Both' && s.editor.revision===source.editor.revision &&
          s.editor.text===source.editor.text))})
      if (!reserved) return result===intent?'Drop':result
      const command=lookup(reserved,request).command
      const valid=s=>present(command,s)
      const waiting=await ledger.change(who,(book,s)=>{
        const r=lookup(book,request)
        if (!r || !ready(r) || !records.eligible(book,r,s)) return false
        records.advance(r,'dispatch')
        return true
      },{valid})
      if (!waiting) {
        await release(who,request)
        return 'Withdrawn'
      }

      // This last transaction is the mock *recipient*. It checks the exact
      // target and the cancellation fence before any pause or other effect.
      // A peer can already have moved Waiting to Checking, never to a new
      // permission to send. The callback below only logs a durable effect.
      let step
      const delivered=await ledger.change(who,(book,s)=>{
        const r=lookup(book,request)
        if (!r || r.issued || ready(r) || complete(r) || !records.eligible(book,r,s)) return false
        r.issued=true
        step=intent==='Cancel'?s.step:0
        r.step=step
        if (intent==='Cancel') {
          book.pause=request
          book.queue.paused=true
        }
        return true
      },{valid,commit:s=>intent==='Steer' || s.step===step})
      if (!delivered) {
        await release(who,request)
        return 'Unsent'
      }
      const r=lookup(delivered,request)
      issued(envelope(command,r.step),command.owner)
      return 'Issued'
    } finally {
      active.delete(token)
    }
  }
  return start
}
