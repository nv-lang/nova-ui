// Search only the supplied snapshot. The real index, transport and storage
// are absent. Ranking here is a deterministic demonstration for local data.
import {queryTokens,foldText,SEARCH_PAGE} from './native/search.js'
import {createSearchUi} from './native/search-ui.js'
import {searchHandlers} from './search-native.mjs'

export function localSearch(document,{ui,read,handlers,render,now}) {
  const timers={set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)}
  function index(url) {
    const query=new URL(url,'http://preview.invalid/').searchParams
    const terms=queryTokens(query.get('q')).map(foldText)
    const scope=query.get('scope')
    const sort=query.get('sort')
    const offset=Number(query.get('cursor'))||0
    const matches=value=>terms.every(word=>foldText(value).includes(word))
    const rows=[]
    for(const s of Object.values(read().model.sessions)) {
      if (s.draft || !!s.archived!==(scope==='archived')) continue
      const title=matches(s.name)
      const project=terms.length>0 && matches(s.project)
      const messages=s.messages.filter(m=>!m.inherited && ['agent','user'].includes(m.role) && m.text)
      const hit=terms.length && messages.find(m=>matches(m.text))
      if (!title && !project && !hit) continue
      rows.push({id:s.id,name:s.name,project:s.project,project_id:s.projectId,incarnation:s.incarnation,
        project_match:project,created:s.createdAt,updated:s.updatedAt,
        score:title?2:hit?1:0,
        excerpt:hit?{turn:hit.turn,role:hit.role,text:hit.text}:null})
    }
    const direction=query.get('dir')==='asc'?1:-1
    rows.sort((a,b)=>(sort==='relevance'?b.score-a.score||b.updated-a.updated:
      (a[sort]-b[sort])*direction)||a.id.localeCompare(b.id))
    const end=offset+SEARCH_PAGE
    return {items:rows.slice(offset,end),total:rows.length,next_cursor:end<rows.length?String(end):''}
  }
  return searchHandlers(createSearchUi,document,{
    ui,read:()=>read().model,handlers,render,requestHistory:()=>{},now,timers,
    context:()=>JSON.stringify([read().generation,read().revision]),
    access(item,scope) {
      const sessions=read().model.sessions
      const target=Object.hasOwn(sessions,item.id) && sessions[item.id]
      if (!target || target.draft || !!target.archived!==(scope==='archived') ||
          item.incarnation!==target.incarnation || item.project_id!==target.projectId) return null
      return {key:JSON.stringify([target.id,target.projectId,target.incarnation,target.permissionRevision]),gate:'Allowed'}
    },
    async fetchFn(url) {
      const data=index(url)
      return {ok:true,status:200,json:async()=>data}
    }
  })
}
