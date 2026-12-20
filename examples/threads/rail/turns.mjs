// The hub retains the last 20 turns. A late repeat may close the previous
// turn without changing the event id, engine step or timestamp.
const whole=n=>Number.isSafeInteger(n) && n>=0
const text=s=>typeof s==='string'
const object=o=>o!==null && typeof o==='object' && !Array.isArray(o)
const group=(o,fields)=>object(o) && fields.every(key=>text(o[key]))
const list=(items,validate)=>Array.isArray(items) && items.every(validate)
const span=200

// The input is a JSON event. Object order does not identify a new observation.
export function signature(value) {
  return JSON.stringify(value,(_key,v)=>object(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])) : v)
}

function valid(event) {
  const v=event.input
  if (!text(event.id) || !event.id || !whole(event.step) || !whole(event.time) ||
      !group(v,['session','agent','cwd','mode','model','effort','label']) ||
      v.session!==event.trace || !whole(v.turn) || !v.turn || !whole(v.at) ||
      !list(v.parts,p=>group(p,['kind','title','text']) && whole(p.chars) && whole(p.approx_tokens)) ||
      !object(v.tools) || !list(v.tools.hub,object) || !list(v.tools.agent,object) ||
      !list(v.tools.commands,text) || !list(v.mcp,object)) return false
  const raw=v.raw_ref
  return object(raw) && raw.file==='acp.jsonl' && whole(raw.from_line) && whole(raw.to_line) &&
    raw.from_line<=Number.MAX_SAFE_INTEGER-span+1 && (!raw.to_line || raw.from_line>0 && raw.to_line>=raw.from_line)
}

function immutableBody(event) {
  const stable=structuredClone(event)
  delete stable.input.raw_ref.to_line
  return signature(stable)
}

function checkedLines(data,{from,to}) {
  if (!Array.isArray(data?.lines)) return null
  const rows=[]
  let last=from-1
  for (const line of data.lines) {
    if (!whole(line?.n) || line.n<=last || line.n>to || !text(line.dir) || !text(line.line)) return null
    rows.push({n:line.n,dir:line.dir,line:line.line})
    last=line.n
  }
  return rows
}

