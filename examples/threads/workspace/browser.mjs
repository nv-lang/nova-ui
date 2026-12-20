import {workspaceExample} from './workspace-example.mjs'
import {patchDraft,nextStep} from './native/state.js'

function native(ports) {
  function saveWorktreePref(value){ports.calls.push(['preference',value])}
  function send(...args){ports.calls.push(args);return true}
  let model
  function render(){ports.patch(model);ports.draw()}
  const handlers={
/* HANDLER */
  }
  return (...args)=>{
    model=ports.model()
    return handlers.onWorkspace(...args)
  }
}
export async function launch(mode) {
  const original=mode==='original'
  const {createView}=await import(original?'./original/view.js':'./native/view.js')
  const {createProjectsUi}=await import(original?'./original/projects-ui.js':'./native/projects-ui.js')
  const durable=mode==='durable'
  const journal=durable?await (await import('./journal.mjs')).openIntentJournal('workspace-test'):undefined
  window.lab=await workspaceExample({native,createView,createProjectsUi,journal,
    guarded:mode==='guarded'||durable,intent:durable?'same-operation':''})
}
