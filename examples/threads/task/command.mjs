// Local authorities supply a task identity, revision and registration. None
// of these can be inferred from a trace, a sidebar number or a route string.
const domains=['account','trace','project','instance','daemon','registration']
const versions=['opening','grant']
const actions=['Save','Start','Leave','Close']
const validVersion=v=>Number.isSafeInteger(v) && v>0
export const identifier=v=>typeof v==='string' && v.trim().length>0
const textOK=v=>typeof v==='string' && v.isWellFormed() && new TextEncoder().encode(v).length<=65536

export function binding(source) {
  if (!source || !domains.every(k=>identifier(source[k])) || !versions.every(k=>validVersion(source[k]))) return null
  return Object.freeze(Object.fromEntries([...domains,...versions].map(k=>[k,source[k]])))
}
export const sameScope=(a,b)=>Boolean(a && b && domains.every(k=>a[k]===b[k]))
export const sameBinding=(a,b)=>sameScope(a,b) && versions.every(k=>a[k]===b[k])
export const storageKey=address=>JSON.stringify(['task-v1',address.account,address.trace])

function sameTask(a,b) {
  if (a===null || b===null) return a===b
  return Boolean(a && b && a.id===b.id && a.number===b.number && a.opening===b.opening)
}
const knownTask=t=>Boolean(t && identifier(t.id) && identifier(t.number) && validVersion(t.opening))
function taskId(t) {
  return t===null?null:Object.freeze({id:t.id,number:t.number,opening:t.opening})
}

export function basis(intent,s,edit) {
  if (!s || !validVersion(s.revision) || s.archived!==false || s.idle!==true) return 'Invalid'
  if (intent==='Close') {
    const t=s.task
    return s.detailsBlocked!==true && knownTask(t) && t.current===true && t.closeable===true &&
      ['active','running'].includes(t.state) && !t.finish && !t.stale ? 'Active':'Invalid'
  }
  if (s.route!=='planning') return 'Invalid'
  if (intent==='Save') {
    if (s.task!==null || !edit || !textOK(s.manual) || !textOK(edit.text)) return 'Invalid'
    return edit.base===s.manual && edit.revision===s.revision?'Edited':'Conflict'
  }
  if (edit || s.accepts!==true || s.queued!==false) return 'Invalid'
  if (intent==='Leave' && s.manual===null && (s.task===null || knownTask(s.task))) return 'Legacy'
  if (intent==='Start' && s.task===null && textOK(s.manual) && s.manual.trim()) return 'Ready'
  return 'Invalid'
}

export function command(s,intent,id,edit) {
  if (!actions.includes(intent) || !identifier(id) || !binding(s) || s.access!=='Allowed' ||
      basis(intent,s,edit)==='Invalid') throw new TypeError('Invalid task command')
  return Object.freeze({owner:binding(s),intent,id,revision:s.revision,route:s.route,task:taskId(s.task),
    base:s.manual,text:intent==='Save'?edit.text:null})
}

export function sameCommand(a,b) {
  return Boolean(a && b && sameBinding(a.owner,b.owner) && sameTask(a.task,b.task) &&
    ['intent','id','revision','route','base','text'].every(k=>a[k]===b[k]))
}

// A malformed stored command must not free its reservation or trigger a send.
export function assertCommand(c,key) {
  if (!c || !binding(c.owner) || storageKey(c.owner)!==key ||
      !actions.includes(c.intent) || !identifier(c.id) || !validVersion(c.revision) ||
      !identifier(c.route) || (c.intent!=='Close' && c.route!=='planning') ||
      (c.task!==null && !knownTask(c.task)) || (c.intent==='Close' && c.task===null) ||
      (c.task!==null && !['Close','Leave'].includes(c.intent)) ||
      (c.intent==='Save'?!textOK(c.text):c.text!==null) ||
      (c.base!==null && !textOK(c.base)) ||
      (c.intent==='Start' && !c.base?.trim()) || (c.intent==='Save' && c.base===null) ||
      (c.intent==='Leave' && c.base!==null)) throw new TypeError('Invalid persisted task command')
}

// The wire envelope remains the original shape. The synthetic conditional
// service separately receives the captured command with its preconditions.
export function envelope(c,step,time) {
  const common={id:c.id,trace:c.owner.trace,step,time}
  if (c.intent==='Close') return {...common,kind:'route_task_close',input:{}}
  if (c.intent==='Save') return {...common,kind:'task_draft_save',input:{base:c.base,text:c.text}}
  return {...common,kind:'task_draft_start',input:{base:c.base,legacy:c.intent==='Leave',confirmed:true}}
}

export function stillCurrent(c,s) {
  return sameBinding(c.owner,s) && c.revision===s.revision && c.route===s.route &&
    c.base===s.manual && sameTask(c.task,s.task)
}

export function observation(c,s) {
  if (!sameScope(c.owner,s) || !validVersion(s.revision) || s.revision<=c.revision) return 'Unknown'
  const matches=c.intent==='Save'?s.route==='planning' && s.manual===c.text && !s.task:
    c.intent==='Close'?sameTask(c.task,s.task) && s.task?.state==='done':
    s.route==='interactive' && s.manual===null
  return matches?'Matches':'Other'
}

// No delivery or route event can attest to a Save, Leave or Close.
// A provisional accepted:false alone is normal before a turn opens.
export function delivery(c,event) {
  const input=event?.input
  if (event?.kind!=='message_delivery' || event.trace!==c.owner.trace || c.intent!=='Start' ||
      input?.client_id!==c.id) return null
  const {accepted,not_sent:notSent,budget_queued:budget,turn}=input
  const empty=turn===undefined || turn===''
  if (input.command || input.fork || [accepted,notSent,budget].some(v=>v!==undefined && typeof v!=='boolean'))
    return {proof:'Conflict'}
  if (budget===true) return {proof:empty && !notSent?'Queued':'Conflict'}
  if (notSent===true) return accepted===false && empty?
    {proof:'Rejected',reason:'NotSent'}:{proof:'Conflict'}
  if (accepted===true && identifier(turn)) return {proof:'Delivery',turn}
  return {proof:accepted===false && empty?'Absent':'Conflict'}
}

// A lookup comes only from the trusted operation journal, never from a
// generic peer frame or a route_state packet, even if it carries an id.
export function receipt(c,result) {
  if (!result) return {proof:'Absent'}
  if (!sameCommand(c,result.command)) return {proof:'Conflict'}
  if (result.delivery) return delivery(c,result.delivery)??{proof:'Conflict'}
  if (result.outcome==='Refused') return {proof:'Rejected'}
  if (result.outcome==='Committed') return {proof:'Committed'}
  if (result.outcome==='Preparing') return {proof:'Queued'}
  return {proof:'Conflict'}
}
