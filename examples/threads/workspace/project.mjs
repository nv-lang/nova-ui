// One intent, one durable CAS key. Ports are application adapters, never live HTTP here.
// Opening belongs to the view. Only an explicit recovery can read a previous opening.
const scopeFields=['account','trace','instance','daemon','registration']
const versionFields=['revision','grant']
const text=v=>typeof v==='string' && !!v.trim() && !v.includes('\0')
const serial=v=>text(v) || (Number.isSafeInteger(v) && v>=0)
const matches=(a,b,keys)=>keys.every(k=>a[k]===b[k])
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v)
const inFlight=new Set(['CreatingLocal','CreatingRemote','Binding'])
const unresolved=new Set(['UnknownLocal','UnknownRemote','Checking'])
const ready=new Set(['LocalReady','Bound','Verified'])
const known=new Set(['Created','Binding','Unbound','Checking','Conflict',...ready])
// projects/store.nv generates six random bytes and renders each as two hex digits.
// A POST response must identify a newly issued project, never a URL placeholder.
const issued=v=>typeof v==='string' && /^[0-9a-f]{12}$/.test(v)

function target(s) {
  if (!s || !scopeFields.every(k=>text(s[k])) || !versionFields.every(k=>serial(s[k])) ||
      !text(s.opening)) throw TypeError('Incomplete project target')
  return Object.freeze(Object.fromEntries([...scopeFields,...versionFields].map(k=>[k,s[k]])))
}
function details(input) {
  const {name,path,canonical}=input
  if (![name,path,canonical].every(text) || input.repository)
    throw TypeError('Expected a name and a verified existing directory')
  return Object.freeze({name,path,canonical})
}
async function call(port,...args) {
  try { return await port(...args) }
  catch { return null }
}
function assignment(reply,daemon,path) {
  const body=reply?.body
  if (reply?.ok!==true || !object(body)) return 'Unclear'
  if (!Object.hasOwn(body,daemon)) return 'Missing'
  const entry=body[daemon]
  if (!text(entry?.path)) return 'Unclear'
  return entry.path===path?'Matching':'Other'
}
function verdict(action) { return Object.freeze({action}) }

