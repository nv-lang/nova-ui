// Project the same decisions onto a side chat and a split conversation.
// Button availability and the form's dispatch guard are separate in Canopus.
export function compilePanels({table},tree) {
  const route=table(tree,'PanelRoute','PanelAction',{
    Target:'Missing Archived Live Denied Unknown',Readiness:'Ready Loading Blocked',
    Busy:'Idle Active',Question:'Pending None',Prior:'Free Sending Unknown',
    Content:'Empty Text',Intent:'Edit Enable Submit',PanelAction:'Hide Stop Edit Check Enable Queue Send'
  })
  function choose({target,loading,blocked,busy,question,prior,text},intent) {
    return route({
      intent,target,prior,content:text.trim()?'Text':'Empty',
      busy:busy?'Active':'Idle',question:question?'Pending':'None',
      readiness:blocked?'Blocked':loading?'Loading':'Ready'
    }).name
  }
  return Object.freeze({choose})
}
