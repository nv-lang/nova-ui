import {actionOpening} from './action-opening.js'
import {loadDecision} from './alula/index.mjs'
import access from './access.mjs'

const decide=loadDecision(access)
export function threadActions(read, denied){
  function open(action,id){
    const ticket=actionOpening(read, facts=>decide(facts).name, action, id)
    return {
      display:ticket.display,
      allowed:ticket.allowed,
      invoke(fn,related){
        if(!ticket.invoke(fn,related)) denied(id)
      }
    }
  }
  function control(ticket, create){
    if(ticket.display==='Hide') return false
    const node=create()
    if(ticket.display==='Deny'){
      node.setAttribute('aria-disabled','true')
      node.addEventListener('click',e=>{
        e.preventDefault()
        e.stopImmediatePropagation()
      },true)
    }
    return node
  }
  // A project is not a thread. Resolve it in the latest authorized projection,
  // including the empty ID for the native "no project" destination.
  function project(id){
    return typeof id==='string' && read().project?.(id)===true
  }
  return {open,control,project,reject:denied}
}
