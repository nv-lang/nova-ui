// Browser probe only. Two windows on one origin contend for a single row.
// Keep the selection and the attempt separate even after a restart.
import {sourcePolicy} from './assets/canopus-preview.mjs'
import {sourceProof} from './assets/source-proof.mjs'

const proof=sourceProof(sourcePolicy.attempts)
export async function connect() {
  const db=await new Promise((resolve,reject)=>{
    const opening=indexedDB.open('source-proof-fixture',1)
    opening.onupgradeneeded=()=>opening.result.createObjectStore('attempts')
    opening.onerror=()=>reject(opening.error)
    opening.onsuccess=()=>resolve(opening.result)
  })
  addEventListener('pagehide',()=>db.close(),{once:true})
  const write=fn=>new Promise((resolve,reject)=>{
    const tx=db.transaction('attempts','readwrite')
    const store=tx.objectStore('attempts')
    const get=store.get('scope')
    let result=false
    get.onsuccess=()=>{
      const record=get.result??{revision:1,source:'B',count:0}
      const changed=fn(record)
      if (changed) {
        result=changed
        store.put(record,'scope')
      }
    }
    tx.oncomplete=()=>resolve(result)
    tx.onabort=()=>reject(tx.error||Error('Aborted'))
  })
  const api={
    submit(client,rev,reserveOnly=false) {
      return write(item=>{
        if (item.revision!==rev || item.row?.answer===null) return
        const address={generation:'g',trace:'t',incarnation:'inc',project:'p',registration:'r',
          from:'agent-id',to:'remote-'+item.source,source:item.source,catalog:'v1',permission:1,
          revision:rev,attempt:'attempt-'+client,client}
        item.row=proof.advance(proof.begin(address),'reserve')
        if (!reserveOnly) {
          item.row=proof.advance(item.row,'issue')
          item.count++
        }
        return address
      })
    },
    choose(source) {
      return write(item=>{item.source=source;return ++item.revision})
    },
    restart() {
      return write(item=>{item.row=proof.recover(item.row);return item.row.checkpoint.state})
    },
    observe(address,signal) {
      return write(item=>{
        const next=proof.observe(item.row,address,signal)
        if (!next) return
        item.row=next
        return next.checkpoint.state
      })
    },
    inspect() {
      return new Promise((resolve,reject)=>{
        const req=db.transaction('attempts').objectStore('attempts').get('scope')
        req.onsuccess=()=>{
          const {count,source,revision,row}=req.result
          resolve({count,source,revision,state:row.checkpoint.state})
        }
        req.onerror=()=>reject(req.error)
      })
    }
  }
  window.journal=api
}
