// A browser opening is shorter-lived than a command. The incarnation and
// epoch are facts of the example service, never inferred from display text.
const scopeKeys=['account','trace','instance','project','daemon','registration']
export const id=value=>typeof value==='string' && value.trim()!=='' && value.isWellFormed()
export const version=n=>Number.isSafeInteger(n) && n>0
const counter=n=>Number.isSafeInteger(n) && n>=0
const owns=(a,b,fields)=>Boolean(a && b && fields.every(k=>a[k]===b[k]))
export const sameScope=(a,b)=>owns(a,b,scopeKeys)
export const sameTurn=(a,b)=>sameScope(a,b) && owns(a,b,['epoch','turn','dispatch'])
export const sameGrant=(a,b)=>sameScope(a,b) && a.grant===b.grant
export const samePage=(a,b)=>sameGrant(a,b) && owns(a,b,['page','opening'])
// A new registration of the same trace has to fence a delayed old page.
// Use one write lock across those registrations, but never share a queue.
export const threadKey=a=>JSON.stringify(['turn-v1',a.account,a.trace])
export const scopeKey=a=>JSON.stringify([...scopeKeys.map(k=>a[k]),a.grant])
export const active=a=>Boolean(a?.running===true && version(a.epoch) && id(a.turn) && id(a.dispatch))
const keys=[...scopeKeys,'page','opening','grant','epoch','turn','dispatch']

export function capture(s) {
  if (!s || !scopeKeys.every(k=>id(s[k])) || !id(s.page) ||
      ![s.opening,s.grant,s.epoch].every(version) ||
      typeof s.turn!=='string' || typeof s.dispatch!=='string') return null
  return Object.freeze(Object.fromEntries(keys.map(k=>[k,s[k]])))
}

function textAllowed(raw) {
  return typeof raw==='string' && raw.isWellFormed() && raw.trim().length>0 &&
    new TextEncoder().encode(raw.trim()).length<=65536
}
export function gate(s) {
  if (!active(s) || s.ready!==true || s.archived!==false || s.restoring!==false ||
      s.workspace!==false || s.interrupt!==false) return 'Unavailable'
  const e=s.editor
  if (s.steering!==true || s.question!==false || !counter(e?.revision) ||
      e.composing!==false || e.files!==0 || e.busy!==false || e.command!==false ||
      !textAllowed(e.text)) return 'StopOnly'
  return 'Both'
}

// Only a narrower view of the editor can be compared. Never clear a newer
// revision, a different page, a composition or a subsequently attached file.
export function editorState(command,s) {
  if (command.intent!=='Steer' || !samePage(command.owner,s) ||
      !sameTurn(command.owner,s) || !active(s)) return 'Inactive'
  return gate(s)==='Both' && s.editor.text===command.raw &&
    s.editor.revision===command.revision?'Same':'Changed'
}
export function ticket(s,intent,request,fence) {
  const owner=capture(s)
  if (!owner || !id(request) || !counter(fence) || !['Cancel','Steer'].includes(intent) ||
      !active(s) || s.access!=='Allowed' || gate(s)==='Unavailable' ||
      (intent==='Steer' && gate(s)!=='Both')) throw new TypeError('Invalid turn command')
  return Object.freeze({owner,intent,request,fence,
    raw:intent==='Steer'?s.editor.text:null,revision:intent==='Steer'?s.editor.revision:null})
}
export function binding(c) {
  if (!capture(c?.owner) || !id(c.owner.turn) || !id(c.owner.dispatch) ||
      !counter(c.fence) || !id(c.request) || !['Cancel','Steer'].includes(c.intent) ||
      (c.intent==='Steer'?(!textAllowed(c.raw) || !counter(c.revision)):(c.raw!==null || c.revision!==null)))
    throw new TypeError('Invalid stored turn command')
  return JSON.stringify([c.intent,c.request,c.fence,...keys.map(k=>c.owner[k]),c.raw,c.revision])
}

export function envelope(c,step) {
  const {request,owner:{trace,turn,dispatch}}=c
  if (c.intent==='Steer')
    return {id:request,kind:'steer_current',trace,step:0,input:{dispatch,request,text:c.raw.trim()}}
  if (!version(step) || !id(turn)) throw new TypeError('Expected an active turn and step')
  return {id:request,kind:'cancel',trace,step,input:{turn}}
}

// These receipts have no dispatch on the wire. Only the persisted mapping
// from a unique request to an issued command supplies that part of the proof.
export function steerProof(input) {
  switch (input?.outcome) {
    case 'injected':
    case 'queued': return 'Accepted'
    case 'unavailable':
    case 'promptRequired': return 'Refused'
    // Failed can be reported on disconnect following handoff.
    case 'failed': return 'Absent'
    default: return 'Conflict'
  }
}
