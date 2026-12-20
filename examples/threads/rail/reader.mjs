import {railSlots} from './slots.mjs'
import {railPayload,observation} from './reports.mjs'
import {turnInspector,signature as canonical} from './turns.mjs'

const topics=new Set(['thread','task','details'])
const fields=['account','instance','opening','trace','project','daemon','registration','mode','grant']
const identity=value=>typeof value==='string'?!!value.trim():Number.isSafeInteger(value)&&value>=0
const inspect=value=>{
  if (!value) return null
  const address=Object.fromEntries(fields.map(k=>[k,identity(value[k])?value[k]:null]))
  const valid=fields.every(k=>address[k]!==null) && typeof address.trace==='string'
  const access=value.access==='Denied'?'Denied':valid && value.access==='Allowed'?'Allowed':'Unknown'
  return Object.freeze({...address,access,task:typeof value.task==='string'?value.task:'',
    ...(value.taskState===undefined?{}:{taskState:typeof value.taskState==='string'?value.taskState:''}),
    ...(typeof value.taskInstance==='string'?{taskInstance:value.taskInstance}:{})})
}
const same=(a,b)=>a===b || (a && b && a.access===b.access && a.task===b.task && a.taskState===b.taskState && a.taskInstance===b.taskInstance && fields.every(k=>a[k]===b[k]))

// One reader per panel. Its connection handle must be captured on the socket,
// not looked up again from the current page while processing a batch.
export function railReader(rules,{current,send,arm,covers,change=()=>{},origin,fetchTrace,currentFile,coversTrace}) {
  const rows=new Map()
  let owner=null, binding=null
  const turns=turnInspector(rules.turn,{owner:sync,currentFile,fetchTrace,coversTrace,change})
  const slots=railSlots(rules.read,{current:sync,send,arm,receive,unknown,observe,reset})

  function sync() {
    const live=inspect(current())
    if (!same(live,owner)) {
      const previous=owner
      owner=live
      binding=live?.access==='Allowed'?Object.freeze({}):null
      turns.clear()
      slots.replace(live?.access==='Denied')
      const decision=rules.reply({owner:!live?'Closed':'Current',access:live?.access??'Unknown',
        target:live && fields.every(k=>live[k]!==null)?'Changed':'Unproved',
        evidence:'Ambiguous',order:'Unknown',content:'Different'}).name
      rows.clear()
      if (previous) change('reset',decision)
    }
    return owner
  }

  function reset() {
    binding=owner?.access==='Allowed'?Object.freeze({}):null
    rows.clear()
    turns.disconnect()
    change('reset','Disconnect')
  }

  function unknown(topic) {
    const previous=rows.get(topic)
    rows.set(topic,{...previous,state:'Unknown'})
    change(topic,'Unknown')
  }

  function observe(event,connected) {
    const address=sync()
    if (!binding || !connected() || address.trace!==event.trace ||
        !['turn_request','machine_state','thread_budget'].includes(event.kind)) return
    let proof
    try { proof=origin?.(event) } catch { return }
    const alive=()=>connected() && sync()===address && connected() && proof?.binding===binding
    if (!alive()) return
    if (event.kind==='turn_request') {
      let copy
      try { copy=structuredClone(event) } catch { return }
      if (alive()) turns.accept(copy,proof.file,alive)
    } else if (event.kind==='machine_state') receive('machine',address,event,alive)
    else receive('budget',address,event,alive,proof.revision)
  }

  function receive(topic,address,event,alive,revision) {
    if (!alive()) return
    // thread_budget has no serial. Only a separately attested revision can order it.
    const serial=topic==='budget'?revision:event.step
    const previous=rows.get(topic)
    let value
    try { value=railPayload(topic,address,event.input,covers) }
    catch { value=null }
    // The source proof may have invalidated the address while decoding.
    if (!alive()) return
    const {order,content,signature}=observation(previous?.serial?previous:null,serial,value,canonical)
    const action=rules.reply({owner:'Current',access:address.access,target:'Same',
      evidence:value===null?'Invalid':'Exact',order,content}).name
    if (action==='Drop') return
    if (action==='Check') {
      // Keep only the boundary. An equal serial cannot undo a conflict.
      rows.set(topic,{state:'Check',serial:previous?.serial})
    } else if (action==='Publish') {
      rows.set(topic,{state:'Ready',serial,published:serial,signature,value})
    } else if (action==='Keep' || action==='Advance') {
      rows.set(topic,{...previous,serial,state:'Ready'})
      if (previous.state==='Ready') return
    } else throw new Error('Unexpected rail reply decision')
    change(topic,action)
  }

  function state(topic) {
    if (!topics.has(topic) && topic!=='machine' && topic!=='budget') throw new TypeError('Unknown rail read')
    const here=sync()
    if (!here || here.access!=='Allowed') return {state:here?.access??'Closed'}
    const row=rows.get(topic)
    const pending=slots.status(topic,here)
    return {state:row?.state??pending??'Idle',pending,serial:row?.serial??null,published:row?.published??null,
      value:row?.state==='Ready'?structuredClone(row.value):null}
  }

  function request(topic) {
    if (!topics.has(topic)) throw new TypeError('Unknown rail read')
    return slots.request(topic)
  }

  // These hints do not open a reply slot. A broadcast can be spontaneous
  // or caused by another page. No result is an acknowledgement.
  function hint(topic,turn=0) {
    const here=sync()
    if (here?.access!=='Allowed' || !slots.ready()) return false
    let kind,input={}
    if (topic==='machine') kind='machine_state_get'
    else if (topic==='budget') kind='thread_budget_get'
    else if (topic==='turn' && Number.isSafeInteger(turn) && turn>=0) {
      kind='request_get'
      input={turn}
    } else return false
    try { return send({kind,trace:here.trace,input})===true }
    catch { return false }
  }

  function capture() { sync();return slots.ready()?binding:null }
  return Object.freeze({request,hint,connect:slots.connect,sync,state,capture,turns:turns.view})
}
