import {panelHandlers} from './panel-native.mjs'
import {reduce,nextStep} from './native/state.js'

// Synchronous local stand-in for the three side-chat events. There are no
// sockets, live history requests or actual agents behind this bootstrap.
export function localPanels({ui,read,replace,draw,enqueue,now,allowed}) {
  let serial=0
  const key=()=> 'side-'+(++serial)
  function event(trace,kind,input) {
    replace(reduce(read(),{trace,id:key(),time:now()+serial,kind,input,step:nextStep(read(),trace)}))
  }
  function create(trace,request) {
    if (!allowed(request.source_thread) || Object.hasOwn(read().sessions,trace)) return false
    const main=read().sessions[request.source_thread]
    const panel=ui.sidePanel
    if (main.sideChat || panel?.id!==trace || panel.source!==main.id) return false
    event(trace,'session_created',{name:'Обсуждение · '+main.name,agent:main.agent,
      project_id:main.projectId,project:main.project,source_thread:main.id,
      source_seq_end:request.source_seq_end,side_chat:{quote:request.quote}})
    const turn=key()
    event(trace,'user_message',{turn,text:request.quote||'Как проверить эту часть?'})
    event(trace,'agent_chunk',{turn,text:'Можно проверить один пример или всю сборку.'})
    event(trace,'agent_done',{turn})
    event(trace,'question_request',{request:key(),turn,questions:[{
      question:'Что проверим?',options:[{label:'Один пример'},{label:'Всю сборку'}]}]})
    panel.pending=false
    return true
  }
  function forward(trace,request) {
    const panel=ui.sidePanel
    const side=read().sessions[trace]
    if (!allowed(trace) || panel?.id!==trace || side.sourceThread!==panel.source ||
        !allowed(panel.source) || side.sideForwarded?.includes(request.turn)) return false
    const reply=side.messages.find(m=>m.role==='agent' && !m.inherited &&
      m.status==='done' && m.turn===request.turn)
    if (!reply?.text || !enqueue(panel.source,reply.text,[],true)) return false
    event(trace,'side_chat_forwarded',request)
    queueMicrotask(()=>{
      if (ui.sidePanel===panel && allowed(trace)) {
        panel.notice='Ответ в очереди основного потока.'
        draw()
      }
    })
    return true
  }
  function send(trace,text) {
    if (!text.trim() || !allowed(trace)) return false
    const side=read().sessions[trace]
    if (!side.sideChat || !allowed(side.sourceThread)) return false
    const turn=key()
    event(trace,'user_message',{turn,text})
    event(trace,'agent_chunk',{turn,text:'Демонстрационное сообщение принято локально.'})
    event(trace,'agent_done',{turn})
    queueMicrotask(draw)
    return true
  }
  const handlers=panelHandlers({
    ui,read,render:draw,newId:key,requestHistory:()=>{},
    timers:{set:()=>{}}, // Local creation has already completed when the port returns.
    send(kind,id,step,request) {
      if (kind==='side_chat_open') return create(id,request)
      if (kind==='side_chat_forward') return forward(id,request)
      return false
    }
  })
  return {handlers,send}
}
