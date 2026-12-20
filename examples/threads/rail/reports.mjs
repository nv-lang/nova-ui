// The pinned hub sends a complete task record or an empty object.
// User-visible text and the comparison signature come from the same projection.
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value)
const count=value=>Number.isSafeInteger(value) && value>=0
const text=value=>typeof value==='string'
const keys=(source,names,check)=>names.every(k=>Object.hasOwn(source,k) && check(source[k]))
const pick=(source,names)=>Object.fromEntries(names.map(k=>[k,source[k]]))
const taskFields=['number','status','stage','message','progress','review','log']
const rowFields=['thread','name','turn','task','branch','group','agent','model']
const counters=['new','cached','cache_write','output','thought','total']

function sample(raw) {
  if (!record(raw) || !text(raw.attempt) || !count(raw.sequence) || typeof raw.final!=='boolean') return null
  const present=counters.filter(k=>Object.hasOwn(raw,k))
  if (!present.length || !keys(raw,present,count)) return null
  return pick(raw,['attempt','sequence','final',...present])
}

function usageRow(raw) {
  if (!record(raw) || !keys(raw,rowFields,text) || !raw.thread || !raw.turn ||
      !count(raw.started) || !raw.started || !count(raw.ended) || (raw.ended && raw.ended<raw.started) ||
      !Array.isArray(raw.attempts)) return null
  const attempts=raw.attempts.map(sample)
  if (attempts.some(item=>!item) || new Set(attempts.map(item=>item.attempt)).size!==attempts.length)
    return null
  return {...pick(raw,rowFields),started:raw.started,ended:raw.ended,attempts}
}

function budget(raw) {
  if (!['inherit','own','off'].includes(raw.mode) ||
      !keys(raw,['limit','default_limit','total','queued'],count) ||
      typeof raw.enabled!=='boolean' || typeof raw.unknown!=='boolean') return null
  if (Object.hasOwn(raw,'blocked_by') && (!keys(raw,['blocked_by','blocked_name'],text) ||
      !keys(raw,['blocked_total','blocked_limit'],count))) return null
  const names=['mode','limit','default_limit','total','enabled','unknown','queued']
  if (raw.blocked_by) names.push('blocked_by','blocked_name','blocked_total','blocked_limit')
  return pick(raw,names)
}

export function railPayload(topic,address,raw,covers) {
  if (!record(raw)) return null
  if (topic==='budget') return budget(raw)
  if (topic==='machine') {
    if (!keys(raw,['machine','table','state'],text) || !count(raw.since) || !Array.isArray(raw.journal) ||
        !raw.journal.every(item=>record(item) && keys(item,['code','note'],text) && count(item.at))) return null
    return structuredClone(pick(raw,['machine','table','state','since','started','last_input','data','journal']))
  }
  if (topic==='details') {
    if (!keys(raw,taskFields,text) || !address.task || raw.number!==address.task) return null
    // The indexed file can describe a different stage of the same
    // number. Its serial orders replies, not the underlying task.
    if (address.taskState!==undefined) {
      const status=name=>name==='running'?'active':name
      if (!['active','ready','finishing','done'].includes(status(raw.status)) ||
          status(raw.status)!==status(address.taskState)) return null
    }
    return pick(raw,taskFields)
  }
  const root=topic==='thread'?address.trace:address.task
  if (!root || raw.scope!==topic || raw.root!==root || !Array.isArray(raw.rows)) return null
  const rows=raw.rows.map(usageRow)
  if (rows.some(row=>!row)) return null
  const turns=new Set()
  for (const {thread,turn,branch} of rows) {
    const key=JSON.stringify([thread,turn])
    if (turns.has(key)) return null
    turns.add(key)
    if (topic==='thread' && (thread===root)!==!branch) return null
  }
  const report={scope:topic,root,rows}
  // bcc6b5fb indexes task numbers and their parent edges across projects.
  // A matching root does not prove the historical attribution of a turn.
  if ((topic==='task' || rows.some(row=>row.thread!==root)) &&
      covers?.(address,structuredClone(report))!==true) return null
  return report
}

export function observation(previous,serial,value,canonical) {
  const signature=value===null?null:canonical(value)
  const order=!count(serial) || serial===0?'Unknown':!previous?'First':
    serial<previous.serial?'Older':serial===previous.serial?'Equal':'Newer'
  return {signature,order,content:signature!==null && signature===previous?.signature?'Identical':'Different'}
}
