// Only synthetic records, constructed in memory. No project, credential or live trace.
export function turn(n,{from=10*n,to=0,trace='s',body='Ход '+n}={}) {
  const at=1788854340000+n
  return {kind:'turn_request',trace,id:'req-'+n,step:3*n,time:at,input:{
    session:trace,turn:n,at,agent:'codex',cwd:'/demo',mode:'interactive',route:'interactive',
    model:'local',effort:'',label:'Запрос '+n,
    parts:[{kind:'owner_message',title:'Сообщение владельца',text:body,chars:body.length,
      approx_tokens:Math.ceil(body.length/4),truncated:false}],
    tools:{hub:[],agent:[],commands:[]},mcp:[],raw_ref:{file:'acp.jsonl',from_line:from,to_line:to}
  }}
}
export function machine(step,trace='s',state='Waiting') {
  return {kind:'machine_state',trace,id:'snapshot-'+step,time:1788854340000+step,step,
    input:{machine:'Conversation',table:'dialog',state,since:1788854330000,started:true,
      last_input:{kind:'message'},data:{phase:'review'},journal:[{at:1788854330000,code:'begin',note:'Принят запрос'}]}}
}
export function budget(trace='s',total=1234) {
  return {kind:'thread_budget',trace,id:'budget',step:0,time:1788854340000,
    input:{mode:'own',limit:5000,default_limit:10000,total,enabled:true,unknown:false,queued:0}}
}
