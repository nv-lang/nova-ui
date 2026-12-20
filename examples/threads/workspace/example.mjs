// Hosts the same synthetic projects in the comparison and the opt-in demo.
// No change escapes this page. The test harness can provide its own journal.
import {createCanopusUI} from './assets/canopus-preview.mjs'
import {openNewChat,exampleCatalog} from './new-chat.mjs'
import {memoryMailbox} from './preview-host.mjs'
import {workspaceController} from './workspace-controller.mjs'
import {exampleService,path} from './workspace-service.mjs'
import {initialModel,reduce,addDraft,patchDraft,nextStep} from './native/state.js'

export function memoryJournal() {
  const rows=new Map()
  return {async read(key){return structuredClone(rows.get(key)??null)},
    async commit(key,version,value,current=()=>true) {
      if ((rows.get(key)?.version??0)!==version || !current()) return false
      rows.set(key,{version:version+1,value:structuredClone(value)})
      return true
    }}
}

export async function workspaceExample({createView,createProjectsUi,native,guarded=true,journal=memoryJournal(),intent=''}={}) {
  const now=()=>1788854400000
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(id=>[id,document.getElementById(id)]))
  const calls=[],service=exampleService(calls)
  const agents=[{id:'codex',label:'Codex',available:true}]
  const daemons=['local','lab','other'].map(id=>({id,registration:'demo-'+id,name:id==='local'?'Этот компьютер':id==='lab'?'Стенд':'Резерв',
    agents,transport:'direct',status:'online'}))
  const project={id:'project',name:'Пример',folders:[{path,repo:true,branch:'main'}],
    daemonSources:{lab:path,other:path},incarnation:'project-1'}
  const ui={pane:'chat',selected:'A',theme:'system',projects:[project],pins:{},modelProbes:new Map(),
    handoffStatus:new Map(),historyPending:new Set(),historyPreview:new Set(),restoreQueued:new Set(),
    interruptPending:new Set(),availableDaemons:daemons,daemonsLoaded:true}
  let model=initialModel(),step=0
  const event=(trace,kind,input)=>{model=reduce(model,{id:'e'+(++step),trace,time:now()-1000+step,kind,input,step})}
  for (const trace of ['A','B']) {
    event(trace,'session_created',{name:trace==='A'?'Изменения проекта':'Другой поток',project:project.name,
      project_id:project.id,agent:'codex',folder:path,workspace_cwd:path,workspace_base:'base1',daemon_id:'local'})
    event(trace,'user_message',{turn:'request-'+trace,text:'Что изменилось в проекте?'})
    event(trace,'agent_chunk',{turn:'request-'+trace,text:'Откройте панель „Сведения“ и нажмите „Показать изменения“. Для выбора папки и ветки откройте новый чат.'})
    event(trace,'agent_done',{turn:'request-'+trace})
  }
  const session=()=>model.sessions[ui.selected]
  const scope={account:'demo',instance:'1',opening:'1',registration:'r1',generation:1,revision:0,grant:1,head:'tip',
    access:'Allowed',enabled:true}
  let generation=1,attempt=null,ids=0
  const adapter=createCanopusUI(document,{generation:'demo',threadId:'A',read:()=>({generation:'demo',
    revision:1,project:()=>true,facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  function draw() {
    view.render(model,ui,{state:'connected'})
    // This isolated page has no usage source. No usage request is pending.
    const empty=refs.rail.querySelector('.usage-summary .usage-muted')
    const message='В примере рабочей среды данные о расходе недоступны.'
    if (empty && empty.textContent!==message) empty.textContent=message
  }
  function select(id) {
    if (!model.sessions[id]) return
    scope.opening=String(++generation)
    ui.selected=id
    ui.pane='chat'
    adapter.select({generation:'demo',threadId:id})
    draw()
  }
  function draft(daemonId='local',change={}) {
    const id='draft'+String(generation)
    model=addDraft(model,{id,agent:'codex',daemonId,projectId:project.id,project:project.name,
      folder:path,branch:'main',worktree:true,now:now()})
    model=patchDraft(model,id,change)
    select(id)
  }
  function update(change) {
    const s=session()
    model={...model,sessions:{...model.sessions,[s.id]:{...s,...change}}}
    draw()
  }
  function current() {
    const s=session()
    const daemon=s?.daemonId||'local'
    const checkout=ui.projects.find(p=>p.id===s?.projectId)?.daemonSources?.[daemon]
    const folder=daemon==='local'?s?.folder:checkout
    return s && {...scope,trace:s.id,project:s.projectId||'no-project',daemon,
      tree:s.workspaceCwd||folder||'no-directory',sourceBranch:s.sourceBranch||'',
      base:s.workspaceBase||'base',draft:!!s.draft,folder,mode:s.route||'interactive',
      worktree:s.worktree!==false,reuse:s.environmentPath||''}
  }
  function apply(action,ticket,choice) {
    calls.push([action,ticket.trace,choice])
    if (action==='Signal') {
      calls.push(['session_workspace',ticket.trace,nextStep(model,ticket.trace),
        {worktree:choice.worktree,source_branch:choice.sourceBranch}])
      return
    }
    scope.revision++
    model=patchDraft(model,ticket.trace,action==='Branch'?{sourceBranch:choice.sourceBranch}:choice)
    draw()
  }
  const projectPorts=(daemon,lease)=>({
    key:intent||'draft-'+scope.revision,journal,current:()=>{
      const now=current()
      if (!now || !daemons.some(d=>d.id===daemon && d.status==='online')) return null
      return {...now,daemon,registration:JSON.stringify([daemon,now.registration,now.generation])}
    },...service.operations
  })
  const workspace=guarded?workspaceController({current,projectPorts,apply,
    status:ticket=>attempt?.ticket.trace===ticket.trace?'Unknown':'Free',
    reserve:(ticket,choice)=>{attempt={ticket,choice,number:++ids};return attempt}}):null
  const notice=message=>calls.push(['notice',message])
  const changed=()=>{calls.push(['projects']);ui.projects=[project,...service.projects.values()]}
  const mailbox=memoryMailbox(now)
  const catalog={...exampleCatalog(),daemons,agents,inventory:[{path:'/reuse',branch:'main',available:true}]}
  const source={get model(){return model},set model(value){model=value},get projects(){
    // The first-message policy receives explicit local availability too.
    return ui.projects.map(p=>p.folders?.length?{...p,daemonSources:{local:p.folders[0].path,...p.daemonSources}}:p)
  }}
  const starts=new Map()
  const canSubmit=trace=>starts.get(trace)?.()===true
  catalog.store=({trace})=>canSubmit(trace)
  catalog.create=({trace,input})=>{
    if (!canSubmit(trace)) return false
    calls.push(['register',trace,input])
    return true
  }
  const chat=openNewChat({generation:'demo',source:()=>source,ui,now,draw,select,catalog,
    submit(payload) {
      if (!canSubmit(payload.trace)) return false
      calls.push(['handoff',payload.trace,payload.record.id])
      return mailbox.submit(payload)
    }})
  function send(trace,text,images=[],urgent=false,asText=false) {
    if (!workspace || starts.has(trace)) return false
    const s=session(),daemon=s.daemonId||'local'
    const read=()=>daemon==='local'?service.api.fsGit(s.folder):
      service.api.daemonGit(s.projectId,daemon,s.environmentPath)
    return workspace.start(trace,read,async ready=>{
      if (starts.has(trace)) return false
      starts.set(trace,ready)
      try { return await chat.send(trace,{text,images,urgent,asText}) }
      finally { starts.delete(trace) }
    })
  }
  const handlers={queued:()=>0,queuedItems:()=>[],queuePaused:()=>false,deliveryItems:id=>mailbox.items(id),
    onSelect:select,onBack(){ui.pane='list';draw()},onNew:()=>draft(),onNotice:notice,onProjectsChanged:changed,
    onSend:send,
    onDraftProject(trace,id) {
      if (trace!==ui.selected || !session()?.draft) return
      scope.revision++
      model=patchDraft(model,trace,{environmentPath:'',sourceBranch:''})
      chat.handlers.onDraftProject(trace,id)
    },
    onDraftFolder(trace,path) {
      if (trace!==ui.selected || !session()?.draft) return
      scope.revision++
      chat.handlers.onDraftFolder(trace,path)
    },
    onDraftProjectCreated(trace,entry) {
      calls.push(['selected',trace,entry])
      if (!guarded || trace!==ui.selected || !session()?.draft || !workspace.allowed()) return
      const created=service.projects.get(entry.id)
      if (!created) return
      scope.revision++
      created.daemonSources={[entry.daemonId||'local']:entry.path}
      created.incarnation=entry.id+'-1'
      const local=created.folders.find(folder=>folder.path===entry.path)
      model=patchDraft(model,trace,{projectId:entry.id,project:created.name,folder:local?.path||'',
        branch:local?.branch||'',daemonId:entry.daemonId,worktree:false,environmentPath:'',sourceBranch:''})
      draw()
    },
    onDraftDaemon(trace,daemonId,worktree) {
      scope.revision++
      model=patchDraft(model,trace,{daemonId,worktree,environmentPath:'',sourceBranch:''})
      draw()
    },
    onDraftEnvironmentPath(trace,daemonId,environmentPath) {
      scope.revision++
      model=patchDraft(model,trace,{daemonId,worktree:false,environmentPath,sourceBranch:''})
      draw()
    },
    onDraftEnvironmentBranch(trace,sourceBranch){
      calls.push(['branch',trace,sourceBranch])
      model=patchDraft(model,trace,{sourceBranch})
      draw()
    },
    onWorkspace(trace,folder,choice) { calls.push(['workspace',trace,folder,choice]) },
    onNewToggle(){draft()}
  }
  if (native) handlers.onWorkspace=native({model:()=>model,patch:updated=>{model=updated},calls,draw})
  const view=createView(document,refs,{handlers,agents,actions:adapter.actions,now,workspace,
    projectsApi:service.api,availableDaemons:()=>daemons,fetchDiff:service.fetchDiff,reviewDiff:service.reviewDiff})
  const dialogs=createProjectsUi(document,{api:service.api,workspace,onChanged:changed,onNotice:notice})
  function state() {
    const active=document.activeElement,field=document.querySelector('#composer-input'),s=session()
    return {content:(refs.main.innerHTML+refs.rail.innerHTML).replace(/blob:[^" ]+/g,'blob-url'),
      side:refs.side.innerHTML.replace('href="./deployments.html"','href="#deployments"'),
      dialogs:[...document.querySelectorAll('.overlay.layer')].map(node=>node.innerHTML),
      focus:[active.tagName,active.id,active.className,active.selectionStart,active.selectionEnd,active.selectionDirection],
      text:field.value,files:[...document.querySelectorAll('.attach img')].map(i=>i.alt),
      selected:ui.selected,branch:s.sourceBranch,worktree:s.worktree,
      scroll:[document.querySelector('.log').scrollTop,field.scrollTop],calls}
  }
  draw()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
  return {calls,state,scope,service,session,view,workspace,draw,update,draft,select,current,ui,journal,
    projectPorts,project,model:()=>model,attempt:()=>attempt,
    change:fields=>{Object.assign(scope,fields);draw()},
    feed:(kind,input)=>{event(ui.selected,kind,input);draw()},
    open:()=>{dialogs.pickFolder(path).then(result=>calls.push(['pick',result]))},
    create:()=>{dialogs.createProject({daemons,daemon:'lab'}).then(r=>calls.push(['result',r]))}}
}
