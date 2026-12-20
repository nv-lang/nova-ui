import {tree} from './tree.js'
import {blocks} from './blocks.js'
import {loadDecision} from './alula/index.mjs'
import disclosure from './disclosure.mjs'

const decide=loadDecision(disclosure)
const disclose=(open,intent)=>decide({panel:open?'Open':'Closed',intent}).name
const mounted=new WeakMap()
function element(tag,text){
  const el=document.createElement(tag)
  if(tag==='button') el.type='button'
  if(text!=null) el.textContent=text
  return el
}
function create(){
  const row=element('div')
  row.dataset.nova='Thread'
  row.append(element('button'),element('button'),element('span'))
  return row
}
function render(el,row){
  const [,title,status]=el.children
  title.textContent=row.title
  status.textContent=row.status
}
const id=value=>typeof value==='string'&&value.length>0
function projection(s){
  if(s?.version!==1||!id(s.generation)||!Number.isSafeInteger(s.revision)||s.revision<0||!Array.isArray(s.threads))
    throw TypeError('Invalid thread snapshot')
  const rows=new Map(), stack=[]
  for(const {id:key,parentId,projectId,title,status} of s.threads){
    if(!id(key)||rows.has(key)||!(projectId===null||id(projectId))||
       typeof title!=='string'||typeof status!=='string') throw TypeError('Invalid thread row')
    while(stack.length&&stack.at(-1)!==parentId) stack.pop()
    if(parentId!==null&&(!stack.length||rows.get(parentId).projectId!==projectId))
      throw TypeError('Expected authorized preorder within a project')
    rows.set(key,{id:key,parentId,projectId,title,status})
    stack.push(key)
  }
  return rows
}

// The host supplies an already authorized projection. No network or write commands.
export function mountThreads(root,initialSnapshot,{onSelect=()=>{}}={}){
  if(typeof onSelect!=='function'||mounted.has(root)) throw TypeError('Invalid or mounted thread root')
  const initial=projection(initialSnapshot)
  const generation=initialSnapshot.generation
  let live=true, revision=-1, rows=new Map()
  const cards=new Map()
  for(const row of root.children){
    if(row.dataset.nova!=='Thread'||row.children.length!==3||
       !row.matches('[data-key]')||!row.children[0].matches('button[type=button]')||
       !row.children[1].matches('button[type=button]')||!row.children[2].matches('span'))
      throw TypeError('Expected a read-only thread row')
  }
  root.classList.add('nova-threads')
  const view=tree(root,{create,render,disclose,select(key){if(live&&rows.has(key)) onSelect(key)}})
  function show(card){
    const row=rows.get(card.id)
    if(!row){
      card.button.onclick=null
      card.button.textContent=''
      card.status.textContent=''
      card.node.textContent='Поток недоступен'
      return false
    }
    card.button.textContent=card.label||row.title
    card.button.setAttribute('aria-expanded',String(card.open))
    card.status.hidden=!card.open
    card.status.textContent=row.status
    return true
  }
  function apply(next,rev){
    view.update(rev,[...next.values()])
    rows=next
    revision=rev
    for(const [key,card] of cards) if(!show(card)) cards.delete(key)
    return true
  }
  const renderBlock=blocks({thread({id,key,label}){
    const previous=cards.get(key)
    const open=previous?.id===id&&previous.open
    if(previous){
      previous.button.onclick=null
      previous.node.replaceChildren()
      cards.delete(key)
    }
    const node=element('span'),button=element('button'),status=element('span')
    node.className='nova-thread-card'
    node.append(button,status)
    const card={id,label,node,button,status,open}
    if(show(card)){
      button.onclick=()=>{
        const action=disclose(card.open,'Toggle')
        if(action!=='Keep') card.open=action==='Show'
        show(card)
      }
      cards.set(key,card)
    }
    return node
  }})
  apply(initial,initialSnapshot.revision)
  mounted.set(root,true)
  return {
    update(snapshot){
      if(!live||snapshot?.generation!==generation||snapshot.revision<=revision) return false
      return apply(projection(snapshot),snapshot.revision)
    },
    renderThreadBlock(input){
      if(!live) throw Error('Unmounted thread root')
      return renderBlock({...input,version:1})
    },
    destroy(){
      if(!live) return
      live=false
      view.destroy()
      rows.clear()
      for(const card of cards.values()) show(card)
      cards.clear()
      root.replaceChildren()
      root.classList.remove('nova-threads')
      root.removeAttribute('role')
      root.removeAttribute('tabindex')
      mounted.delete(root)
    }
  }
}
