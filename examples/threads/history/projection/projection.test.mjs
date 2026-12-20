import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {inspect} from 'node:util'
import {cliOnly,jsOnly,readTree,loadDecision,product,decisionCase,matrix,scratch} from '../../source/support.mjs'

const base='../history/projection/projection'
const types={scope:'Scope',kind:'Kind',receipt:'Receipt',link:'Match'}
// The oracle is a numbered rule list, not a copy of the machine tree.
const rules=[
  [1,f=>f.scope!=='Current','Hidden'],
  [2,f=>f.link==='Conflict','Check'],
  [3,f=>f.kind==='Command'&&f.receipt==='Accepted','Dismiss'],
  [4,f=>f.kind==='Command','Keep'],
  [5,f=>f.link==='Absent','Keep'],
  [6,f=>f.receipt==='Rejected','Check'],
  [7,f=>f.receipt==='Budget','Check'],
  [8,f=>f.link==='Mapped'&&f.receipt!=='Accepted','Check'],
  [9,f=>f.link==='Direct','Check'],
  [10,()=>true,'Link']
]
const decideBy=(order,f)=>{
  const place=order.findIndex(([,holds])=>holds(f))
  return [order[place][2],place+1]
}
const rows=product({scope:['Current','Stale','Denied'],kind:['Message','Command'],
  receipt:['Open','Received','Accepted','Budget','Rejected'],link:['Absent','Direct','Mapped','Conflict']})
// One frozen input per reached row.
const sample=row=>Object.freeze(rows.find(f=>decideBy(rules,f)[1]===row))
const text=value=>value===undefined?'undefined':JSON.stringify(value)
const tally={Hidden:80,Check:19,Keep:17,Link:1,Dismiss:3}
const last=rules.at(-1)[0]

// A literal text as a pattern for the report of the native runner.
const pattern=string=>new RegExp(string.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))

// Copy of the tree with the fork rows reordered, dropped or given another condition. The loader
// takes consecutive numbers, the else row only last, and reads equal to the names the conditions use.
function copy(tree,{drop,order=rules.map(([n])=>n),cond}) {
  const next=JSON.parse(JSON.stringify(tree))
  const fork=next.states.find(s=>s.kind==='fork')
  const byNumber=new Map(fork.rows.map(r=>[r.n,r]))
  if (cond) byNumber.get(cond.n).cond=cond.value
  fork.rows=order.filter(n=>n!==last&&n!==drop).map(n=>byNumber.get(n))
  fork.rows.push(byNumber.get(last))
  fork.rows.forEach((r,i)=>{r.n=i+1})
  const names=expr=>expr.op==='name'?[expr.name]:expr.op==='variant'?[]:[...names(expr.left),...names(expr.right)]
  fork.reads=[...new Set(fork.rows.flatMap(r=>r.cond?names(r.cond):[]))]
  // A row that no longer has a source leaves its end without a reader.
  next.states=next.states.filter(s=>s.kind==='fork'||fork.rows.some(r=>r.to===s.name))
  next.ends.rows=next.ends.rows.filter(r=>fork.rows.some(x=>x.to===r.state))
  return next
}

test('projection all 120 combinations, first true row and closed input',jsOnly,()=>{
  const tree=readTree(base)
  assert.equal(tree.machine,'HistoryProjection')
  assert.equal(tree.revision,1)
  assert.deepEqual(tree.types.variants.map(t=>[t.name,t.cases.map(c=>c.name)]),[
    ['Scope',['Current','Stale','Denied']],['Kind',['Message','Command']],
    ['Receipt',['Open','Received','Accepted','Budget','Rejected']],
    ['Match',['Absent','Direct','Mapped','Conflict']],['Projection',['Hidden','Check','Keep','Link','Dismiss']]])
  const decide=loadDecision(tree)
  assert.equal(rows.length,120)
  assert.equal(new Set(rows.map(text)).size,120)
  const seen={}
  const reached=new Set()
  for (const f of rows) {
    const [name,row]=decideBy(rules,f)
    reached.add(row)
    seen[name]=(seen[name]??0)+1
    const before=text(f)
    const result={$variant:'Projection',name}
    assert.deepEqual(decide(f),result)
    assert.deepEqual(decide.explain(f),{fork:'Decide',row,end:'End'+name,result})
    assert.equal(text(f),before)
    assert.ok(Object.isFrozen(f))
  }
  assert.deepEqual(seen,tally)
  assert.deepEqual([...reached].sort((a,b)=>a-b),[1,2,3,4,5,6,7,8,9,10])
  assert.deepEqual(decide(sample(10)),{$variant:'Projection',name:'Link'})
})

