import assert from 'node:assert/strict'
import test from 'node:test'
import {jsOnly,policy} from './support.mjs'
import {railReader} from './reader.mjs'
import {turn,machine,budget} from './samples.mjs'

const ready={kind:'sessions_ready',sessions:[]}
const lines=(...ns)=>({lines:ns.map(n=>({n,dir:'in',line:'line-'+n}))})
function fixture({coversTrace}={}) {
  const live={account:'a',trace:'s',instance:'s-1',project:'p',daemon:'d',registration:'r',mode:'chat',
    grant:1,opening:1,access:'Allowed',task:'038'}
  let file='file-1'
  const proof=new WeakMap(),reads=[],sent=[],changes=[]
  const reader=railReader(policy,{
    current:()=>live,send:e=>{sent.push(e);return true},origin:e=>proof.get(e),currentFile:()=>file,coversTrace,
    fetchTrace:request=>{
      const control=Promise.withResolvers()
      reads.push({...control,request})
      return control.promise
    },change:(...args)=>changes.push(args)
  })
  let link=reader.connect()
  link.frame(ready)
  const stamp=(event,extra={})=>{
    proof.set(event,{binding:reader.capture(),file,...extra})
    return event
  }
  const emit=(event,extra)=>link.frame(stamp(event,extra))
  const rotate=()=>{file+='-next'}
  const reconnect=()=>{link=reader.connect();link.frame(ready)}
  return {live,emit,wire:link,stamp,rotate,reconnect,reader,reads,sent,changes,...reader.turns}
}

test('broadcast hints never occupy a reply slot, request turn 0 means latest',jsOnly,()=>{
  const f=fixture()
  for (const invalid of [-1,0.1,'0',null,NaN,Infinity,2**53]) assert.equal(f.reader.hint('turn',invalid),false)
  assert.equal(f.reader.hint('set'),false)
  for (const topic of ['machine','turn','budget']) assert.equal(f.reader.hint(topic),true)
  assert.equal(f.reader.hint('turn',20),true)
  assert.deepEqual(f.sent,[
    {kind:'machine_state_get',trace:'s',input:{}},{kind:'request_get',trace:'s',input:{turn:0}},
    {kind:'thread_budget_get',trace:'s',input:{}},{kind:'request_get',trace:'s',input:{turn:20}}])
  f.wire.stop()
  assert.equal(f.reader.hint('turn',1),false)
  assert.equal(f.reader.capture(),null)
  f.reconnect()
  f.live.access='Denied'
  assert.equal(f.reader.hint('budget'),false)
  assert.equal(f.sent.length,4)
})

test('the origin proof is external, generation-bound and checked before input is read',jsOnly,()=>{
  const f=fixture()
  let reads=0
  const event={...turn(1),get input(){reads++;return turn(1).input}}
  f.wire.frame(event)
  f.emit(event,{binding:{}})
  f.stamp(event)
  f.live.opening++
  f.wire.frame(event)
  f.stamp(event)
  f.live.access='Denied'
  f.wire.frame(event)
  assert.equal(reads,0)
  assert.deepEqual(f.entries(),[])
})

test('machine step only orders its own generation, budget requires evidence beyond a broadcast',jsOnly,()=>{
  const f=fixture(), read=topic=>f.reader.state(topic)
  f.emit(machine(70))
  f.emit(machine(72))
  f.emit({...machine(71,'s','Failed'),time:Number.MAX_SAFE_INTEGER})
  assert.equal(read('machine').serial,72)
  assert.equal(read('machine').value.state,'Waiting')
  assert.deepEqual(f.changes,[['machine','Publish']])
  f.emit(machine(72,'s','Waiting for a different reason'))
  assert.equal(read('machine').state,'Check')
  f.emit({...budget(),step:100})
  assert.equal(read('budget').state,'Check')
  f.emit(budget(),{revision:4})
  f.emit(budget('s',999),{revision:3})
  assert.equal(read('budget').value.total,1234)
  assert.equal(read('budget').pending,null)
  f.emit({...budget(),input:{...budget().input,total:-1}},{revision:5})
  assert.equal(read('budget').state,'Check')
  const stale=f.stamp(machine(73))
  f.reconnect()
  assert.equal(read('budget').value,null)
  f.emit(machine(12,'s','Restored'))
  f.wire.frame(stale)
  assert.equal(read('machine').serial,12)
  assert.equal(read('machine').value.state,'Restored')
})

