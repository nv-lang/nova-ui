// The address is derived from a trusted, already authorized snapshot. Its
// stable spelling includes the actual prompt and the visible option order.
export function fingerprint(value) {
  return JSON.stringify(value,(_,v)=>{
    if (!v || typeof v!=='object' || Array.isArray(v)) return v
    return Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]]))
  })
}

const present=s=>typeof s==='string' && !!s
export function projectAnswer(session,scope,prompt,permission,questions) {
  if (!present(session?.id) || !present(scope?.generation) || !present(prompt?.request) ||
      !Array.isArray(questions) || !questions.length || (permission && !present(prompt.turn))) return null
  const {id:trace,incarnation,projectId,daemonId,source,agent,agentProfile,model}=session
  const {gate,...context}=scope
  const actual=session.messages?.find(m=>m.role==='agent' && m.turn===prompt.turn)?.actual ??
    session.pendingActual?.[prompt.turn]
  const address=fingerprint({trace,incarnation,projectId,daemonId,agent,agentProfile,model,source,actual,
    permission,context,prompt,questions})
  return {trace,address,prompt,questions,permission,
    gate:gate==='Open' || gate==='Denied'?gate:'Unavailable',
    expires:prompt.expiresAt,selected:permission || !session.pending}
}

function key(ticket) {
  if (!ticket || !present(ticket.address) || !present(ticket.attempt) ||
      !present(ticket.trace) || !present(ticket.payload?.request) ||
      !['once','decline','answer','remember','skip'].includes(ticket.signal))
    throw TypeError('Invalid answer attempt')
  return fingerprint(ticket)
}

export function answerProof(attempts) {
  function issue(run,ticket) {
    const binding=key(ticket)
    // Copy on write. Failure to reserve a durable row cannot mutate the form.
    const next=attempts.resume(run.checkpoint())
    if (next.transition('claim',binding).status!=='applied' ||
        next.transition(ticket.signal).status!=='applied') throw Error('Answer already pending')
    return {ticket:structuredClone(ticket),checkpoint:next.checkpoint(),revision:1}
  }
  function resume(row) {
    const restored=attempts.resume(row.checkpoint)
    const {data}=restored.snapshot()
    if (data.binding!==key(row.ticket) || data.mode!==row.ticket.signal ||
        !Number.isSafeInteger(row.revision) || row.revision<1)
      throw TypeError('Answer attempt does not match its checkpoint')
    return restored
  }
  function advance(row,signal) {
    const opened=resume(row)
    if (opened.transition(signal).status!=='applied') return null
    return {...row,checkpoint:opened.checkpoint(),revision:row.revision+1}
  }
  // The caller verifies the issuer. A missing local record never proves
  // authoritative absence. Only a reconciled negative can re-open a form.
  function observe(row,receipt) {
    if (!receipt || !['accept','reject','absent'].includes(receipt.signal)) return null
    let observed
    try { observed=key(receipt.ticket) } catch { return null }
    if (key(row.ticket)!==observed) return null
    return advance(row,receipt.signal)
  }
  function interrupt(row,signal='doubt') {
    if (!['doubt','expire','cancel'].includes(signal)) return null
    const next=advance(row,signal)
    if (signal==='doubt') return next
    // A negative lookup can resolve delivery uncertainty, but it cannot
    // extend the deadline or undo a cancellation of this opening.
    if (!next && row.checkpoint.state!=='Checking') return null
    return {...(next??row),withdrawn:signal,revision:row.revision+1}
  }
  return Object.freeze({issue,resume,observe,interrupt})
}
