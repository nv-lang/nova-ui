import {assertCommand,identifier,sameCommand,storageKey} from './command.mjs'

const durable={
  Start:['Ready','Waiting','Checking','Deferred','Observed','Started'],
  Change:['ReadyChange','WaitingChange','CheckingChange','ObservedChange','Completed']
}
const shared=['Cancelled','Unsent','Refused']
export const prepared=s=>s==='Ready' || s==='ReadyChange'
export const waiting=s=>s==='Waiting' || s==='WaitingChange'
export const stateOf=entry=>entry?.run?.snapshot().state
export const unresolved=entry=>Boolean(entry?.run && entry.run.snapshot().answer===null)

// A checkpoint binds the compiled tree. The envelope, address and
// consistency between operation, state and turn are host obligations.
export function taskJournal(factory,journal,address) {
  const key=storageKey(address)
  function decode(row) {
    if (row===null) return {version:0}
    const {version,value:{command,checkpoint,reason}}=row
    assertCommand(command,key)
    const run=factory.resume(checkpoint)
    const {state,data}=run.snapshot()
    const family=command.intent==='Start'?durable.Start:durable.Change
    if (!Number.isSafeInteger(version) || version<1 || data.operation!==command.intent ||
        data.attempt!==command.id || (!family.includes(state) && !shared.includes(state)) ||
        (state==='Started'?!identifier(data.turnId):data.turnId!=='') ||
        (state==='Refused'?!['NotSent','Rejected'].includes(reason):reason!==null))
      throw new TypeError('Inconsistent task reservation')
    Object.freeze(command.owner)
    if (command.task) Object.freeze(command.task)
    return {version,command:Object.freeze(command),run,reason}
  }
  const read=async()=>decode(await journal.read(key))

  async function save(version,command,run,reason,current) {
    const value={command,checkpoint:run.checkpoint(),reason}
    const next=decode({version:version+1,value})
    return await journal.commit(key,version,value,current)?next:null
  }

  // Only completion of this transaction proves that this caller won.
  // A read can observe someone else's write or a later recovery instead.
  async function compete(version,command,run,current) {
    const next=current() && await save(version,command,run,null,current)
    return next?{entry:next,won:true}:{entry:await read(),won:false}
  }
  function reserve(version,command,run,current) {
    if (!prepared(run.snapshot().state)) throw new TypeError('Expected a prepared task')
    return compete(version,command,run,current)
  }
  // Recovery may cancel the reservation. Only its creator may attempt
  // dispatch. Both contend for the exact version that stored Ready.
  function resolve(entry,signal,current) {
    const run=factory.resume(entry.run.checkpoint())
    if (!prepared(stateOf(entry)) || !['dispatch','cancel'].includes(signal) ||
        run.transition(signal).status!=='applied') throw new TypeError('Invalid reservation transition')
    return compete(entry.version,entry.command,run,current)
  }

  // Only an already-addressed observation can be retried after a lost CAS.
  // Never reuse a mutated session or apply it to the next operation.
  async function advance(command,signal,current,{turn,reason=null}={}) {
    for (let attempt=0;attempt<4;attempt++) {
      const entry=await read()
      if (!current() || !unresolved(entry) || prepared(stateOf(entry)) || !sameCommand(entry.command,command))
        return entry
      const transition=entry.run.transition(signal,turn)
      if (transition.status!=='applied') return entry
      const saved=await save(entry.version,entry.command,entry.run,reason,current)
      if (saved) return saved
    }
    return read()
  }
  return Object.freeze({read,reserve,resolve,advance})
}
