import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'

const {ALULA_JS:js,ALULA_CLI:cli}=process.env
const root=fileURLToPath(new URL('.',import.meta.url))
const tree=name=>JSON.parse(readFileSync(join(root,name+'.json'),'utf8'))
const load=name=>import(pathToFileURL(resolve(js,'src',name+'.mjs')))
const {loadDecision}=js?await load('index'):{}
const {loadSession}=js?await load('session'):{}
const useJS={skip:!js && 'ALULA_JS is required'}
const useCLI={skip:!cli && 'ALULA_CLI is required'}
const facts={
  eligibility:['Current','Stale','Denied'], registry:['Loading','Known','Unavailable'],
  checkout:['Working','Ready'],daemon:['Available','Incompatible','Unavailable'],
  source:['Present','Connect','Missing'],selection:['Ready','Blocked']
}
const cases=Object.entries(facts).reduce((rows,[k,list])=>
  rows.flatMap(row=>list.map(v=>({...row,[k]:v}))),[{}])
function reference({eligibility,registry,checkout,daemon,source,selection}) {
  if (eligibility!=='Current') return ['Stop',1]
  if (registry!=='Known') return registry==='Loading'?['Load',2]:['Stop',3]
  if (checkout!=='Ready') return ['Wait',4]
  if (daemon!=='Available') return [daemon,daemon==='Incompatible'?5:6]
  if (source!=='Present') return [source,source==='Connect'?7:8]
  return selection==='Blocked'?['Blocked',9]:['Reserve',10]
}

test('only one of 324 complete admission inputs reserves the message',useJS,()=>{
  const decide=loadDecision(tree('admission'))
  assert.equal(cases.length,324)
  assert.equal(new Set(cases.map(x=>JSON.stringify(x))).size,324)
  const ready=cases.filter(input=>decide(input).name==='Reserve')
  assert.equal(ready.length,1)
  const exercised=new Set()
  for(const input of cases) {
    const [name,row]=reference(input)
    const result={$variant:'Admission',name}
    assert.deepEqual(decide(input),result)
    assert.deepEqual(decide.explain(input),{fork:'Decide',row,end:'End'+name,result})
    exercised.add(row)
  }
  assert.equal(exercised.size,10)
  for(const field of Object.keys(facts)) {
    const partial={...ready[0]}
    delete partial[field]
    for(const x of [partial,{...partial,[field]:null},{...partial,[field]:false},{...partial,[field]:'other'}])
      assert.throws(()=>decide(x),TypeError)
  }
  const mutant=tree('admission')
  const rows=mutant.states[0].rows
  for (const k of ['to','cond']) [rows[0][k],rows[1][k]]=[rows[1][k],rows[0][k]]
  const changed=loadDecision(mutant)
  assert.equal(cases.filter(i=>changed(i).name!==decide(i).name).length,72)
})

const request={
  Inspect:{load:'Loading',wait:'Waiting',connect:'Connecting',reserve:'Reserving',refuse:'Refused',cancel:'Cancelled'},
  ...Object.fromEntries(['Loading','Waiting','Connecting'].map(s=>[s,{refresh:'Inspect',refuse:'Refused',cancel:'Cancelled'}])),
  Reserving:{stored:'Prepared',refuse:'Refused',cancel:'Cancelled'}, Prepared:{}, Refused:{}, Cancelled:{}
}
const effect={Ready:{begin:'Pending'},Pending:{accept:'Accepted',reject:'Rejected',doubt:'Checking'},
  Checking:{accept:'Accepted',reject:'Rejected',absent:'Absent'},Accepted:{},Rejected:{},Absent:{}}
const marker='operation-α-7'
const signals={request:['load','wait','connect','refresh','reserve','stored','refuse','cancel'],
  effect:['begin','accept','reject','doubt','absent']}
const argument=name=>['begin','stored'].includes(name)?marker:undefined
const paths={Inspect:[],Loading:['load'],Waiting:['wait'],Connecting:['connect'],Reserving:['reserve'],
  Prepared:['reserve','stored'],Refused:['refuse'],Cancelled:['cancel'],
  Ready:[],Pending:['begin'],Checking:['begin','doubt'],Accepted:['begin','accept'],
  Rejected:['begin','reject'],Absent:['begin','doubt','absent']}
