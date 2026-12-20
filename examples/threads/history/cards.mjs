// Local delivery adapter. The conditional save and remove ports must
// recheck their owner, scope and attempt synchronously. The retained proof
// outlives a visual delivery card. No path here submits a message.
export function historyCards(createEvidence,{scope,trace,current,load,save,remove,purge}) {
  const address=Object.freeze({scope,trace})
  let retired=false,publishing=false,known=structuredClone(load(address))
  let ledger=createEvidence(address,known)
  let projection=null
  const live=()=>!retired && current(trace)===scope
  const identity=card=>({scope,id:card.id,clientTurn:card.clientTurn,attempt:card.attemptKey,command:card.command===true})
  function refresh(cards,messages,events=[]) {
    if (publishing || !live()) return false
    publishing=true
    let committed=false
    try {
      const issued=new Set()
      for (const c of cards) if (c.trace===trace && c.scope===scope && c.state!=='error') {
        const token=ledger.add(identity(c))
        if (token) issued.add(token)
      }
      ledger.observe(scope,events)
      const view=ledger.project(scope,messages)
      const point=ledger.checkpoint()
      if (!live() || save(address,structuredClone(point))!==true || !live()) return false
      known=point
      projection=view
      committed=true
      for (const t of issued) {
        const action=view.action(t)
        if (live() && (action==='Link' || action==='Dismiss')) remove(t)
      }
      return true
    } finally {
      publishing=false
      if (!committed && !retired) {
        ledger.discard()
        ledger=createEvidence(address,known)
        projection=null
      }
    }
  }
  function items(records) {
    if (!live()) return []
    return records.filter(c=>c.trace===trace && c.scope===scope).map(card=>{
      if (card.state==='error') return card
      const action=projection?.action(identity(card))
      return {...card,checking:card.state==='unknown' || !action || action==='Check' || action==='Hidden',canRetry:false}
    })
  }
  function origin(turn) { return live()?projection?.origin(turn):undefined }
  function discard() {
    if (retired) return
    retired=true
    known=projection=null
    ledger.discard()
    purge(address)
  }
  return Object.freeze({refresh,items,origin,discard})
}
