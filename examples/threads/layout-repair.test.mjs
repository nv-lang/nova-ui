import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {pathToFileURL,fileURLToPath} from 'node:url'

const js = process.env.ALULA_JS
const options = js ? {} : {skip:'Set ALULA_JS for the local repair profile'}
let layoutRepair
if (js) {
  const temp = mkdtempSync(join(tmpdir(),'nova-layout-'))
  try {
    const out=join(temp,'assets')
    execFileSync(process.execPath,[fileURLToPath(new URL('build-transfer.mjs',import.meta.url)),js,out])
    layoutRepair = (await import(pathToFileURL(join(out,'layout-repair.mjs')))).layoutRepair
  } finally { rmSync(temp,{force:true,recursive:true}) }
}

// A conditional host is simulated in memory. In Canopus the pin and the
// sidebar live in different storage records and need their own integration.
function fixture() {
  const before={generation:'user:1',threadId:'topic',projectId:'p',parentId:'',
    beforeId:'tail',pinned:true,pinRevision:4,sectionId:'work',sectionBeforeId:'later',sectionRevision:10}
  const after={...before,pinned:false,pinRevision:5,sectionId:'',sectionBeforeId:'',sectionRevision:11}
  const intent={requestId:'move-1',before,after}
  const current={...after}
  const untouched={threadId:'tail',pinned:true,sectionId:'work',sectionBeforeId:'topic'}
  const store={current,untouched,allowed:true,sections:['work','other'],
    receipt:{generation:'user:1',threadId:'topic',requestId:'move-1',status:'rejected'}}
  const writes=[]
  const repair=layoutRepair(intent,{
    observe:()=>structuredClone(store),
    compareAndRestore({generation,threadId,requestId,expected,restore}) {
      store.concurrent?.()
      if (requestId!==store.receipt.requestId || store.receipt.status!=='rejected' ||
          generation!==current.generation || threadId!==current.threadId ||
          !store.allowed || !store.sections.includes(restore.sectionId) ||
          !Object.keys(expected).every(key=>expected[key]===current[key])) return false
      writes.push({threadId,restore})
      Object.assign(current,restore)
      current.pinRevision++
      current.sectionRevision++
      return true
    }
  })
  return {store,current,repair,writes,intent}
}

test('only explicit recovery after rejection restores just the source thread and position',options,()=>{
  const {store,current,repair,writes,intent}=fixture()
  const untouched=structuredClone(store.untouched)
  assert.equal(repair.inspect().result.name,'Restore')
  assert.deepEqual(writes,[])
  intent.before.sectionId='changed-by-caller'
  assert.equal(repair.restore(),true)
  assert.equal(current.pinned,true)
  assert.equal(current.sectionId,'work')
  assert.equal(current.sectionBeforeId,'later')
  assert.equal(repair.restore(),false)
  assert.deepEqual(store.untouched,untouched)
  assert.deepEqual(writes,[{threadId:'topic',restore:{pinned:true,sectionId:'work',sectionBeforeId:'later'}}])
})

test('new facts after displaying the partial outcome block repair before any write',options,()=>{
  for(const change of [
    s=>s.sections.splice(0,1),s=>s.allowed=false,s=>delete s.allowed,s=>s.receipt=null,
    s=>s.receipt.status='applied',s=>s.receipt.requestId='different',s=>s.receipt.generation='other',
    s=>s.receipt.threadId='tail',s=>s.current.generation='user:2',s=>s.current.threadId='different',
    s=>s.current.pinRevision++,s=>s.current.sectionRevision++,s=>s.current.pinned=true,
    s=>s.current.sectionId='other',s=>s.current.sectionBeforeId='new-neighbor',
    s=>s.current.beforeId='other',s=>s.current.parentId='new-parent',s=>s.current.projectId='elsewhere',
    s=>s.current=null
  ]) {
    const {store,repair,writes}=fixture()
    assert.equal(repair.inspect().result.name,'Restore')
    change(store)
    const before=structuredClone(store)
    assert.equal(repair.restore(),false,String(change))
    assert.deepEqual(writes,[])
    assert.deepEqual(store,before)
  }
})

test('a lost receipt waits even if the local state happens to match',options,()=>{
  const {store,repair}=fixture()
  delete store.receipt
  assert.equal(repair.inspect().result.name,'Wait')
  assert.equal(repair.restore(),false)
})

test('host version check closes the gap after decision and before commit',options,()=>{
  const {store,current,repair,writes}=fixture()
  // A fresh observation, followed by an interleaving at the conditional commit.
  Object.defineProperty(store,'concurrent',{value(){ current.sectionRevision++;current.sectionId='other' }})
  assert.equal(repair.restore(),false)
  assert.equal(current.sectionId,'other')
  assert.deepEqual(writes,[])
})
