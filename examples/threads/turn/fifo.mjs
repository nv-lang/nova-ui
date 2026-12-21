import {id,sameTurn} from './command.mjs'
import {complete,latest} from './records.mjs'

const canUse=(who,s)=>sameTurn(who,s) && s.ready===true && s.archived===false &&
  s.restoring===false && s.workspace===false
const editing=(before,s)=>s.editor?.revision===before.revision && s.editor.text===before.text &&
  s.editor.composing===false && (s.editor.busy===false || s.editor.handing===true) && s.editor.files===before.files

// This fixture persists a local handoff in the very transaction that claims
// the head. No actual upload or send is performed. A steering acknowledgement
// never goes through this path.
function messageFits(command,before) {
  return typeof command?.text==='string' && command.text.isWellFormed() &&
    typeof before.text==='string' && Array.isArray(command.images) && command.images.length===before.files &&
    (command.text!=='' || command.images.length>0) && command.text===before.text.trim() && before.command===false
}
export function turnQueue({current,newId,handed},ledger,queue,{policy,draftFacts}) {
  async function enqueue(who,command) {
    const before={...current()?.editor}
    if (!messageFits(command,before)) return false
    const payload=structuredClone(command)
    const key=newId()
    const valid=s=>canUse(who,s) && editing(before,s) && s.running===true && s.question===false
    const changed=await ledger.change(who,book=>{
      const steer=latest(book,who,'Steer')
      if (!sameTurn(who,book.head) || book.head.ended || (steer && !complete(steer))) return false
      queue.append(book.queue,key,payload)
      return true
    },{valid})
    return !!changed
  }
  async function resume(who,pause) {
    if (!id(pause)) return false
    return !!await ledger.change(who,book=>{
      if (!sameTurn(who,book.head) || book.pause!==pause || !book.queue.paused) return false
      book.pause=null
      book.queue.paused=false
      return true
    },{valid:s=>canUse(who,s)})
  }

  async function send(who,command,urgent) {
    const before={...current()?.editor}
    if (!messageFits(command,before)) return false
    return move(who,'Now',null,null,{before,command:structuredClone(command),urgent})
  }
  async function move(who,intent,expected,draft,direct) {
    const key=newId()
    const valid=s=>canUse(who,s) && (!direct || (editing(direct.before,s) && s.question===false &&
      s.running===direct.urgent))
    let allowed=()=>false
    const saved=await ledger.change(who,(book,s)=>{
      if (!sameTurn(who,book.head)) return false
      const list=book.queue
      const first=direct?queue.append(list,key,direct.command):list.rows[0]
      if (!first) return false
      const edit=intent==='Edit'
      const stop=latest(book,who,'Cancel')
      if (!edit && ((!direct && list.paused) || book.head.interrupt ||
          (!book.head.ended && stop && !complete(stop)))) return false
      if (intent==='Automatic' && !book.head.ended) return false
      if (direct) {
        const steer=latest(book,who,'Steer')
        if (direct.urgent===book.head.ended || (!book.head.ended && steer && !complete(steer))) return false
      }
      const before=expected??{scope:list.scope,id:first.id,revision:first.revision}
      // Once an exact owner cancellation has ended the turn, only an
      // explicit resume can reopen this lane. Other abnormal exits stay held.
      const facts=s=>({...s.queue,
        lane:book.head.endKind==='cancel' && book.head.cancelSource==='owner' &&
          !list.paused && !s.running && s.ownerCancelled?'Idle':s.queue.lane,
        turn:JSON.stringify([who.epoch,who.turn,who.dispatch]),
        interrupt:book.head.interrupt || s.interrupt,paused:list.paused,address:'Current'})
      const ticket=queue.claim(list,before,intent,facts(s),key)
      if (!ticket) return false
      const command=queue.lookup(list,ticket.id).command
      if (edit) {
        if (list.returned || !policy.canReturn(draftFacts(draft.before,draft.live(),true))) return false
        allowed=()=>policy.canReturn(draftFacts(draft.before,draft.live(),true))
        list.returned={key,command}
      } else {
        allowed=s=>policy.action(intent,{...facts(s),used:false})===ticket.action &&
          (intent!=='Automatic' || s.running===false)
        book.deliveries.push({scope:list.scope,id:ticket.id,key,action:ticket.action,command})
      }
      if (!queue.advance(list,ticket,edit?'returning':'dispatch') ||
          !queue.advance(list,ticket,edit?'edited':'stored',{cardId:key}))
        throw new Error('Invalid queue handoff')
      return true
    },{valid,commit:s=>allowed(s)})
    if (!saved) return false
    if (!draft) handed(structuredClone(saved.deliveries.at(-1)))
    else await takeDraft(who,key,draft)
    return true
  }

  // Claim the durable edit, then acknowledge the local transfer. Losing
  // the page before acknowledgement leaves a recoverable copy, never a
  // silently removed message or a new automatic send.
  async function takeDraft(who,key,draft) {
    const valid=s=>canUse(who,s) && policy.canReturn(draftFacts(draft.before,draft.live(),true))
    const claim=newId()
    const held=await ledger.change(who,book=>{
      const saved=book.queue.returned
      if (!saved || saved.key!==key || !sameTurn(book.head,who)) return false
      saved.key=claim
      return true
    },{valid})
    if (!held) return false
    const last=await ledger.load(who)
    const item=last?.book.queue.returned
    if (item?.key!==claim || !sameTurn(who,last.book.head) || !valid(current())) return false
    const {text,images,asText}=item.command
    if (draft.put(text,images,asText)!==true) return false
    await ledger.change(who,book=>{
      if (book.queue.returned?.key!==claim) return false
      book.queue.returned=null
      return true
    })
    return true
  }
  return {enqueue,resume,send,drain:who=>move(who,'Automatic'),
    now:(who,row)=>move(who,'Now',row),edit:(who,row,draft)=>move(who,'Edit',row,draft),takeDraft}
}
