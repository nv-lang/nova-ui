// The same operations run synchronously on a page-local book and on a
// private copy inside the IndexedDB transaction. Never await between reading
// an entry, deciding whether it can change, and applying that change.
export function queueRecords(policy) {
  const blank=scope=>({scope,rows:[],sentAt:null,paused:false,receipts:[]})
  // File bytes live in immutable Blob objects. Do not lend out the
  // mutable records that associate each file and its ID with a slot.
  const copy=command=>({text:command.text,asText:command.asText===true,images:command.images.map(image=>({...image}))})
  function append(book,id,command) {
    if (!id || typeof id!=='string' || book.rows.some(r=>r.id===id) || book.receipts.some(r=>r.id===id))
      throw TypeError('Expected a new queue ID')
    const row={id,revision:1,command:copy(command),point:policy.items.create().checkpoint(),claim:null}
    book.rows.push(row)
    return row
  }
  const lookup=(book,id)=>book.rows.find(row=>row.id===id)
  const binding=({scope,id,revision,key,turn,intent,action})=>
    JSON.stringify([scope,id,revision,key,turn,intent,action])
  function owns(book,ticket) {
    const row=lookup(book,ticket.id)
    return !!row?.claim && ticket.scope===book.scope && ticket.revision===row.revision &&
      binding(row.claim)===binding(ticket) && binding(ticket)===row.point.data.reservation
  }
  function change(row,event,binding) {
    const item=policy.items.resume(row.point)
    if (item.transition(event,binding).status!=='applied') return false
    row.point=item.checkpoint()
    return true
  }
  function edit(book,expected,command) {
    const row=lookup(book,expected.id)
    if (!row || row.claim || row.revision!==expected.revision || book.scope!==expected.scope) return false
    row.command=copy(command)
    row.revision++
    return true
  }
  function claim(book,expected,intent,observation,key) {
    if (expected.scope!==book.scope || typeof key!=='string' || !key) return null
    const row=lookup(book,expected.id)
    if (!row || row.claim || row.revision!==expected.revision ||
        intent==='Automatic' && row!==book.rows[0]) return null
    const action=policy.action(intent,{...observation,paused:book.paused,
      used:book.sentAt?.turn===observation.turn})
    if (action==='Stop') return null
    const ticket=Object.freeze({scope:book.scope,id:row.id,revision:row.revision,key,
      turn:observation.turn,intent,action})
    if (!change(row,'claim',binding(ticket))) return null
    row.claim=ticket
    if (intent==='Automatic') book.sentAt={turn:observation.turn,key}
    return ticket
  }
  function advance(book,ticket,event,receipt) {
    if (!owns(book,ticket)) return false
    const row=lookup(book,ticket.id)
    if (event==='dispatch' && ticket.action==='Return' ||
        event==='returning' && ticket.action!=='Return') return false
    if (!change(row,event)) return false
    if (row.point.state==='Queued') {
      if (book.sentAt?.key===ticket.key) book.sentAt=null
      row.claim=null
      row.revision++
    }
    if (row.point.state==='Handed' || row.point.state==='Restored') {
      book.rows.splice(book.rows.indexOf(row),1)
      book.receipts.push({id:row.id,revision:row.revision,key:ticket.key,state:row.point.state,
        cardId:receipt?.cardId,clientTurn:receipt?.clientTurn})
    }
    return true
  }
  function observe(book) {
    return book.rows.filter(r=>!r.claim || r.point.state==='Checking').map(row=>({
      id:row.id,scope:book.scope,revision:row.revision,...copy(row.command),checking:!!row.claim
    }))
  }
  return Object.freeze({blank,append,lookup,edit,owns,claim,advance,observe})
}
