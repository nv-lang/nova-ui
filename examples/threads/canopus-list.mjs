import {nativeRows,keepViewport} from './native-rows.js'
import {loadDecision} from './alula/index.mjs'
import indicator from './indicator.mjs'

const decide = loadDecision(indicator)
const glyphs = new Set(['done','running','silent','permission','question','error'])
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
  const locate=el=>el.matches('.session-item[data-thread-menu-id]:focus-visible')?el.dataset.threadMenuId:null
  const resolve=id=>port.querySelector('.session-menu,.session-rename')?null:Array.from(port.querySelectorAll('.session-item[data-thread-menu-id]'))
    .find(el=>el.dataset.threadMenuId===id)
  function rebuild(commit){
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
    if(!item){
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
  return {rebuild,flat}
}
