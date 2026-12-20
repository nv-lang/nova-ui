import {answerProof,fingerprint} from './answer-proof.mjs'

const states={Open:'Idle',Pending:'Pending',Checking:'Unknown',Committed:'Finished',
  Expired:'Finished',Cancelled:'Finished'}

// A form belongs to an opening of the question. A view can detach and
// reattach, or show a second projection, without owning the submission.
export function answerBook(policy,choiceForm,{read,send,now,unique,changed=()=>{}}) {
  const proof=answerProof(policy.attempts)
  const forms=new Map()
  function find(trace,permission=false) {
    const spec=read(trace,permission)
    if (!spec || spec.gate==='Denied') return null
    if (forms.has(spec.address)) return forms.get(spec.address)
    const {address,prompt,questions}=spec
    const fields=questions.map(q=>({count:q.options.length,multiple:q.multiSelect}))
    let form=choiceForm(fields,{preselect:!prompt.persistent})
    let run=policy.attempts.create()
    let row=null
    let closed=false
    let withdrawn=false
    const state=()=>run.snapshot().state
    function facts() {
      const live=read(trace,permission)
      const gate=live?.gate ?? 'Denied'
      const expired=withdrawn || spec.expires!=null &&
        (!Number.isSafeInteger(spec.expires)||!(now()<spec.expires))
      const target=closed||address!==live?.address||!live?.selected?'Replaced':expired?'Expired':'Current'
      return {gate,target,submission:states[state()]}
    }
    function action(intent='Submit') {
      const {active}=form.snapshot()
      const content=active+1<questions.length && form.answered(active)?'Next':
        form.missing()===-1?'Ready':'Missing'
      return policy.action({...facts(),content,intent}).name
    }
    function remember(kind) {
      const answers=form.snapshot().answers
      const data=kind==='pick'?answers.map(a=>a.picked):answers.map(a=>a.other?a.text:'')
      run.transition(kind,JSON.stringify(data))
    }
    function input(method,...args) {
      if (action('Skip')!=='Skip') return
      const before=form.snapshot()
      form[method](...args)
      if (form.snapshot().answers!==before.answers) {
        remember('pick')
        remember('edit')
      }
    }
    function update(next) {
      if (!next || closed) return false
      run=proof.resume(next)
      if (next.withdrawn) withdrawn=true
      row=state()==='Open'?null:next
      form.sent(!!row)
      changed(address)
      return true
    }
    function receive(receipt) {
      if (!row || closed) return false
      return update(proof.observe(row,receipt))
    }
    function finished(ticket,result) {
      // The boolean return of onAnswer describes only the synchronous
      // handoff. A later receipt must identify this exact operation.
      if (closed || row?.ticket.attempt!==ticket.attempt) return
      if (result===false) receive({ticket,signal:'reject'})
      else if (result!==true) {
        if (result?.ticket && receive(result)) return
        update(proof.interrupt(row))
      }
    }
    function mode(payload) {
      if (!permission) return payload.skipped?'skip':'answer'
      const first=payload.answers?.[0]
      const allow=!payload.skipped && !payload.cancelled && payload.answers?.length===1 &&
        first.index===0 && first.selected?.length===1 && first.selected[0]===questions[0].options[0].label &&
        first.other===''
      const {gate,target}=facts()
      const result=policy.permission({decision:allow?'Once':'Decline',
        authority:gate==='Open'?'Granted':'Unknown',binding:target==='Current'?'Same':'Changed',
        expiry:target==='Expired'?'Expired':'Active',consent:allow?'Single':'Missing',
        lifetime:'Unbounded',operation:'Create'}).name
      if (result==='AllowOnce') return 'once'
      if (result==='Reject') return payload.skipped?'skip':'decline'
      return null
    }
    function dispatch(answer) {
      if (!answer || answer.request!==prompt.request ||
          (answer.skipped?action('Skip')!=='Skip':action()!=='Send')) return false
      if (answer.skipped) {
        if (fingerprint(answer)!==fingerprint({request:prompt.request,skipped:true})) return false
      } else {
        const answers=form.snapshot().answers.map(({picked,text,other},i)=>({
          index:questions[i].sourceIndex??i,selected:picked.map(j=>questions[i].options[j].label),
          other:other?text.trim():''
        }))
        if (fingerprint(answer)!==fingerprint({request:prompt.request,skipped:false,answers})) return false
      }
      const payload=permission?{...answer,permission_turn:prompt.turn}:answer
      const signal=mode(payload)
      if (!signal) return false
      const ticket={address,trace,attempt:unique(),payload:structuredClone(payload),signal}
      remember('pick')
      remember('edit')
      update(proof.issue(run,ticket))
      const current=()=>{
        const {gate,target}=facts()
        return row?.ticket.attempt===ticket.attempt && state()==='Pending' &&
          gate==='Open' && target==='Current'
      }
      if (!current()) {
        finished(ticket,false)
        return false
      }
      try {
        const result=send(trace,payload,structuredClone(row),current)
        if (typeof result?.then==='function') {
          Promise.resolve(result).then(value=>finished(ticket,value),()=>finished(ticket,null))
        } else finished(ticket,result)
        return result!==false
      } catch {
        finished(ticket,null)
        return true
      }
    }
    function restore(saved) {
      if (closed || row || address!==saved?.ticket?.address || trace!==saved?.ticket?.trace ||
          facts().gate!=='Open') return false
      const restored=proof.resume(saved).snapshot()
      if (!['Pending','Checking','Committed'].includes(restored.state)) return false
      const picks=JSON.parse(restored.data.choice)
      const texts=JSON.parse(restored.data.text)
      if (!Array.isArray(picks) || !Array.isArray(texts) ||
          texts.length!==fields.length || picks.length!==fields.length) return false
      const recovered=choiceForm(fields)
      for (const [i,selection] of picks.entries()) {
        if (!Array.isArray(selection) || typeof texts[i]!=='string' ||
            selection.some(n=>!Number.isInteger(n)||n<0||n>=fields[i].count)) return false
        for (const index of selection) recovered.choose(i,index)
        if (texts[i]) recovered.edit(i,texts[i])
        if (JSON.stringify(recovered.snapshot().answers[i].picked)!==JSON.stringify(selection)) return false
      }
      form=recovered
      return update(proof.interrupt(saved)??saved)
    }
    function interrupt(signal) {
      if (!row || closed) return false
      return update(proof.interrupt(row,signal))
    }
    function dispose() {
      closed=true
      run.transition('cancel')
      forms.delete(address)
    }
    const result=Object.freeze({trace,address,permission,questions,prompt,get form(){return form},action,state,input,
      dispatch,receive,interrupt,restore,dispose,ticket:()=>row && structuredClone(row.ticket)})
    forms.set(address,result)
    return result
  }
  function refresh() {
    for (const record of forms.values()) {
      const live=read(record.trace,record.permission)
      if (!live || live.gate==='Denied' || live.address!==record.address) record.dispose()
    }
  }
  function discard(trace) {
    for (const record of forms.values()) if (trace===undefined || trace===record.trace) record.dispose()
  }
  function receive(receipt) {
    return forms.get(receipt?.ticket?.address)?.receive(receipt)??false
  }
  function interrupt(ticket,signal) {
    const record=forms.get(ticket?.address)
    if (!record || fingerprint(record.ticket())!==fingerprint(ticket)) return false
    return record.interrupt(signal)
  }
  return Object.freeze({find,refresh,discard,receive,interrupt})
}
