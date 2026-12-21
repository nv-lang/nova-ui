import {binding,samePage,sameTurn,editorState,gate,sameGrant,threadKey,scopeKey,capture,id,version} from './command.mjs'

// resume checks the tree and data shape. This consumer also knows which
// mutually exclusive states belong to the persisted operation.
function consistent(intent,state) {
  if (['Withdrawn','Refused','Unsent'].includes(state)) return true
  return intent==='Cancel'
    ? ['StopReady','StopWaiting','StopChecking','StopObserved','Stopped'].includes(state)
    : ['SteerReady','SteerWaiting','SteerChecking','SteerObserved','Accepted'].includes(state)
}
const terminal=new Set(['Withdrawn','Unsent','Accepted','Stopped','Refused'])
export const complete=r=>terminal.has(r.point.state)
export const ready=r=>r.point.state==='StopReady' || r.point.state==='SteerReady'
export const waiting=r=>r.point.state==='StopWaiting' || r.point.state==='SteerWaiting'
export const lookup=(book,request)=>book.records.find(r=>r.command.request===request)
export const latest=(book,address,intent)=>book.records.findLast(r=>
  r.command.intent===intent && sameTurn(r.command.owner,address))
export const flow=r=>!r || complete(r)?'Free':ready(r) || waiting(r)?'Pending':'Unknown'
const step=(factory,point,signal,value)=>{
  const run=factory.resume(point)
  if (run.transition(signal,value).status!=='applied')
    throw new Error('Illegal turn transition: '+signal)
  return run.checkpoint()
}
export function turnRecords({attempt,permit,evidence}) {
  function validate(book,scope) {
    if (!book || book.scope!==scope || !capture(book.head) || threadKey(book.head)!==scope ||
        book.queue?.scope!==scopeKey(book.head) || !Array.isArray(book.retired) ||
        !Array.isArray(book.records) || !Number.isSafeInteger(book.fence) || book.fence<0 ||
        !Number.isSafeInteger(book.head.barrier) || book.head.barrier<0 || typeof book.head.ended!=='boolean' || typeof book.head.interrupt!=='boolean' ||
        typeof book.queue.paused!=='boolean' || (book.queue.paused?!id(book.pause):book.pause!==null))
      throw new TypeError('Invalid turn journal')
    const seen=new Set()
    for (const record of book.records) {
      const {command,point,issued}=record
      const {state,data}=attempt.resume(point).snapshot()
      const stamp=binding(command)
      if (!consistent(command.intent,state) || seen.has(command.request) || threadKey(command.owner)!==scope ||
          data.binding!==stamp || data.operation!==command.intent || command.fence>book.fence ||
          typeof issued!=='boolean' || (issued && (command.intent==='Cancel'?!version(record.step):record.step!==0)) ||
          (issued && (ready(record) || state==='Withdrawn' || state==='Unsent')) ||
          (!issued && ['Accepted','Stopped','Refused'].includes(state)))
        throw new TypeError('Inconsistent turn attempt')
      seen.add(command.request)
    }
    return book
  }
  const advance=(record,signal)=>{
    record.point=step(attempt,record.point,signal)
  }
  function decision(book,owner,s,intent,exclude) {
    const stop=latest(book,owner,'Cancel'),correction=latest(book,owner,'Steer')
    const current=samePage(owner,s) && book.head.grant===owner.grant
    const same=sameTurn(owner,s) && sameTurn(owner,book.head)
    return permit({
      owner:!s?'Closed':current?'Current':'Replaced',access:s?.access??'Unknown',
      target:!owner?'Unproved':same?'Same':'Changed',intent,
      stop:stop===exclude?'Free':flow(stop),correction:correction===exclude?'Free':flow(correction),
      gate:book.head.ended || book.head.interrupt || stop?.point.state==='Stopped'?'Unavailable':gate(s)
    }).name
  }
  function reserve(book,c) {
    if (lookup(book,c.request)) throw new TypeError('Expected a unique command id')
    if (c.intent==='Cancel') {
      const steer=latest(book,c.owner,'Steer')
      if (steer && ready(steer)) advance(steer,'withdraw')
      // This fence also retires a sender suspended just after admission.
      // A correction already delivered still owns its own receipt.
      book.fence++
    }
    const first=c.intent==='Cancel'?'stop':'steer'
    const point=step(attempt,attempt.create().checkpoint(),first,binding(c))
    book.records.push({command:c,point,issued:false})
  }
  function eligible(book,r,s) {
    const c=r.command
    return decision(book,c.owner,s,c.intent,r)===c.intent &&
      (c.intent==='Cancel' || (c.fence===book.fence && editorState(c,s)==='Same'))
  }

  // Past commands can be settled independently from the currently displayed
  // turn. The host verifies the origin of each fact before passing it here.
  function observe(book,r,s,proof) {
    const c=r.command
    const editor=c.fence===book.fence && sameTurn(c.owner,book.head) && !book.head.ended && !book.head.interrupt
      ?editorState(c,s):'Inactive'
    const finding=evidence({
      owner:s?'Current':'Closed',access:s?.access??'Unknown',
      target:sameGrant(c.owner,s) && sameGrant(s,book.head)?'Same':'Changed',intent:c.intent,proof,editor
    }).name
    if (complete(r) || ready(r)) return 'Drop'
    if (finding==='Wait') return 'Wait'
    const signal={Observe:'ended',Reject:'refused',Stopped:'stopped',AcceptClear:'accepted',
      AcceptKeep:'accepted',Check:'lost'}[finding]
    if (!signal || (signal==='lost' && !waiting(r)) ||
        (signal==='ended' && r.point.state.endsWith('Observed'))) return 'Drop'
    if (!r.issued && !['lost','ended'].includes(signal)) return 'Drop'
    advance(r,signal)
    if (finding==='Stopped' && sameTurn(c.owner,book.head)) book.head.ended=true
    return finding
  }
  return {validate,advance,decision,reserve,eligible,observe}
}
