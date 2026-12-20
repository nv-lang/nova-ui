// Only the fault-injection fixture imports this module. The ordinary preview
// has no persistent answers. The second store simulates an authoritative peer.
import {answerPolicy,answerProof} from './assets/canopus-preview.mjs'

const proof=answerProof(answerPolicy.attempts)

export async function connect(lab) {
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('answer-proof-test',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('local')
      request.result.createObjectStore('peer')
    }
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
  addEventListener('pagehide',()=>db.close(),{once:true})
  const transaction=(name,fn)=>new Promise((resolve,reject)=>{
    const tx=db.transaction(name,'readwrite')
    const store=tx.objectStore(name)
    const read=store.get('question')
    let result
    read.onsuccess=()=>{result=fn(read.result,store,tx)}
    tx.oncomplete=()=>resolve(result)
    tx.onabort=()=>reject(tx.error||Error('Aborted'))
  })
  const read=name=>transaction(name,record=>record)
  lab.atomic=async(row,current,invoke)=>{
    const {ticket}=row
    let claimed=false
    try {
      claimed=await transaction('local',(previous,store,tx)=>{
        if (!current()) return false
        if (previous && previous.ticket.address===ticket.address) return null
        store.put(row,'question')
        if (lab.abort) tx.abort()
        return true
      })
    } catch { return false }
    if (!claimed) return claimed
    if (lab.crashBefore) return null
    const accepted=await transaction('peer',(prior,store)=>{
      if (prior || !current() || !invoke()) return false
      store.put({ticket,signal:'accept'},'question')
      return true
    })
    if (!accepted || lab.loseAck) return null
    return reconcile()
  }
  async function reconcile() {
    const reply=await read('peer')
    if (!reply) return null
    return transaction('local',(saved,store)=>{
      if (!saved) return null
      const settled=proof.observe(saved,reply)
      if (!settled) return null
      store.put(settled,'question')
      return reply
    })
  }
  lab.journal={
    read,reconcile,
    async restart() {
      const row=await read('local')
      return row && lab.view.restoreAnswer(row)
    },
    async forget() {
      await transaction('local',(_,store)=>store.delete('question'))
    }
  }
}
