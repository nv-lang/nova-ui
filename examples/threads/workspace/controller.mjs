// Mount one controller per view. Every result goes through the same guarded
// cache on receipt and again at consumption time, including a reused value.
import {openWorkspaceReads,openEnvironment,openProjectSetup} from './assets/canopus-preview.mjs'

export function workspaceController(ports) {
  const {current,projectPorts}=ports
  const active=()=>{
    const value=current()
    if (!value) return null
    // A change of mode or incarnation is a different opening even at the
    // same absolute folder. An unchanged registration is still required.
    const {instance,revision,opening,draft,folder,mode,reuse,sourceBranch,worktree}=value
    if (!instance || !opening || revision==null) return null
    return {...value,opening:JSON.stringify([opening,instance,revision,draft,folder,mode,reuse,sourceBranch,worktree])}
  }
  const reads=openWorkspaceReads({current:active})
  const route=openEnvironment(ports)
  const layers=new Map(),pending=new Map()
  let owner=null,sequence=0,branch=null,picked=null
  function forget(slot) {
    pending.delete(slot)
    reads.drop(slot)
  }
  function leave(layer) {
    const lease=layers.get(layer)
    if (!lease) return
    layers.delete(layer)
    forget(lease.slot)
    lease.setup?.close()
    lease.release?.()
  }
  function connect(layer) {
    const lease={slot:'layer-'+(++sequence),owner}
    layers.set(layer,lease)
    return lease
  }
  function sync() {
    if (owner && reads.allowed(owner)) return false
    owner=null
    route.close()
    branch=picked=null
    for(const layer of [...layers.keys()].reverse()) {
      layer.opener=null
      layer.close()
      leave(layer)
    }
    for (const slot of [...pending.keys()]) forget(slot)
    reads.sync()
    owner=reads.capture()
    return true
  }
  const allowed=()=>!!owner && reads.allowed(owner)
  async function read(slot,kind,path,query,layer=null) {
    if (!allowed() || layer && layers.get(layer)?.owner!==owner) return null
    const mine={},initial=owner
    pending.set(slot,mine)
    const action=await reads.request(initial,slot,kind,path,query)
    if (initial!==owner || pending.get(slot)!==mine || !allowed()) return null
    const latest=reads.peek(slot)
    if (!latest || action!==latest.action) return null
    if (action==='Failure') return {ok:false,error:'Не удалось прочитать данные'}
    return latest.value
  }
  function directory(layer,path,query) {
    const lease=layers.get(layer)
    return lease?read(lease.slot,'Folder',path,query,layer):null
  }
  async function localGit(layer,path,query) {
    const lease=layers.get(layer)
    if (!lease) return null
    const value=await read(lease.slot,'Git',path,query,layer)
    if (!value || !layers.has(layer) || !allowed()) return null
    picked=value
    return value
  }
  async function pick(dialog) {
    if (!allowed()) return 'Block'
    const ticket=route.open()
    if (!ticket) return 'Block'
    picked=null
    const choice=await dialog()
    if (!choice || !allowed()) return 'Drop'
    return route.commit(ticket,choice,picked)
  }
  function offer(git) {
    const scope=current()
    branch=null
    if (!allowed() || !scope.draft || scope.daemon==='local' || scope.reuse || !scope.worktree ||
        !git?.isRepo || !git.ok) return
    branch={ticket:route.open(),git}
  }
  function choose(ref) {
    if (!branch || !allowed()) return 'Drop'
    return route.commit(branch.ticket,{worktree:true,sourceBranch:ref},branch.git)
  }
  function validRef(git,ref) {
    return !!git?.ok && git.isRepo===true && (!ref || git.sources.includes(ref))
  }
  // Check the source once more at the boundary to the first message. A prior
  // selection (even a full ref) cannot prove the repository still offers it.
  async function start(trace,query,submit) {
    const initial=owner,scope=current()
    const ready=()=>initial===owner && allowed() && scope.trace===trace && scope.draft &&
      scope.enabled && scope.mode==='interactive' && ports.status(scope)==='Free'
    if (!ready()) return false
    const reuse=scope.reuse
    if (scope.worktree || reuse || scope.sourceBranch) {
      const slot=reuse?'start-reuse':'start'
      const repo=await read(slot,'Git',reuse||scope.folder,query)
      if (!ready() || !repo?.ok || !repo.isRepo) return false
      if (reuse) {
        if (scope.worktree || scope.sourceBranch || repo.path!==reuse) return false
      } else if (!validRef(repo,scope.sourceBranch)) return false
    }
    return ready() && submit(ready)
  }
  function setup(layer,daemon) {
    const lease=layers.get(layer)
    if (!lease || !allowed()) return null
    if (lease.daemon!==daemon || !lease.setup) {
      const next=openProjectSetup(projectPorts(daemon,lease))
      lease.setup?.close()
      lease.daemon=daemon
      lease.setup=next
    }
    return lease.setup
  }
  async function restore(layer,id,fill) {
    try {
      const instance=setup(layer,id)
      if (!instance) return
      const prior=await instance.saved()
      if (allowed() && layers.get(layer)?.setup===instance && prior.form) fill(prior.form)
    } catch {
      // A second mandatory read at submission fails closed on unavailable storage.
    }
  }
  async function submit({layer,form,id,path,name,progress,save,cancel,fail,release,onChanged,checking}) {
    const lease=layers.get(layer)
    if (!lease || !allowed()) return
    const present=()=>layers.get(layer)===lease && allowed()
    const show=(text,button='Проверить состояние')=>{
      if (!present()) return
      fail(text)
      lease.review=true
      layer.busy=false
      save.textContent=button
      save.disabled=cancel.disabled=false
      save.focus()
    }
    try {
      const setupOwner=setup(layer,id)
      if (!setupOwner) return
      let result
      if (lease.review) {
        result=lease.repair ? await setupOwner.repair() : await setupOwner.inspect()
      } else {
        const prior=await setupOwner.saved()
        if (!present()) return
        if (prior.form) {
          if (prior.form.name!==name || prior.form.path!==path) {
            release()
            return fail('Для этого черновика уже есть операция. Сначала проверьте её состояние.')
          }
          return show('Есть сохранённая операция. Проверьте её состояние.')
        }
        if (prior.action!=='Missing') return show('Не удалось проверить запись операции.')
        const checked=await checking()
        if (!present()) return
        if (checked?.ok!==true || typeof checked?.path!=='string' || !checked.path.trim()) {
          release()
          return fail('Не удалось проверить путь')
        }
        if (form.elements.path.value.trim()!==path || form.elements.daemon.value!==id ||
            form.elements.name.value.trim()!==name) {
          release()
          return fail('Папка или демон изменились')
        }
        progress.textContent='Создаём проект…'
        result=await setupOwner.create({path,name,canonical:checked.path})
      }
      if (!present()) return
      if (result.form && (result.form.path!==path || result.form.name!==name || result.daemon!==id)) {
        return show('Сохранённая операция относится к другому выбору.')
      }
      if (result.action==='LocalReady' || result.action==='Bound' || result.action==='Use') {
        onChanged()
        if (present()) layer.close({id:result.projectId,daemonId:id==='local'?'':id,path:result.form.canonical})
        return
      }
      lease.repair=false
      if (result.state==='Unbound') {
        lease.repair=ports.conditional===true && result.assignment==='Missing'
        show('Проект создан, папка не привязана',lease.repair?'Исправить привязку':undefined)
      } else if (result.action==='Conflict') show('Назначена другая папка. Проверьте привязку.')
      else if (result.state==='Rejected') show('Сервис отклонил создание проекта')
      else if (result.projectId) show('Проект создан, привязка не подтверждена')
      else show('Создание проекта не подтверждено. Нужна сверка.')
    } catch {
      show('Не удалось проверить запись операции. Повторная отправка остановлена.')
    }
  }
  const controller={submit,restore,start,sync,connect,leave,allowed,read,forget,directory,localGit,pick,offer,choose,
    validRef,setup,active:layer=>layers.get(layer)?.owner===owner && allowed(),
    destroy(){
      reads.destroy()
      sync()
    }}
  return Object.freeze(controller)
}
