// HTTP and socket replies are manually resolved. The DOM, reducer and
// storage-backed native delivery fixture are the ordinary Canopus modules.
import {nativeHistory} from './history-native.mjs'
import {createDelivery} from './native/delivery.js'
import {initialModel,reduce,makeEvent} from './native/state.js'
import {parseRouteState} from './native/routes.js'
import {createCanopusUI,openHistory,openHistoryCards,openEarlierPages} from './assets/canopus-preview.mjs'

const png='data:image/png;base64,/* PNG */'
const now=()=>1788854400000
const settled=()=>new Promise(done=>setTimeout(done,0))
export async function launch(mode) {
  const guarded=mode==='guarded', original=mode==='original'
  const interval=window.setInterval.bind(window)
  window.setInterval=(fn,ms,...args)=>ms===9000 && fn.name==='tick'?0:interval(fn,ms,...args)
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(id=>[id,document.getElementById(id)]))
  const lab={calls:[],http:[],pending:[],writes:[],stored:new Map(),block:new Set(),ok:true}
  const ui={selected:'A',pane:'chat',projects:[{id:'p',name:'Проект',folders:[]}],pins:{},
    theme:'system',modelProbes:new Map(),unread:{B:true},historyPending:new Set(),historyPreview:new Set(),
    restoreQueued:new Map(),interruptPending:new Set(),handoffStatus:new Map()}
  let seed=0,identity=0
  const ctx={now,newId:()=>'req-'+(++identity)}
  const event=(trace,kind,input={},id='e-'+(seed+1))=>({trace,kind,input,id,step:++seed,time:now()-50000+seed})
  const start=(id='A')=>event(id,'session_created',{name:id==='A'?'Первый поток':'Второй поток',
    project:'Проект',project_id:'p',agent:'codex'},'session-'+id)
  const ack=(id,turn,extra={},trace='A')=>event(trace,'message_delivery',{client_id:id,turn,accepted:true,...extra})
  function turn(id,text,trace='A',file=0) {
    const items=[]
    if (file) items.push(event(trace,'message_images',{images:[{n:file,name:file+'.png',bytes:68,mime:'image/png'}]}))
    return [...items,event(trace,'user_message',{turn:id,text},id),
      event(trace,'agent_chunk',{turn:id,text:'Ответ на '+id}),event(trace,'agent_done',{turn:id})]
  }
  function apply(model,e) {
    const after=reduce(model,e)
    // Serve thumbnails inline in both copies, avoiding the real image API.
    const images=after.sessions[e.trace]?.pendingImages
    if (after!==model && e.kind==='message_images' && images)
      for (const file of images) file.src=png
    return after
  }
  const base=[start(),...turn('first','Начало')]
  const seedModel=[...base,start('B'),...turn('second','Другой поток','B')].reduce(apply,initialModel())
  const adapter=createCanopusUI(document,{generation:'g',threadId:'A',
    read:()=>({generation:'g',revision:1,project:()=>true,
      facts:()=>({lifecycle:'Live',capability:'Allowed'})})})
  const storage=new Map(), deliveryTurns=new Map()
  const storagePort={getItem:name=>storage.get(name),setItem:(name,value)=>storage.set(name,value)}
  let delivery=createDelivery(storagePort)
  const owners=new Map(),metadata=new Map(),incarnations={A:1,B:1}
  const address=trace=>'user:p:'+trace+':'+incarnations[trace]
  const allowed=trace=>!!session(trace) && !lab.block.has(trace)
  const current=trace=>allowed(trace)?address(trace):null
  const tagged=trace=>delivery.items(trace).map(c=>({...c,...metadata.get(c.id)}))
  function owner(trace) {
    if (!owners.has(trace) && allowed(trace)) owners.set(trace,openHistoryCards({
      trace,scope:address(trace),current,
      load:({scope})=>structuredClone(lab.stored.get(scope)),
      save:({scope},point)=>{
        if (lab.quota || current(trace)!==scope) return false
        lab.stored.set(scope,structuredClone(point))
        return true
      },
      remove(ticket) {
        if (current(trace)!==ticket.scope || !tagged(trace).some(c=>c.id===ticket.id &&
            c.attemptKey===ticket.attempt && c.clientTurn===ticket.clientTurn && c.scope===ticket.scope)) return
        if (!delivery.forget(ticket.id)) throw Error('Could not forget card')
        lab.writes.push(['retire',ticket.id])
      },
      purge:({scope})=>lab.stored.delete(scope)
    }))
    return owners.get(trace)
  }
  function reconcile(trace,events=[]) {
    if (guarded && allowed(trace))
      owner(trace).refresh(tagged(trace),session(trace).messages,events)
    else if (!guarded) delivery.reconcile(io.read())
  }
  function discard(trace) {
    if (lab.pageTrace===trace) {
      lab.pager?.close(true)
      lab.pager=null
      lab.pageTrace=null
    }
    owners.get(trace)?.discard()
    owners.delete(trace)
    for (const record of delivery.items(trace)) {
      delivery.forget(record.id)
      metadata.delete(record.id)
    }
  }
  function render() { view.render(io.read(),ui,{state:'connected'}) }
  const ports={ui,initialModel,model:seedModel,reduce:apply,makeEvent,parseRouteState,ctx,render,AbortSignal,
    t:key=>key,flash:key=>lab.calls.push(['flash',key]),drain:()=>lab.calls.push(['drain']),
    access:trace=>({key:address(trace),allowed:allowed(trace)}),discard,
    observe:(trace,events,model,scope)=>{
      if (model!==io.read() || scope!==current(trace)) throw Error('Stale publication')
      reconcile(trace,events)
    },
    delivery:{reconcile(model){lab.calls.push(['reconcile']);if (!guarded) delivery.reconcile(model)}},
    fetch:(url,options)=>new Promise(resolve=>{
      lab.calls.push(['http',url,options.cache])
      lab.http.push(value=>resolve({ok:value!=null,json:async()=>value}))
    }),
    transport:{send(e){lab.calls.push([e.kind,e.trace,e.input]);return lab.ok}}
  }
  const io=original?nativeHistory(ports):openHistory(ports,{guarded})
  const session=trace=>io.read().sessions[trace]
  const handlers={
    queued:()=>0,queuedItems:()=>[],queuePaused:()=>false,
    onSend(){lab.calls.push(['user_message']);return false},
    onSelect:select,onBack(){},onCopy(){},onNotice(){},
    deliveryItems:trace=>guarded?owner(trace)?.items(tagged(trace))??[]:
      delivery.items(trace).map(c=>({...c,canRetry:false})),
    deliveryTurned:(trace,turn)=>guarded?owner(trace)?.origin(turn):deliveryTurns.get(trace+'\n'+turn)
  }
  const view=createView(document,refs,{actions:adapter.actions,agents:[{id:'codex'}],now,handlers,
    guardHistory:guarded,imageSrc:image=>image.n?png:image.src})
  function select(id) {
    ui.selected=id; ui.pane='chat'
    adapter.select({generation:'g',threadId:id})
    render()
  }
  function request(id='A') {
    ui.historyPending.add(id)
    io.request(id)
    render()
  }
  async function preview(value,at=0) {
    lab.http.splice(at,1)[0](value)
    await settled()
  }
  let socket=original?io.receive:io.socket()
  function reconnect() {
    lab.old=socket
    io.ready(false)
    if (original) { io.requestedHistory.clear();io.warmedHistory.clear() }
    io.ready(true)
    if (!original) socket=io.socket()
    for (const trace of ui.historyPending) io.request(trace)
    render()
  }
  function card(id,clientTurn,text='Одинаково',file=0,trace='A',command=false) {
    const images=file?[{n:file,name:file+'.png',src:png}]:[]
    if (!delivery.add(event(trace,'user_message',{text,turn:clientTurn,images},id),null,'sending','',
        session(trace).messages.findLast(m=>m.role==='user')?.turn??'')) throw Error('Cannot stage')
    metadata.set(id,{scope:address(trace),attemptKey:'attempt-'+id,command})
    reconcile(trace)
    render()
  }
  function live(events) {
    for(const event of events) {
      if (guarded && !allowed(event.trace)) continue
      if (!guarded) {
        /* PINNED_RECEIPT */
      }
      io.replace(apply(io.read(),event))
      reconcile(event.trace,[event])
    }
    render()
  }
  function restart() {
    delivery=createDelivery(storagePort)
    owners.clear()
    deliveryTurns.clear()
    for (const id of Object.keys(io.read().sessions)) reconcile(id)
    render()
  }
  function revoke(trace) {
    lab.block.add(trace)
    io.cancel(trace,true)
    const model=io.read(), sessions={...model.sessions}
    delete sessions[trace]
    io.replace({...model,sessions})
    delete ui.unread[trace]
    view.discardPreview(new Set([trace]))
    if (ui.selected===trace) select(Object.keys(sessions)[0])
    else render()
  }
  function pages(trace='A') {
    const base='anchor',scope=address(trace),opening='viewport'
    const initial=session(trace).messages.map((value,i)=>({value,id:value.key,position:1000+i,revision:1}))
    lab.pageTrace=trace
    lab.pager=openEarlierPages({scope,opening,base,cursor:'first',initial,
      current:()=>({scope:address(trace),opening,base,allowed:allowed(trace)}),
      save:(snapshot,token)=>{
        if (current(trace)!==scope || token.version!==(lab.pagePoint?.version??0)) return false
        lab.pagePoint=snapshot
        return true
      },
      apply(rows) {
        const model=io.read()
        io.replace({...model,sessions:{...model.sessions,
          [trace]:{...session(trace),messages:rows.map(r=>r.value)}}})
        reconcile(trace)
        render()
      },
      discard:()=>{lab.pagePoint=null}
    })
  }
  function state() {
    const el=document.activeElement, q=s=>document.querySelector(s)
    const data=io.read(), active=ui.selected
    return {content:refs.main.innerHTML.replace(/blob:[^" ]+/g,'blob-url'),
      side:refs.side.innerHTML.replace('href="./deployments.html"','href="#deployments"'),selected:active,
      focus:[el.id,el.tagName,el.className,el.selectionStart,el.selectionEnd,el.selectionDirection],
      text:q('#composer-input').value,calls:lab.calls,
      scroll:[q('.log').scrollTop,q('#composer-input').scrollTop],
      pending:[...ui.historyPending],preview:[...ui.historyPreview],waiting:[...io.waitingRoute],
      requested:[...io.requestedHistory],versions:[...io.previewVersion],
      unread:Object.keys(ui.unread).filter(id=>ui.unread[id]),
      sources:Object.values(data.sessions).map(s=>[s.id,s.messages.filter(m=>m.role==='user')
        .map(m=>[m.turn,m.text,m.images.map(i=>i.name)])]),
      cards:delivery.items(active).map(c=>[c.id,c.state,c.turn]),
      rows:[...document.querySelectorAll('.thread .item-user')].map(n=>[n.dataset.state,n.dataset.turn,
        n.querySelector('.bubble')?.textContent,[...n.querySelectorAll('.thumb-img')].map(i=>i.alt)]),
      files:[...document.querySelectorAll('.attach img')].map(i=>i.alt)}
  }
  window.lab=Object.assign(lab,{ui,io,view,base,session,render,request,preview,reconnect,owner,
    event,start,turn,ack,card,live,state,select,restart,revoke,pages,delivery:()=>delivery,
    receive:(entries,from=0,unchanged=false,id='A')=>socket(id,entries,unchanged,from)})
  render()
  await document.fonts.ready
  document.documentElement.dataset.booted='1'
}
