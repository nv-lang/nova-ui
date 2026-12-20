const {createCanopusUI}=await import('./novaui/canopus-preview.mjs')
generation='hub-1'
const registry=createCanopusUI(document,{generation,threadId:'root',read,denied})
const sources=new Map()
let step=0
function feed(kind,turn,text=''){
  ++step
  model=reduce(model,{id:'ev'+step,kind,trace:'root',step,time:50,
    input:{turn,text}})
}
function answer(turn,text,done=true,user='Пример '+turn){
  feed('user_message',turn,user)
  feed('agent_chunk',turn,text)
  if(done) feed('agent_done',turn)
  sources.set(turn,text)
}
const template='::diagram[Схема]{id:demo}'
const quoted='::diagram[Схема]{id:"demo"}'
const graph=label=>({version:1,nodes:[
  {id:'a',label},{id:'b',label:'Проверка'},{id:'c',label:'Готово'}],
  edges:[{from:'a',to:'b'},{from:'b',to:'c'}]})
const grant=(turn,label,revision=1)=>({id:'a:'+turn,source:sources.get(turn),revision,
  blocks:[{kind:'diagram',id:'demo',data:graph(label)}]})
const publish=(revision,messages,threadId='root',generation='hub-1')=>
  registry.publish({version:1,threadId,generation,revision,messages})
ui.selected='root'
ui.pane='chat'
answer('plain','Простой текст. **Выделение** и '+String.fromCharCode(96)+'код'+String.fromCharCode(96))
answer('missing',template,true,template)
answer('quote','> '+template)
const fence=String.fromCharCode(96).repeat(3)
answer('code',fence+'txt\n'+template+'\n'+fence)
answer('bad','::diagram[нет]{id:unknown command:move}')
answer('unknown','::other[нет]{id:demo}')
answer('partial',fence+'\n'+template,false)
answer('denied',template)
answer('inline','Слева '+template+' справа')
answer('cut','::diagram[Схема]{id:dem',false)
answer('one','Сначала\n\n'+template+'\n\nДальше')
answer('two',quoted)
answer('stream',template,false)
const base=['quote','code','partial','inline','cut','stream','unknown','bad'].map(t=>grant(t,'Скрыто'))
const invalid=grant('denied','Цикл')
invalid.blocks[0].data.edges.push({from:'c',to:'a'})
base.push(invalid)
publish(1,base)
window.chats={
  ready(){
    publish(2,[...base,grant('one','План'),grant('two','Заявка')])
    draw()
  },
  append(){
    for(let i=0;i<9;i++) answer('tail'+i,'Дополнительный абзац '+i)
    publish(3,[...base,grant('one','План'),grant('two','Заявка')])
    draw()
  },
  stale(){
    const ok=[publish(1,[]),publish(4,[],'s0'),publish(4,[],'root','old')]
    draw()
    return ok
  },
  edit(){
    const message=model.sessions.root.messages.find(m=>m.key==='a:one')
    message.text=template+'\n\nПосле правки'
    message.chunks=[{...message.chunks[0],text:message.text}]
    sources.set('one',message.text)
    publish(4,[...base,grant('one','Правка',2),grant('two','Заявка')])
    draw()
  },
  finish(){feed('agent_done','stream');draw()},
  revoke(){publish(5,[grant('two','Заявка')]);draw()},
  switchToB(){
    const old=registry.actions.open('Move','s0')
    model.sessions.s1.messages=structuredClone(model.sessions.root.messages)
    ui.selected='s1'
    registry.select({generation,threadId:'s1'})
    const ok=publish(1,[grant('two','Другой поток')],'s1')
    const late=publish(6,[grant('two','Старые данные')])
    const sent=old.allowed()
    draw()
    return [ok,late,sent]
  },
  returnToA(){
    ui.selected='root'
    registry.select({generation,threadId:'root'})
    const old=publish(4,[grant('two','Устарело')])
    const fresh=publish(6,[grant('two','Свежая схема')])
    draw()
    return [old,fresh]
  },
  cleanup(){registry.destroy();draw()},
  redraw(){draw()}
}