export function projectSetup({permit,setup},{key,journal,current,post,put,project,checkouts,conditional=false}) {
  if (!text(key)) throw TypeError('Missing project intent key')
  const start=current(),address=target(start),opening=start.opening
  const slot=JSON.stringify(['ProjectSetup/1',address.account,address.trace,address.instance,key])
  const local=address.daemon==='local',startAccess=start.access
  let closed=false,busy=false

  function decide(operation,assignment='Unclear',request='Free') {
    const now=current()
    const owner=closed || !now?'Closed':now.opening!==opening ||
      !matches(address,now,scopeFields)?'Replaced':'Current'
    const access=now?.access==='Denied'?'Denied':
      now?.access==='Allowed' && startAccess==='Allowed'?'Allowed':'Unknown'
    const target=owner!=='Current'?'Unproved':matches(address,now,versionFields)?'Same':'Changed'
    return permit({operation,owner,access,target,request,assignment}).name
  }
  const live=()=>decide('Inspect')==='Read'
  const halt=()=>verdict(decide('Inspect'))
  // No callback can use a snapshot to issue a second mutation.
  async function exclusive(task) {
    if (!live()) return halt()
    if (busy) return verdict('Wait')
    busy=true
    try { return await task() }
    finally { busy=false }
  }
  function view(row,action,seen='Unclear') {
    if (!live()) return halt()
    const {state,data:{projectId}}=row.session.snapshot()
    return Object.freeze({action,state,projectId,daemon:address.daemon,version:row.version,
      form:row.form,assignment:seen,confirmed:state==='Bound' || state==='LocalReady'})
  }
  async function read() {
    const saved=await journal.read(slot)
    if (!saved || !live()) return null
    const {version,value}=saved
    if (value?.format!==1 || value.key!==key || !value.address ||
        !matches(address,value.address,[...scopeFields,...versionFields]) ||
        !Number.isSafeInteger(version) || version<1) throw TypeError('Wrong project intent')
    const session=setup.resume(value.checkpoint)
    const {state,data:{projectId}}=session.snapshot()
    if ((known.has(state)?!issued(projectId):projectId!=='') ||
        (local ? known.has(state) && state!=='LocalReady' || state.endsWith('Remote')
               : state==='LocalReady' || state.endsWith('Local')))
      throw TypeError('Invalid project binding')
    return {session,version,form:details(value.form)}
  }
  // Reservations check the current view inside the storage transaction and
  // again before dispatch. A receipt always belongs to its original record,
  // even if the view has been closed. It cannot select a project on its own.
  async function advance(row,signal,value) {
    const next=setup.resume(row.session.checkpoint())
    const step=value===undefined?next.transition(signal):next.transition(signal,value)
    if (step.status!=='applied') throw Error('Invalid project transition '+signal)
    const record={format:1,key,address,form:row.form,checkpoint:next.checkpoint()}
    const receipt=['lost','created','attached','rejected'].includes(signal)
    if (await journal.commit(slot,row.version,record,receipt?undefined:live)!==true) return false
    row.session=next
    row.version++
    return true
  }
  const conflict=()=>live()?verdict('Check'):halt()
  async function bind(row,repair,revision) {
    const operation=repair?'Repair':'Bind',claim=repair?'Conditional':'Missing'
    const action=decide(operation,claim)
    if (action!=='Put') return verdict(action)
    if (!await advance(row,repair?'repair':'bind')) return conflict()
    if (decide(operation,claim)!=='Put') return halt()
    const id=row.session.snapshot().data.projectId
    const reply=await call(put,id,address.daemon,row.form.canonical,revision)
    const signal=reply?.ok===true && reply.body?.path===row.form.canonical?'attached':
      reply?.ok===false && reply.refused===true?'rejected':'lost'
    if (!await advance(row,signal)) return conflict()
    return view(row,signal==='attached'?'Bound':signal==='rejected'?'Unbound':'Check')
  }
  async function inspect(row,mode) {
    const {state,data:{projectId}}=row.session.snapshot()
    const pending=inFlight.has(state)
    const request=pending || unresolved.has(state)?'Unknown':'Free'
    const action=decide('Inspect','Unclear',request)
    if (action!=='Read') return verdict(action)
    if (!projectId) return view(row,request==='Unknown'?'Check':state)
    const info=await call(project,projectId)
    if (!live()) return halt()
    if (info?.ok!==true || info.project?.id!==projectId) return view(row,'Check')
    if (local) {
      const folders=info.project.folders
      const same=Array.isArray(folders) && folders.some(f=>f?.path===row.form.canonical)
      return view(row,decide('Select',same?'Matching':'Unclear'),same?'Matching':'Unclear')
    }
    const reply=await call(checkouts,projectId)
    if (!live()) return halt()
    if ((await journal.read(slot))?.version!==row.version || !live()) return conflict()
    const seen=assignment(reply,address.daemon,row.form.canonical)
    if (state==='Created' && seen==='Missing' && (mode==='first' || mode==='repair' && conditional)) {
      if (conditional && !serial(reply.revision)) return view(row,'Check',seen)
      return bind(row,false,conditional?reply.revision:undefined)
    }
    if (state==='Unbound' && mode==='repair' && seen==='Missing' && conditional &&
        serial(reply.revision)) return bind(row,true,reply.revision)
    if (seen==='Matching' || seen==='Other') {
      if (state==='Binding' && !await advance(row,'lost')) return conflict()
      if (['Binding','Checking','Unbound'].includes(state) || state==='Conflict' && seen==='Matching') {
        if (!await advance(row,seen==='Matching'?'observed':'different')) return conflict()
      }
      const currentState=row.session.snapshot().state
      if (seen==='Other') return view(row,'Conflict',seen)
      if (ready.has(currentState)) return view(row,decide('Select',seen),seen)
    }
    // Missing may precede a late PUT. Only a proved refusal permits repair.
    return view(row,'Check',seen)
  }
  async function create(input) {
    const action=decide('Create','Initial')
    if (action!=='Post') return verdict(action)
    const row={session:setup.create(),version:0,form:details(input)}
    if (!await advance(row,local?'local':'remote')) return conflict()
    if (decide('Create','Initial')!=='Post') return halt()
    const answer=await call(post,row.form,local)
    const signal=answer?.ok===true && issued(answer.id)?'created':
      answer?.ok===false && answer.refused===true?'rejected':'lost'
    if (!await advance(row,signal,signal==='created'?answer.id:undefined)) return conflict()
    if (signal!=='created') return view(row,signal==='lost'?'Check':'Rejected')
    if (!live()) return halt()
    return local?view(row,'LocalReady'):inspect(row,'first')
  }
  const saved=()=>exclusive(async()=>{
    const row=await read()
    return row?view(row,'Check'):live()?verdict('Missing'):halt()
  })
  const recover=mode=>exclusive(async()=>{
    const row=await read()
    return row?inspect(row,mode):live()?verdict('Missing'):halt()
  })
  return Object.freeze({saved,create:form=>exclusive(()=>create(form)),inspect:()=>recover('read'),
    repair:()=>recover('repair'),close(){closed=true}})
}
