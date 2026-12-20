// This module is copied only into the loopback test site.
import {openQueueJournal} from './assets/queue-journal.mjs'
import {openOutbox} from './assets/outbox.mjs'

let fault=null
for (const operation of ['put','add']) {
  const original=IDBObjectStore.prototype[operation]
  IDBObjectStore.prototype[operation]=function(row,...args) {
    const match=fault && this.name===fault.store && operation===fault.operation &&
      (!fault.state || row.point?.state===fault.state)
    if (!match) return original.call(this,row,...args)
    const {kind}=fault
    fault=null
    if (kind==='quota') throw new DOMException('Simulated quota','QuotaExceededError')
    if (kind==='clone') return original.call(this,{...row,bad:()=>{}},...args)
    const request=original.call(this,row,...args)
    request.addEventListener('success',()=>this.transaction.abort())
    return request
  }
}

const file=(id,text)=>({id,name:'same.png',blob:new Blob([text],{type:'image/png'})})
const message=(text='  /help  ',files=true)=>({
  text,images:files?[file('left','ABC'),file('right','DEF')]:[],asText:true
})
const inspect=async row=>({...row,images:await Promise.all(row.images.map(async f=>({
  id:f.id,n:f.n??null,name:f.name,bytes:await f.blob.text()
})))})
const port=kind=>async({address,file,text,images,asText})=>{
  lab.calls.push({kind,address,text,asText,images,bytes:await file?.blob.text()})
  const reply=lab.replies.shift()
  if (reply==='lost') throw Error('Lost acknowledgement')
  if (reply==='hold') return new Promise(resolve=>{lab.finish=status=>resolve({address,status})})
  return {address,...reply}
}
const options={
  account:'demo',generation:'g',trace:'a',incarnation:'old',
  transport:{upload:port('upload'),send:port('send'),check:port('check')},
  authorize:()=>lab.allowed, read:()=>lab.model
}
const lab=window.lab={allowed:true,calls:[],replies:[],message,
  model:{ui:{},session:{id:'a',incarnation:'old',messages:[{role:'user',turn:'one'}],state:'idle'},
    composing:false,uploading:false},
  fail(kind,store='cards',operation='add',state){fault={kind,store,operation,state}},
  async error(operation){try {await operation()} catch (e) {return e.name} return null},
  async snapshot() {
    const {items,pending,receipts,seen,sentAt,draft}=await lab.q.inspect()
    return {items:await Promise.all(items.map(inspect)),pending,receipts,seen,sentAt,
      draft:await inspect(draft),cards:await Promise.all((await lab.box.list()).map(inspect))}
  },
  async other(account) {
    const q=await openQueueJournal({...options,account})
    const box=await openOutbox({...options,account})
    try {return [(await q.inspect()).items.length,(await box.list()).length]}
    finally {q.close();box.close()}
  },
  async raw() {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('novaui.preview.outbox.v1')
      request.onerror=()=>reject(request.error)
      request.onsuccess=()=>{
        const db=request.result
        const tx=db.transaction(['queues','cards'])
        const queues=tx.objectStore('queues').count(),cards=tx.objectStore('cards').count()
        tx.oncomplete=()=>resolve([queues.result,cards.result])
        tx.onabort=()=>reject(tx.error)
        db.close()
      }
    })
  }
}
lab.q=await openQueueJournal(options)
lab.box=await openOutbox(options)
const bell=new BroadcastChannel('novaui.preview.queue.race')
bell.onmessage=()=>{lab.result=lab.race()}
lab.start=()=>{bell.postMessage('go');lab.result=lab.race()}
window.addEventListener('pagehide',()=>{bell.close();lab.q.close();lab.box.close()})
lab.ready=true
