// Optional synthetic journal. The regular page does not open IndexedDB.
// A staged card owns the payload before any upload or transport call.
import {cardStore} from './card-store.mjs'
import {prepareOutgoing,storedCard} from './outbox.mjs'
import {queuePolicy} from './canopus-queue.mjs'
import {queueRecords} from './queue-records.mjs'
import {draftFacts,observeQueue} from './queue-policy.mjs'

const uid=()=>crypto.randomUUID()
const records=queueRecords(queuePolicy)
const inactive=card=>card.forgotten || ['Rejected','Forgotten','Revoked'].includes(card.point.state)
const reservation=({scope,id,revision,key,turn,intent,action})=>({scope,id,revision,key,turn,intent,action})
const matches=(receipt,ticket)=>receipt.key===ticket.key &&
  JSON.stringify(receipt.reservation)===JSON.stringify(reservation(ticket))
const code=error=>new DOMException(error,'InvalidStateError')

export async function openQueueJournal({account,generation,trace,incarnation,authorize,read,
  onChange=()=>{}}) {
  if (![account,generation,trace,incarnation].every(p=>typeof p==='string' && p) ||
      typeof read!=='function' || typeof authorize!=='function') throw TypeError('Expected a queue address and ports')
  const subject=Object.freeze({account,generation,trace,incarnation})
  const scope=JSON.stringify([account,generation,trace,incarnation])
  const allowed=()=>{
    const {session}=read()
    return session?.id===trace && session.incarnation===incarnation && !session.archived &&
      authorize(subject)===true
  }
  const db=await cardStore(scope,allowed,onChange)
  const initial=()=>({...records.blank(scope),draft:{revision:0,text:'',images:[],asText:false}})
  const capture=t=>Object.freeze({...reservation(t)})
  const address=({id,revision})=>({scope,id,revision})
  const done=(book,value,card)=>({book,value,card})
  const change=fn=>db.journal((book=initial(),cards)=>fn(book,cards))
  const readBook=async()=>await db.journal()??initial()
  function state(book,cards) {
    const {session,ui,justSent}=read()
    const closed=cards.some(c=>!inactive(c))
    return observeQueue({session,trace,address:allowed()?'Current':'Denied',ui,justSent,
      paused:book.paused,previous:book.sentAt?.turn,delivery:closed})
  }
  function draft(book) {
    const {uploading,composing}=read()
    return {address:scope,revision:book.draft.revision,text:book.draft.text,files:book.draft.images.length,
      uploading,composing,allowed:allowed()}
  }
  async function inspect() {
    const book=await readBook()
    return {scope,items:records.observe(book),pending:book.rows.filter(r=>r.claim).map(r=>capture(r.claim)),
      receipts:book.receipts,draft:book.draft,seen:draft(book),sentAt:book.sentAt}
  }
  async function append(id,command) {
    if (typeof id!=='string' || !id) throw TypeError('Expected a queue item ID')
    const content=await prepareOutgoing(command)
    return change(book=>done(book,address(records.append(book,id,content))))
  }
  async function edit(expected,command) {
    const target={...expected}
    const content=await prepareOutgoing(command)
    return change(book=>{
      if (!records.edit(book,target,content)) return
      return done(book,address(records.lookup(book,target.id)))
    })
  }
  async function writeDraft(revision,command) {
    // Spaces alone still belong to the writer. No trimming in this ledger.
    const data=typeof command.text==='string' && !command.text.trim() &&
      Array.isArray(command.images) && command.images.length===0
      ? {text:command.text,images:[],asText:command.asText===true}
      : await prepareOutgoing(command)
    return change(book=>{
      if (book.draft.revision!==revision) return
      book.draft={...data,revision:revision+1}
      return done(book,book.draft.revision)
    })
  }
  function reserve(expected,intent='Automatic') {
    if (!['Automatic','Now'].includes(intent)) throw TypeError('Expected a queue dispatch')
    const target={...expected}
    return change((book,cards)=>{
      const ticket=records.claim(book,target,intent,state(book,cards),uid())
      if (ticket) return done(book,ticket)
    })
  }
  function cancel(value) {
    const ticket=capture(value)
    return change(book=>{
      if (records.advance(book,ticket,'cancel')) return done(book,true)
    })
  }
  function restore(expected,before) {
    const target={...expected},seen={...before}
    return change((book,cards)=>{
      const ticket=records.claim(book,target,'Edit',state(book,cards),uid())
      if (!ticket || !queuePolicy.canReturn(draftFacts(seen,seen,true)) ||
          !queuePolicy.canReturn(draftFacts(seen,draft(book),records.owns(book,ticket)))) return
      const row=records.lookup(book,target.id)
      if (!records.advance(book,ticket,'returning')) throw code('Invalid editor reservation')
      book.draft={...row.command,revision:book.draft.revision+1}
      if (!records.advance(book,ticket,'edited')) throw code('Invalid editor handoff')
      book.receipts.at(-1).reservation=reservation(ticket)
      return done(book,book.draft)
    })
  }
  async function receipt(value) {
    const ticket=capture(value)
    const book=await readBook()
    return book.receipts.find(previous=>matches(previous,ticket))??null
  }
  async function transfer(value) {
    const ticket=capture(value)
    const before=await readBook()
    if (!records.owns(before,ticket)) return null
    const {command}=records.lookup(before,ticket.id)
    const data=await prepareOutgoing({...command,urgent:ticket.action==='Urgent'})
    return change((book,cards)=>{
      if (!records.owns(book,ticket)) return
      if (ticket.intent==='Automatic' && (book.rows[0]?.id!==ticket.id ||
          book.sentAt?.key!==ticket.key)) return
      const facts=state(book,cards)
      if (facts.turn!==ticket.turn ||
          queuePolicy.action(ticket.intent,{...facts,used:book.sentAt?.key!==ticket.key && facts.used})!==ticket.action)
        return
      if (!records.advance(book,ticket,'dispatch')) throw code('Invalid dispatch reservation')
      const next=storedCard(scope,uid(),data,{origin:ticket.id,clientTurn:uid()})
      if (!records.advance(book,ticket,'stored',{cardId:next.id,clientTurn:next.clientTurn}))
        throw code('Invalid local handoff')
      const row=book.receipts.at(-1)
      row.reservation=reservation(ticket)
      row.fingerprint=next.fingerprint
      return done(book,row,next)
    })
  }
  return Object.freeze({inspect,append,edit,writeDraft,reserve,cancel,restore,transfer,receipt,
    revoke:db.revoke,close:db.close})
}
