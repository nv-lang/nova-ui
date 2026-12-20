import {recovery} from '/recovery.mjs'
import {tree} from '/ui/tree.js'
import {blocks} from '/ui/blocks.js'
import {loadDecision} from '/alula/index.mjs'
const $=s=>document.querySelector(s)
const decide=loadDecision(JSON.parse($('#policy').textContent))
const disclose=(open,intent)=>decide({panel:open?'Open':'Closed',intent}).name
const root=$('#tree'), sample=$('#sample').content.firstElementChild, note=$('#note')
const dialog=$('#relocation'), parent=$('#parent'), before=$('#before')
let snapshot=JSON.parse($('#initial').textContent), pending=false
const create=()=>sample.cloneNode(true)
function render(el,r){
  el.querySelector('[data-ref=select]').textContent=r.title
  const status=el.querySelector('[data-ref=status]')
  status.textContent=r.status
  status.dataset.status=r.status
  el.querySelector('[data-ref=move]').setAttribute('aria-label','Переместить '+r.title)
}
const opened=new Set()
// The fixture exposes only these readable threads. A real host supplies its own projection.
const readable=new Set(['sidebar','keyboard','chat','workspace'])

const block=blocks({thread({key,id,label}){
  if(!readable.has(id)) return
  const row=snapshot.threads.find(r=>r.id===id)
  if(!row) return
  const el=create()
  render(el,row)
  el.dataset.key=key
  el.querySelector('[data-ref=move]').remove()
  el.querySelector('[data-ref=expand]').remove()
  const button=el.querySelector('button'), status=el.querySelector('span')
  button.textContent=label||row.title
  button.removeAttribute('data-action')
  function paint(){
    status.hidden=!opened.has(key)
    button.setAttribute('aria-expanded',String(!status.hidden))
  }
  button.onclick=()=>{
    const action=disclose(!status.hidden,'Toggle')
    if(action==='Show') opened.add(key)
    if(action==='Hide') opened.delete(key)
    paint()
  }
  paint()
  return el
}})
let message=0
function showMessage(){
  opened.clear()
  $('#card').replaceChildren(block({version:1,messageId:'msg-'+(++message),blockId:'one',source:$('#source').value}))
}
$('#compose').onsubmit=e=>{e.preventDefault();showMessage()}
function select(id){
  $('#heading').textContent=snapshot.threads.find(r=>r.id===id)?.title??'Выберите поток'
}
function choose(id,rows){
  const rev=snapshot.revision
  const current=snapshot.threads.find(r=>r.id===id)
  parent.replaceChildren(new Option('Корень',''),...rows.map(r=>new Option(r.title,r.id)))
  parent.value=current.parentId??''
  parent.onchange=()=>before.replaceChildren(new Option('В конец',''),
    ...rows.filter(r=>r.parentId===(parent.value||null)).map(r=>new Option(r.title,r.id)))
  parent.onchange()
  dialog.querySelector('form').onsubmit=e=>{
    e.preventDefault()
    dialog.close()
    move(id,parent.value||null,before.value||null,rev)
  }
  dialog.showModal()
}
$('#cancel').onclick=()=>dialog.close()
const view=tree(root,{create,render,select,move,choose,disclose})
function apply(next){
  if(next.generation!==snapshot.generation) throw Error('Источник перезапущен. Перезагрузите страницу.')
  if(!view.update(next.revision,next.threads)) return false
  snapshot=next
  select(view.selected)
  return true
}
apply(snapshot)
$('input').oninput=e=>view.search(e.target.value)
async function refresh(){
  try {apply(await (await fetch('/snapshot')).json())}
  catch(e){note.textContent=e.message}
}
$('#refresh').onclick=refresh
async function request(url,options){
  const response=await fetch(url,options)
  if(response.status===404) return null
  return {code:response.status,body:await response.json()}
}
const journal=recovery(sessionStorage,
  (command,generation)=>request('/move',{method:'POST',headers:{'Content-Type':'application/json','X-Generation':generation},
    body:JSON.stringify(command)}),
  (id,generation)=>request('/receipt/'+encodeURIComponent(id),{headers:{'X-Generation':generation}}))
const retry=$('#retry')
async function move(threadId,parentId,beforeId,expectedRevision){
  if(pending) return
  const outstanding=journal.pending()
  if(outstanding&&threadId){
    note.textContent='Сначала сверьте предыдущий перенос.'
    return
  }
  if(!outstanding&&!threadId) return
  pending=true
  retry.disabled=true
  note.textContent='Перемещение…'
  try{
    const command=outstanding?.command??{threadId,parentId,beforeId,expectedRevision,requestId:crypto.randomUUID()}
    if(outstanding&&outstanding.generation!==snapshot.generation) throw Error('generation')
    const {code,body}=outstanding?await journal.retry():await journal.start(command,snapshot.generation)
    apply(body.snapshot)
    if(code===200){
      if(snapshot.revision===body.snapshot.revision) view.expandPath(command.parentId)
      note.textContent='Перемещено · версия '+body.snapshot.revision
    } else note.textContent=code===409?'Список изменился. Проверьте новое положение.':'Перенос отклонён'
  }catch{
    note.textContent='Исход неизвестен. Сверьте перенос. При смене источника нужна ручная проверка.'
  }finally{
    pending=false
    retry.disabled=false
    retry.hidden=!journal.pending()
  }
}
retry.onclick=()=>move()
const actions=$('#actions')
function menu(event){
  const row=event.target.closest('[data-key]')
  if(!row) return
  event.preventDefault()
  const label=row.querySelector('[data-ref=select]')
  row.focus()
  $('#open').onclick=()=>{actions.close();label.click()}
  $('#copy').onclick=async()=>{
    actions.close()
    try{await navigator.clipboard.writeText(row.dataset.key);note.textContent='ID скопирован'}
    catch{note.textContent='ID · '+row.dataset.key}
  }
  $('#relocate').onclick=()=>{actions.close();row.querySelector('[data-ref=move]').click()}
  actions.showModal()
}
root.oncontextmenu=menu
root.addEventListener('keydown',e=>{
  if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')) menu(e)
})
$('#project').onclick=()=>{
  root.hidden=disclose(!root.hidden,'Toggle')==='Hide'
  $('#project').setAttribute('aria-expanded',String(!root.hidden))
  $('#project').textContent=(root.hidden?'▸':'▾')+' Проект · Пилот'
  $('#project').focus()
}
await refresh()
showMessage()
if(journal.pending()){
  retry.hidden=false
  note.textContent='Остался неподтверждённый перенос. Сверьте его перед продолжением.'
}
root.dataset.ready='true'
