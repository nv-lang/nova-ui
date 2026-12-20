// The consumer owns the contracts and compiles them once per bundle.
export function compileAnswers({table,session},{route,grant,attempt}) {
  const action=table(route,'AnswerRoute','AnswerAction',{
    Gate:'Open Denied Unavailable',Target:'Current Replaced Expired',
    Submission:'Idle Pending Unknown Finished',Intent:'Submit Skip',
    Content:'Next Ready Missing',AnswerAction:'Hide Disabled Check Skip Next Focus Send'
  })
  const permission=table(grant,'GrantScope','GrantAction',{
    Decision:'Once Remember Decline',Authority:'Granted Denied Unknown',Binding:'Same Changed',
    Expiry:'Active Expired',Consent:'Single Explicit Missing',Lifetime:'Bound Unbounded',
    Operation:'Create Use',GrantAction:'Block Reject AllowOnce Store Reuse'
  })
  const attempts=session(attempt,'AnswerAttempt','Open',{
    pick:'value',edit:'value',claim:'value',answer:'',skip:'',once:'',remember:'',decline:'',
    reject:'',accept:'',doubt:'',absent:'',cancel:'',expire:''
  },'Open Pending Checking','Committed Expired Cancelled',
    ['choice','text','binding','mode'].map(name=>({name,type:'str'})))
  return Object.freeze({action,permission,attempts})
}
