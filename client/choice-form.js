// Keep an immutable snapshot across renders, independent of the option
// labels or the protocol used to submit a form. A free-text field, when
// offered, occupies the position after the last named option.
export function choiceForm(fields,{preselect=false}={}) {
  if (!Array.isArray(fields) || !fields.length || typeof preselect!=='boolean')
    throw TypeError('Expected at least one choice field')
  const spec=Array.from(fields,field=>{
    if (!Number.isSafeInteger(field?.count) || field.count<0 ||
        field.count>=Number.MAX_SAFE_INTEGER || typeof field.multiple!=='boolean')
      throw TypeError('Invalid field size or selection mode')
    const {count,multiple,freeText=true}=field
    if (typeof freeText!=='boolean' || (!count && !freeText))
      throw TypeError('Expected a named option or a free-text field')
    return {count,multiple,freeText,last:freeText?count:count-1}
  })
  const input=(picked,other,text)=>Object.freeze({picked:Object.freeze(picked),other,text})
  let state=Object.freeze({
    active:0,sent:false,
    cursor:Object.freeze(spec.map(()=>0)),
    answers:Object.freeze(spec.map(({count,multiple})=>
      input(preselect && spec.length===1 && count && !multiple ? [0] : [],false,'')))
  })
  const at=i=>Number.isInteger(i) && i>=0 && i<spec.length
  const has=(i,j)=>at(i) && Number.isInteger(j) && j>=0 && j<=spec[i].last
  const replace=(items,i,value)=>Object.freeze(items.map((item,index)=>index===i?value:item))
  function update(patch) {
    state=Object.freeze({...state,...patch})
    return state
  }
  function visit(i) {
    return at(i) && i!==state.active ? update({active:i}) : state
  }
  function cursor(i,j) {
    return has(i,j) && j!==state.cursor[i] ? update({cursor:replace(state.cursor,i,j)}) : state
  }
  function choose(i,j) {
    if (!has(i,j) || state.sent) return state
    const row=state.answers[i]
    let {picked,other}=row
    const {count,multiple}=spec[i]
    if (!multiple) {
      other=j===count
      picked=other?[]:[j]
    } else if (j===count) other=!other
    else picked=picked.includes(j)?picked.filter(n=>n!==j):[...picked,j].sort((a,b)=>a-b)
    return update({cursor:replace(state.cursor,i,j),answers:replace(state.answers,i,input(picked,other,row.text))})
  }
  function edit(i,text) {
    if (typeof text!=='string') throw TypeError('Expected text')
    if (!at(i) || !spec[i].freeText || state.sent) return state
    if (text && !state.answers[i].other) choose(i,spec[i].count)
    const row=state.answers[i]
    if (text===row.text) return state
    return update({answers:replace(state.answers,i,input(row.picked,row.other,text))})
  }
  function move(i,from,direction) {
    if (!has(i,from) || ![1,-1].includes(direction) || state.sent) return state
    const {last,multiple}=spec[i]
    const next=direction===1 ? from===last?0:from+1 : from===0?last:from-1
    return multiple ? cursor(i,next) : choose(i,next)
  }
  function answered(i) {
    if (!at(i)) return false
    const {picked,other,text}=state.answers[i]
    return !!(picked.length || (other && text.trim()))
  }
  function missing(from=state.active) {
    if (!at(from)) return -1
    for (let step=0;step<spec.length;step++) {
      const index=(from+step)%spec.length
      if (!answered(index)) return index
    }
    return -1
  }
  function sent(value=true) {
    if (typeof value!=='boolean') throw TypeError('Expected a submission flag')
    return value===state.sent?state:update({sent:value})
  }
  return Object.freeze({snapshot:()=>state,visit,cursor,move,choose,edit,answered,missing,sent,
    ready:()=>!state.sent && missing()===-1})
}
