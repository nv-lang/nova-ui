// Exercise an unmodified view or its temporary adapter on exactly the same data.
import {daemonAuthority} from './assets/daemon-policy.mjs'
const mode=location.search.substring(1)
const {createDaemonSettings}=await import(mode==='original'?'./native/reference.js':'./native/daemon-settings.js')
const app=window.lab={}
const log=[], calls=[], events=[], confirmations=[], lookups=[], deferred=[], refreshes=[]
let source, current, dialog, count=0, draft, tick, fakeInterval, once
const win=window
const originalSet=win.setInterval.bind(win), originalClear=win.clearInterval.bind(win)
win.setInterval=(fn,ms,...args)=>{
  if (ms!==3000) return originalSet(fn,ms,...args)
  if (tick) throw Error('Overlapping daemon refresh intervals')
  tick=fn
  return fakeInterval=Symbol()
}
win.clearInterval=token=>{
  if (token===fakeInterval) tick=null
  else originalClear(token)
}
win.confirm=prompt=>{
  confirmations.push(prompt)
  const effect=once
  once=null
  effect?.()
  return true
}
const prototype={
  id:'one',name:'Удалённый',registration:'r1',actionRevision:1,status:'online',
  phase:'active',transport:'direct',update_mode:'hub',hub:'https://hub.example',platform:'linux',cwd:'/work',
  target_build:'1.2.4',build:'1.2.3',last_contact:1750000000000,
  agents:[{id:'x',label:'Пример',available:true},{id:'y',label:'Резервный',available:false}],
  advertised_capabilities:['workspace','remote_turn','plugin'],
  capability_ceiling:['workspace','remote_turn'],approved_capabilities:['remote_turn'],
  grants:{Update:true,Policy:true,Reissue:true,Revoke:true}
}
const presets={
  none:[],
  local:[{...prototype,id:'local',update_mode:'hub-binary'}],
  normal:[prototype],
  lost:[{...prototype,status:'offline',reason:'Нет связи'}],
  direct:[{...prototype,status:'expired',phase:'pending',host:'linux.example',port:9050,hub:'',update_mode:'manual'}],
  hub:[{...prototype,status:'refused',phase:'pending'}],
  catalog:['online','offline','checking','pending','expired','refused','revoked'].map((status,i)=>({
    ...prototype,status,id:'id-'+i,phase:i===5?'pending':'active',name:'Служба '+(i+1),
    agents:[{id:'a'+i,label:'Агент '+i,available:i%2===0}]
  })),
  long:[{...prototype,name:'ДлинноеНазвание'.repeat(16),
    agents:[{id:'z',label:'НедоступнаяМодель'.repeat(11),available:false}]}],
  progress:[{...prototype,update:{phase:'downloading',size:250,offset:124,version:'1.2.4'}}],
  set:[prototype,{...prototype,id:'two',name:'Другой',registration:'r2'}]
}
source={complete:true,generation:'g1',revision:0,allowIssue:true,issueRevision:0,daemon_details:[],
  relay:{address:'relay.example',origin:'https://hub.example',status:'online'}}
function set(name='normal',extra={}) {
  source={...source,revision:source.revision+1,daemon_details:structuredClone(presets[name]),...extra}
}
function change(patch) {
  if (!source.daemon_details[0]) throw Error('Expected daemon')
  source={...source,revision:source.revision+1,
    daemon_details:[{...source.daemon_details[0],...patch},...source.daemon_details.slice(1)]}
}
function publish(packet=source) {
  current.render(packet.daemon_details,packet.relay,packet)
}
function result(action,body) {
  calls.push([action,structuredClone(body)])
  return action==='issue' ? {id:body.id,enroll_key:'TEST-ONLY',enroll_port:9021,expires_at:Date.now()+60000} : {ok:true}
}
const authority=daemonAuthority({
  read:()=>source,
  lookup:async address=>{
    lookups.push(address)
    const item=app.evidence
    if (item==='hold') return new Promise(resolve=>{app.evidenceReady=value=>resolve({address,...value})})
    return item && {address,...item}
  }
})
function bind(){
  current=createDaemonSettings(document,{
    authority:mode==='guarded'?authority:undefined,
    async refresh(){
      count++
      if (app.offline) throw Error('simulated')
      const packet=structuredClone(source)
      if (app.delay) return new Promise(resolve=>refreshes.push(()=>resolve(packet)))
      return packet
    },
    async mutate(action,input,attempt){
      if (!attempt) return result(action,input)
      const {commit,address}=attempt
      events.push([action,address])
      const effect=(name,body,a)=>({address:a,status:'accepted',result:result(name,body)})
      if (app.pause==='before') await new Promise(resolve=>deferred.push(resolve))
      const reply=commit(effect)
      if (app.reenter) log.push(commit(effect).status)
      if (app.pause==='after') await new Promise(resolve=>deferred.push(resolve))
      if (app.outcome==='lost') return null
      if (app.outcome==='throw') throw Error('late private error')
      if (app.outcome==='foreign') return {...reply,address:{...address,requestId:'other'}}
      return reply
    }
  })
  dialog=document.querySelector('.daemon-settings')
}
bind()
Object.assign(app,{
  presets,calls,log,events,confirmations,lookups,refreshes,deferred,set,change,publish,bind,
  snapshot:()=>structuredClone(source),
  generation:generation=>{source={...source,generation,revision:1}},
  rights:(action,value)=>change({grants:{...source.daemon_details[0].grants,[action]:value}}),
  before:fn=>{once=fn},
  open:(options={})=>current.open(options),
  close:()=>dialog.close(),
  destroy:()=>current.destroy(),
  tick:()=>tick(),
  running:()=>!!tick,
  count:()=>count,
  stale:()=>{draft=dialog.querySelector('.daemon-entry button')},
  fireStale:()=>draft.dispatchEvent(new Event('click')),
  ready:true
})