test('same request 0 to 16 to 0 can only narrow the interval, structural equality ignores key order',jsOnly,()=>{
  const f=fixture()
  const sealed=turn(1,{to:16})
  sealed.input=Object.fromEntries(Object.entries(sealed.input).reverse())
  f.emit(turn(1))
  f.emit(sealed)
  f.emit(turn(1))
  f.emit(turn(1,{to:16}))
  assert.deepEqual(f.changes,[['turn','Store'],['turn','Seal']])
  sealed.input.raw_ref.to_line=99
  assert.equal(f.entries()[0].event.input.raw_ref.to_line,16)
  f.emit(turn(1,{to:17}))
  assert.equal(f.entries()[0].event.input.raw_ref.to_line,16)
  assert.equal(f.entries()[0].conflict,true)
  assert.deepEqual(f.changes.at(-1),['turn','Check'])
})

test('reject malformed request identities and ranges before conversion or storage',jsOnly,async()=>{
  const f=fixture()
  for (const [from,to] of [[-1,0],[0,1],[10,9],[10.5,0],[10,10.1],[10,'15'],[2**53-1,0]])
    f.emit(turn(1,{from,to}))
  const changed={...turn(1),input:{...turn(1).input,session:'foreign'}}
  f.emit(changed)
  f.emit(turn(1,{trace:'foreign'}))
  for (const n of [-1,0,1.5,2**53]) f.emit(turn(n))
  assert.deepEqual(f.entries(),[])
  f.emit(turn(1,{from:0}))
  assert.equal(await f.load(1),false)
  f.emit(turn(2,{from:7,to:7}))
  const loading=f.load(2)
  assert.deepEqual(f.reads[0].request,{trace:'s',turn:2,file:'file-1',from:7,to:7})
  f.reads[0].resolve(lines(7))
  assert.equal(await loading,true)
})

test('every immutable part including event metadata and file identity participates in the conflict',jsOnly,()=>{
  for (const change of [
    e=>e.id+='-other',e=>e.time++,e=>e.step++,e=>e.input.at++,e=>e.input.raw_ref.from_line++,
    e=>e.input.raw_ref.file='other',e=>e.input.parts[0].text+=' changed',e=>e.input.tools.commands.push('extra'),
    e=>e.input.extra=true
  ]) {
    const f=fixture()
    f.emit(turn(1))
    const closed=turn(1,{to:16})
    change(closed)
    f.emit(closed)
    assert.equal(f.entries()[0].conflict,true)
    assert.deepEqual(f.entries()[0].event,turn(1))
  }
  const f=fixture()
  f.emit(turn(1))
  f.rotate()
  f.emit(turn(1,{to:16}))
  assert.equal(f.entries()[0].conflict,true)
})

test('only 3 through 22 survive eviction and a restarted hub may start at 1',jsOnly,async()=>{
  const f=fixture()
  f.emit(turn(1))
  const first=f.load(1)
  for (let i=2;i<=22;i++) f.emit(turn(i))
  f.reads[0].resolve(lines(11))
  assert.equal(await first,false)
  f.emit(turn(2))
  assert.deepEqual(f.entries().map(x=>x.event.input.turn),Array.from({length:20},(_,i)=>i+3))
  assert.equal(await f.load(1),false)
  f.reconnect()
  assert.deepEqual(f.entries(),[])
  f.emit(turn(1,{body:'after restart'}))
  assert.deepEqual(f.entries().map(x=>x.event.input.turn),[1])
})

test('opening a trace requires a proven file and per-turn evidence for an unsealed window',jsOnly,async()=>{
  const f=fixture()
  f.emit(turn(1),{file:undefined})
  assert.equal(f.available(1),false)
  assert.equal(await f.load(1),false)
  assert.equal(f.reads.length,0)
  f.emit(turn(2))
  const second=f.load(2)
  f.reads[0].resolve(lines(20))
  assert.equal(await second,false)
  assert.equal(f.page(2).state,'error')
  assert.equal(f.copy(2)(assert.fail),false)
  const h=fixture({coversTrace:(address,n,file,rows)=>
    address.trace==='s' && n===1 && file==='file-1' && rows.every(item=>item.n<=12)})
  h.emit(turn(1))
  const request=h.load(1)
  h.reads[0].resolve(lines(10,11,12))
  assert.equal(await request,true)
  let text
  assert.equal(h.copy(1)(value=>{text=value}),true)
  assert.equal(text,'10 in: line-10\n11 in: line-11\n12 in: line-12')
  const unproved=h.load(1)
  h.reads[1].resolve(lines(11,13))
  assert.equal(await unproved,false)
  assert.equal(h.copy(1)(assert.fail),false)
})

