// The pinned application contributes drain, retry and queue handlers
// verbatim. Only sendOwnerMessage, the reply stream, storage and clocks are
// fixture ports. Never connect this fixture to a live transport.
import {createQueue,isBusy} from './original/queue.js'
import {isHubCommand} from './original/commands.js'
import {createDelivery} from './native/delivery.js'
import {initialModel,nextStep,reduce} from './native/state.js'
import {createCanopusUI,openQueue} from './assets/canopus-preview.mjs'

export async function launch(mode) {
  const guarded=mode==='guarded', original=mode==='original'
  // Keep only the decorative nine-second work-phrase rotation on its
  // original first frame on both pages. Native timing elsewhere is intact.
  const interval=window.setInterval.bind(window)
  window.setInterval=(fn,ms,...args)=>ms===9000 && fn.name==='tick' ? 0 : interval(fn,ms,...args)
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const now=()=>1788854400000
  const lab={generation:'g',blocked:new Set(),calls:[],ack:[],deferred:[],effect:'ok',recent:new Set()}
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(id=>[id,document.getElementById(id)]))
  const ui={selected:'A',pane:'chat',projects:[{id:'p',name:'Проект',folders:[]}],pins:{},theme:'system',
    commands:[{name:'help',arguments:'',description:'Справка'}],
    modelProbes:new Map(),historyPending:new Set(),restoreQueued:new Map(),interruptPending:new Set(),
    handoffStatus:new Map()}
  let model=initialModel(), serial=0, identity=0,qid=0,aid=0
  const session=id=>model.sessions[id]
  function event(trace,kind,input) {
    model=reduce(model,{kind,input,trace,id:'evt-'+(++serial),step:nextStep(model,trace),time:now()-5000+serial})
  }
  function setup(id,label) {
    event(id,'session_created',{name:label,project:'Проект',project_id:'p',agent:'codex'})
    session(id).incarnation='v1'
    event(id,'user_message',{turn:'start-'+id,text:'Первый ход'})
    event(id,'agent_chunk',{turn:'start-'+id,text:'Готовлю ответ'})
  }
  setup('A','Первый поток')
  setup('B','Второй поток')
  const adapter=createCanopusUI(document,{generation:'g',threadId:'A',
    read:()=>({generation:lab.generation,revision:1,project:()=>true,
      facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const queueScope=id=>({key:JSON.stringify([lab.generation,id,session(id)?.incarnation]),
    allowed:!!session(id) && !lab.blocked.has(id) && !session(id).archived})
  const storage=new Map()
  const delivery=createDelivery({getItem:name=>storage.get(name),setItem(name,value) {
    if (lab.quota) throw new DOMException('Fixture quota','QuotaExceededError')
    storage.set(name,value)
  }})
  const latestUserTurn=id=>session(id)?.messages.findLast(m=>m.role==='user')?.turn??''
  const newId=()=>'local-'+(++identity)
  const retryMessage=item=>lab.calls.push(['retry',item.trace,item.id,item.clientTurn,item.text,item.origin])
  const render=()=>view.render(model,ui,{state:'connected'})
  const drainRestoreQueue=()=>lab.recent
  const applyDeferredSource=()=>{}
  function sendModelProbe(){throw Error('Unexpected model probe')}

  /* PINNED_DRAIN */
  /* PINNED_RETRY */

  const owner=original?null:openQueue({
    ui,read:session,scope:queueScope,guarded,render,delivery:id=>delivery.items(id),
    identifier:()=>'q-'+Date.now().toString(36)+'-'+(qid++).toString(36),attempt:()=>'claim-'+(++aid),
    send:(...args)=>handlers.onSend(...args),uncertain:x=>lab.ack.push(x),
    beforeEffect:()=>lab.beforeEffect?.()
  })
  const queue=original?createQueue():{resume:id=>owner.pause(id,false),pause:id=>owner.pause(id)}
  const nativeHandlers={
    /* PINNED_QUEUE */
    /* PINNED_SEND */
  }
  function select(id) {
    ui.selected=id
    ui.pane='chat'
    adapter.select({generation:lab.generation,threadId:id})
    render()
  }
  const handlers={...nativeHandlers,
    onSelect:select,onNotice(){},onBack(){},onCopy(){},
    onCancel(id) {lab.calls.push(['stop',id]);queue.pause(id);render()},
    sendOwnerMessage(trace,text,images,urgent,asText,waited,origin) {
      lab.calls.push(['submit',trace,text,images.map(i=>[i.name,i.blob?.size]),urgent,asText,waited,origin])
      if (lab.effect==='refuse') return false
      if (lab.effect==='hold') return new Promise((resolve,reject)=>lab.deferred.push({resolve,reject}))
      if (lab.effect==='card') {
        const turn=newId(),id=newId()
        const ok=delivery.add({id,trace,input:{text,turn,images,urgent,as_text:asText},
          time:now()},null,'sending',origin,latestUserTurn(trace))
        if (ok) lab.calls.push(['card',id,turn,origin])
        return ok
      }
      return true
    }
  }
  if (owner) Object.assign(handlers,{
    onQueue:owner.enqueue,queuedItems:owner.items,queued:id=>owner.items(id).length,queuePaused:owner.paused,
    onUnqueueAt(){throw Error('Index-based edit on adapted queue')},
    onSendNow(){throw Error('Index-based send on adapted queue')}
  })
  const view=createView(document,refs,{actions:adapter.actions,agents:[{id:'codex'}],now,handlers,
    queueOwner:owner,guardQueue:guarded,queueScope})
  function flush() {
    if (original) drain()
    else owner.drain(lab.recent)
    render()
  }
  function finish(id='A') {
    event(id,'agent_done',{turn:latestUserTurn(id)})
    flush()
  }
  function card(id,action,info={}) {
    if (action==='receipt') delivery.receipt({client_id:id,...info})
    else if (action==='history') {
      event(info.trace??'A','user_message',info)
      delivery.reconcile(model)
    } else delivery[action](id,info.reason)
    render()
  }
  function state() {
    const q=selector=>document.querySelector(selector)
    const el=document.activeElement
    const html=refs.main.innerHTML.replace(/blob:[^" ]+/g,'blob-url')
    const queued=handlers.queuedItems(ui.selected)
    return {content:html,side:refs.side.innerHTML.replace('href="./deployments.html"','href="#deployments"'),selected:ui.selected,
      focus:[el.id,el.tagName,el.className,el.selectionStart,el.selectionEnd,el.selectionDirection],
      text:q('#composer-input').value,calls:lab.calls,
      status:session(ui.selected)?.state,paused:handlers.queuePaused(ui.selected),
      scroll:[q('.log').scrollTop,q('#composer-input').scrollTop],
      queue:queued.map(({id,text,asText,images})=>[id,text,asText,images.map(i=>i.name)]),
      delivery:handlers.deliveryItems(ui.selected).map(c=>[c.id,c.state,c.text,c.origin,c.canRetry]),
      items:[...document.querySelectorAll('.item-user')].map(n=>[n.dataset.state,n.textContent]),
      files:[...document.querySelectorAll('.attach img')].map(i=>i.alt)}
  }
  window.lab=Object.assign(lab,{event,session,ui,render,owner,queue,select,finish,flush,state,card,handlers,
    delivery,storage,view,push:(text,asText=false)=>handlers.onQueue(ui.selected,text,[],asText)})
  render()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
}