function scenarios(name,model) {
  return Object.keys(model).flatMap(state=>signals[name].map(last=>{
    let at=Object.keys(model)[0], value=''
    return [...paths[state],last].map(event=>{
      const from=at
      const to=model[from][event]
      const row=to ? Object.keys(model[from]).indexOf(event)+1 : null
      if (to) {at=to;value=argument(event)??value}
      const answer=Object.keys(model[at]).length?null:['Accepted','Prepared'].includes(at)?value:''
      return {event,from,row,snapshot:{state:at,data:{[name==='effect'?'operation':'client']:value},answer}}
    })
  }))
}

for(const [name,model] of Object.entries({request,effect})) {
  const all=scenarios(name,model)
  test(name+' across every state, signal and JSON resume',useJS,()=>{
    const factory=loadSession(tree(name))
    for(const steps of all) {
      let session=factory.create()
      for(const {event,from,row,snapshot} of steps) {
        session=factory.resume(JSON.parse(JSON.stringify(session.checkpoint())))
        const actual=session.transition(event,argument(event))
        assert.deepEqual(actual,{from,row,status:row?'applied':'ignored',snapshot})
      }
    }
  })
}
function folder(t) {
  const path=mkdtempSync(join(tmpdir(),'new chat '))
  t.after(()=>rmSync(path,{recursive:true,force:true}))
  return path
}
function invoke(args,code=0) {
  const result=spawnSync(cli,args,{cwd:root,encoding:'utf8',timeout:60000})
  assert.equal(result.status,code,result.error?.message??(result.stdout+result.stderr).slice(-950))
  return result.stdout
}
test('three compiled trees and 418 independent CLI cases including restart',useCLI,t=>{
  const dir=folder(t)
  let count=0
  function add(machine,steps) {
    const name='case-'+(++count)
    writeFileSync(join(dir,name+'.alula.test.json'),JSON.stringify({kind:'test',machine,name,start_at:1000,steps}))
  }
  for (const name of ['admission','effect','request']) {
    const file=join(dir,name+'.alula.json')
    invoke(['compile',name+'.alula.md','-o',file])
    assert.deepEqual(readFileSync(file),readFileSync(join(root,name+'.json')))
    invoke(['render',file,'--language','en','-o',join(dir,name+'.out')])
    assert.equal(readFileSync(join(dir,name+'.out'),'utf8'),readFileSync(join(root,name+'.alula.md'),'utf8').replaceAll('\r\n','\n'))
  }
  for(const values of cases) {
    const input=Object.fromEntries(Object.entries(values).map(([key,name])=>[key,{$variant:key[0].toUpperCase()+key.slice(1),name}]))
    const [name]=reference(values)
    add('FirstAdmission',[{do:'feed',event:{kind:'start',input},
      expect:{state:'End'+name,outcome:'answer:'+JSON.stringify({$variant:'Admission',name})}}])
  }
  for(const [name,model] of Object.entries({request,effect})) {
    for(const scenario of scenarios(name,model)) {
      const steps=[{do:'feed',event:{kind:'start'}}]
      for(const {event,snapshot:{state,data,answer}} of scenario)
        steps.push({do:'restart'},{do:'feed',event:{kind:'signal',name:event,input:argument(event)},
          expect:{state,data,...(answer===null?{}:{outcome:'answer:'+answer})}})
      add(tree(name).machine,steps)
    }
  }
  assert.equal(count,418)
  assert.match(invoke(['test',dir]),/\b418 of 418 tests passed\b/)
  const bad=join(dir,'case-1.alula.test.json')
  const data=JSON.parse(readFileSync(bad,'utf8'))
  data.steps[0].expect.state='EndReserve'
  writeFileSync(bad,JSON.stringify(data))
  assert.match(invoke(['run',join(dir,'admission.alula.json'),bad],1),/expected EndReserve, got EndLoad/)
})
