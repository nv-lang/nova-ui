import {taskController} from './controller.mjs'
import {policy} from './support.mjs'
import {taskService} from './service.mjs'

export const task=()=>({id:'task-A',number:'038',opening:1,state:'active',current:true,closeable:true})
export const initial=(overrides={})=>({
  account:'owner',trace:'s',project:'Alpha',instance:'s#1',daemon:'local',registration:'local-1',
  opening:1,grant:1,access:'Allowed',revision:1,archived:false,idle:true,accepts:true,queued:false,
  route:'planning',manual:'A',task:null,...overrides
})
export const deferred=()=>Promise.withResolvers()
export function memoryJournal() {
  const rows=new Map(),saved=[]
  const port={
    rows,saved,
    async read(key) { return structuredClone(rows.get(key)??null) },
    async commit(key,version,value,current) {
      const copy=structuredClone(value)
      if (port.before) await port.before()
      if ((rows.get(key)?.version??0)!==version || !current()) return false
      rows.set(key,{version:version+1,value:copy})
      saved.push((copy.checkpoint??copy.review.checkpoint).state)
      if (port.after) await port.after()
      return true
    }
  }
  return port
}

export function desk(overrides={}) {
  const log=[],journal=memoryJournal()
  let s=initial(overrides),id=0,turn=0
  const current=()=>s
  const service=taskService({current,write:next=>{s=next},newTurn:()=>'turn-'+(++turn)})
  const mount=(extra={})=>taskController(policy,{
    journal,current,newId:()=>'id-'+(++id),lookup:c=>service.lookup(c),
    send(c) {log.push(c);return true},...extra
  })
  return {mount,log,journal,service,current,change(values) {s={...s,...values}}}
}
export const yes=()=>true
