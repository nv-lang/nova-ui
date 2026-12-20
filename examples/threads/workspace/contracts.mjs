// The application fixes names independently of the supplied artifacts.
export function workspacePolicies(api, trees) {
  const read=api.table(trees.read,'WorkspaceRead','ReadAction',{
    Stage:'Start Reply Reuse',Address:'Current Replaced Closed',Access:'Allowed Denied Unknown',
    Version:'Same Changed',Outcome:'Missing Complete Empty Truncated Error Invalid',
    ReadAction:'Drop Purge Block Refresh Fetch Show Blank Partial Failure'
  })
  const permit=api.table(trees.permit,'ProjectPermit','ProjectAction',{
    Operation:'Create Bind Repair Inspect Select',Owner:'Current Replaced Closed',
    Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',Request:'Free Pending Unknown',
    Assignment:'Initial Missing Conditional Matching Other Unclear',
    ProjectAction:'Drop Block Refresh Wait Read Check Conflict Post Put Use'
  })
  const route=api.table(trees.route,'EnvironmentRoute','EnvironmentAction',{
    Owner:'Current Replaced Closed',Access:'Allowed Denied Unknown',Target:'Same Changed Unproved',
    Selection:'Valid Missing Stale',Channel:'Draft Session Remote',Request:'Free Pending Unknown',
    EnvironmentAction:'Drop Block Refresh Invalid Wait Check Preference Signal Branch'
  })
  const setup=api.session(trees.setup,'ProjectSetup','Draft',
    {local:'',remote:'',created:'value',rejected:'',lost:'',bind:'',attached:'',
      observed:'',different:'',repair:'',cancel:''},
    'Draft CreatingLocal CreatingRemote UnknownLocal UnknownRemote Created Binding Checking Unbound Conflict',
    'Cancelled Rejected LocalReady Bound Verified',[{name:'projectId',type:'str'}])
  return Object.freeze({read,permit,route,setup})
}
