// These are the caller's requirements, deliberately independent of the trees.
export function taskPolicies(api,{permit,evidence,attempt}) {
  return Object.freeze({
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
    attempt:api.session(attempt,'TaskAttempt','Draft',
      {save:'id',overwrite:'id',beginTask:'id',leave:'id',close:'id',confirm:'',cancel:'',dispatch:'',
        unsent:'',lost:'',queued:'',observed:'',accepted:'turn',committed:'',refused:''},
      'Draft Asking Ready Waiting Deferred Checking Observed AskingChange ReadyChange WaitingChange CheckingChange ObservedChange','Cancelled Unsent Started Completed Refused',
      ['operation','attempt','turnId'].map(name=>({name,type:'str'})))
  })
}
