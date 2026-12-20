// Addresses, not message bodies, survive the removal of a delivery card.
// A receipt and a transcript are independent observations. Partial receipts
// cannot be combined to manufacture a server confirmation.
const key=({scope,id,attempt,clientTurn})=>JSON.stringify([scope,id,attempt,clientTurn])
const id=value=>typeof value==='string' && value.length>0
function address(scope,card) {
  const {id:token,attempt,clientTurn}=card
  if (![scope,token,attempt,clientTurn].every(id)) throw TypeError('Incomplete submission identity')
  return Object.freeze({scope,id:token,attempt,clientTurn})
}

const profile='history-evidence/1'
const flags=['accepted','confirmed','budget','rejected','conflict']
function report(r) {
  if (r.rejected) return 'Rejected'
  if (r.confirmed) return 'Accepted'
  if (r.budget) return 'Budget'
  return r.assigned || r.accepted?'Received':'Open'
}

export function historyEvidence(policy,{scope,trace},point) {
  if (!id(scope) || !id(trace)) throw TypeError('Missing history scope')
  const items=new Map()
  let retired=false
  function add(card) {
    if (retired || (card.scope!=null && card.scope!==scope) ||
        (card.trace!=null && card.trace!==trace)) return null
    const ticket=address(scope,card)
    const previous=items.get(ticket.id)
    const kind=card.command?'Command':'Message'
    if (previous) return key(ticket)===key(previous.ticket) && previous.kind===kind?previous.ticket:null
    items.set(ticket.id,{ticket,kind,assigned:'',accepted:false,confirmed:false,
      budget:false,rejected:false,conflict:false})
    return ticket
  }
  if (point!=null) {
    if (point.profile!==profile || point.scope!==scope || point.trace!==trace || !Array.isArray(point.items))
      throw TypeError('Wrong history evidence')
    for (const record of point.items) {
      const {ticket,kind,assigned}=record
      if (ticket.scope!==scope || items.has(ticket.id) || !['Command','Message'].includes(kind) ||
          typeof assigned!=='string' || flags.some(k=>typeof record[k]!=='boolean') ||
          record.confirmed && (!record.accepted || (kind==='Message' && !assigned)) ||
          !record.conflict && record.rejected && (record.accepted || assigned)) throw TypeError('Invalid evidence entry')
      const entry={ticket:address(scope,ticket),kind,assigned}
      for (const name of flags) entry[name]=record[name]
      items.set(ticket.id,entry)
    }
  }

  // True means the durable record changed, including newly discovered
  // conflicts. Only projection.action(ticket) may authorize a visual link.
  function notice(ticket,event) {
    const r=ticket && items.get(ticket.id)
    const info=event?.input
    if (!r || key(r.ticket)!==key(ticket) || event?.trace!==trace || event.kind!=='message_delivery' ||
        !id(event.id) || event.id.startsWith('fork/') || info?.client_id!==ticket.id ||
        (Object.hasOwn(info,'clientTurn') && info.clientTurn!==ticket.clientTurn) ||
        (Object.hasOwn(info,'attempt') && info.attempt!==ticket.attempt) ||
        (Object.hasOwn(info,'scope') && info.scope!==scope) ||
        (info.command===true)!==(r.kind==='Command')) return false
    const turn=info.turn
    if (turn!=null && typeof turn!=='string') return false
    const previous={...r}
    if (turn && r.assigned && turn!==r.assigned) r.conflict=true
    if (turn && !r.assigned) r.assigned=turn
    // Budget receipts acknowledge waiting, with accepted:true but no
    // server turn. They cannot prove that an actual turn was opened.
    if (info.not_sent===true && (info.accepted===true || info.budget_queued===true || turn))
      r.conflict=true
    if (info.budget_queued===true) r.budget=true
    else if (info.accepted===true) {
      r.accepted=true
      if (turn || r.kind==='Command') r.confirmed=true
    } else if (info.accepted===false && info.not_sent===true) r.rejected=true
    if (r.rejected && (r.assigned || r.accepted)) r.conflict=true
    return r.assigned!==previous.assigned || flags.some(k=>r[k]!==previous[k])
  }
  function observe(active,events) {
    if (active!==scope || retired) return false
    let changed=false
    for (const event of events) {
      const r=items.get(event?.input?.client_id)
      if (r && notice(r.ticket,event)) changed=true
    }
    return changed
  }
  function project(active,messages) {
    const access=active===scope?'Current':active?'Stale':'Denied'
    const turns=new Map(),participants=new Map()
    const attach=(map,k,v)=>{
      if (!k) return
      const list=map.get(k)??[]
      list.push(v)
      map.set(k,list)
    }
    if (access==='Current') {
      for (const m of messages) if (m.role==='user' && !m.inherited && !m.id?.startsWith('fork/') &&
          (m.trace==null || m.trace===trace) && (m.scope==null || m.scope===scope)) attach(turns,m.turn,m)
      for (const r of items.values()) if (r.kind==='Message') {
        attach(participants,r.ticket.clientTurn,r)
        if (r.assigned!==r.ticket.clientTurn) attach(participants,r.assigned,r)
      }
    }
    const links=new Map(),actions=new Map()
    let changed=false
    for (const r of items.values()) {
      const {ticket,kind,assigned}=r
      const turn=assigned||ticket.clientTurn
      const candidates=turns.get(turn)??[]
      const line=candidates[0]
      const opposed=kind==='Message' && (candidates.length>1 ||
        participants.get(turn)?.length>1 || participants.get(ticket.clientTurn)?.length>1 ||
        (line?.client_id!=null && line.client_id!==ticket.id) ||
        (line?.clientTurn!=null && line.clientTurn!==ticket.clientTurn) ||
        (assigned && assigned!==ticket.clientTurn && turns.has(ticket.clientTurn)))
      // An ambiguous page cannot become proof by simply leaving the window.
      if (opposed && !r.conflict) { r.conflict=true; changed=true }
      const link=r.conflict?'Conflict':!line?'Absent':assigned?'Mapped':'Direct'
      const action=policy.projection({scope:access,kind,receipt:report(r),link}).name
      if (action==='Link') links.set(turn,ticket.id)
      actions.set(key(ticket),action)
    }
    return Object.freeze({
      changed,
      action:ticket=>retired || !ticket?'Hidden':actions.get(key(ticket))??'Hidden',
      origin:turn=>retired?undefined:links.get(turn)
    })
  }
  function checkpoint() {
    return {profile,scope,trace,items:[...items.values()].map(r=>({...r,ticket:{...r.ticket}}))}
  }
  function discard() { retired=true;items.clear() }
  return Object.freeze({add,notice,observe,project,checkpoint,discard})
}
