import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {inspect} from 'node:util'
import {show,declaration} from '../../create/reference/native.mjs'
import {repo,scratch,readTree,product,loadDecision,jsOnly,cliOnly,both,decisionCase,matrix} from '../support.mjs'

const base='context/context'
const change=['Changed','Same']
const values={
  target:['Thread','Draft','Absent'],source:['Direct','Indirect'],route:['Planning','Other'],
  history:['Present','Empty'],turn:['Cancelled','Other'],family:change,model:change,effort:change
}
const types={
  target:'Destination',source:'Selection',route:'Route',history:'History',
  turn:'Turn',family:'Difference',model:'Difference',effort:'Difference'
}
const inputs=product(values)
const result=name=>({$variant:'Transfer',name})
function reference({target,source,route,history,turn,family,model,effort}) {
  const planning=route==='Planning'
  const any=[family,model,effort].includes('Changed')
  const ordinary=history==='Present' && (family==='Changed' || (turn==='Cancelled' && model==='Changed'))
  const required=target==='Thread' && source==='Direct' && (planning ? any : ordinary)
  const row=target!=='Thread' ? 1 : source!=='Direct' ? 2 : planning ? (any ? 3 : 4)
    : !ordinary ? 7 : family==='Changed' ? 5 : 6
  const name=required?'Required':'Skip'
  return {fork:'Decision',row,end:'End'+name,result:result(name)}
}

test('the interface and all 384 distinct combinations are pinned',()=>{
  const tree=readTree(base)
  assert.equal(tree.machine,'ContextChange')
  assert.equal(tree.revision,1)
  assert.equal(tree.alula_version,'0.34')
  assert.equal(tree.ends.result,'Transfer')
  assert.deepEqual(tree.input.fields,Object.entries(types).map(([name,type])=>({name,type})))
  assert.equal(inputs.length,384)
  assert.equal(new Set(inputs.map(v=>JSON.stringify(v))).size,384)
})

test('the first matching rule gives the exact outcome and trace',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  const counts=Array(7).fill(0)
  for (const input of inputs) {
    const expected=reference(input)
    assert.deepEqual(decide(input),expected.result)
    assert.deepEqual(decide.explain(input),expected)
    counts[expected.row-1]++
  }
  assert.deepEqual(counts,[256,64,28,4,8,2,22])
})

test('planning without history, ordinary cancelled turns and the indirect pool boundary',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  const baseRow={target:'Thread',source:'Direct',route:'Other',history:'Empty',
    turn:'Other',family:'Same',model:'Same',effort:'Changed'}
  const needs=patch=>decide({...baseRow,...patch}).name
  assert.equal(needs({route:'Planning'}),'Required')
  assert.equal(needs({route:'Planning',source:'Indirect'}),'Skip')
  assert.equal(needs({history:'Present'}),'Skip')
  assert.equal(needs({history:'Present',turn:'Cancelled',model:'Changed'}),'Required')
  assert.equal(needs({turn:'Cancelled',model:'Changed'}),'Skip')
})

// Run the unmodified declaration. The enumerated field deltas below are
// realized by actual model, family and effort strings, including fallback.
test('the pinned Canopus function agrees on every materialized input',both,async t=>{
  const referencePath=join(scratch(t),'native.mjs')
  const app=show(repo,'app.js')
  const routes=show(repo,'routes.js')
  writeFileSync(referencePath,[
    declaration(routes,"export const DEFAULT_ROUTE = 'interactive';",'default route'),
    declaration(routes,'export const ROUTES = Object.freeze([','routes'),
    declaration(routes,'export const routeIds = () => ROUTES.map((r) => r.id);','routeIds'),
    declaration(routes,'export function normalizeRoute(value) {','normalizeRoute'),
    declaration(app,'function needsContextHandoff(session, source) {','needsContextHandoff'),
    'export {needsContextHandoff}'
  ].join('\n'))
  const {needsContextHandoff}=await import(pathToFileURL(referencePath))
  const decide=loadDecision(readTree(base))
  for (const input of inputs) {
    const source=input.source==='Indirect'?{pool:'alternate',level:'quick'}:{
      family:input.family==='Same'?'f':'g', model:input.model==='Same'?'one':'two',
      effort:input.effort==='Same'?'low':'high'
    }
    for (const fallback of [true,false]) {
      const session=input.target==='Absent'?undefined:{
        agent:'f',draft:input.target==='Draft',route:input.route.toLowerCase(),
        state:input.turn.toLowerCase(),messages:input.history==='Empty'?[]:[{role:'user'}],
        ...fallback?{options:{modelId:'one',effort:'low'}}:{source:{model:'one',effort:'low'}}
      }
      assert.equal(decide(input).name==='Required',needsContextHandoff(session,source),JSON.stringify(input))
    }
  }
})

test('all invalid inputs are distinct and rejected via both APIs',jsOnly,()=>{
  const decide=loadDecision(readTree(base))
  const seed=inputs[0]
  const bad=[null,[],0,{},{...seed,extra:true},undefined,true,42,'Thread',[seed],Object.values(seed),
    new Map(Object.entries(seed)),{target:'Thread'},{...seed,Target:'Thread'},{...seed,context:'Thread'}]
  for (const k of Object.keys(values)) {
    const partial={...seed}
    delete partial[k]
    bad.push(partial)
    for (const v of [null,undefined,false,0,{},[],values[k][0].toLowerCase(),'Foreign',
        [seed[k]],{$variant:types[k],name:seed[k]},'','Required','Skip'])
      bad.push({...seed,[k]:v})
  }
  assert.equal(bad.length,127)
  assert.equal(new Set(bad.map(v=>inspect(v,{sorted:true}))).size,bad.length)
  for(const v of bad) {
    assert.throws(()=>decide(v),TypeError)
    assert.throws(()=>decide.explain(v),TypeError)
  }
})

test('moving family ahead of the direct-source guard changes outcomes and explanations',jsOnly,()=>{
  const mutated=readTree(base)
  const [a,b]=[mutated.states[0].rows[1],mutated.states[0].rows[4]]
  for (const field of ['cond','to']) [a[field],b[field]]=[b[field],a[field]]
  const decide=loadDecision(mutated)
  assert.equal(inputs.filter(x=>decide(x).name!==reference(x).result.name).length,36)
  assert.equal(inputs.filter(x=>decide.explain(x).row!==reference(x).row).length,64)
  const pool={...inputs[0],source:'Indirect',route:'Other',turn:'Other',model:'Same',effort:'Same'}
  assert.deepEqual([reference(pool).result.name,decide(pool).name],['Skip','Required'])
})

test('raising the planning fallback masks exactly the planning changes',jsOnly,()=>{
  const mutated=readTree(base)
  const [a,b]=mutated.states[0].rows.slice(2,4)
  for(const field of ['cond','to']) [a[field],b[field]]=[b[field],a[field]]
  const decide=loadDecision(mutated)
  const lost=inputs.filter(x=>decide(x).name!==reference(x).result.name)
  assert.equal(lost.length,28)
  assert.ok(lost.every(x=>x.target==='Thread' && x.source==='Direct' && x.route==='Planning'))
})

test('native compilation and all 384 cases including a deliberately wrong assertion',cliOnly,t=>{
  const wrong=matrix(t,base,inputs.map(x=>decisionCase(x,types,'Transfer',reference(x).result.name)))
  const report=wrong(0,steps=>{
    steps[0].expect={state:'EndSkip',outcome:'answer:'+JSON.stringify(result('Skip'))}
  })
  assert.match(report,/expected EndSkip, got EndRequired/)
  assert.match(report,/answer:.*Skip.*answer:.*Required/)
})
