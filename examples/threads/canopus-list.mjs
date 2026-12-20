import {nativeForest} from './native-forest.js'
import {nativeRows,keepViewport} from './native-rows.js'
import {loadDecision} from './alula/index.mjs'
import priority from './priority.mjs'
import indicator from './indicator.mjs'

const decide = loadDecision(indicator)
const glyphs = new Set(['done','running','silent','permission','question','error'])
const pick=loadDecision(priority)
function glyphName(value){
  if(!glyphs.has(value)) throw TypeError('Unknown branch glyph')
  return value[0].toUpperCase()+value.slice(1)
}
export function pickGlyph(current,incoming){
  const result=pick({current:glyphName(current),incoming:glyphName(incoming)})
  if(result.name==='Replace') return incoming
  if(result.name==='Keep') return current
  throw TypeError('Unknown branch priority choice')
}
const merges = new Set(['done','ready','unmerged'])
export function indicatorStatus(glyph, merge, mailCount, unread){
  if (!glyphs.has(glyph) || (merge !== null && !merges.has(merge?.kind)) ||
      !Number.isSafeInteger(mailCount) || mailCount < 0 || typeof unread !== 'boolean')
    throw TypeError('Invalid Canopus indicator facts')
  const result = decide({glyph:glyph==='done'?'Done':'Other',
    merge:merge===null?'Absent':'Present',notice:mailCount>0||unread?'Present':'Absent'})
  switch(result.name){
    case 'Glyph': return glyph
    case 'Merge': return merge.kind
    case 'Unread': return 'unread'
    case 'Idle': return 'idle'
    default: throw TypeError('Unknown indicator choice')
  }
}

export function canopusLists(doc,port){
  let lists=new Map(), version=0, next=null
  const ids=new WeakMap()
  let edit=null
  const locate=el=>el.matches('.session-item[data-thread-menu-id]:focus-visible')?el.dataset.threadMenuId:null
  const resolve=id=>port.querySelector('.session-menu,.session-rename')?null:Array.from(port.querySelectorAll('.session-item[data-thread-menu-id]'))
    .find(el=>el.dataset.threadMenuId===id)
  function rebuild(commit){
    const active=doc.activeElement
    edit=port.contains(active)&&active.matches('.session-rename') ? {
      key:ids.get(active.closest('li')), text:active.value, start:active.selectionStart,
      end:active.selectionEnd, direction:active.selectionDirection, left:active.scrollLeft
    } : null
    version++
    next=new Map()
    try{
      keepViewport(port,locate,resolve,commit)
      for(const [key,item] of lists) if(!next.has(key)) item.controller.destroy()
      lists=next
    } finally { next=null }
  }
  function flat(group,rows,render){
    if(!next || next.has(group) || !rows.length || rows.some(row=>row.depth!==0||row.kids)) return null
    let item=lists.get(group)
    if(!item?.list){
      item?.controller.destroy()
      const list=doc.createElement('ul')
      list.className='group-list'
      const controller=nativeRows(list,{
        key:x=>x.data.session.id,shell:()=>doc.createElement('li'),
        render:x=>x.render(x.data)
      })
      item={list,controller}
    }
    item.controller.update(version,rows.map(data=>({data,render})))
    next.set(group,item)
    return item.list
  }
  function mark(item,id){
    ids.set(item,id)
  }
  function forest(group,list){
    if(!next || next.has(group)) return list
    const old=lists.get(group)
    if(old?.list) old.controller.destroy()
    const item=(old?.list ? null : old)??{controller:nativeForest({
      key:li=>ids.get(li),children:li=>li.querySelector(':scope > ul.thread-children')
    })}
    item.controller.update(version,list)
    next.set(group,item)
    return list
  }
  // Call after the host has created, focused and initialized its new input.
  function afterRender(){
    const saved=edit
    edit=null
    const active=doc.activeElement
    if(saved?.key && port.contains(active) && active.matches('.session-rename') &&
       ids.get(active.closest('li'))===saved.key && active.value===saved.text){
      active.setSelectionRange(saved.start,saved.end,saved.direction)
      active.scrollLeft=saved.left
    }
  }
  return {rebuild,flat,mark,forest,afterRender}
}
