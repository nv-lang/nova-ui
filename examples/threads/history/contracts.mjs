// Contracts belong to this consumer. They are checked on the archived
// machine trees before the loader or a row can cause an effect.
export function historyPolicies({table,session},{response,opening,page,projection}) {
  return Object.freeze({
    response:table(response,'HistoryResponse','HistoryAction',{
      Scope:'Current Stale Denied',Kind:'Preview Full Delta Unchanged Earlier',
      Validity:'Valid Invalid',Baseline:'Same Different Missing',Cursor:'Advance Last Repeated',
      HistoryAction:'Forget Drop Reject Refresh Stage Replay Append Keep Merge Finish'
    },{scope:'Scope',kind:'Kind',dataStatus:'Validity',base:'Baseline',cursor:'Cursor'}),
    openings:session(opening,'HistoryOpening','Idle',{
      begin:'value',warm:'',preview:'',bypass:'',request:'',unavailable:'',reload:'',
      publish:'',offline:'',resume:'',cancel:'',revoke:''
    },'Idle Previewing Warming Ready Reading Interrupted','Current Cancelled Revoked'),
    pages:session(page,'SearchPage','Idle',{
      read:'',wait:'',partial:'',complete:'',fail:'',retry:'',cancel:''
    },'Idle Reading Waiting Indexing','Done Failed Cancelled'),
    projection:table(projection,'HistoryProjection','Projection',{
      Scope:'Current Stale Denied',Kind:'Message Command',Receipt:'Open Received Accepted Budget Rejected',
      Match:'Absent Direct Mapped Conflict',Projection:'Hidden Check Keep Link Dismiss'
    },{scope:'Scope',kind:'Kind',receipt:'Receipt',link:'Match'})
  })
}
