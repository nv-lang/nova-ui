// All operations on the synthetic recipient use one version per account and
// trace. State transitions are pure until a conditional transaction commits.
import {capture,id,sameGrant,samePage,sameTurn,scopeKey,threadKey,version} from './command.mjs'
import {complete,latest,ready,waiting,flow} from './records.mjs'

const entitled=(owner,s)=>samePage(owner,s) && s.access==='Allowed'
const aligned=(owner,head)=>sameGrant(owner,head) && sameTurn(owner,head)
const address=(s,who)=>({...who,ended:s.ended===true,interrupt:s.interrupt===true,barrier:0})
const empty=(who,s,queue)=>({scope:threadKey(who),head:address(s,who),records:[],fence:0,
  queue:queue.blank(scopeKey(who)),pause:null,retired:[],deliveries:[]})

// A new epoch is assigned by the fixture on a real replacement, never by a
// local re-render or a tab reopening a connection. Old pages cannot rewind it.
function install(book,who,s,queue) {
  const prior=book.head
  if (who.epoch<prior.epoch || who.grant<prior.grant ||
      (who.epoch===prior.epoch && !sameTurn(prior,who))) return false
  if (!sameGrant(prior,who)) {
    if (book.queue.rows.length || book.queue.returned) book.retired.push(book.queue)
    book.queue=queue.blank(scopeKey(who))
    book.queue.paused=book.pause!==null
  }
  if (!aligned(who,prior)) {
    book.fence++
    book.head=address(s,who)
    if (who.epoch===prior.epoch) {
      book.head.ended ||= prior.ended
      book.head.endKind=prior.endKind
      book.head.cancelSource=prior.cancelSource
      book.head.interrupt ||= prior.interrupt
    }
  }
  return true
}

function validateQueue(book,items) {
  const {queue,deliveries}=book
  const bad=()=>{throw new TypeError('Invalid turn queue')}
  if (!Array.isArray(deliveries) || !Array.isArray(queue.rows) || !Array.isArray(queue.receipts)) bad()
  const message=c=>typeof c?.text==='string' && c.text.isWellFormed() &&
    typeof c.asText==='boolean' && Array.isArray(c.images) && (c.text.trim() || c.images.length)
  const seen=new Set(),issued=new Map()
  for (const row of queue.rows) {
    const {state,data}=items.resume(row.point).snapshot()
    if (!id(row.id) || seen.has(row.id) || !version(row.revision) || row.claim!==null ||
        state!=='Queued' || data.reservation!=='' || !message(row.command)) bad()
    seen.add(row.id)
  }
  for (const row of queue.receipts) {
    if (!id(row.id) || seen.has(row.id) || !version(row.revision) || !id(row.key) ||
        !['Handed','Restored'].includes(row.state)) bad()
    seen.add(row.id)
    if (row.state==='Handed') {
      if (issued.has(row.key) || row.cardId!==row.key) bad()
      issued.set(row.key,row.id)
    }
  }
  for (const row of deliveries) {
    if (row.scope!==queue.scope) continue
    if (!issued.has(row.key) || issued.get(row.key)!==row.id ||
        !['Send','Urgent'].includes(row.action) || !message(row.command)) bad()
    issued.delete(row.key)
  }
  if (issued.size || (queue.returned && (!id(queue.returned.key) || !message(queue.returned.command)))) bad()
}

export function turnLedger({journal,current,notify=()=>{}},records,{records:queue,policy}) {
  const allowed=who=>entitled(who,current())
  async function load(who) {
    const scope=threadKey(who)
    const row=await journal.read(scope)
    if (!allowed(who)) return null
    if (!row) return {version:0,book:empty(who,current(),queue)}
    const book=records.validate(row.value,scope)
    validateQueue(book,policy.items)
    return {version:row.version,book}
  }

  // Mutators may be re-evaluated against a newer version. They never perform
  // I/O, report success, or hand out a right to send on a lost comparison.
  async function change(who,apply,{establish=false,valid=()=>true,commit=()=>true}={}) {
    if (!who || !allowed(who)) return null
    for (;;) {
      const row=await load(who)
      if (!row || !valid(current())) return null
      const {version,book}=row
      const prior=book.head
      if (establish) {
        if (!install(book,who,current(),queue)) return null
      } else if (!sameGrant(who,prior) || !version) return null
      const changed=apply(book,current())===true
      if (!changed && (!establish || (prior===book.head && version))) return null
      records.validate(book,book.scope)
      let permitted=true
      const won=await journal.commit(book.scope,version,book,()=>{
        permitted=allowed(who) && valid(current()) && commit(current())
        return permitted
      })
      if (won===true) {
        notify()
        return book
      }
      if (won!==false) throw new Error('Unknown turn write outcome')
      if (!permitted) return null
    }
  }
  async function restore() {
    const who=capture(current())
    if (!who || !allowed(who)) return
    await change(who,(book,s)=>{
      let changed=false
      for (const record of book.records) {
        if (!sameGrant(record.command.owner,who)) continue
        if (ready(record)) records.advance(record,'withdraw')
        else if (waiting(record)) records.advance(record,'lost')
        else continue
        changed=true
      }
      if (s.ended===true && !book.head.ended) {
        book.head.ended=true
        changed=true
      }
      return changed
    },{establish:true,valid:s=>sameTurn(who,s) && s.ready===true})
  }
  function view(row,who,s) {
    if (!row?.version || !aligned(who,row.book.head) || !entitled(who,s) || !sameTurn(who,s))
      return null
    const {version,book}=row
    const status=intent=>{
      const r=latest(book,who,intent)
      if (!r || !sameGrant(who,r.command.owner)) return null
      return {request:r.command.request,state:r.point.state,issued:r.issued,complete:complete(r)}
    }
    return {version,who,stopGate:flow(latest(book,who,'Cancel')),steerGate:flow(latest(book,who,'Steer')),
      stop:status('Cancel'),steer:status('Steer'),pause:book.pause,
      ended:book.head.ended,endKind:book.head.endKind,cancelSource:book.head.cancelSource,
      history:book.deliveries.filter(row=>row.scope===book.queue.scope),
      interrupt:book.head.interrupt,rows:queue.observe(book.queue),
      handed:book.queue.receipts.filter(row=>row.state==='Handed').length,edit:book.queue.returned?.key??null}
  }
  return {restore,load,change,view,allowed}
}
