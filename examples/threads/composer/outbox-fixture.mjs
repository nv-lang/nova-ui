// Test bootstrap. Only verify_outbox.py exports this controllable receiver.
import {mountPreview} from './preview-host.mjs'
import {initialModel,reduce} from './native/state.js'
import {openOutbox} from './assets/outbox.mjs'
import {cardMailbox} from './assets/card-mailbox.mjs'

const defaults={account:'sample',generation:'g',trace:'one',incarnation:'initial'}
const calls=[], replies=[], errors=[], reports=[]
let release, permission=true, fault=null, save
const original=IDBObjectStore.prototype.put
IDBObjectStore.prototype.put=function(value,...args) {
  const target=this.name==='cards' && fault && (!fault.state || value.point.state===fault.state)
  if (!target) return original.call(this,value,...args)
  const {kind}=fault
  fault=null
  if (kind==='quota') throw new DOMException('Simulated quota','QuotaExceededError')
  if (kind==='clone') return original.call(this,{...value,invalid:()=>{}})
  const request=original.call(this,value,...args)
  if (kind==='abort') request.addEventListener('success',()=>this.transaction.abort())
  return request
}

function port(kind) {
  return async ({address,subject,file,text,images})=>{
    calls.push({kind,address,subject,name:file?.name,text,images})
    const reply=replies.shift()
    if (reply==='hold') return new Promise(resolve=>{release=answer=>resolve({address,...answer})})
    if (reply==='offline') throw Error('Simulated loss')
    return reply ? {address,...reply} : null
  }
}
const options={...defaults,authorize:()=>permission,
  transport:{upload:port('upload'),send:port('send'),check:port('check')}}
const box=await openOutbox(options)
const message=(label='alpha',values=['one','two'])=>({text:label,
  images:values.map((bytes,i)=>({id:'p'+i,name:'same.png',blob:new Blob([bytes],{type:'image/png'})}))})

async function inspect(other={}) {
  const owner=await openOutbox({...options,...other})
  try {
    const rows=await owner.list()
    return await Promise.all(rows.map(async row=>({
      ...row, images:await Promise.all(row.images.map(async image=>({
        id:image.id, name:image.name, n:image.n ?? null, bytes:await image.blob?.text()
      })))
    })))
  } finally {owner.close()}
}
function raw(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('novaui.preview.outbox.v1')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const query=db.transaction('cards').objectStore('cards').getAll()
      query.onsuccess=()=>resolve(query.result.map(row=>({keys:Object.keys(row).sort(),state:row.point.state})))
      query.onerror=()=>reject(query.error)
      db.close()
    }
  })
}

const lab=window.lab={calls,replies,errors,reports,box,message,inspect,raw,
  permit:value=>{permission=value}, fault:(kind,state)=>{fault={kind,state}},
  release:answer=>release(answer),
  async caught(op) {
    try {await op();return null}
    catch(error){return error.name}
  },
  start:id=>{lab.pending=box.pump(id)},
  pauseHandoff() {
    const digest=crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest=async (...args)=>{
      crypto.subtle.digest=digest
      await new Promise(resolve=>{save=resolve})
      return digest(...args)
    }
  },
  resumeHandoff:()=>save()
}
if (location.search==='?editor') {
  const mailbox=await cardMailbox({...options,
    onError:error=>errors.push(error.name), onHandoff:event=>reports.push(event)})
  const model=reduce(initialModel(),{id:'demo',step:0,trace:defaults.trace,time:1,kind:'session_created',
    input:{agent:'codex',name:'Delivery',project_id:'test'}})
  const snapshot={complete:true,generation:defaults.generation,revision:1,model,projects:[
    {id:'test',name:'Test',folders:[]}],selected:defaults.trace,grants:new Map()}
  const app=mountPreview(snapshot,{fixture:true,localMailbox:mailbox})
  lab.withdraw=()=>app.update({...snapshot,revision:2,model:initialModel(),selected:''})
  lab.rows=()=>mailbox.items(defaults.trace).map(row=>[row.state,row.images.length,row.text])
}
lab.ready=true