test('a refined end invalidates both already painted and outstanding HTTP windows',jsOnly,async()=>{
  for (const early of [true,false]) {
    const f=fixture({coversTrace:()=>true})
    f.emit(turn(1))
    const wide=f.load(1)
    assert.deepEqual(f.reads[0].request,{trace:'s',turn:1,file:'file-1',from:10,to:209})
    if (early) {
      f.reads[0].resolve(lines(16,17))
      assert.equal(await wide,true)
    }
    const oldCopy=f.copy(1)
    f.emit(turn(1,{to:16}))
    assert.equal(f.page(1),null)
    assert.equal(oldCopy(assert.fail),false)
    const narrow=f.load(1)
    assert.equal(f.reads[1].request.to,16)
    f.reads[1].resolve(lines(16))
    assert.equal(await narrow,true)
    if (!early) {
      f.reads[0].resolve(lines(16,17))
      assert.equal(await wide,false)
    }
    assert.deepEqual(f.page(1).lines,lines(16).lines)
    assert.equal(oldCopy(assert.fail),false)
    const copy=f.copy(1)
    let actual
    assert.equal(copy(text=>{actual=text}),true)
    assert.equal(actual,'16 in: line-16')
    f.hide(1)
    assert.equal(copy(assert.fail),false)
    assert.equal(f.page(1),null)
  }
})

test('a later turn narrows an open trace without a repeat of the earlier envelope',jsOnly,async()=>{
  const f=fixture({coversTrace:()=>true})
  f.emit(turn(1))
  const old=f.load(1)
  f.emit(turn(2,{from:17}))
  f.reads[0].resolve(lines(17))
  assert.equal(await old,false)
  const current=f.load(1)
  assert.equal(f.reads[1].request.to,16)
  f.reads[1].resolve(lines(16))
  assert.equal(await current,true)
})

test('overlapping loads, rejected requests and out-of-range lines never escape their lease',jsOnly,async()=>{
  for (const failure of [true,false]) {
    const f=fixture()
    f.emit(turn(1,{to:16}))
    const first=f.load(1), second=f.load(1)
    if (failure) f.reads[0].reject(Error('sensitive failure'))
    else f.reads[0].resolve(lines(12))
    assert.equal(await first,false)
    assert.equal(f.page(1).state,'loading')
    f.reads[1].resolve(lines(13))
    assert.equal(await second,true)
    assert.deepEqual(f.page(1).lines,lines(13).lines)
    for (const data of [lines(9),lines(16,17),lines(14,12),lines(12,12),lines('14'),lines(10.2),{},
        {lines:[{n:10,line:'no direction'}]}]) {
      const current=f.load(1)
      f.reads.at(-1).resolve(data)
      assert.equal(await current,false)
      assert.deepEqual(f.page(1),{state:'error',lines:[],why:'Range not verified'})
      assert.equal(f.copy(1)(assert.fail),false)
    }
  }
})

test('revocation, file rotation, restart, reopening and conflict invalidate copies and late responses',jsOnly,async()=>{
  for (const change of [f=>f.live.access='Denied',f=>f.rotate(),f=>f.reconnect(),f=>f.live.opening++,
    f=>f.emit(turn(1,{to:18})),f=>f.live.registration='r2',f=>f.live.instance='s-2']) {
    for (const early of [false,true]) {
      const f=fixture()
      f.emit(turn(1,{to:16}))
      const request=f.load(1)
      if (early) {
        f.reads[0].resolve(lines(11))
        assert.equal(await request,true)
      }
      const copy=f.copy(1)
      change(f)
      if (!early) {
        f.reads[0].resolve(lines(12))
        assert.equal(await request,false)
      }
      assert.equal(copy(assert.fail),false)
      assert.equal(f.page(1),null)
    }
  }
})

test('a conflicting identity is quarantined until a different opening',jsOnly,async()=>{
  const f=fixture()
  f.emit(turn(1))
  f.emit(turn(1,{body:'different'}))
  f.emit(turn(1,{to:16}))
  assert.equal(f.entries()[0].conflict,true)
  assert.equal(f.entries()[0].event.input.raw_ref.to_line,0)
  assert.equal(f.available(1),false)
  assert.equal(await f.load(1),false)
  f.live.opening++
  f.emit(turn(1,{to:16}))
  assert.equal(f.available(1),true)
  f.rotate()
  assert.equal(f.available(1),false)
})

test('intersecting ranges in one file quarantine both traces regardless of arrival or completion order',jsOnly,async()=>{
  for (const reverse of [false,true]) for (const early of [false,true]) {
    const f=fixture()
    const events=[turn(1,{from:2,to:11}),turn(2,{from:8,to:15})]
    const first=reverse?2:1
    f.emit(events[first-1])
    const load=f.load(first)
    if (early) {
      f.reads[0].resolve(lines(9))
      assert.equal(await load,true)
    }
    const copy=f.copy(first)
    f.emit(events[2-first])
    if (!early) {
      f.reads[0].resolve(lines(9))
      assert.equal(await load,false)
    }
    assert.equal(copy(assert.fail),false)
    for (const n of [1,2]) {
      assert.equal(f.page(n),null)
      assert.equal(f.available(n),false)
      assert.equal(await f.load(n),false)
    }
    assert.equal(f.reads.length,1)
    f.emit(events[first-1])
    assert.equal(f.available(first),false)
    f.reconnect()
    f.emit(events[first-1])
    assert.equal(f.available(first),false)
    f.live.opening++
    f.emit(events[first-1])
    assert.equal(f.available(first),true)
  }
})

