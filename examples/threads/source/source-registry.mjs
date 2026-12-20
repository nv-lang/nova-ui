// A synchronous host for a single synthetic page. The browser acceptance
// also exercises sourceProof under competing IndexedDB write transactions.
import {sourceProof} from './source-proof.mjs'

const same=(a,b)=>a && b && Object.keys(a).length===Object.keys(b).length &&
  Object.keys(a).every(k=>Object.hasOwn(b,k) && b[k]===a[k])
const scopeKeys=['generation','trace','incarnation','project','registration','permission']
export function sourceKey(source) {
  if (source?.pool) return JSON.stringify(['pool',source.pool,source.level])
  return JSON.stringify(['family',source?.family,source?.model,source?.effort||''])
}
export function sameSource(a,b) { return sourceKey(a)===sourceKey(b) }

export function sourceRegistry(attempts) {
  const proof=sourceProof(attempts)
  const selections=new Map()
  const rows=new Map()
  let attempt=0
  function select(trace) {
    const next=(selections.get(trace)??0)+1
    selections.set(trace,next)
    return next
  }
  function open(capture,trace,source,revision) {
    const {permit,...scope}=capture(trace,source)
    if (permit!=='Allowed' || selections.get(trace)!==revision) return null
    return Object.freeze({...scope,trace,revision,source:sourceKey(source)})
  }
  function current(ticket,capture,source) {
    return !!ticket && same(ticket,open(capture,ticket.trace,source,ticket.revision))
  }
  function owns(address,capture,source) {
    const live=capture(address.trace,source)
    return live.permit==='Allowed' && scopeKeys.every(k=>live[k]===address[k]) &&
      live.catalog===address.catalog && live.to===address.to &&
      (live.from===address.from || live.from===address.to)
  }
  function start(ticket,client,direct) {
    const id=ticket.trace
    if (selections.get(id)!==ticket.revision || rows.get(id)?.answer===null) return null
    const address={...ticket,attempt:'switch-'+(++attempt),client}
    const reserved=proof.advance(proof.begin(address),'reserve')
    const row=proof.advance(reserved,direct?'direct':'issue')
    rows.set(id,row)
    return Object.freeze(address)
  }
  function settle(address,signal) {
    if (!address) return null
    const row=rows.get(address.trace)
    if (!row || !same(row.address,address)) return null
    const changed=signal==='doubt'?proof.advance(row,signal):proof.observe(row,address,signal)
    if (!changed) return null
    rows.set(address.trace,changed)
    return {state:changed.checkpoint.state,answer:changed.answer}
  }
  return Object.freeze({
    select,open,current,owns,start,settle,version:trace=>selections.get(trace)??0,
    inFlight:trace=>rows.get(trace)?.answer===null,
    status(trace) {
      const row=rows.get(trace)
      return row && {state:row.checkpoint.state,address:{...row.address},answer:row.answer}
    },
    discard(trace) { select(trace);rows.delete(trace) }
  })
}
