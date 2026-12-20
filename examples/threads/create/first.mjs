import {policies} from './interface.mjs'
import {admission,selection,creationInput} from './selection.mjs'

const operations = ['registration','environment','message']
const steps = {Load:'load',Wait:'wait',Connect:'connect'}
const validId = value => typeof value === 'string' && value.length > 0
const sessionStep = (run,name,value) => {
  const step = run.transition(name,value)
  if (step.status !== 'applied') throw Error('Unexpected first turn transition: '+name)
  return step.snapshot
}

function openEffect(factory, entry, role) {
  const {trace,client,initial:{incarnation,generation}} = entry
  const operation = JSON.stringify([generation,trace,incarnation,client,role])
  const address = Object.freeze({generation,trace,incarnation,client,role,operation})
  const run = factory.create()
  sessionStep(run,'begin',operation)
  entry.effects.set(role,{address,run})
  return address
}

export function compileFirst(api,{admission:rules,workspace,request,effect}) {
  const {table,session}=policies(api)
  const admit = table(rules,'FirstAdmission','Admission',{
    Eligibility:'Current Stale Denied', Registry:'Loading Known Unavailable',
    Checkout:'Working Ready', Daemon:'Available Incompatible Unavailable',
    Source:'Present Connect Missing', Selection:'Ready Blocked',
    Admission:'Stop Load Wait Incompatible Unavailable Connect Missing Blocked Reserve'
  })
  const place = table(workspace,'WorkspaceChoice','Workspace',{
    Scope:'None Local Remote', Folder:'Absent Git Plain', Reuse:'Requested Missing',
    Tree:'Default Off On', Route:'Planning Other', Workspace:'Local LocalTree Reuse ReuseTree Checkout RemoteTree'
  })
  const requests = session(request,'FirstRequest','Inspect',{
    load:'',wait:'',connect:'',refresh:'',reserve:'',stored:'value',refuse:'',cancel:''
  },'Inspect Loading Waiting Connecting Reserving','Prepared Refused Cancelled')
  const effects = session(effect,'FirstEffect','Ready',{
    begin:'value',accept:'',reject:'',doubt:'',absent:''
  },'Ready Pending Checking','Accepted Rejected Absent')

  // A port owns all I/O. A request cursor exists for each draft. Bind every
  // external receipt to a single effect before advancing its session.
  function open({native,read,waitFor,reserve,create,handoff}) {
    const active = new Map()
    const used = new Set()
    const inspect = trace => selection(native,trace,read(trace))

    function observe(address,signal) {
      if (!address || !operations.includes(address.role) ||
          !['accept','reject','doubt','absent'].includes(signal)) return false
      const entry = active.get(address.trace)
      const saved = entry?.effects.get(address.role)
      if (!saved || Object.keys(saved.address).some(key=>address[key] !== saved.address[key])) return false
      if (!fresh(entry)) return false
      return saved.run.transition(signal).status === 'applied'
    }
    function status(trace) {
      const entry = active.get(trace)
      if (!entry) return null
      const evidence = {}
      for (const [name,{run,address}] of entry.effects)
        evidence[name] = {address,state:run.snapshot().state}
      return {phase:entry.run.snapshot().state,client:entry.client,choice:entry.choice,
        handoff:entry.handoff,evidence}
    }
    function cancel(trace) {
      const entry = active.get(trace)
      if (!entry || entry.run.transition('cancel').status !== 'applied') return false
      active.delete(trace)
      entry.abort.abort()
      return true
    }
    function discard(trace) {
      // Destroy the lookup even for a submitted operation. The host retains
      // any authoritative receipt separately from this disposable projection.
      if (!cancel(trace)) active.delete(trace)
    }
    function resolve(entry) {
      if (active.get(entry.trace) !== entry) return null
      const current = inspect(entry.trace)
      const result = admit(admission(current,entry.initial))
      if (result.$variant !== 'Admission') throw TypeError('Invalid admission result')
      entry.choice = result.name
      if (current?.binding && entry.initial.binding === undefined)
        entry.initial.binding = current.binding
      return current
    }
    function fresh(entry) {
      return !!resolve(entry) && entry.choice === 'Reserve'
    }
    function refuse(entry) {
      entry.run.transition('refuse')
      if (active.get(entry.trace) === entry) active.delete(entry.trace)
      return false
    }
    async function prepare(entry, payload) {
      const {trace,run,abort} = entry
      const waited = new Set()
      for (;;) {
        const current = resolve(entry)
        if (!current) return refuse(entry)
        if (entry.choice === 'Reserve') break
        if (!Object.hasOwn(steps,entry.choice) || waited.has(entry.choice)) return refuse(entry)
        waited.add(entry.choice)
        const phase = sessionStep(run,steps[entry.choice]).state
        const cancelled = new Promise(done =>
          abort.signal.addEventListener('abort',()=>done(false),{once:true}))
        const changed = await Promise.race([
          waitFor({trace,phase,daemonId:current.daemonId,signal:abort.signal}),cancelled
        ])
        if (changed !== true || active.get(trace) !== entry) return refuse(entry)
        sessionStep(run,'refresh')
      }
      sessionStep(run,'reserve')
      const record = await reserve(structuredClone(payload))
      if (!validId(record?.id) || !validId(record.clientTurn) || used.has(record.id)) return refuse(entry)
      used.add(record.id)
      if (!fresh(entry)) return refuse(entry)
      entry.client = sessionStep(run,'stored',record.id).answer
      if (entry.client !== record.id) throw TypeError('Unexpected reservation identity')
      return {id:record.id,clientTurn:record.clientTurn}
    }
    function evidence(entry,role) {
      return entry.effects.get(role).run.snapshot().state
    }
    async function send(trace, command) {
      if (active.has(trace)) return false
      const initial = inspect(trace)
      if (!initial) return false
      const run = requests.create()
      const entry = {trace,initial,run,effects:new Map(),abort:new AbortController(),client:null}
      active.set(trace,entry)
      let record, input, payload
      try {
        const {generation,incarnation} = initial
        payload = structuredClone({...command,generation,incarnation,trace})
        record = await prepare(entry,payload)
        if (!record) return false
        const current = resolve(entry)
        if (!current || entry.choice !== 'Reserve') return refuse(entry)
        input = creationInput(native,place,current,payload.text,record.id)
      } catch { return refuse(entry) }

      const registration = openEffect(effects,entry,'registration')
      const environment = openEffect(effects,entry,'environment')
      let sent
      try { sent = await create({trace,input,registration,environment}) }
      catch { sent = null }
      // The transport result is not a server outcome. A synchronous event can
      // already have proven registration before the transport returns.
      if (active.get(trace) !== entry) return false
      if (sent !== true && evidence(entry,'registration') !== 'Accepted') {
        if (sent === false && evidence(entry,'registration') === 'Pending') {
          observe(registration,'reject')
          observe(environment,'reject')
          return refuse(entry)
        }
        if (sent !== false) {
          observe(registration,'doubt')
          observe(environment,'doubt')
        }
        return null
      }
      if (!fresh(entry)) return false
      if (['registration','environment'].some(name=>['Rejected','Absent'].includes(evidence(entry,name))))
        return false
      const message = openEffect(effects,entry,'message')
      let receipt
      try { receipt = await handoff({...payload,record,message}) } catch { receipt = null }
      // Only a positive acknowledgement from the owner of the text and bytes
      // clears the captured editor ticket. Registration alone cannot do it.
      entry.handoff = receipt === true ? 'Accepted' : receipt === false ? 'Rejected' : 'Unknown'
      if (receipt !== true) observe(message,receipt === false ? 'reject' : 'doubt')
      if (!fresh(entry)) return false
      return receipt === true || receipt === false ? receipt : null
    }
    return Object.freeze({send,status,observe,cancel,discard})
  }
  return Object.freeze({open})
}
