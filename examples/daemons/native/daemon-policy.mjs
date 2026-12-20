// Compile once per module. No host state lives in either decision tree.
import {loadDecision} from './alula/index.mjs'
import controls from './daemon-controls.mjs'
import permit from './daemon-permit.mjs'

if (controls.machine!=='DaemonControls' || controls.revision!==1 ||
    controls.ends.result!=='Visibility' || permit.machine!=='CommandPermit' ||
    permit.revision!==1 || permit.ends.result!=='Permission')
  throw TypeError('Unexpected daemon policy')
const show=loadDecision(controls)
const admit=loadDecision(permit)
const actions=['Reissue','Update','Policy','Revoke']
const statuses=new Map(Object.entries({
  online:'Online', pending:'Pending', expired:'Expired', revoked:'Revoked',
  refused:'Refused', offline:'Other', checking:'Other'
}))
const busy=['queued','downloading','restarting','checking']
const phases=[...busy,'failed','succeeded','rolled_back','refused']
const text=value=>typeof value==='string' && value.length>0
const version=value=>Number.isSafeInteger(value) && value>=0
const lists=['advertised_capabilities','capability_ceiling','approved_capabilities']

export function visibility(row) {
  const status=statuses.get(row.status)
  // The pinned renderer can print a fallback label for a new status. It
  // cannot provide complete decision facts for it.
  if (!status) return Object.freeze(Object.fromEntries(actions.map(action=>[action,'Hide'])))
  const facts=Object.freeze({
    status,
    phase:row.phase==='active'?'Active':row.phase==='pending'?'Pending':'Other',
    updater:row.update_mode==='hub-binary'?'HubBinary':row.update_mode==='hub'?'Hub':'Other',
    target:row.target_build && row.target_build!==row.build?'Different':'AbsentOrSame',
    progress:busy.includes(row.update?.phase)?'Busy':'Free',
    contract:row.transport==='direct' && lists.every(k=>Array.isArray(row[k]))?'Supported':'Missing'
  })
  return Object.freeze(Object.fromEntries(actions.map(action=>{
    const choice=show({...facts,action})
    if (choice.$variant!=='Visibility' || !['Show','Hide'].includes(choice.name))
      throw TypeError('Unexpected visibility result')
    return [action,choice.name]
  })))
}

// Authorization belongs to the trusted host. In the guarded exercise the
// projection explicitly supplies per-action grants and a registration epoch.
// Contact time, progress bytes, display text and catalog order are not tokens.
function stamp(snapshot,row) {
  const agents=(Array.isArray(row.agents)?row.agents:[]).map(a=>[a?.id,a?.available]).sort(([a],[b])=>a<b?-1:a>b?1:0)
  return JSON.stringify([snapshot.generation,row.id,row.registration,row.actionRevision,
    row.status,row.phase,row.transport,row.update_mode,row.build,row.target_build,row.update?.phase,
    row.hub,row.host,row.port,row.platform,row.cwd,agents,...lists.map(k=>row[k])])
}

function known(row,action) {
  const agents=row.agents
  if (!text(row.id) || !text(row.registration) || !version(row.actionRevision) ||
      !statuses.has(row.status) || !['hub','manual','hub-binary'].includes(row.update_mode) ||
      !['active','pending','revoked','expired'].includes(row.phase) ||
      (row.update!=null && !phases.includes(row.update.phase)) ||
      !Array.isArray(agents) || !agents.every(a=>a && text(a.id) && typeof a.available==='boolean') ||
      new Set(agents.map(a=>a.id)).size!==agents.length) return false
  if (action==='Policy') return lists.every(k=>Array.isArray(row[k]) && row[k].every(text))
  if (action==='Update') return text(row.target_build) && text(row.build)
  if (action==='Reissue') return text(row.hub) ?
    ['windows','linux'].includes(row.platform) : text(row.host) && Number.isSafeInteger(row.port) && row.port>0
  return true
}

export function snapshotOf(data) {
  const copy=structuredClone(data)
  const seen=new Set()
  if (!copy || !Array.isArray(copy.daemon_details) ||
      !copy.daemon_details.every(row=>row && text(row.id) && !seen.has(row.id) && seen.add(row.id)))
    throw TypeError('Expected distinct daemon identities')
  return copy
}

function validScope(source) {
  return source?.complete===true && text(source.generation) && version(source.revision)
}
const keyOf=(generation,id,registration,action)=>JSON.stringify([generation,id,registration,action])
const method={Reissue:'issue',Issue:'issue',Update:'update',Revoke:'revoke',Policy:'capabilities'}

export function rowToken(snapshot,row) {
  return Object.freeze({id:row.id,generation:snapshot.generation,registration:row.registration,
    revision:snapshot.revision,stamp:stamp(snapshot,row),visible:visibility(row)})
}

export function issueToken(snapshot,id) {
  // A manual issue for an existing ID must never bypass Reissue validation.
  return {generation:snapshot.generation,revision:snapshot.revision,registration:null,id,
    stamp:JSON.stringify([snapshot.generation,id,snapshot.issueRevision]),visible:{Issue:'Show'}}
}