test('ranges are inclusive and checked beyond the visible window, even on a late seal',jsOnly,async()=>{
  for (const [end,from] of [[8,8],[11,2],[500,450],[16,1]]) {
    const f=fixture({coversTrace:()=>true})
    f.emit(turn(1,{from:2}))
    f.emit(turn(3,{from,to:from+2}))
    f.emit(turn(1,{from:2,to:end}))
    assert.equal(f.available(1),false)
    assert.equal(f.available(3),false)
  }
  const f=fixture()
  f.emit(turn(2,{from:8,to:15}))
  f.emit(turn(1,{from:2,to:7}))
  assert.equal(f.available(1),true)
  assert.equal(f.available(2),true)
  const second=f.load(2)
  f.emit(turn(3,{from:9}))
  f.reads[0].resolve(lines(9))
  assert.equal(await second,false)
  assert.equal(f.available(1),true)
  assert.equal(f.available(2),false)
  assert.equal(f.available(3),false)
  f.rotate()
  f.emit(turn(4,{from:2,to:7}))
  assert.equal(f.available(4),true)
})

test('both competing seals apply to neighbours, including later arrivals and held copies',jsOnly,async()=>{
  for (const order of ['loaded','pending','first','reverse']) {
    const f=fixture()
    const short=turn(1,{from:2,to:7}),long=turn(1,{from:2,to:11})
    f.emit(order==='reverse'?long:short)
    if (order==='first' || order==='reverse') f.emit(order==='reverse'?short:long)
    f.emit(turn(2,{from:8,to:15}))
    if (order==='loaded' || order==='pending') {
      const load=f.load(2)
      if (order==='loaded') {
        f.reads[0].resolve(lines(9))
        assert.equal(await load,true)
      }
      const copy=f.copy(2)
      f.emit(long)
      assert.equal(copy(assert.fail),false)
      if (order==='pending') {
        f.reads[0].resolve(lines(9))
        assert.equal(await load,false)
      }
    }
    assert.equal(f.entries()[0].conflict,true)
    for (const n of [1,2]) {
      assert.equal(f.available(n),false)
      assert.equal(f.page(n),null)
      assert.equal(await f.load(n),false)
    }
    assert.equal(f.reads.length,['pending','loaded'].includes(order)?1:0)
    f.emit(turn(3,{from:16,to:17}))
    assert.equal(f.available(3),true)
    f.emit(turn(21,{from:210,to:220}))
    assert.equal(f.available(2),false)
    f.reconnect()
    f.emit(turn(2,{from:8,to:15}))
    assert.equal(f.available(2),false)
    f.live.opening++
    f.emit(short)
    f.emit(turn(2,{from:8,to:15}))
    assert.equal(f.available(1),true)
    assert.equal(f.available(2),true)
  }
})

test('retained ambiguity is scoped to the actual file and intersects the entire range',jsOnly,async()=>{
  const f=fixture()
  f.emit(turn(1,{from:500,to:515}))
  f.emit(turn(1,{from:500,to:525}))
  f.reconnect()
  assert.deepEqual(f.entries(),[])
  f.emit(turn(1,{from:2,to:500}))
  assert.equal(f.available(1),false)
  f.emit(turn(2,{from:526,to:530}))
  assert.equal(f.available(2),true)
  f.rotate()
  f.emit(turn(3,{from:500,to:515}))
  assert.equal(f.available(3),true)
})

function* orders(rest) {
  if (!rest.length) yield []
  for (const key of rest) for (const suffix of orders(rest.filter(k=>k!==key))) yield [key,...suffix]
}

test('quarantine covers entire intersecting claims and is independent of the insertion order',jsOnly,()=>{
  const spans={S:[1,2,7],L:[1,2,11],N:[2,8,15],T:[3,14,23],U:[4,22,27]}
  for (const [letters,limit] of [['SLN',15],['SLNTU',27]]) {
    let count=0
    for (const order of orders([...letters])) {
      count++
      const f=fixture()
      for (const key of order) {
        const [n,from,to]=spans[key]
        f.emit(turn(n,{from,to}))
      }
      for (const n of [2,3]) {
        for (const from of [12,limit]) {
          f.reconnect()
          f.emit(turn(n,{from,to:limit}))
          assert.equal(f.available(n),false,order.join('')+' turn '+n+' from '+from)
          assert.equal(f.page(n),null)
        }
      }
      f.reconnect()
      f.emit(turn(7,{from:limit+1,to:limit+9}))
      assert.equal(f.available(7),true,order.join('')+' adjacent')
    }
    assert.equal(count,letters==='SLN'?6:120)
  }
})
