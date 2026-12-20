import {
  basis,binding,command,delivery,identifier,observation,receipt,sameBinding,sameCommand,sameScope,stillCurrent
} from './command.mjs'
import {prepared,stateOf,taskJournal,unresolved,waiting} from './journal.mjs'

const signals={Save:'save',Start:'beginTask',Leave:'leave',Close:'close'}
const findings={Check:'lost',Observe:'observed',Queue:'queued',Refuse:'refused',Complete:'committed',Started:'accepted'}

// A controller belongs to a single opening. Each issued command gets its
// own Alula session. The journal is shared by the account and trace.
export function taskController(policy,{current,journal,newId,send,lookup,change=()=>{}}) {
  const owner=binding(current())
  if (!owner) throw new TypeError('Task opening requires a complete binding')
  const store=taskJournal(policy.attempt,journal,owner)
  let retired=false,loaded=false,fault=false,slot,asking=false,edit=null,serial=0,issuedEdit
  let jobs=Promise.resolve()

  function live() {
    if (retired) return null
    const s=current()
    if (sameBinding(owner,s) && s.access==='Allowed') return s
    // Never resurrect state just because the grant or text comes back.
    retire()
    return null
  }
  function retire() {
    retired=true
    slot=issuedEdit=undefined
    edit=null
    loaded=false
  }
  const available=()=>Boolean(live())
  function flow(s) {
    if (!loaded || fault) return 'Unknown'
    if (asking) return 'Pending'
    if (!slot?.command) return 'Free'
    const c=slot.command
    if (unresolved(slot)) {
      if (!sameScope(owner,c.owner)) return 'Unknown'
      return waiting(stateOf(slot)) || stateOf(slot)==='Deferred'?'Pending':'Unknown'
    }
    if (['Started','Completed'].includes(stateOf(slot)) && sameScope(owner,c.owner) &&
        s.revision<=c.revision) return 'Unknown'
    return 'Free'
  }
  function decide(intent,s,consent='Open',target='Same',request=flow(s)) {
    return policy.permit({owner:'Current',access:s.access,target,flow:request,intent,
      basis:basis(intent,s,edit),consent}).name
  }

  const pending=intent=>slot?.command?.intent===intent && unresolved(slot)
  // A draft can outlive a panel. This predicate is intentionally narrower
  // in use than sameBinding: it never authorizes a callback or a send.
  function draftOwner(c,s) {
    return c?.intent==='Save' && sameScope(c.owner,s) && c.owner.grant===s.grant &&
      s.route==='planning' && typeof s.manual==='string' && s.task===null && s.archived===false
  }
  function locked(s) {
    return s.archived!==false || !loaded || pending('Start') ||
      (unresolved(slot) && !sameScope(owner,slot.command.owner))
  }
  function state() {
    const s=live()
    if (!s) return {state:'Closed',flow:'Unknown'}
    const c=slot?.command
    const own=Boolean(c && sameScope(c.owner,s) && (unresolved(slot) ||
      stillCurrent(c,s) || observation(c,s)==='Matches' ||
      (stateOf(slot)!=='Completed' && draftOwner(c,s))))
    const status=fault?'Unavailable':!loaded?'Loading':asking?'Deciding':
      own?stateOf(slot):unresolved(slot)?'Occupied':'Idle'
    const changed=edit && (edit.base!==s.manual || edit.revision!==s.revision)
    const snapshot=own?slot.run.snapshot():null
    return {state:status,flow:flow(s),intent:own?c.intent:null,id:own?c.id:null,
      turn:snapshot?.data.turnId || '',reason:own?slot.reason:null,
      locked:locked(s),dirty:Boolean(edit),conflict:Boolean(changed),text:edit?.text??s.manual??'',
      canCheck:fault || (own && unresolved(slot)) || status==='Occupied' || flow(s)==='Unknown',
      actions:Object.fromEntries(Object.keys(signals).map(action=>[action,decide(action,s)]))}
  }

  // Only an explicit edit gets a new serial. A later matching route from
  // another page cannot silently reset this editor, even after A -> B -> A.
  function input(text,origin) {
    const s=live()
    if (!s || locked(s) || s.route!=='planning' || typeof s.manual!=='string' ||
        typeof text!=='string') return false
    serial++
    // While saving B over A, typing A again is an edit relative to B.
    // Preserve it even if the receipt arrives after an intervening lookup.
    const base=edit?.base??origin?.base??s.manual
    const revision=edit?.revision??origin?.revision??s.revision
    edit=text===s.manual && !pending('Save')?null:{base,revision,text}
    change()
    return true
  }

  function publish(entry) {
    if (!available()) return 'Drop'
    slot=entry
    loaded=true
    fault=false
    if (issuedEdit && stateOf(slot)==='Completed' && slot.command.intent==='Save' &&
        sameCommand(slot.command,issuedEdit.command) && issuedEdit.serial===serial &&
        observation(slot.command,live())==='Matches') {
      edit=null
      issuedEdit=undefined
    }
    if (slot.command && !sameScope(owner,slot.command.owner)) return unresolved(slot)?'Occupied':'Idle'
    return stateOf(slot)??'Idle'
  }

  // A synchronous transport is allowed to call receive() inside send().
  // Keep the evidence behind its reservation without dropping that event.
  function enqueue(fn) {
    const result=jobs.then(async()=>{
      if (!available()) return 'Drop'
      try { return await fn() }
      catch {
        if (!available()) return 'Drop'
        fault=true
        return 'Unavailable'
      }
    })
    jobs=result.then(()=>{},()=>{})
    return result
  }

  async function restore() {
    let entry=await store.read()
    if (!available()) return 'Drop'
    if (prepared(stateOf(entry)) && sameScope(owner,entry.command.owner)) {
      entry=(await store.resolve(entry,'cancel',available)).entry
      if (!available()) return 'Drop'
    }
    if (waiting(stateOf(entry)) && sameScope(owner,entry.command.owner)) {
      // The old sender may be suspended immediately before the transport.
      // An empty lookup can never establish non-delivery.
      entry=await store.advance(entry.command,'lost',available)
    }
    const result=publish(entry)
    if (result!=='Drop' && result!=='Completed' && !edit && serial===0 && draftOwner(entry.command,live())) {
      const c=entry.command
      edit={base:c.base,revision:c.revision,text:c.text}
      issuedEdit={command:c,serial}
    }
    return result
  }

  function ready() {
    return enqueue(restore).finally(()=>{ if (available()) change() })
  }

  async function issue(c,action,confirm,detailsRevision) {
    const {intent,id}=c
    const version=slot.version,initialSerial=serial
    const run=policy.attempt.create()
    const signal=intent==='Save' && action==='Confirm'?'overwrite':signals[intent]
    if (run.transition(signal,id).status!=='applied') throw new Error('Intent transition was refused')
    asking=true
    const permitted=()=>{
      const now=live()
      if (!now || serial!==initialSerial || fault || slot?.version!==version) return false
      if (intent==='Close' && detailsRevision!==now.detailsRevision) return false
      return decide(intent,now,'Yes',stillCurrent(c,now)?'Same':'Changed','Free')===intent
    }
    try {
      change()
      if (action==='Confirm') {
        if (!permitted()) return 'Refresh'
        const yes=await confirm(c)
        if (!permitted()) return 'Refresh'
        if (yes!==true) {
          run.transition('cancel')
          return decide(intent,live(),'No','Same','Free')
        }
        if (run.transition('confirm').status!=='applied') throw new Error('Confirmation was refused')
      }
      if (!permitted()) return 'Refresh'
      const reservation=await store.reserve(version,c,run,permitted)
      if (!available()) return 'Drop'
      if (!reservation.won) { publish(reservation.entry); return 'Check' }
      const {entry,won}=await store.resolve(reservation.entry,'dispatch',permitted)
      if (!available()) return 'Drop'
      if (!won) {
        if (entry.version===reservation.entry.version && sameCommand(c,entry.command)) {
          publish((await store.resolve(entry,'cancel',available)).entry)
          return 'Refresh'
        }
        publish(entry)
        return 'Check'
      }
      // Another page may already have advanced Waiting to Checking.
      // Only this transaction's winner may make the single transport call.
      if (!permitted()) {
        await unsent(c)
        return 'Refresh'
      }
      if (intent==='Save') issuedEdit={command:c,serial}
      slot=entry
      // No await, UI render, id allocation or observer between validation
      // and this single transport call. A throw is an indeterminate send.
      let sent
      try { sent=send(c) } catch { sent=undefined }
      if (sent===true) return 'Sent'
      if (sent===false) return await unsent(c)
      return publish(await store.advance(c,'lost',available))
    } finally { asking=false }
  }

  // Only the admission winner may report definitive non-delivery.
  // Recovery may already have consumed Waiting via lost on another page.
  async function unsent(c) {
    const entry=await store.advance(c,'unsent',available)
    const result=publish(entry)
    if (sameCommand(c,entry.command) && ['Checking','CheckingChange'].includes(result))
      return apply(c,{proof:'Rejected',reason:'NotSent'})
    return result
  }

  // Take the local reservation at the start of the initiating event. A
  // second click must not become a fresh command after the first finishes.
  let issuing=false
  function request(intent,confirm) {
    if (issuing) return Promise.resolve('Wait')
    const s=live()
    if (!s || !Object.hasOwn(signals,intent)) return Promise.resolve('Drop')
    const action=decide(intent,s)
    if (action!==intent && action!=='Confirm') return Promise.resolve(action)
    const before=serial,version=slot.version,detailsRevision=s.detailsRevision
    issuing=true
    let captured
    try {
      // The source is allowed to update its current object in place,
      // including from a synchronous callback such as newId.
      const source={...s,task:s.task?{...s.task}:s.task}
      const local=edit
      const id=newId()
      if (!identifier(id) || slot.command?.id===id) throw new TypeError('Expected a fresh task command id')
      captured=command(source,intent,id,local)
    } catch (error) {
      issuing=false
      return Promise.reject(error)
    }
    return enqueue(()=>{
      if (before!==serial || !stillCurrent(captured,live()) || version!==slot?.version) return 'Refresh'
      return issue(captured,action,confirm,detailsRevision)
    }).finally(()=>{
      issuing=false
      if (available()) change()
    })
  }

  async function apply(c,fact) {
    const s=live()
    if (!s || !fact || !sameScope(owner,c.owner) || !sameCommand(c,slot?.command) || !unresolved(slot))
      return 'Drop'
    const finding=policy.evidence({owner:'Current',access:s.access,target:'Same',intent:c.intent,
      proof:fact.proof,observation:observation(c,s)}).name
    const signal=findings[finding]
    if (!signal) return finding
    const reason=finding==='Refuse'?(fact.reason??'Rejected'):null
    const entry=await store.advance(c,signal,available,{turn:fact.turn,reason})
    return publish(entry)
  }

  function receive(event) {
    const c=slot?.command
    if (!available() || !c || !unresolved(slot) || !sameBinding(c.owner,owner)) return Promise.resolve('Drop')
    const fact=delivery(c,event)
    if (!fact) return Promise.resolve('Drop')
    return enqueue(()=>apply(c,fact)).finally(()=>{ if (available()) change() })
  }

  function status(id,lost=false) {
    const c=slot?.command
    if (!available() || !c || c.id!==id || !unresolved(slot)) return Promise.resolve('Drop')
    return enqueue(()=>apply(c,{proof:lost?'Conflict':'Absent'})).finally(()=>{ if (available()) change() })
  }

  async function check() {
    const before=await enqueue(restore)
    if (!available() || before==='Unavailable') return before
    const c=slot?.command
    if (!c || !sameScope(c.owner,owner)) return before
    const terminal=!unresolved(slot)
    if (terminal && flow(live())!=='Unknown') return before
    // This is a read of the exact saved operation. No dispatch or resend.
    let result
    try { result=await lookup(c) } catch { result=null }
    if (!available()) return 'Drop'
    if (terminal) return state().state
    const fact=receipt(c,result)
    const applied=await enqueue(()=>apply(c,fact))
    return applied==='Wait'?state().state:applied
  }

  return Object.freeze({state,ready,input,request,receive,observe:id=>status(id),
    lost:id=>status(id,true),check:()=>check().finally(()=>{ if (available()) change() }),
    settled:()=>jobs,retire})
}
