// Local demonstration only. Effects change a private copy until reload.
import {daemonAuthority} from './daemon-policy.mjs'

export function exampleDaemons() {
  const prototype={
    phase:'active',status:'online',platform:'linux',transport:'direct',registration:'start',
    actionRevision:1,build:'0.3.1',target_build:'0.3.2',last_contact:1788854400000,
    advertised_capabilities:['remote_turn','workspace','skills'],
    capability_ceiling:['remote_turn','workspace'],approved_capabilities:['remote_turn'],
    agents:[{id:'nova',label:'Nova',available:true},{id:'studio',label:'Studio',available:false}],
    grants:{Policy:true,Reissue:true,Revoke:true,Update:true}
  }
  let data={generation:'fixture',revision:1,complete:true,allowIssue:true,issueRevision:1,
    relay:{address:'relay.example',origin:'https://relay.example',status:'online'},
    daemon_details:[
      {...prototype,id:'local',update_mode:'hub-binary',host:'localhost',port:9010},
      {...prototype,id:'build',name:'Сборка',update_mode:'hub',hub:'https://build.example',cwd:'/work'},
      {...prototype,id:'backup',name:'Резерв',update_mode:'manual',host:'backup.example',port:9020,
        target_build:'',agents:[],status:'expired',phase:'pending'}
    ]}
  const authority=daemonAuthority({read:()=>data,lookup:async()=>null})
  async function mutate(action,input,attempt) {
    return attempt.commit((method,body,address)=>{
      const next=structuredClone(data)
      const row=next.daemon_details.find(d=>d.id===body.id)
      let result={ok:true}
      if (method==='issue') {
        result={id:body.id,expires_at:Date.now()+60000,enroll_port:body.port??9020,
          enroll_key:'Демонстрация. Подключение отключено.'}
      } else {
        if (method==='update') row.build=body.version
        if (method==='revoke') {
          row.status='revoked'
          row.phase='revoked'
        }
        if (method==='capabilities') {
          row.capability_ceiling=body.capability_ceiling
          row.approved_capabilities=body.approved_capabilities
        }
        row.actionRevision++
        next.revision++
        data=next
      }
      return {address,status:'accepted',result}
    })
  }
  return {authority,refresh:async()=>structuredClone(data),mutate}
}
