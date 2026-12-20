// These declarations are owned by the Canopus adapter, independently of
// the supplied trees. Each named machine is loaded once per bundle.
export function compileSource({table,session},{context,route,attempt}) {
  const transfer=table(context,'ContextChange','Transfer',{
    Destination:'Thread Draft Absent',Selection:'Direct Indirect',Route:'Planning Other',
    History:'Present Empty',Turn:'Cancelled Other',Difference:'Changed Same',Transfer:'Required Skip'
  },{target:'Destination',source:'Selection',route:'Route',history:'History',turn:'Turn',
     family:'Difference',model:'Difference',effort:'Difference'})
  const action=table(route,'SourceRoute','SourceAction',{
    Permit:'Allowed Denied Unavailable Stale',Intent:'Choose Resume',Prior:'Idle Preparing Unknown',
    Readiness:'Ready Busy Interrupt',Transfer:'Required Skip',SourceAction:'Stop Wait Remember Defer Hold Select Apply'
  })
  const attempts=session(attempt,'SourceAttempt','Chosen',{
    begin:'value',reserve:'',issue:'',direct:'',abandon:'',doubt:'',switched:'',
    received:'',sourceDenied:'',messageDenied:'',absent:''
  },'Chosen Preparing Reserved Sent Checking AwaitMessage AwaitSource NoSource NoMessage Switching CheckingSource',
    'NotSent Rejected Complete SelectedOnly DeliveredOnly Selected',[{name:'attempt',type:'str'}])

  function contextFor(normalize,s,source) {
    const difference=value=>value?'Changed':'Same'
    const facts={
      target:!s?'Absent':s.draft?'Draft':'Thread',
      source:source?.family?'Direct':'Indirect',
      route:normalize(s?.route)==='planning'?'Planning':'Other',
      history:s?.messages?.some(m=>m.role==='user')?'Present':'Empty',
      turn:s?.state==='cancelled'?'Cancelled':'Other',
      family:difference(source?.family!==s?.agent),
      model:difference(source?.model && source.model!==(s?.source?.model||s?.options?.modelId)),
      effort:difference((source?.effort||'')!==(s?.source?.effort||s?.options?.effort||''))
    }
    return transfer(facts).name
  }

  function decide(native,s,source,{intent,permit,prior,busy,interrupt}) {
    return action({intent,permit,prior,readiness:busy?'Busy':interrupt?'Interrupt':'Ready',
      transfer:contextFor(native.normalizeRoute,s,source)}).name
  }
  return Object.freeze({contextFor,decide,attempts})
}
