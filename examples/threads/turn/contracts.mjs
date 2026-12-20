// The consumer declares the vocabulary independently of the loaded trees.
const address={
  Owner:'Current Replaced Closed',
  Access:'Allowed Denied Unknown',
  Target:'Same Changed Unproved',
  Intent:'Cancel Steer'
}
export function turnPolicies(api,{permit,evidence,attempt}) {
  return Object.freeze({
    permit:api.table(permit,'TurnPermit','TurnAction',{
      ...address,Stop:'Free Pending Unknown',Correction:'Free Pending Unknown',Gate:'Both StopOnly Unavailable',
      TurnAction:'Drop Purge Block Refresh Wait Check Invalid Cancel Steer'
    }),
    evidence:api.table(evidence,'TurnEvidence','TurnFinding',{
      ...address,Proof:'Pending Absent Ended Stopped Accepted Refused Conflict',Editor:'Same Changed Inactive',
      TurnFinding:'Drop Purge Block Check Wait Observe Reject Stopped AcceptClear AcceptKeep'
    }),
    attempt:api.session(attempt,'TurnAttempt','Draft',{
      stop:'ticket',steer:'ticket',withdraw:'',dispatch:'',unsent:'',lost:'',ended:'',stopped:'',accepted:'',refused:''
    },'Draft StopReady StopWaiting StopChecking StopObserved SteerReady SteerWaiting SteerChecking SteerObserved',
      'Withdrawn Unsent Stopped Accepted Refused',[{name:'operation',type:'str'},{name:'binding',type:'str'}])
  })
}
