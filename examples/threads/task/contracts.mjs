// These are the caller's requirements, deliberately independent of the trees.
export function taskPolicies(api,{permit,evidence,attempt,choice,question,route,watch}) {
  return Object.freeze({
    route:api.table(route,'RoutePermit','RouteAction',{
      Access:'Allowed Denied Unknown',
      Target:'Same Changed Unproved',
      Phase:'Pending Running Paused Done Skipped',
      Intent:'Open Pause Resume Complete Skip Reset',
      Kind:'Required Optional',
      RouteAction:'Block Refresh Reject Open Pause Resume Complete Skip Reset'
    }),
    watch:api.session(watch,'StageWatch','Fresh',
      {watch:'ticket',opened:'',paused:'',finished:'',skipped:''},
      'Fresh Pending Running Paused','Done Skipped',[{name:'address',type:'str'}]),
    permit:api.table(permit,'TaskPermit','TaskAction',{
      Owner:'Current Replaced Closed',Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',
      Flow:'Free Pending Unknown',Intent:'Save Start Leave Close',Basis:'Edited Conflict Ready Legacy Active Invalid',
      Consent:'Open Yes No',TaskAction:'Drop Purge Block Refresh Check Wait Cancel Invalid Confirm Save Start Leave Close'
    }),
    evidence:api.table(evidence,'TaskEvidence','TaskFinding',{
      Owner:'Current Replaced Closed',Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',
      Intent:'Save Start Leave Close',Proof:'Absent Delivery Committed Rejected Queued Conflict',
      Observation:'Matches Other Unknown',TaskFinding:'Drop Purge Block Check Wait Observe Queue Refuse Complete Started'
    }),
    choice:api.table(choice,'FinishChoice','FinishAction',{
      Owner:'Current Replaced Closed',Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',
      Stage:'Offer Answer',Gate:'Ready Early Unavailable',Choice:'None Skip Keep Merge Close Fast Full Invalid',
      FinishAction:'Drop Purge Block Refresh Reject Ask Dismiss MergeTask CloseTask FastRoute FullRoute'
    }),
    question:api.session(question,'FinishQuestion','Draft',
      {offer:'id',take:'id',expire:'',dismiss:'',reject:'',closed:'',mergeCalled:'',fastCalled:'',fullCalled:'',lost:''},
      'Draft Open Recorded','Expired Dismissed Rejected Closed MergeRequested FastRequested FullRequested Unknown',
      ['requestId','answerId'].map(name=>({name,type:'str'}))),
    attempt:api.session(attempt,'TaskAttempt','Draft',
      {save:'id',overwrite:'id',beginTask:'id',leave:'id',close:'id',confirm:'',cancel:'',dispatch:'',
        unsent:'',lost:'',queued:'',observed:'',accepted:'turn',committed:'',refused:''},
      'Draft Asking Ready Waiting Deferred Checking Observed AskingChange ReadyChange WaitingChange CheckingChange ObservedChange','Cancelled Unsent Started Completed Refused',
      ['operation','attempt','turnId'].map(name=>({name,type:'str'})))
  })
}
