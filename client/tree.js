import {keyedList} from './keyed-list.js'

// One preorder list keeps the same DOM owner even when a node changes parent.
export function tree(root,{create,render,select,move,choose,disclose}) {
  const movable=typeof move==='function' && typeof choose==='function'
  root.setAttribute('role','tree')
  let current=null
  function focusRow(el,focus=true){
    for(const n of root.children) n.tabIndex=n===el?0:-1
    current=el?.dataset.key??null
    if(focus) (el??root).focus({preventScroll:true})
  }
  root.tabIndex=-1
  let rows=[], byId=new Map(), selected=null, drag=null, filter=''
  const folded=new Set()
  const list=keyedList(root,{key:r=>r.id,create,mount(){},patch({el},row){render(el,row)}})
  const node=id=>Array.from(root.children).find(n=>n.dataset.key===id)
  function paint(restore=root.contains(root.ownerDocument.activeElement)){
    const visible=new Set()
    for(const r of rows){
      if(filter && !r.title.toLowerCase().includes(filter)) continue
      for(let p=r;p && !visible.has(p.id);p=byId.get(p.parentId)) visible.add(p.id)
    }
    const hidden=new Set(), groups=new Map(), branches=new Set(rows.map(r=>r.parentId))
    for(const el of root.children){
      const id=el.dataset.key, r=byId.get(id)
      el.hidden=!visible.has(id)||(!filter&&(hidden.has(r.parentId)||folded.has(r.parentId)))
      if(el.hidden) hidden.add(id)
      const [toggle,label]=el.querySelectorAll('button')
      const branch=branches.has(id) && (!filter||rows.some(x=>x.parentId===id&&visible.has(x.id)))
      for(const button of el.querySelectorAll('button')) button.tabIndex=-1
      if(!el.hidden){
        if(!groups.has(r.parentId)) groups.set(r.parentId,[])
        groups.get(r.parentId).push(el)
      }
      toggle.disabled=!branch||!!filter
      toggle.textContent=branch?(folded.has(id)&&!filter?'▸':'▾'):'·'
      toggle.setAttribute('aria-label','Раскрытие '+r.title)
      if(branch) toggle.setAttribute('aria-expanded',String(!!filter||!folded.has(id)))
      else toggle.removeAttribute('aria-expanded')
      label.setAttribute('aria-pressed',String(id===selected))
      el.setAttribute('role','treeitem')
      el.setAttribute('aria-label',r.title+(r.status?' · '+r.status:''))
      el.setAttribute('aria-selected',String(id===selected))
      if(branch) el.setAttribute('aria-expanded',toggle.getAttribute('aria-expanded'))
      else el.removeAttribute('aria-expanded')
      el.setAttribute('aria-level',String(r.depth+1))
      el.style.setProperty('--depth',r.depth)
      el.draggable=movable
    }
    for(const siblings of groups.values()) siblings.forEach((el,i)=>{
      el.setAttribute('aria-posinset',String(i+1))
      el.setAttribute('aria-setsize',String(siblings.length))
    })
    let target=node(current)
    while(target?.hidden) target=node(byId.get(target.dataset.key).parentId)
    focusRow(target??Array.from(root.children).find(n=>!n.hidden),restore)
  }
  function update(rev,items) {
    if(!Number.isSafeInteger(rev)||rev<0) throw TypeError('Bad revision')
    if(rev<=list.revision) return false
    const map=new Map(), stack=[]
    for(const item of items){
      if(!item.id||typeof item.id!=='string'||map.has(item.id)||typeof item.title!=='string') throw TypeError('Bad tree row')
      while(stack.length && stack.at(-1)!==item.parentId) stack.pop()
      if(!stack.length && item.parentId!==null) throw TypeError('Expected preorder')
      map.set(item.id,{...item,depth:stack.length})
      stack.push(item.id)
    }
    const next=[...map.values()]
    const restore=root.contains(root.ownerDocument.activeElement)
    while(current && !map.has(current)) current=byId.get(current)?.parentId
    list.update(rev,next)
    byId=map; rows=next; drag=null
    for(const id of folded) if(!map.has(id)) folded.delete(id)
    if(!map.has(selected)) selected=null
    paint(restore)
    return true
  }
  function expandPath(id){
    for(let p=byId.get(id);p;p=byId.get(p.parentId)) folded.delete(p.id)
    paint()
  }
  function destinations(id){
    const blocked=new Set([id])
    for(const r of rows) if(blocked.has(r.parentId)) blocked.add(r.id)
    return rows.filter(r=>!blocked.has(r.id))
  }
  const controller=new AbortController()
  function on(type,fn){
    root.addEventListener(type,e=>{
      const el=e.target.closest('[data-key]')
      if(el?.parentElement===root) fn(e,el,el.dataset.key)
    },{signal:controller.signal})
  }
  on('focusin',(e,el,id)=>{if(id!==current) focusRow(el,false)})
  on('click',(e,el,id)=>{
    focusRow(el)
    const [toggle,label,more]=el.querySelectorAll('button')
    const button=e.target.closest('button')
    if(button===label){selected=id;paint();select(id)}
    if(movable&&button===more) choose(id,destinations(id))
    if(button===toggle){
      const action=disclose(!folded.has(id),'Toggle')
      if(action==='Hide') folded.add(id)
      if(action==='Show') folded.delete(id)
      paint()
    }
  })
  on('keydown',(e,el,id)=>{
    const visible=Array.from(root.children).filter(n=>!n.hidden)
    const i=visible.indexOf(el), [toggle]=el.querySelectorAll('button')
    let target
    switch(e.key){
      case 'Enter': case ' ':
        if(e.target!==el) return
        e.preventDefault()
        el.querySelectorAll('button')[1].click()
        return
      case 'ArrowDown': target=visible[i+1]; break
      case 'ArrowUp': target=visible[i-1]; break
      case 'Home': target=visible[0]; break
      case 'End': target=visible.at(-1); break
      case 'ArrowLeft':
        if(!toggle.disabled&&!folded.has(id)) toggle.click()
        else target=node(byId.get(id).parentId)
        break
      case 'ArrowRight':
        if(!toggle.disabled){
          if(folded.has(id)) toggle.click()
          else target=visible[i+1]
        }
        break
      default:return
    }
    e.preventDefault()
    if(target) focusRow(target)
  })
  function clear(){for(const el of root.children) delete el.dataset.drop}
  if(movable) on('dragstart',(e,el,id)=>{
    drag={id,revision:list.revision,allowed:new Set(destinations(id).map(r=>r.id))}
    e.dataTransfer.setData('text/plain',id)
    e.dataTransfer.effectAllowed='move'
  })
  if(movable) on('dragend',()=>{drag=null;clear()})
  if(movable) for(const type of ['dragover','drop']) on(type,(e,el,id)=>{
    clear()
    if(!drag?.allowed.has(id)) return
    e.preventDefault()
    const rect=el.getBoundingClientRect(), f=(e.clientY-rect.top)/rect.height
    const zone=f<.25?'before':f>.75?'after':'inside'
    if(type==='dragover'){el.dataset.drop=zone;return}
    const r=byId.get(id), siblings=rows.filter(x=>x.parentId===r.parentId&&x.id!==drag.id)
    const next=siblings[siblings.indexOf(r)+1]
    const source=drag
    drag=null
    move(source.id,zone==='inside'?id:r.parentId,zone==='inside'?null:zone==='before'?id:next?.id??null,source.revision)
  })
  return {update,expandPath,search(text){filter=text.trim().toLowerCase();paint()},
    get selected(){return selected},destroy(){controller.abort();list.destroy()}}
}
