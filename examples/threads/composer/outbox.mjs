// Local preview host. Commands and binary payloads live in IndexedDB, never
// in the Alula checkpoint. A checkpoint alone does not identify a submission.
import {loadSession} from './alula/session.mjs'
import tree from './delivery-card.mjs'
import {cardStore} from './card-store.mjs'

const card = loadSession(tree)
const id = () => crypto.randomUUID()
function key(value) {
  if (typeof value !== 'string' || !value) throw TypeError('Expected a nonempty identifier')
  return value
}
const bytes = value => new TextEncoder().encode(JSON.stringify(value))
async function digest(buffer) {
  const sum = await crypto.subtle.digest('SHA-256',buffer)
  return Array.from(new Uint8Array(sum),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function prepareOutgoing({text,images=[],urgent=false,asText=false}) {
  if (typeof text !== 'string' || !Array.isArray(images) || (!text.trim() && !images.length) ||
      typeof urgent !== 'boolean' || typeof asText !== 'boolean') throw TypeError('Malformed outgoing message')
  const ids = new Set()
  const files = images.map(file => {
    if (ids.has(key(file.id)) || !(file.blob instanceof Blob) || !file.blob.size)
      throw TypeError('Missing or repeated file')
    ids.add(file.id)
    return {id:file.id,name:key(file.name),blob:file.blob}
  })
  const manifest = []
  for (const file of files) {
    file.digest = await digest(await file.blob.arrayBuffer())
    manifest.push([file.id,file.name,file.blob.type,file.blob.size,file.digest])
  }
  const fingerprint = await digest(bytes([text,urgent,asText,manifest]))
  return {text,images:files,urgent,asText,fingerprint}
}

export function storedCard(scope,cardId,data,{origin,clientTurn}={}) {
  return {...data,scope:key(scope),id:key(cardId),attempt:id(),revision:1,at:Date.now(),
    ...(origin?{origin:key(origin)}:{}),...(clientTurn?{clientTurn:key(clientTurn)}:{}),
    point:card.create().checkpoint(),opening:null}
}

function step(row, name, patch = {}) {
  const transition = card.resume(row.point)
  const {status} = transition.transition(name)
  if (status !== 'applied') throw Error('Unexpected delivery event '+name)
  return {...row, ...patch, revision:row.revision+1, point:transition.checkpoint()}
}

const current = row => row && !row.forgotten
const at = row => current(row) ? row.point.state : null
const info = row => current(row) ? {id:row.id,state:at(row),revision:row.revision} : null
function sameAddress(a,b) {
  return !!a && !!b && Object.keys(a).length===Object.keys(b).length &&
    Object.keys(a).every(k=>Object.hasOwn(b,k) && a[k]===b[k])
}

export async function openOutbox({account, generation, trace, incarnation,
  authorize, transport, onChange=()=>{}}) {
  if (typeof navigator.locks?.request !== 'function' || !crypto.subtle || !crypto.randomUUID)
    throw new DOMException('No safe delivery backend','NotSupportedError')
  const subject = Object.freeze({account:key(account),generation:key(generation),
    trace:key(trace),incarnation:key(incarnation)})
  const scope = JSON.stringify([account,generation,trace,incarnation])
  if (typeof authorize !== 'function' || typeof onChange !== 'function' ||
      !['upload','send','check'].every(name=>typeof transport?.[name]==='function'))
    throw TypeError('Expected permission checks and a delivery port')
  const db = await cardStore(scope,()=>authorize(subject),onChange)

  // The editor may clear only after this promise resolves. A caller chooses
  // the original ID before submitting. Reuse cannot overwrite another body.
  async function stage(cardId, command) {
    key(cardId)
    if (!db.live()) throw new DOMException('No active editor','NotAllowedError')
    const {origin,record}=command
    const link={origin,clientTurn:record?.clientTurn}
    const data = await prepareOutgoing(command)
    const row = await db.change(cardId,previous=>{
      if (previous) {
        if (!current(previous) || previous.fingerprint !== data.fingerprint ||
            (previous.origin??'')!==(link.origin??'') || previous.clientTurn!==link.clientTurn)
          throw new DOMException('Different or retired handoff','ConstraintError')
        return
      }
      return storedCard(scope,cardId,data,link)
    })
    return info(row)
  }

  // Only known-unsent historical cards missing bytes are imported here. No
  // authority to replay a possibly sent message is inferred from local data.
  async function missing(cardId, {text,images}) {
    key(cardId)
    if (typeof text !== 'string' || !Array.isArray(images) || !images.length)
      throw TypeError('Missing historical file list')
    const files = images.map(({name,n})=>({name:key(name), n:Number.isSafeInteger(n) && n>0 ? n : null}))
    if (files.every(file=>file.n)) throw TypeError('Expected an incomplete historical card')
    return info(await db.change(cardId,previous=>{
      if (previous) throw new DOMException('Existing card','ConstraintError')
      return step({scope,id:cardId,attempt:id(),at:Date.now(),revision:0,text,
        images:files,point:card.create().checkpoint(),opening:null},'missing')
    }))
  }

  async function list() {
    const rows = await db.all()
    return rows.filter(current).sort((a,b)=>a.at-b.at).map(row=>({
      ...info(row),text:row.text,images:row.images,at:row.at,opening:row.opening,
      origin:row.origin,clientTurn:row.clientTurn,asText:row.asText}))
  }

  async function forget(cardId) {
    const row = await db.change(key(cardId),previous=>{
      if (!current(previous)) return
      const point = card.resume(previous.point)
      point.transition('forget')
      // A small tombstone prevents a late stage with the same ID. Redact
      // payloads and receipt addresses even after a terminal server reply.
      return {scope,id:cardId,forgotten:true,point:point.checkpoint(),revision:previous.revision+1}
    })
    return row?.forgotten === true
  }

  async function retry(cardId, expectedRevision) {
    let changed = false
    const row = await db.change(key(cardId),previous=>{
      if (at(previous)!=='Paused' || previous.revision!==expectedRevision) return
      changed=true
      return step(previous,'retry',{attempt:id(),opening:null})
    })
    return changed ? info(row) : null
  }

  function reserve(row) {
    // A previous page may have issued the operation even when no response
    // reached the store. Recover its exact opening before deciding on retry.
    if (at(row)==='Sending' || at(row)==='Uploading') return step(row,'doubt')
    if (at(row)!=='Stored') return
    const file = row.images.find(image=>!image.n)
    if (file && !file.blob) return step(row,'missing')
    const opening = {scope,cardId:row.id,attempt:row.attempt,operation:id(),
      fingerprint:row.fingerprint,fileId:file?.id ?? null}
    return step(row,file?'upload':'send',{opening})
  }

  function witnessed(row,checking,receipt) {
    const opening = row.opening
    if (sameAddress(opening,receipt?.address)) {
      if (receipt.status==='absent' && checking) return step(row,'absent',{opening:null})
      if (opening.fileId !== null) {
        if (receipt.status==='uploaded' && Number.isSafeInteger(receipt.n) && receipt.n>0) {
          const images=row.images.map(file=>file.id===opening.fileId ? {...file,n:receipt.n} : file)
          return step(row,'uploaded',{images,opening:null})
        }
        if (!checking && receipt.status==='failed') return step(row,'fail',{opening:null})
      } else {
        if (receipt.status==='accepted') return step(row,'accept')
        if (receipt.status==='rejected') return step(row,'reject')
      }
    }
    // No response, stale address or inconclusive reconciliation. Keep the
    // same request ID and never turn an ambiguous result into a re-send.
    return checking ? undefined : step(row,'doubt')
  }

  async function perform(cardId) {
    for (;;) {
      const intent = await db.change(cardId,reserve)
      const state = at(intent)
      const checking = state==='Unknown' || state==='CheckingFile'
      if (!checking && state!=='Uploading' && state!=='Sending') return info(intent)
      const live = await db.get(cardId)
      if (!current(live) || live.revision!==intent.revision ||
          !sameAddress(intent.opening,live.opening)) return info(live)
      const address = Object.freeze({...live.opening})
      const file = live.images.find(item=>item.id===address.fileId)
      if ((state==='Uploading' && !file?.blob) ||
          (state==='Sending' && live.images.some(image=>!Number.isSafeInteger(image.n) || image.n<=0)))
        throw TypeError('Incomplete delivery intent')
      let receipt
      if (!db.live()) return null
      try {
        if (checking) receipt = await transport.check({subject,address})
        else if (file) receipt = await transport.upload({subject,address,file})
        else receipt = await transport.send({subject,address,text:live.text,
          urgent:live.urgent,asText:live.asText,
          images:live.images.map(({id,name,n})=>({id,name,n}))})
      } catch {
        // Once an operation may have crossed the boundary, only an
        // authoritative receipt can settle it.
      }
      if (!db.live()) return null
      let advanced = false
      const saved = await db.change(cardId,row=>{
        if (!current(row) || row.revision!==intent.revision || !sameAddress(address,row.opening)) return
        const result = witnessed(row,checking,receipt)
        advanced = at(result)==='Stored'
        return result
      })
      if (!advanced) return info(saved)
    }
  }

  function pump(cardId) {
    key(cardId)
    // No fallback that would allow a different tab to "recover" a live send.
    return navigator.locks.request('novaui-delivery:'+JSON.stringify([scope,cardId]),
      {ifAvailable:true},lock=>lock ? perform(cardId) : null)
  }

  return Object.freeze({stage,missing,list,forget,retry,pump,revoke:db.revoke,close:db.close})
}
