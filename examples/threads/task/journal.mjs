import {assertCommand,identifier,sameCommand,storageKey} from './command.mjs'

const postSend={
  Start:['Waiting','Checking','Deferred','Observed','Started'],
  Change:['WaitingChange','CheckingChange','ObservedChange','Completed']
}
const shared=['Unsent','Refused']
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
    const family=command.intent==='Start'?postSend.Start:postSend.Change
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

  // Only the winner of the first CAS is ever allowed to issue a command.
  // Re-read after tx.oncomplete in case a second page already took over.
  async function reserve(version,command,run,current) {
    if (!current()) return {entry:await read(),won:false}
    const next=await save(version,command,run,null,current)
    const entry=await read()
    return {entry,won:next!==null && entry.version===next.version &&
      sameCommand(entry.command,command) && waiting(stateOf(entry))}
  }

  // Only an already-addressed observation can be retried after a lost CAS.
  // Never reuse a mutated session or apply it to the next operation.
  async function advance(command,signal,current,{turn,reason=null}={}) {
    for (let attempt=0;attempt<4;attempt++) {
      const entry=await read()
      if (!current() || !unresolved(entry) || !sameCommand(entry.command,command)) return entry
      const transition=entry.run.transition(signal,turn)
      if (transition.status!=='applied') return entry
      const saved=await save(entry.version,entry.command,entry.run,reason,current)
      if (saved) return saved
    }
    return read()
  }
  return Object.freeze({read,reserve,advance})
}
