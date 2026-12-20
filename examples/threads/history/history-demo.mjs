// A disconnected example. The only history service is this in-memory
// transcript. Preview, delta and earlier rows use the same ports as the host.
import {initialModel,makeEvent,reduce} from './native/state.js'
import {parseRouteState} from './native/routes.js'
import {openEarlierPages,openHistory,openHistoryCards} from './assets/canopus-preview.mjs'

const exchanges=[
  ['Куда попал мой вопрос?', 'Пока связь восстанавливалась, в чате оставалась карточка отправки.'],
  ['Зачем хранить карточку?', 'Она показывает, какой вопрос уже передан. Повторять отправку сейчас не нужно.'],
  ['Что приходит первым?', 'Сначала видна сохранённая часть переписки. После подключения откроется продолжение.'],
  ['Пока я читаю, можно писать?', 'Да. Наберите черновик внизу и оставьте его в редакторе.'],
  ['А вложения?', 'Изображения останутся в черновике, пока вы читаете историю.'],
  ['Как найти начало?', 'Прокрутите ленту вверх. Когда появятся ранние сообщения, текущая строка останется на месте.'],
  ['Что случится с пропущенным ответом?', 'Он появится здесь после сверки с историей.'],
  ['Как отличить одинаковые вопросы?', 'У каждой отправки свой номер. По нему можно проверить, к какой записи относится ответ.']
]
const question='Вы получили моё последнее сообщение?'
const reply='Да, вопрос пришёл один раз. Ответ восстановлен из истории.'
const earlier=[
  ['С чего началась эта беседа?', 'Мы разбирали, как читать сообщения после обрыва связи.'],
  ['Можно посмотреть пример?', 'В этой беседе разрыв уже произошёл. Все сообщения и ответы для примера хранятся на этой странице.']
]

export function timelineDemo({trace,read,ui,port,mailbox,draw,now,allowed}) {
  const scope='example-history/'+trace
  const id='local-history-1',clientTurn='draft-1',attempt='submit-1'
  const session=()=>read().sessions[trace]
  const incarnation=session()?.incarnation,project=session()?.projectId
  let closed=false,seq=0,serial=0,point=null,pagePoint=null,more=null
  const timers=new Set()
  const current=()=>!closed && allowed(trace) && session().incarnation===incarnation &&
    session().projectId===project?scope:null
  const event=(kind,input,token)=>({trace,kind,input,step:++seq,time:now()-900000+seq*9000,
    id:token??'demo-history-'+seq})
  const create=()=>event('session_created',{name:session().name,project_id:project,project:session().project,agent:'codex'})
  const turn=(turn,[text,answer])=>[event('user_message',{text,turn},turn),
    event('agent_actual',{turn,family:'codex',model:'Демонстрация',dispatch_id:'agent-'+turn}),
    event('agent_chunk',{turn,text:answer}),event('agent_done',{turn})]
  const back=[create(),...earlier.flatMap((pair,i)=>turn('before-'+i,pair))]
  const preview=[create(),...exchanges.flatMap((pair,i)=>turn('recent-'+i,pair))]
  const delta=[...turn('recovered',[question,reply]),event('message_delivery',{client_id:id,turn:'recovered',accepted:true})]

  function defer(job,ms) {
    const timer=setTimeout(()=>{
      timers.delete(timer)
      if (current()) job()
      else stop()
    },ms)
    timers.add(timer)
  }
  function publish(messages) {
    if (!current()) return
    session().messages=messages
    draw()
  }
  const own=()=>mailbox.items(trace).filter(card=>card.id===id)
    .map(card=>({...card,scope,attemptKey:attempt,state:'unknown'}))
  const cards=openHistoryCards({trace,scope,current,
    load:()=>point,
    save:(_,value)=>{
      if (!current()) return false
      point=structuredClone(value)
      return true
    },
    remove:ticket=>{
      if (current() && ticket.id===id && ticket.clientTurn===clientTurn && ticket.attempt===attempt)
        mailbox.echo(trace,ticket.id)
    },purge:()=>{ point=null }})
  const rows=(messages,offset)=>messages.map((value,i)=>({id:value.key,position:i+offset,revision:1,value}))
  function older() {
    if (!current() || ui.selected!==trace || port.scrollTop>4) return
    const ticket=more?.request()
    if (!ticket) return
    const initial=more.rows()
    defer(()=>more.receive(ticket,{base:ticket.base,scope,next:null,
      rows:[...rows(back.reduce(reduce,initialModel()).sessions[trace].messages,0),initial[0]]}),350)
  }
  function enableEarlier(messages) {
    const initial=rows(messages,100)
    const opening='page-1',base='recent'
    more=openEarlierPages({scope,opening,base,initial,cursor:'earlier',
      current:()=>({scope,opening,base,allowed:!!current()}),
      save:(state,ticket)=>{
        if (current()!==ticket.scope || ticket.version!==(pagePoint?.version??0)) return false
        pagePoint=state
        return true
      },
      apply:records=>{
        if (current()) publish([...records.filter(r=>r.position<100).map(r=>r.value),...session().messages])
      },
      discard:()=>{ pagePoint=null }
    })
    port.addEventListener('scroll',older)
    // The reader may already have reached the top during the preview.
    // Recheck the live thread and position after publishing the delta.
    queueMicrotask(older)
  }
  ui.historyPending??=new Set()
  ui.historyPreview??=new Set()
  ui.restoreQueued??=new Map()
  const io=openHistory({ui,initialModel,model:read(),makeEvent,parseRouteState,reduce,
    ctx:{now,newId:()=>'history-read-'+(++serial)},AbortSignal,
    access:()=>({key:scope,allowed:!!current()}),discard:()=>cards.discard(),
    render:()=>publish(io.read().sessions[trace].messages),
    drain(){},delivery:{reconcile(){}},flash:()=>{},t:key=>key,
    fetch:async()=>({ok:true,json:async()=>({entries:preview})}),
    transport:{send(event) {
      if (event.kind==='session_warm') return true
      if (event.kind!=='session_history_get' || event.trace!==trace) return false
      const receive=io.socket()
      defer(()=>receive(trace,delta,false,preview.length),1400)
      return true
    }},
    observe:(_,events,model)=>{
      const messages=model.sessions[trace].messages
      cards.refresh(own(),messages,events)
      enableEarlier(messages)
    }
  })
  function stop() {
    if (closed) return
    closed=true
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    port.removeEventListener('scroll',older)
    more?.close(true)
    io.cancel(trace,true)
    mailbox.echo(trace,id)
  }
  mailbox.submit({trace,text:question,images:[],record:{id,clientTurn}})
  cards.refresh(own(),session().messages)
  ui.historyPending.add(trace)
  io.request(trace)
  return {
    items:target=>target===trace && current()
      ? [...cards.items(own()),...mailbox.items(trace).filter(card=>card.id!==id)]:mailbox.items(target),
    origin:(target,turn)=>target===trace?cards.origin(turn):undefined,
    stop
  }
}
