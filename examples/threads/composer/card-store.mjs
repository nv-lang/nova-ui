// One isolated local database for the explicit delivery exercise. The pinned
// application and the default preview never open it.
const database = 'novaui.preview.outbox.v1'

function connected() {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open(database,2)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('cards')) {
        const cards = db.createObjectStore('cards',{keyPath:['scope','id']})
        cards.createIndex('scope','scope')
        db.createObjectStore('revoked')
      }
      db.createObjectStore('queues',{keyPath:'scope'})
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

// No asynchronous callback inside the read/modify/write section. In particular,
// request success is too early to give the editor a durable handoff receipt.
function atomic(db, write, schedule) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction(['cards','revoked','queues'],write ? 'readwrite' : 'readonly',
      write ? {durability:'strict'} : undefined)
    let result, failure
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException('Outbox aborted','AbortError'))
    function guarded(operation) {
      try { operation() }
      catch (error) {
        failure = error
        tx.abort()
      }
    }
    function read(request, next) {
      request.onsuccess = () => guarded(() => next(request.result))
    }
    guarded(() => schedule(tx.objectStore('cards'),tx.objectStore('revoked'),read,value => {result=value},tx.objectStore('queues')))
  })
}

function denied() {
  throw new DOMException('Delivery scope is no longer current','NotAllowedError')
}

export async function cardStore(scope, allowed, onChange) {
  const db = await connected()
  const channel = new BroadcastChannel(database)
  let disposed = false
  let withdrawn = false
  const live = () => !disposed && !withdrawn && allowed() === true
  function check() { if (!live()) denied() }
  channel.onmessage = ({data}) => {
    if (data?.scope !== scope || disposed) return
    if (data.revoke) withdrawn = true
    onChange()
  }
  function changed(revoke = false) {
    if (disposed) return
    queueMicrotask(()=>{
      if (disposed) return
      channel.postMessage({scope,revoke})
      onChange()
    })
  }
  async function access(id, update) {
    check()
    let wrote = false
    const value = await atomic(db,!!update,(cards, revoked, read, done) => {
      read(revoked.get(scope), closed => {
        if (closed) denied()
        check()
        const request = id === null ? cards.index('scope').getAll(scope) : cards.get([scope,id])
        read(request, previous => {
          check()
          if (!update) return done(previous)
          const next = update(previous)
          if (next === undefined) return done(previous)
          if (next.scope !== scope || next.id !== id) throw TypeError('Changed outbox key')
          check()
          cards.put(next)
          wrote = true
          done(next)
        })
      })
    })
    if (wrote) changed()
    // Losing authorization while committing is possible. Do not release a
    // freshly read message to that caller. A completed write still happened.
    if (!update) check()
    return value
  }

  // A card and its queue receipt are a single local handoff. A crash
  // cannot leave both a dispatchable queue item and a committed card.
  async function journal(update) {
    check()
    let wrote=false
    const value=await atomic(db,!!update,(cards,revoked,read,done,queues)=>{
      read(revoked.get(scope),closed=>{
        if (closed) denied()
        check()
        read(queues.get(scope),previous=>{
          check()
          if (!update) return done(previous)
          read(cards.index('scope').getAll(scope),existing=>{
            check()
            const next=update(previous,existing)
            if (!next) return
            if (next.book?.scope!==scope || (next.card && next.card.scope!==scope))
              throw TypeError('Changed queue scope')
            check()
            if (next.card) cards.add(next.card)
            queues.put(next.book)
            wrote=true
            done(next.value)
          })
        })
      })
    })
    if (wrote) changed()
    check()
    return value
  }

  async function revoke() {
    withdrawn = true
    await atomic(db,true,(cards, revoked, read, done, queues) => {
      revoked.put(true,scope)
      queues.delete(scope)
      read(cards.index('scope').getAllKeys(scope), keys => {
        for (const key of keys) cards.delete(key)
      })
    })
    changed(true)
  }

  function close() {
    if (disposed) return
    disposed = true
    channel.close()
    db.close()
  }

  return {
    live, close, revoke, journal,
    get:id=>access(id), all:()=>access(null),
    change:(id, update)=>access(id,update)
  }
}
