// Consumer contracts. The underlying documents are compiled separately.
// Keep the queue's ownership transfer distinct from server delivery.
export function compileQueue({table,session},{gate,choose,restore,item}) {
  const window=table(gate,'QueueWindow','Window',{
    Flag:'Yes No',Phase:'Preparing Deferred Clear',Window:'Hold Open'
  },{recent:'Flag',restore:'Flag',history:'Flag',paused:'Flag',question:'Flag',workspace:'Flag',
    manual:'Flag',handoff:'Phase'})
  const decision=table(choose,'QueueChoice','QueueAction',{
    Intent:'Automatic Now Edit',Address:'Current Stale Denied',Flag:'Yes No',
    Lane:'Idle AgentCancelled Busy Other',Window:'Open Hold',Turn:'Fresh Used',
    QueueAction:'Stop Return Urgent Send'
  },{intent:'Intent',address:'Address',interrupt:'Flag',delivery:'Flag',lane:'Lane',
    window:'Window',paused:'Flag',turn:'Turn'})
  const draft=table(restore,'QueueReturn','DraftMove',{
    Owner:'Current Changed Denied',Match:'Same Changed',Content:'Empty Present',
    Activity:'Busy Free',Status:'Held Other',DraftMove:'Keep Transfer'
  },{owner:'Owner',stamp:'Match',text:'Content',files:'Content',
    upload:'Activity',composition:'Activity',reservation:'Status'})
  const items=session(item,'QueueItem','Queued',{
    claim:'value',dispatch:'',returning:'',cancel:'',release:'',lost:'',stored:'',absent:'',edited:'',revoke:''
  },'Queued Reserved Sending Checking Restoring','Handed Restored Revoked',[{name:'reservation',type:'str'}])
  function action(intent,observation) {
    const {address,interrupt,delivery,lane,paused,used,readiness}=observation
    const available=window(readiness)
    return decision({intent,address,interrupt:flag(interrupt),delivery:flag(delivery),lane,
      window:available.name,paused:flag(paused),turn:used?'Used':'Fresh'}).name
  }
  function canReturn(snapshot) {
    return draft(snapshot).name==='Transfer'
  }
  return Object.freeze({action,items,canReturn})
}

const flag=x=>x?'Yes':'No'
export function observeQueue({trace,session,ui,justSent,paused,previous,delivery,address}) {
  const turn=session?.messages.findLast(m=>m.role==='user')?.turn??''
  const phase=ui.handoffStatus?.get(trace)?.phase
  const readiness=Object.freeze({recent:flag(justSent?.has(trace)),restore:flag(ui.restoreQueued?.has(trace)),
    history:flag(ui.historyPending?.has(trace)),paused:flag(session?.providerPaused),
    question:flag(session?.pendingQuestion),workspace:flag(session?.workspaceState),
    manual:flag(session?.routeState?.manualDraft!=null),
    handoff:phase==='preparing'?'Preparing':phase==='deferred'?'Deferred':'Clear'})
  const lane=session?.state==='idle'?'Idle':
    session?.state==='cancelled' && session.cancelSource==='agent'?'AgentCancelled':
    ['answering','permission'].includes(session?.state)?'Busy':'Other'
  return Object.freeze({address:session?.id===trace?address:'Stale',turn,
    used:previous===turn,paused,delivery,lane,readiness,interrupt:!!ui.interruptPending?.has(trace)})
}

export function draftFacts(before,live,held) {
  return {
    owner:live?.allowed!==true?'Denied':before?.address && before.address===live.address?'Current':'Changed',
    stamp:Number.isSafeInteger(before?.revision) && before.revision===live?.revision?'Same':'Changed',
    text:live?.text===''?'Empty':'Present',files:live?.files===0?'Empty':'Present',
    upload:live?.uploading===false?'Free':'Busy',composition:live?.composing===false?'Free':'Busy',
    reservation:held===true?'Held':'Other'
  }
}