test('projection rejects every malformed input with TypeError',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  // One value of every other type, to pass as a value of the field's own type.
  const cases=Object.fromEntries(readTree(base).types.variants.map(t=>[t.name,t.cases.map(c=>c.name)]))
  const bad=[]
  // Every bad input is the whole valid input with one field replaced; the other three stay valid.
  const add=(key,value)=>bad.push(['field '+key+' '+text(value),{...rows[0],[key]:value}])
  for (const key of Object.keys(types)) {
    add(key,undefined)
    add(key,null)
    add(key,'misspelled')
    add(key,false)
    // An existing case of another enum, and the own variant without a name.
    const other=Object.values(types).find(type=>type!==types[key])
    add(key,{$variant:other,name:cases[other][0]})
    add(key,{$variant:types[key]})
    const partial={...rows[0]}
    delete partial[key]
    bad.push(['missing '+key,partial])
  }
  bad.push(['extra field',{...rows[0],extra:true}])
  bad.push(['not an object','x'])
  assert.equal(bad.length,30)
  assert.equal(new Set(bad.map(([,arg])=>inspect(arg,{sorted:true}))).size,30)
  // The form of the argument reaches both entry points unchanged.
  for (const [what,input] of bad) {
    for (const call of [decide,decide.explain]) {
      assert.throws(()=>call(input),e=>{assert.ok(e instanceof TypeError,what+': '+e);return true},what)
    }
  }
})

test('projection priority permutations and dropped rows on tree copies',jsOnly,()=>{
  const tree=readTree(base)
  const decide=loadDecision(tree)
  // [dropped row, input, outcome without the row or null when it stays]. Rows 6 and 7 share the end
  // of rows 8 and 9 for the remaining Direct and Mapped inputs: without them the answer is the same,
  // only the reported row moves. They do not share the end with the else row, which answers Link.
  const dropped=[
    [1,{scope:'Stale',kind:'Message',receipt:'Rejected',link:'Direct'},'Check'],
    [9,{scope:'Current',kind:'Message',receipt:'Accepted',link:'Direct'},'Link'],
    [2,{scope:'Current',kind:'Command',receipt:'Accepted',link:'Conflict'},'Dismiss'],
    [3,{scope:'Current',kind:'Command',receipt:'Accepted',link:'Direct'},'Keep'],
    [4,{scope:'Current',kind:'Command',receipt:'Budget',link:'Direct'},'Check'],
    [5,{scope:'Current',kind:'Message',receipt:'Accepted',link:'Absent'},'Link'],
    [6,{scope:'Current',kind:'Message',receipt:'Rejected',link:'Direct'},null],
    [7,{scope:'Current',kind:'Message',receipt:'Budget',link:'Direct'},null],
    [8,{scope:'Current',kind:'Message',receipt:'Open',link:'Mapped'},'Link']
  ]
  for (const [n,f,name] of dropped) {
    const kept=rules.filter(([row])=>row!==n)
    const changed=loadDecision(copy(tree,{drop:n}))
    const intact=decide(f)
    if (name) assert.notEqual(intact.name,name)
    assert.deepEqual(changed(f),name?{$variant:'Projection',name}:intact)
    if (!name) assert.notEqual(changed.explain(f).row,decide.explain(f).row)
    assert.equal(changed.explain(f).row,decideBy(kept,f)[1])
  }
  // [new row order with the else row last, input, outcome].
  const permuted=[
    [[3,1,2,4,5,6,7,8,9,10],{scope:'Stale',kind:'Command',receipt:'Accepted',link:'Direct'},'Dismiss'],
    [[1,3,2,4,5,6,7,8,9,10],{scope:'Current',kind:'Command',receipt:'Accepted',link:'Conflict'},'Dismiss'],
    [[1,2,6,3,4,5,7,8,9,10],{scope:'Current',kind:'Command',receipt:'Rejected',link:'Direct'},'Check'],
    [[1,2,8,3,4,5,6,7,9,10],{scope:'Current',kind:'Command',receipt:'Open',link:'Mapped'},'Check'],
    [[1,2,3,4,6,5,7,8,9,10],{scope:'Current',kind:'Message',receipt:'Rejected',link:'Absent'},'Check'],
    [[2,1,3,4,5,6,7,8,9,10],{scope:'Denied',kind:'Message',receipt:'Open',link:'Conflict'},'Check'],
    [[1,2,4,3,5,6,7,8,9,10],{scope:'Current',kind:'Command',receipt:'Accepted',link:'Direct'},'Keep']
  ]
  for (const [order,f,name] of permuted) {
    const moved=loadDecision(copy(tree,{order}))
    assert.notEqual(decide(f).name,name)
    assert.deepEqual(moved(f),{$variant:'Projection',name})
    assert.deepEqual(moved.explain(f),{fork:'Decide',row:decideBy(rules.slice().sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0])),f)[1],
      end:'End'+name,result:{$variant:'Projection',name}})
  }
})

