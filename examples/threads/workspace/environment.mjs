// A ticket captures the address and the version of the choice when a dialog
// or branch selector opens. The caller supplies authoritative current facts.
const identity=['account','trace','instance','opening']
const versions=['grant','generation','revision','head','base']
const destination=['project','daemon','registration','tree','folder','draft','reuse','mode']
const text=s=>typeof s==='string' && !!s.trim()
const equal=(a,b,keys)=>keys.every(k=>a[k]===b[k])
const edition=v=>text(v) || Number.isSafeInteger(v) && v>=0
const proved=s=>[...identity,'project','daemon','registration','tree','folder'].every(k=>text(s[k])) &&
  versions.every(k=>edition(s[k])) && typeof s.draft==='boolean' && typeof s.reuse==='string' &&
  s.mode==='interactive' && s.enabled===true
const route=s=>s.daemon==='local'?(s.draft?'Draft':'Session'):'Remote'
const openRef=ref=>typeof ref==='string' && /^refs\/(?:heads|remotes)\/[^\s\0]+$/.test(ref)

function selection(ticket,choice,git) {
  if (!choice || Object.keys(choice).length!==2 ||
      !Object.hasOwn(choice,'worktree') || typeof choice.worktree!=='boolean' ||
      !Object.hasOwn(choice,'sourceBranch') || typeof choice.sourceBranch!=='string' ||
      (ticket.channel==='Remote' && (!ticket.draft || !choice.worktree || !ticket.worktree)) ||
      ticket.reuse || git?.ok!==true || git.isRepo!==true || !Array.isArray(git.sources)) return 'Missing'
  if (choice.sourceBranch==='') return 'Valid'
  if (!openRef(choice.sourceBranch)) return 'Missing'
  return git.sources.includes(choice.sourceBranch)?'Valid':'Stale'
}

// Signals need a separate, durable attempt at the host. A route snapshot
// shows the current pair but cannot identify or release a previous attempt.
export function environmentRoute(decide,{current,status,reserve,apply}) {
  let active=null
  function open() {
    active=null
    const now=current()
    if (!now || !proved(now) || now.access!=='Allowed') return null
    const keys=[...identity,...destination,...versions,'worktree']
    const snapshot=Object.fromEntries(keys.map(key=>[key,now[key]]))
    active=Object.freeze({...snapshot,channel:route(now)})
    return active
  }
  function check(ticket,choice,git,claimed=false) {
    const now=current()
    const owner=!now?'Closed':!ticket || ticket!==active ||
      !equal(ticket,now,identity)?'Replaced':'Current'
    const access=now?.access==='Allowed'?'Allowed':now?.access==='Denied'?'Denied':'Unknown'
    const target=owner!=='Current' || !proved(now)?'Unproved':
      equal(ticket,now,[...destination,...versions,'worktree'])?'Same':'Changed'
    const valid=target==='Same' && access==='Allowed'
    const busy=valid && !claimed?status(ticket):'Free'
    const request=busy==='Free' || busy==='Pending'?busy:'Unknown'
    return decide({owner,access,target,selection:valid?selection(ticket,choice,git):'Missing',
      channel:ticket?.channel??'Draft',request}).name
  }
  function commit(ticket,choice,git) {
    const picked=choice && Object.freeze({...choice})
    const action=check(ticket,picked,git)
    if (!['Preference','Signal','Branch'].includes(action)) return action
    const attempt=action==='Signal'?reserve(ticket,picked):null
    if (action==='Signal' && !attempt) return 'Check'
    const confirmed=check(ticket,picked,git,action==='Signal')
    if (confirmed!==action) return confirmed
    active=null
    apply(action,ticket,picked,attempt)
    return action
  }
  return Object.freeze({open,commit,close(){active=null}})
}
