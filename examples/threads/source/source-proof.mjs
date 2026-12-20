// Immutable projections: the caller must persist the returned row with a
// revision check before I/O. Never carry a live session across transactions.
const valid=s=>typeof s==='string' && s.length>0
const positive=n=>Number.isSafeInteger(n) && n>=0
const names=['generation','trace','incarnation','project','registration','from','to',
  'source','catalog','permission','revision','attempt','client']
const signals=['switched','received','sourceDenied','messageDenied','absent']
function validate(address) {
  if (!address || Object.keys(address).length!==names.length ||
      !names.every(k=>Object.hasOwn(address,k) &&
        (k==='revision'||k==='permission' ? positive(address[k])
          : k==='project'?typeof address[k]==='string':valid(address[k]))))
    throw TypeError('Incomplete source attempt address')
}

export function sourceProof(attempts) {
  const identity=address=>JSON.stringify(names.map(k=>address[k]))
  function transition(row,signal) {
    validate(row.address)
    const run=attempts.resume(row.checkpoint)
    if (run.snapshot().data.attempt!==identity(row.address))
      throw TypeError('Source attempt does not match its checkpoint')
    const {status}=run.transition(signal)
    if (status!=='applied') return null
    return {...row,revision:row.revision+1,checkpoint:run.checkpoint(),answer:run.snapshot().answer}
  }
  function begin(address) {
    validate(address)
    const run=attempts.create()
    run.transition('begin',identity(address))
    return {address:{...address},checkpoint:run.checkpoint(),revision:1,answer:null}
  }
  function advance(row,event) {
    if (!['reserve','issue','direct','abandon','doubt'].includes(event)) return null
    return transition(row,event)
  }
  function observe(row,address,signal) {
    if (!row || !signals.includes(signal)) return null
    try { validate(address) } catch { return null }
    if (identity(address)!==identity(row.address)) return null
    return transition(row,signal)
  }
  function recover(row) {
    // A persisted reservation has no issued command. Every other open
    // obligation is reconciled using its original attempt, never replayed.
    return advance(row,'abandon') ?? advance(row,'doubt') ?? row
  }
  return Object.freeze({begin,advance,observe,recover})
}