const stampMatch=(a,b)=>a && b && a.requestId===b.requestId && a.fingerprint===b.fingerprint
const unavailable={name:'Unavailable'}

// One authority per fixture, independent of dialog openings. Its ledger is
// local to this exercise. A production authority must retain attempts itself.
export function daemonAuthority({read,lookup}) {
  const attempts=new Map()
  const key=(token,action)=>keyOf(token.generation,token.id,token.registration,action)

  function judge(token,action,snapshot,own=null) {
    if (!token || !validScope(snapshot) || !Object.hasOwn(method,action) ||
        !Object.hasOwn(token.visible,action)) return unavailable
    const fresh=snapshot.daemon_details.find(d=>d.id===token.id)
    const add=action==='Issue'
    const next=add ? issueToken(snapshot,token.id) : fresh && rowToken(snapshot,fresh)
    const granted=add ? snapshot.allowIssue :
      fresh?.status==='revoked' ? false : fresh?.grants?.[action]
    const same=snapshot.generation===token.generation && token.revision<=snapshot.revision &&
      !!next && next.stamp===token.stamp && (!add || !fresh)
    const pending=attempts.get(key(token,action))
    const decision=admit({
      visibility:token.visible[action]==='Show' && next?.visible[action]==='Show'?'Show':'Hide',
      permit:granted===true?'Allowed':granted===false?'Denied':'Unknown',
      facts:(add ? version(snapshot.issueRevision) : fresh && known(fresh,action))?'Known':'Incomplete',
      subject:same?'Current':'Changed',
      request:pending && pending!==own ? pending.phase : 'Free'
    })
    if (decision.$variant!=='Permission') throw TypeError('Unexpected permission result')
    return decision
  }

  function allowed(token,action,own) {
    return judge(token,action,snapshotOf(read()),own).name==='Ready'
  }

  function matches(action, input, row) {
    if (action==='Issue') return !row
    if (!row || row.id!==input.id) return false
    if (action==='Update') return input.version===row.target_build
    if (action==='Reissue') return row.hub ?
      input.hub===row.hub && input.cwd===(row.cwd??'') && input.platform===row.platform :
      input.host===row.host && input.port===row.port && input.cwd===row.cwd
    if (action==='Policy') {
      const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
      return same(input.base?.capability_ceiling,row.capability_ceiling) &&
        same(input.base?.approved_capabilities,row.approved_capabilities)
    }
    return action==='Revoke'
  }

  async function invoke(token,action,input,dispatch,current) {
    const request=structuredClone(input)
    const k=key(token,action)
    const entry={phase:'Pending',token,action}
    let used=false
    const address=Object.freeze({requestId:crypto.randomUUID(),
      fingerprint:JSON.stringify([k,token.stamp,method[action],request])})
    entry.address=address
    function valid() {
      if (!current() || input.id!==token.id) return false
      const snapshot=snapshotOf(read())
      return judge(token,action,snapshot,entry).name==='Ready' &&
        matches(action,request,snapshot.daemon_details.find(d=>d.id===token.id))
    }
    if (!valid()) return null
    attempts.set(k,entry)
    // The synthetic host calls this again at the exact point of the effect,
    // even if dispatch awaited transport, a confirmation or a permission fetch.
    function commit(effect) {
      if (used || attempts.get(k)!==entry || entry.phase!=='Pending' || !valid())
        return {address,status:'rejected'}
      used=true
      return effect(method[action],structuredClone(request),address)
    }
    let reply
    try {reply=await dispatch(method[action],structuredClone(request),{address,commit})}
    catch { /* a thrown transport error is not evidence of rejection */ }
    if (attempts.get(k)!==entry) return null
    if (!stampMatch(address,reply?.address) || !['accepted','rejected'].includes(reply.status) ||
        (reply.status==='accepted' && !used)) {
      entry.phase='Unknown'
      return null
    }
    attempts.delete(k)
    if (reply.status!=='accepted' || !current()) return null
    // Applying an update, policy or revocation may itself change the target
    // version. Its accepted receipt carries no display data. Only expose an
    // issuance payload while its exact target and access are still current.
    if (method[action]!=='issue') return {ok:true}
    return allowed(token,action) ? reply.result : null
  }

  async function reconcile() {
    for (const [k,entry] of attempts) {
      if (entry.phase!=='Unknown' || entry.querying || !allowed(entry.token,entry.action,entry)) continue
      entry.querying=true
      try {
        const evidence=await lookup(entry.address)
        if (attempts.get(k)===entry && stampMatch(entry.address,evidence?.address) &&
            ['accepted','rejected','absent'].includes(evidence.status) &&
            allowed(entry.token,entry.action,entry)) attempts.delete(k)
      } catch { /* Inconclusive. Keep the original attempt. */ }
      finally {entry.querying=false}
    }
  }
  return Object.freeze({judge,allowed,invoke,reconcile})
}
