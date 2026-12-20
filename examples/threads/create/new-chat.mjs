// In-memory host for the isolated preview. All catalog data and operations
// come from this fixture. The authorized read-only host never opens it.
import {addDraft,patchDraft,reduce,nameFromText} from './native/state.js'
import {normalizeRoute} from './native/routes.js'
import {environmentDaemon,hasDaemonSource} from './native/projects.js'
import {daemonTurnProblem,daemonAgentAllowed} from './native/daemon-settings.js'
import {t} from './native/strings.js'
import {firstPolicy} from './assets/canopus-preview.mjs'

const native = {normalizeRoute,environmentDaemon,hasDaemonSource,daemonTurnProblem,daemonAgentAllowed,
  nameFromText,placeholder:t('sessions.new_name_placeholder')}

export function exampleCatalog() {
  return {
    agents:[{id:'codex',name:'Codex'},{id:'nova',name:'Nova'}],
    daemons:[
      {id:'local',name:'Локальный',status:'online',registration:'local-1',update_mode:'hub-binary'},
      {id:'lab',name:'Стенд',status:'online',registration:'remote-1',transport:'ssh'}
    ],
    families:{
      codex:[{id:'one',name:'Модель 1',efforts:[{id:'low',name:'Low'},{id:'high',name:'High'}]}],
      nova:[{id:'two',name:'Модель 2',efforts:[{id:'low',name:'Low'}]}]
    },
    pools:{Demo:{light:[{family:'codex',model:'one'}]}},
    profiles:[{name:'Обзор',description:'Проверка изменений'}],
    inventory:[{path:'/demo/previous',branch:'topic',available:true}],
    registry:'Known',checkout:'Ready',version:'v1'
  }
}

export function available(catalog,draft) {
  const {agent,source,agentProfile} = draft
  if (!catalog.agents.some(a=>a.id===agent && !a.disabled)) return false
  if (agentProfile && (!draft.agentProfiles?.some(p=>p.name===agentProfile) ||
      !catalog.profiles.some(p=>p.name===agentProfile && !p.disabled))) return false
  if (!source) return true
  if (source.pool)
    return Object.hasOwn(catalog.pools,source.pool) && Object.hasOwn(catalog.pools[source.pool],source.level) &&
      catalog.pools[source.pool][source.level].some(c=>!c.pool && c.active!==false &&
        available(catalog,{agent:c.family,source:c}))
  const entry = Object.hasOwn(catalog.families,source.family) && catalog.families[source.family].find(m=>m.id===source.model && !m.disabled)
  return source.family === agent && !!entry && (!source.effort || entry.efforts?.some(e=>e.id===source.effort))
}

