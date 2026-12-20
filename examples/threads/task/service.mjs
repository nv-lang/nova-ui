// Synthetic server-side boundary. This ledger, task identity, authority
// and conditional write are not properties of the pinned Canopus API.
import {assertCommand,basis,sameCommand,stillCurrent,storageKey} from './command.mjs'

export function deliveryEvent(c,fields) {
  return {kind:'message_delivery',trace:c.owner.trace,input:{client_id:c.id,...fields}}
}

export function taskService({current,write,newTurn}) {
  const receipts=new Map()
  const effects=[]
  const remember=(command,result)=>{
    const record={command,...result}
    receipts.set(command.id,record)
    return structuredClone(record)
  }
  function lookup(c) {
    const previous=receipts.get(c.id)
    return previous && sameCommand(previous.command,c)?structuredClone(previous):null
  }
  function apply(command,outcome='Commit') {
    const c=structuredClone(command)
    assertCommand(c,storageKey(c.owner))
    if (receipts.has(c.id)) return lookup(c)??{outcome:'Conflict'}
    if (!['Commit','Refuse','Queue','Prepare','Restore'].includes(outcome))
      throw new TypeError('Unexpected service plan')
    const s=current(c.owner.trace)
    const edit=c.intent==='Save'?{text:c.text,base:c.base,revision:c.revision}:null
    if (!stillCurrent(c,s) || s.access!=='Allowed' || basis(c.intent,s,edit)==='Invalid' ||
        outcome==='Refuse') return remember(c,{outcome:'Refused'})
    if (c.intent==='Start' && outcome==='Queue')
      return remember(c,{delivery:deliveryEvent(c,{budget_queued:true,accepted:true,turn:''})})
    if (c.intent==='Start' && outcome==='Prepare') return remember(c,{outcome:'Preparing'})
    if (c.intent==='Start' && outcome==='Restore')
      return remember(c,{delivery:deliveryEvent(c,{not_sent:true,accepted:false,turn:''})})

    const patch=c.intent==='Save'?{manual:c.text}:
      c.intent==='Close'?{task:{...s.task,state:'done',closeable:false}}:
      {route:'interactive',manual:null}
    const next={...s,...patch,revision:s.revision+1}
    const result=c.intent==='Start'?{delivery:deliveryEvent(c,{accepted:true,turn:newTurn()})}:
      {outcome:'Committed'}
    // One synchronous critical section in the simulator. write is a plain
    // assignment to its private state, with no callbacks or asynchronous I/O.
    const record=remember(c,result)
    effects.push({id:c.id,intent:c.intent,trace:s.trace,project:s.project,
      task:c.task?.id??null,turn:result.delivery?.input.turn??null})
    write(next)
    return record
  }

  function finish(c,refused=false) {
    const row=lookup(c)
    if (!row || (!row.delivery?.input.budget_queued && row.outcome!=='Preparing')) return row
    receipts.delete(c.id)
    return apply(c,refused?'Restore':'Commit')
  }
  return Object.freeze({apply,lookup,finish,effects:()=>structuredClone(effects)})
}
