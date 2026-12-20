// Independent inputs for the JS profile and the native runner. Each CLI
// start is a new file so a terminal result cannot leak to the next input.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const {ALULA_CLI,ALULA_JS,CANOPUS}=process.env
export const cliOnly={skip:!ALULA_CLI && 'Set ALULA_CLI to the native executable'}
export const jsOnly={skip:!ALULA_JS && 'Set ALULA_JS to the source archive'}
export const repo=CANOPUS
export const both={skip:(!CANOPUS||!ALULA_JS) && 'Set both CANOPUS and ALULA_JS'}
const load=name=>import(pathToFileURL(resolve(ALULA_JS,'src',name+'.mjs')))
export const {loadDecision}=ALULA_JS?await load('index'):{}
export const {loadSession}=ALULA_JS?await load('session'):{}
const file=(base,suffix)=>new URL('./'+base+suffix,import.meta.url)
export const readTree=base=>JSON.parse(readFileSync(file(base,'.json'),'utf8'))
export function scratch(t) {
  const dir=mkdtempSync(join(tmpdir(),'switch source '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
export function product(fields) {
  return Object.entries(fields).reduce((all,[key,values])=>
    all.flatMap(previous=>values.map(value=>Object.freeze({...previous,[key]:value}))), [Object.freeze({})])
}
export function decisionCase(input,types,variant,name) {
  const args=Object.fromEntries(Object.entries(input).map(([k,n])=>[k,{$variant:types[k],name:n}]))
  return [{do:'feed',event:{kind:'start',input:args},
    expect:{state:'End'+name,outcome:'answer:'+JSON.stringify({$variant:variant,name})}}]
}
export function matrix(t,base,scenarios) {
  const dir=scratch(t)
  const invoke=(args,status=0)=>{
    const run=spawnSync(ALULA_CLI,args,{cwd:dir,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024})
    assert.equal(run.status,status,run.error?.message??(run.stdout+run.stderr).slice(-1100))
    return run.stdout
  }
  const machine=readTree(base).machine
  const tree='machine.alula.json'
  writeFileSync(join(dir,'source.md'),readFileSync(file(base,'.alula.md'),'utf8').replaceAll('\r\n','\n'))
  invoke(['compile','source.md','-o',tree])
  assert.deepEqual(readFileSync(join(dir,tree)),readFileSync(file(base,'.json')))
  const files=scenarios.map((steps,index)=>{
    const name='case-'+index
    const filename=name+'.alula.test.json'
    writeFileSync(join(dir,filename),JSON.stringify({kind:'test',machine,name,start_at:0,steps}))
    return filename
  })
  const lines=invoke(['test','.','-v']).trim().split(/\r?\n/)
  assert.equal(lines.at(-1),files.length+' of '+files.length+' tests passed')
  const passed=lines.filter(line=>line.startsWith('ok ')).map(line=>line.slice(3).split(/[\\/]/).at(-1))
  assert.deepEqual(passed.sort(),[...files].sort())
  return (index,change)=>{
    const bad=JSON.parse(readFileSync(join(dir,files[index]),'utf8'))
    change(bad.steps)
    writeFileSync(join(dir,'wrong.alula.test.json'),JSON.stringify(bad))
    return invoke(['run',tree,'wrong.alula.test.json'],1)
  }
}