test('projection former row 8 and the missing row 9 change a counted number of outcomes',jsOnly,()=>{
  const tree=readTree(base)
  const compare=(key,n)=>({op:'==',left:{op:'name',name:key},right:{op:'variant',type:types[key],name:n}})
  // The inputs whose outcome a changed tree turns into another one, with the new outcome.
  const differences=(mutant,expected)=>{
    const changed=rows.flatMap(f=>{const [before]=decideBy(rules,f),after=mutant(f).name;return after===before?[]:[[text(f),after]]})
    assert.deepEqual(changed.slice().sort(),expected.slice().sort())
    assert.equal(changed.length,expected.length)
  }
  const input=(receipt,link)=>text({scope:'Current',kind:'Message',receipt,link})
  // The first row 8 asked for Receipt.Open only: a mapped card with any other receipt but Accepted slipped to Link.
  differences(loadDecision(copy(tree,{cond:{n:8,value:{op:'and',left:compare('link','Mapped'),right:compare('receipt','Open')}}})),
    [[input('Received','Mapped'),'Link']])
  // Without row 9 a message matched only by its client turn was linked with Open, Received or Accepted.
  differences(loadDecision(copy(tree,{drop:9})),
    ['Open','Received','Accepted'].map(receipt=>[input(receipt,'Direct'),'Link']))
})

test('projection native corpus of 120 scenarios and intentionally wrong expectations',cliOnly,t=>{
  const wrong=matrix(t,base,rows.map(f=>decisionCase(f,types,'Projection',decideBy(rules,f)[0])))
  const [first]=decideBy(rules,rows[0])
  const other=Object.keys(tally).find(name=>name!==first)
  assert.match(wrong(0,steps=>{steps[0].expect.state='End'+other}),pattern(`expected End${other}, got End${first}`))
  // One wrong expectation per reached row: the end, then only the answer.
  for (let n=1;n<=10;n++) {
    const f=sample(n)
    const [name]=decideBy(rules,f)
    const index=rows.indexOf(f)
    const else_=name==='Hidden'?'Keep':'Hidden'
    assert.match(wrong(index,steps=>{steps[0].expect.state='End'+else_}),pattern(`expected End${else_}, got End${name}`))
    assert.match(wrong(index,steps=>{steps[0].expect.outcome='answer:'+JSON.stringify({$variant:'Projection',name:else_})}),
      pattern(`expected answer:{"$variant":"Projection","name":"${else_}"}, got answer:{"$variant":"Projection","name":"${name}"}`))
  }
})

// The native runner, alone: the directory name has a space, the source is read as CRLF.
function native(t) {
  const dir=scratch(t)
  const invoke=(args,status)=>{
    const run=spawnSync(process.env.ALULA_CLI,args,{cwd:dir,encoding:'utf8',timeout:120000})
    assert.equal(run.status,status,run.error?.message??(run.stdout+run.stderr).slice(-1100))
    return run.stdout+run.stderr
  }
  const source=new URL('./projection.alula.md',import.meta.url)
  writeFileSync(join(dir,'source.md'),readFileSync(source,'utf8').replaceAll('\r\n','\n').replaceAll('\n','\r\n'))
  invoke(['compile','source.md','-o','HistoryProjection.alula.json'],0)
  assert.deepEqual(readFileSync(join(dir,'HistoryProjection.alula.json')),readFileSync(new URL('./projection.json',import.meta.url)))
  return {dir,invoke}
}
function scenario(dir,name,input,expect) {
  const file=name+'.alula.test.json'
  writeFileSync(join(dir,file),JSON.stringify({kind:'test',machine:'HistoryProjection',name,start_at:0,
    steps:[{do:'feed',event:{kind:'start',input},expect}]}))
  return file
}
const value=(type,name)=>({$variant:type,name:name??'Current'})

test('projection native runner refuses an unknown variant, a missing field, null and a foreign variant',cliOnly,t=>{
  const {dir,invoke}=native(t)
  const good={scope:value('Scope'),kind:value('Kind','Message'),receipt:value('Receipt','Accepted'),link:value('Match','Mapped')}
  const linked={state:'EndLink'}
  assert.match(invoke(['run','HistoryProjection.alula.json',scenario(dir,'good',good,linked)],0),/\bok\b/)
  for (const [name,input] of [
    ['unknown',{...good,link:value('Match','Echo')}],
    ['missing',{scope:good.scope,kind:good.kind,receipt:good.receipt}],
    ['null',{...good,link:null}],
    ['foreign',{...good,link:value('Receipt','Open')}]
  ]) {
    const output=invoke(['run','HistoryProjection.alula.json',scenario(dir,name,input,linked)],1)
    assert.ok(output.includes('expected EndLink, got Decide'),name+': '+output)
  }
})

test('projection native runner does not equate an extra field with the JS profile',cliOnly,t=>{
  // The native start ignores an input field the machine does not declare; loadDecision throws TypeError (see above).
  const {dir,invoke}=native(t)
  const input={scope:value('Scope'),kind:value('Kind','Command'),receipt:value('Receipt','Accepted'),link:value('Match','Direct'),
    extra:value('Kind','Message')}
  assert.match(invoke(['run','HistoryProjection.alula.json',scenario(dir,'extra',input,{state:'EndDismiss'})],0),/\bok\b/)
})
