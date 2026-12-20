// The expected interface is a host contract, independent of the supplied trees.
export function railPolicies(api,{read,reply,turn}) {
  return Object.freeze({
    turn:api.table(turn,'TurnRange','TurnAction',{
      Owner:'Current Replaced Closed',Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',
      Prior:'Missing Open Closed Evicted',Incoming:'Open Closed Invalid',Body:'Same Different',Edge:'Same Different',
      TurnAction:'Drop Purge Block Refresh Check Store Seal Keep'
    }),
    read:api.session(read,'RailRead','Reserved',
      {dispatch:'',reply:'',replace:'',revoke:'',unknown:'',timeout:'',unsent:'',offline:''},
      'Reserved Waiting Draining','Delivered Discarded Cancelled Abandoned',[]),
    reply:api.table(reply,'RailReply','RailAction',{
      Owner:'Current Replaced Closed',Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',
      Evidence:'Exact Ambiguous Invalid',Order:'First Newer Equal Older Unknown',Content:'Identical Different',
      RailAction:'Drop Purge Block Refresh Check Keep Advance Publish'
    })
  })
}
