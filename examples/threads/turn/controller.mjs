import {capture,gate,id,sameTurn,samePage,version} from './command.mjs'
import {turnLedger} from './ledger.mjs'
import {turnRecords} from './records.mjs'
import {turnDispatch} from './dispatch.mjs'
import {turnEvents} from './events.mjs'
import {turnQueue} from './fifo.mjs'

export function turnController(policies,ports) {
  const records=turnRecords(policies.turn)
  const queue=policies.queue.records
  const ledger=turnLedger(ports,records,policies.queue)
  const start=turnDispatch(ports,ledger,records)
  const events=turnEvents(ports,ledger,records)
  const fifo=turnQueue(ports,ledger,queue,policies.queue)
  const {current,change=()=>{}}=ports
  let last=null,serial=0,seen=0
  const matches=(who,s)=>sameTurn(who,s) && samePage(who,s) && s.access==='Allowed' && s.ready===true
  const address=()=>capture(current())
  const owned=who=>!!last && matches(who,current()) && samePage(last.who,who) && sameTurn(last.who,who)
  function snapshot() {
    if (!last || !owned(last.who)) return null
    const view=structuredClone(last)
    const s=current()
    const lane=view.ended || view.interrupt?'Unavailable':gate(s)
    const allow=intent=>policies.turn.permit({owner:'Current',access:s.access,
      target:'Same',intent,stop:view.stopGate,correction:view.steerGate,gate:lane}).name===intent
    view.canStop=version(s.step) && allow('Cancel')
    view.canSteer=allow('Steer')
    view.canQueue=lane!=='Unavailable' && view.steerGate==='Free'
    return view
  }

  async function refresh() {
    const who=address(),seq=serial
    if (!who || !matches(who,current())) return null
    const row=await ledger.load(who)
    if (seq!==serial || !matches(who,current())) return null
    if (!row || row.version<seen) return snapshot()
    seen=row.version
    const next=ledger.view(row,who,current())
    const changed=next?.version!==last?.version
    last=next
    if (changed) change()
    return snapshot()
  }
  async function restore() {
    const generation=++serial
    last=null
    seen=0
    change()
    await ledger.restore()
    return generation===serial?refresh():null
  }
  // The operation itself is never retried. A read updates the display even
  // when a peer won or an IndexedDB transaction failed.
  async function run(operation) {
    const seq=serial
    try { return await operation() }
    finally { if (seq===serial) await refresh() }
  }
  function submit(who,intent) {
    if (!owned(who) || !['Cancel','Steer'].includes(intent)) return Promise.resolve('Drop')
    const row=intent==='Cancel'?last.stop:last.steer
    return run(()=>start(who,intent,row?.request??null))
  }
  const control=fn=>(who,...args)=>owned(who)?run(()=>fn(who,...args)):Promise.resolve(false)
  return Object.freeze({snapshot,address,restore,refresh,submit,
    receive:(frame,event)=>run(()=>events.receive(frame,event)),
    confirm:(who,request,outcome)=>run(()=>events.confirm(who,request,outcome)),
    timeout:(who,request)=>id(request)?run(()=>events.timeout(who,request)):Promise.resolve('Drop'),
    barrier:control(events.barrier),resume:control(fifo.resume),enqueue:control(fifo.enqueue),send:control(fifo.send),
    drain:control(fifo.drain),now:control(fifo.now),edit:control(fifo.edit),takeDraft:control(fifo.takeDraft)})
}