export function turnInspector(decide,{owner,currentFile,fetchTrace,coversTrace,change}) {
  const turns=new Map(), pages=new Map(), disputed=new Map()
  let max=0
  function clear() {
    disputed.clear()
    disconnect()
  }

  // A fresh connection has no cached bodies, selection or outstanding reads.
  // It also has no authority to clear an ambiguity in the same open file.
  function disconnect() {
    turns.clear()
    pages.clear()
    max=0
  }

  // Only file identity and inclusive intervals survive a disconnect. Merge
  // repeated claims so a replay cannot grow the list of disputed intervals.
  function withhold({event,file}) {
    let {from_line:lo,to_line:hi}=event.input.raw_ref
    if (!file || !lo) return
    if (!hi) hi=lo
    const ranges=[]
    for (const [start,end] of disputed.get(file)??[]) {
      if (start>hi || end<lo) ranges.push([start,end])
      else {
        lo=Math.min(lo,start)
        hi=Math.max(hi,end)
      }
    }
    ranges.push([lo,hi])
    disputed.set(file,ranges)
  }

  // Two turns in the same file must be strictly ordered. Compare the full
  // attested boundaries, not just the 200 lines currently visible. A conflict
  // stays with both records even if one is later evicted or repeated.
  function checkNeighbours(n) {
    const item=turns.get(n)
    const start=item.event.input.raw_ref.from_line
    if (!item.file || !start) return
    for (const [number,other] of turns) {
      const from=other.event.input.raw_ref.from_line
      if (number===n || other.file!==item.file || !from) continue
      const ordered=n<number ? (item.end || start)<from : (other.end || from)<start
      if (!ordered) {
        withhold(item)
        withhold(other)
      }
    }
  }

  function accept(event,file,alive) {
    const n=event.input?.turn
    const previous=turns.get(n)
    const stale=whole(n) && n>0 && n<=max-20
    const good=!stale && valid(event)
    const end=good?event.input.raw_ref.to_line:0
    const body=good?immutableBody(event):null
    const result=decide({owner:alive()?'Current':'Replaced',access:'Allowed',target:'Same',
      prior:stale?'Evicted':!previous?'Missing':previous.end?'Closed':'Open',
      incoming:good?end?'Closed':'Open':'Invalid',
      body:previous && (previous.conflict || previous.body!==body || previous.file!==file)?'Different':'Same',
      edge:previous?.end===end?'Same':'Different'}).name
    if (result==='Drop' || result==='Keep') return result
    if (!alive()) return 'Drop'
    if (result==='Check') {
      if (previous) {
        previous.conflict=true
        withhold(previous)
        // The original record stays intact. A second plausible end may
        // nevertheless invalidate a different turn that starts inside it.
        if (good) withhold({event,file})
      }
    } else {
      max=Math.max(max,n)
      turns.set(n,{event,body,end,file,conflict:false})
      pages.delete(n)
      for (const turn of turns.keys()) if (turn<=max-20) {
        turns.delete(turn)
        pages.delete(turn)
      }
      checkNeighbours(n)
    }
    // Both a new request and a competing seal can invalidate another page.
    for (const [turn,page] of pages) if (!sameRange(turn,page)) pages.delete(turn)
    change('turn',result)
    return result
  }

  function range(n) {
    const item=turns.get(n)
    if (!item || item.conflict) return null
    const {from_line:from}=item.event.input.raw_ref
    if (!from) return null
    let last=item.end
    if (!last) {
      const following=[...turns.keys()].filter(k=>k>n && turns.get(k).event.input.raw_ref.from_line>0)
      if (following.length) {
        const next=turns.get(Math.min(...following))
        if (next.file!==item.file || next.event.input.raw_ref.from_line<=from) return null
        last=next.event.input.raw_ref.from_line-1
      }
    }
    const to=Math.min(last||Infinity,from+span-1)
    if (disputed.get(item.file)?.some(([lo,hi])=>lo<=(last||to) && from<=hi)) return null
    return {from,to}
  }

  function sameRange(n,page) {
    const now=range(n)
    return page.item===turns.get(n) && now?.from===page.from && now.to===page.to
  }

  // A file name and line numbers alone cannot distinguish a rotated log.
  function validPage(n,page) {
    if (!page || page.address!==owner() || pages.get(n)!==page || !sameRange(n,page) || !page.item.file) return false
    try {
      return currentFile?.(page.address,n)===page.item.file && owner()===page.address && pages.get(n)===page
    } catch { return false }
  }

  function available(n) {
    const address=owner()
    const item=turns.get(n)
    if (!address || !item?.file || !range(n) || !fetchTrace) return false
    try {
      return currentFile?.(address,n)===item.file && address===owner() && turns.get(n)===item && !!range(n)
    } catch { return false }
  }

  function page(n) {
    const entry=pages.get(n)
    if (!validPage(n,entry)) {
      if (entry && pages.get(n)===entry) pages.delete(n)
      return null
    }
    return {state:entry.state,lines:structuredClone(entry.lines),why:entry.why}
  }

  async function load(n) {
    const address=owner()
    const item=turns.get(n), interval=range(n)
    if (!address || !item || !interval) return false
    const entry={address,item,...interval,state:'loading',lines:[],why:''}
    pages.set(n,entry)
    if (!validPage(n,entry) || !fetchTrace) {
      if (pages.get(n)===entry) pages.delete(n)
      return false
    }
    change('trace','Loading')
    if (!validPage(n,entry)) return false
    let lines=null
    try {
      const data=await fetchTrace({trace:address.trace,turn:n,file:item.file,...interval})
      if (!validPage(n,entry)) return false
      const checked=checkedLines(data,entry)
      // A 200-line window is only a read limit. It may contain a later turn.
      if (checked && (item.end || coversTrace?.(address,n,item.file,structuredClone(checked))===true))
        lines=checked
    } catch { /* Show only a local error, never an exception containing trace data. */ }
    if (!validPage(n,entry)) return false
    Object.assign(entry,lines?{state:'ok',lines}:{state:'error',why:'Range not verified'})
    change('trace',lines?'Publish':'Check')
    return !!lines
  }

  function hide(n) {
    if (pages.delete(n)) change('trace','Hide')
  }

  function entries() {
    owner()
    return [...turns.keys()].sort((a,b)=>a-b).map(n=>{
      const {event,conflict}=turns.get(n)
      return {event:structuredClone(event),conflict}
    })
  }

  // A copy control captures the page it belongs to, not just its turn number.
  function copy(n) {
    const entry=pages.get(n)
    return publish=>{
      if (!validPage(n,entry) || entry.state!=='ok') return false
      publish(entry.lines.map(l=>l.n+' '+l.dir+': '+l.line).join('\n'))
      return true
    }
  }

  return {accept,clear,disconnect,view:Object.freeze({entries,available,page,load,hide,copy})}
}
