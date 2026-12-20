import {tree} from '/ui/tree.js'
import {blocks} from '/ui/blocks.js'
import {loadDecision} from '/alula/index.mjs'
const $=s=>document.querySelector(s)
const decide=loadDecision(JSON.parse($('#policy').textContent))
const disclose=(open,intent)=>decide({panel:open?'Open':'Closed',intent}).name
const root=$('#tree'), sample=root.firstElementChild.cloneNode(true), note=$('#note')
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
const block=blocks({thread({key,id,label}){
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
showMessage()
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
async function move(threadId,parentId,beforeId,expectedRevision){
  if(pending) return
  pending=true
  note.textContent='Перемещение…'
  const requestId=crypto.randomUUID()
  try{
    let response, result
    try{
      response=await fetch('/move',{method:'POST',headers:{'Content-Type':'application/json','X-Generation':snapshot.generation},
        body:JSON.stringify({threadId,parentId,beforeId,expectedRevision,requestId})})
      result=await response.json()
    }catch{
      response=await fetch('/receipt/'+requestId)
      if(response.status===404) throw Error('Исход неизвестен. Обновите список.')
      result=await response.json()
    }
    if(result.snapshot) apply(result.snapshot)
    if(response.ok){
      view.expandPath(parentId)
      note.textContent='Перемещено · версия '+snapshot.revision
    } else note.textContent=response.status===409?'Список изменился. Проверьте новое положение.':'Перенос отклонён'
  }catch(e){note.textContent=e.message}
  finally{pending=false}
}
const actions=$('#actions')
function menu(event){
  const row=event.target.closest('[data-key]')
  if(!row) return
  event.preventDefault()
  const label=row.querySelector('[data-ref=select]')
  label.focus()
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
root.dataset.ready='true'
