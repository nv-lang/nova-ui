// Bridge a single authorized preview thread to native Canopus delivery rows.
// The ledger owns file bytes. Never fall back to live image HTTP endpoints.
import {openOutbox} from './outbox.mjs'

const statuses = {
  Stored:'sending', Uploading:'uploading', CheckingFile:'unknown', Sending:'sending',
  Unknown:'unknown', Paused:'not_sent', Missing:'not_sent', Rejected:'not_sent', Accepted:'accepted'
}

function project(card, previous) {
  const state = statuses[card.state]
  if (!Object.hasOwn(statuses,card.state)) throw TypeError('Unexpected delivery state')
  // Reading a Blob again from IndexedDB gives another JS object. The native
  // renderer tracks preview URLs by identity, so keep the original handle.
  const images = card.images.filter(f=>f.blob).map(file=>{
    const old=previous?.images.find(f=>f.id===file.id && f.digest===file.digest)
    return old ? {...file,blob:old.blob} : file
  })
  return {id:card.id,clientTurn:card.clientTurn??card.id,origin:card.origin,asText:card.asText,revision:card.revision,at:card.at,text:card.text,images,
    attachments:card.images.length,state,localOutcome:card.state,canRetry:card.state==='Paused',
    serverRefused:card.state==='Rejected'}
}

export async function cardMailbox({account,generation,trace,incarnation,authorize,transport,
  onError=()=>{}, onHandoff, automatic=true}) {
  let draw = null, current = [], publication = 0, disposed = false
  const owner = await openOutbox({account,generation,trace,incarnation,authorize,transport,
    onChange:()=>{ if (!disposed) refresh().catch(onError) }})

  async function refresh() {
    const seq = ++publication
    let next
    try {
      next = await owner.list()
    } catch (error) {
      if (error.name !== 'NotAllowedError') throw error
      next = []
    }
    if (seq!==publication || disposed) return
    const before = new Map(current.map(row=>[row.id,row]))
    current = next.map(card=>project(card,before.get(card.id)))
    draw?.()
  }
  try { await refresh() }
  catch (error) { owner.close(); throw error }

  function deliver(id) {
    if (!disposed) owner.pump(id).catch(onError)
  }

  return {
    onHandoff,
    connect(render) {
      if (draw || disposed) throw Error('Mailbox already used')
      draw = render
      if (automatic) for (const row of current) deliver(row.id)
    },
    async submit(command) {
      if (disposed || command.generation!==generation || command.trace!==trace ||
          command.incarnation!==incarnation) return false
      const id=command.record?.id??crypto.randomUUID()
      try { await owner.stage(id,command) }
      catch (error) { onError(error); return false }
      if (automatic) deliver(id)
      return true
    },
    items(id) { return !disposed && trace===id ? current : [] },
    retry(id,cardId) {
      if (disposed || trace!==id) return false
      const old=current.find(c=>c.id===cardId)
      if (!old?.canRetry) return false
      owner.retry(cardId,old.revision).then(row=>{if (row) deliver(cardId)}).catch(onError)
      return true
    },
    forget(id,cardId) {
      if (!disposed && id===trace) owner.forget(cardId).catch(onError)
    },
    discard(id) {
      if (id!==trace || disposed) return
      disposed=true
      current=[]
      draw=null
      owner.revoke().catch(onError).finally(owner.close)
    },
    close() {
      if (disposed) return
      disposed=true
      current=[]
      draw=null
      owner.close()
    }
  }
}
