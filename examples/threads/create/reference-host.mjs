// Only the temporary test includes this module. The builder substitutes exact
// handlers extracted from bcc6b5fb. No real registry, checkout or I/O.
import {nativeHost} from './reference.mjs'
import {patchDraft,addDraft,dropDrafts,reduce} from './original/state.js'

export function reference({source,ui,now,catalog,draw,submit}) {
  let checkoutChoice, model=source().model,serial=0,count=0,stored,input
  const picked={mode:'fixture'}
  const agentList=catalog.agents
  const defaultAgentId=''
  const newId=()=>'draft-'+(++serial)
  const readWorktreePref=()=>false
  const render=()=>{source().model=model;draw()}
  function loadDraftAgentProfiles(id) {
    if (model.sessions[id]?.parent) {
      model=patchDraft(model,id,{agentProfiles:catalog.profiles})
      render()
    }
  }
  const handlers={
    /* PINNED_DRAFT_HANDLERS */
  }
  const host=nativeHost({
    model,ui,render,watchCreated(){},flash(){},delivery:{unknown(){},failed(){}},
    newId(){return (++count%2?'turn-':'')+'first-'+Math.ceil(count/2)},
    addDelivery(event) {
      stored={id:event.id,clientTurn:event.input.turn}
      return catalog.store({trace:event.trace,text:event.input.text,images:event.input.images},stored)
    },
    send(kind,trace,step,values) {
      if (kind!=='session_created' || step!==0) throw Error('Unexpected event')
      input=values
      return catalog.create({trace,input})
    },
    sendMessage(trace,text,images,record,urgent,asText) {
      return submit({trace,text,images,record,urgent,asText})
    }
  })
  async function send(trace,{text,images,urgent,asText}) {
    host.replace(model)
    const ok=await host.send(trace,text,images,urgent,asText)
    model=host.model()
    if (ok) {
      model=reduce(model,{kind:'session_created',trace,time:now(),step:0,id:'created-'+stored.id,input})
      render()
    }
    return ok
  }
  return {handlers,send,setModel:next=>{model=next}}
}