export function openNewChat({generation,source,ui,now,draw,select,submit,catalog}) {
  let nextDraft=0, nextClient=0
  const versions=new Map(), records=new Map()
  const session = trace=>source().model.sessions[trace]
  const project = id=>source().projects.find(p=>p.id===id)
  const allowed = trace=>!catalog.denied?.has(trace)
  const view = {
    agents:catalog.agents,availableDaemons:()=>catalog.daemons,pools:()=>catalog.pools,
    modelMetadata:()=>({status:'ready',families:catalog.families,expiresAt:now()+60000}),
    projectsApi:{daemonGit:async()=>({ok:true,isRepo:true,branch:'main',sources:['refs/heads/stable'],
      worktreeInventory:catalog.inventory})}
  }

  function read(trace) {
    const draft = session(trace)
    if (!draft?.draft) return null
    return {draft,generation,incarnation:draft.incarnation ?? 'initial',allowed:allowed(trace),
      version:versions.get(trace) ?? 0,registry:catalog.registry,checkout:catalog.checkout,
      projects:source().projects,daemons:catalog.daemons,catalogKey:catalog.version,
      selectionAvailable:available(catalog,draft),
      reuseAvailable:catalog.inventory.some(item=>item.available && item.path===draft.environmentPath)}
  }
  function reserve(payload) {
    const id='first-'+(++nextClient)
    const record={id,clientTurn:'turn-'+id}
    if (catalog.store?.(payload,record) === false) return null
    records.set(payload.trace,{...record,payload})
    return record
  }
  function create(command) {
    const record=records.get(command.trace)
    if (!record || record.id!==command.input.creation_client) return false
    record.input=structuredClone(command.input)
    if (catalog.create) return catalog.create(command)
    return true
  }
  const owner=firstPolicy.open({native,read,reserve,create,
    waitFor:args=>catalog.waitFor?.(args) ?? false,
    handoff(payload) {
      if (records.get(payload.trace)?.id !== payload.record.id) return false
      return submit(payload)
    }})
  async function send(trace,payload) {
    const result=await owner.send(trace,payload)
    const record=records.get(trace)
    if (result===true && record?.input && session(trace)?.draft) {
      const proof=owner.status(trace)
      if (proof?.client!==record.id || proof.handoff!=='Accepted') return false
      // This fixture simulates registration only after the local queue accepted
      // the payload. Neither a boolean from transport nor a draft proves delivery.
      const event={kind:'session_created',trace,time:now(),step:0,id:'created-'+record.id,input:record.input}
      source().model=reduce(source().model,event)
      records.delete(trace)
      owner.discard(trace)
      draw()
    } else if (result===false && !owner.status(trace)) records.delete(trace)
    return result
  }
  function discard(trace) {
    owner.discard(trace)
    versions.delete(trace)
    records.delete(trace)
  }
  function patch(trace,change) {
    if (!session(trace)?.draft || !allowed(trace)) return false
    versions.set(trace,(versions.get(trace) ?? 0)+1)
    source().model=patchDraft(source().model,trace,change)
    draw()
    return true
  }
  function newChat(open,id='',parent=null,continuation=null) {
    if (!open) return
    const p=project(id)
    if (id && !p) return
    const base=parent || continuation
    const folder=p?.folders.find(f=>f.path===base?.folder) || p?.folders[0]
    const agent=continuation?.agent || p?.defaultAgent || catalog.agents.find(a=>!a.disabled)?.id || ''
    let trace
    do {trace='draft-'+(++nextDraft)} while (session(trace))
    // Keep a neighbouring draft while the previous attempt is waiting.
    source().model=addDraft(source().model,{
      id:trace,agent,projectId:p?.id,project:p?.name,folder:folder?.path,branch:folder?.branch,
      worktree:Boolean(p && parent),parent:parent?.id,daemonId:base?.daemonId,
      sourceThread:continuation?.id,originKind:continuation?'handoff':'',now:now()
    })
    if (parent) source().model=patchDraft(source().model,trace,{agentProfiles:catalog.profiles})
    if (continuation?.daemonId && p && continuation.workspaceBase && !continuation.workspaceState)
      source().model=patchDraft(source().model,trace,{worktree:false,environmentPath:continuation.workspaceCwd})
    ui.awaiting=null
    select(trace)
  }
  const handlers={
    onNewToggle:newChat,
    onNewChild(trace) {
      const p=session(trace)
      if (p && !p.draft && !p.archived && allowed(trace)) newChat(true,p.projectId,p)
    },
    onContinueThread(trace) {
      const p=session(trace)
      if (p && !p.draft && !p.archived && allowed(trace)) newChat(true,p.projectId,null,p)
    },
    onDraftProject(trace,id) {
      const p=project(id), folder=p?.folders[0]
      if (id && !p) return
      patch(trace,{projectId:p?.id || '',project:p?.name || '',folder:folder?.path || '',
        branch:folder?.branch || '',daemonId:'',agentProfile:'',agentProfiles:[],worktree:!!p && session(trace)?.worktree===true})
    },
    onDraftFolder(trace,path) {
      const folder=project(session(trace)?.projectId)?.folders.find(f=>f.path===path)
      if (folder) patch(trace,{folder:path,branch:folder.branch || ''})
    },
    onDraftDaemon(trace,daemonId,worktree) {
      patch(trace,{daemonId,worktree,environmentPath:'',
        sourceBranch:session(trace)?.daemonId===daemonId && worktree ? session(trace).sourceBranch : ''})
    },
    onDraftAgentProfile:(id,agentProfile)=>patch(id,{agentProfile}),
    onDraftEnvironmentBranch:(id,sourceBranch)=>patch(id,{sourceBranch}),
    onDraftEnvironmentPath:(id,daemonId,environmentPath)=>patch(id,{daemonId,worktree:false,sourceBranch:'',environmentPath}),
    onDraftSource:(id,source)=>patch(id,{source,...(source.family?{agent:source.family}:{})}),
    onSwitchAgent:(id,agent)=>patch(id,{agent,source:null}),
    onApproval:(id,family,value)=>patch(id,{approvals:{...session(id)?.approvals,[family]:value}})
  }
  return {view,handlers,send,discard,cancel:owner.cancel,status:owner.status,observe:owner.observe}
}
