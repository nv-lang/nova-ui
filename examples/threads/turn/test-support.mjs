import {turnController} from './controller.mjs'
import {all,observeQueue} from './support.mjs'
import {capture,editorState,threadKey} from './command.mjs'
import assert from 'node:assert/strict'

export function deferred() {
  let done
  const promise=new Promise(resolve=>{done=resolve})
  return {promise,done}
}
export function database() {
  const rows=new Map(),history=[]
  let serial=0
  return {rows,history,newId:()=>'u'+(++serial),connect(hooks) {
    return {
      async read(key) {
        const row=structuredClone(rows.get(key)??null)
        await hooks.read?.(row)
        return row
      },
      async commit(key,version,value,valid) {
        const copy=structuredClone(value)
        await hooks.before?.(copy,version)
        if ((rows.get(key)?.version??0)!==version || valid()!==true) return false
        rows.set(key,{version:version+1,value:copy})
        history.push(structuredClone(copy))
        await hooks.after?.(structuredClone(copy),version)
        return true
      }
    }
  }}
}
export async function tab(db=database(),patch={}) {
  const s={account:'user',trace:'s',instance:'i',project:'p',daemon:'d',registration:'v1',
    page:db.newId(),opening:1,grant:1,epoch:1,turn:'t1',dispatch:'d1',step:12,
    access:'Allowed',running:true,ready:true,archived:false,restoring:false,workspace:false,
    interrupt:false,question:false,steering:true,
    editor:{text:'  Это поправка  ',revision:1,composing:false,files:0,busy:false,command:false},...patch}
  const hooks={},sent=[],sentTo=[],clears=[],handed=[]
  function current() {
    const session={id:s.trace,state:s.running?'answering':s.ownerCancelled?'cancelled':'idle',
      cancelSource:s.ownerCancelled?'owner':null,messages:[],pendingQuestion:s.question}
    const queue=observeQueue({session,trace:s.trace,ui:{},paused:false,delivery:!!s.delivery,address:'Current'})
    return {...s,queue}
  }
  const edit=text=>{ s.editor.text=text;s.editor.revision++ }
  const c=turnController(all,{current,newId:db.newId,journal:db.connect(hooks),
    issued(event,owner){sent.push(event);sentTo.push(owner);hooks.sent?.(event)},
    handed(item){handed.push(item)},
    clear(command) {
      assert.equal(editorState(command,s),'Same')
      clears.push(s.editor.text)
      edit('')
      return true
    }})
  const book=()=>db.rows.get(threadKey(s))?.value
  const owner=()=>capture(s)
  const command=intent=>c.submit(owner(),intent)
  const receipt=(outcome='injected',request=sent.at(-1)?.id,extra={},frame=owner())=>
    c.receive(frame,{kind:'steer_receipt',trace:s.trace,input:{request,outcome,...extra}})
  const push=(kind,extra={},frame=owner())=>
    c.receive(frame,{kind,trace:s.trace,input:{turn:frame.turn,...extra}})
  const enqueue=()=>c.enqueue(owner(),{text:s.editor.text.trim(),images:[]})
  const block=(when,where='after')=>{
    const entered=deferred(),release=deferred()
    hooks[where]=async(...args)=>{
      if (!when(...args)) return
      delete hooks[where]
      entered.done()
      await release.promise
    }
    return {reached:entered.promise,resume:release.done}
  }
  await c.restore()
  return {s,owner,c,db,book,hooks,sent,sentTo,handed,clears,block,edit,enqueue,receipt,push,
    steer:()=>command('Steer'),stop:()=>command('Cancel'),state:c.snapshot}
}
export const is=state=>book=>book.records.at(-1)?.point.state===state
