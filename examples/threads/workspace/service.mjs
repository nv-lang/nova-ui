// The only backend used by the workspace example. The supplied fetch port
// never delegates to the browser. Its state belongs to this instance.
import {createProjectsApi} from './native/projects-api.js'
import {projectPayload,makeFolder} from './native/projects.js'

export const path='/repo'
export const trunk='refs/heads/main'
export const topic='refs/heads/topic'
export const remoteRef='refs/remotes/origin/release/v1'
export const diff=(text='Новая строка',file='src/item.nv')=>({
  patch:['diff --git a/'+file+' b/'+file,'--- a/'+file,'+++ b/'+file,
    '@@ -1 +1 @@','-Старая строка','+'+text,''].join('\n')
})

export function exampleService(log) {
  const pending=[],holds=new Set(),projects=new Map(),checkouts=new Map()
  function request(kind,args,make) {
    log.push([kind,...structuredClone(args)])
    if (!holds.has(kind)) return Promise.resolve(make())
    return new Promise((resolve,reject)=>pending.push({kind,
      reply:value=>resolve(value===undefined?make():value),error:()=>reject(Error('Unavailable'))}))
  }
  const files=path=>({path,parent:path?'':null,entries:(path?['Архив','Документы','Снимки']:['repo','test'])
    .map(name=>({name,dir:true})),recent:[]})
  const git={is_repo:true,branch:'main',sources:[trunk,topic,remoteRef],path,worktrees:['/reuse']}
  let serial=0
  const service={pending,holds,projects,checkouts,git,post:'ok',put:'ok',delete:'refused',ready:true}
  async function send(url,{method,body}) {
    const uri=new URL(url,'http://example.invalid/')
    const fields=uri.pathname.split('/').map(decodeURIComponent)
    const target=uri.searchParams.get('path')||''
    const payload=body?JSON.parse(body):null
    const [,,type,project,operation,daemon]=fields
    const kind=method!=='GET'?method:fields.at(-1)
    const answer=(body,status=200)=>({body,status})
    const response=await request(kind,[url,payload],()=>{
      if (kind==='list' || kind==='folders') return answer(files(target))
      if (kind==='checkout') return answer({path:target})
      if (kind==='git') return answer({...service.git,path:uri.searchParams.get('reuse')||path})
      if (type!=='projects') throw Error('Unexpected resource '+url)
      if (method==='POST') {
        if (service.post==='refused') return answer({},403)
        const id='fedcba'+(++serial).toString(16).padStart(6,'0')
        projects.set(id,{...payload,id})
        if (service.post==='lost') return null
        return answer(service.post==='empty'?{}:service.post==='broken'?null:{id},201)
      }
      if (method==='PUT') {
        if (service.put==='refused') return answer({},403)
        const assigned=checkouts.get(project)??{}
        assigned[daemon]={path:payload.path}
        checkouts.set(project,assigned)
        if (service.put==='lost') return null
        if (service.put==='unlock') return answer({},500)
        if (service.put==='broken') return answer(null)
        return answer({path:payload.path})
      }
      if (method==='DELETE') {
        if (service.delete==='refused') return answer({},403)
        projects.delete(project)
        checkouts.delete(project)
        return answer({})
      }
      if (operation==='checkouts') return answer(checkouts.get(project)??{})
      if (operation==='agent-profiles') return answer([])
      if (!project) return answer({projects:[...projects.values()]})
      return projects.has(project)?answer(projects.get(project)):answer({},404)
    })
    if (!response) throw Error('No response')
    const {body:data,status=200}=response
    return {ok:status>=200 && status<300,status,json:async()=>{
      if (data===null) throw SyntaxError('Truncated JSON')
      return data
    }}
  }
  const api=createProjectsApi(()=>send)
  // The synthetic adapter marks only a known pre-write refusal.
  const mark=result=>result.status===403?{...result,refused:true}:result
  const operations={
    post:async({canonical,name},local)=>mark(await api.create(projectPayload({name,
      folders:local?[makeFolder({path:canonical,worktree:false})]:[],env:''}))),
    put:async(id,daemon,path)=>mark(await api.saveCheckout(id,daemon,path,'')),
    project:api.get,checkouts:api.checkouts
  }
  return Object.assign(service,{api,operations,
    fetchDiff:(trace,file)=>request('diff',[trace,file],()=>diff()),
    reviewDiff:(trace,action)=>request('review',[trace,action],()=>({error:'Только чтение'})),
    release(index=-1,value) {
      const [call]=pending.splice(index,1)
      if (!call) throw Error('Expected a pending read')
      if (value==='error') call.error()
      else call.reply(value)
    }})
}
