import test from 'node:test'
import assert from 'node:assert/strict'
import {workspaceReads} from './reader.mjs'
import {jsOnly,policy,trees,prepare} from './support.mjs'

const facts=()=>({account:'owner',project:'project',trace:'thread',daemon:'local',registration:'d1',
  tree:'folder',opening:'1',generation:0,grant:1,base:'start',head:'HEAD',access:'Allowed'})
const deferred=()=>Promise.withResolvers()
const patch=value=>({patch:value,undo:'token',hunks:[{token:'delete',row:0,key:'keep'}]})
function fixture() {
  const live=facts(),cleared=[],calls=[]
  const api=workspaceReads(policy.read,{current:()=>live,clear:slot=>cleared.push(slot)})
  const fetch=(owner,value,slot='main',path='/p',kind='Patch',reuse=false)=>
    api.request(owner,slot,kind,path,ticket=>{calls.push(ticket);return value},{reuse})
  return {api,live,cleared,calls,fetch}
}

test('four separate contracts reject valid incompatible trees before dispatch',jsOnly,()=>{
  assert.deepEqual(policy.setup.describe().data,[{name:'projectId',type:'str'}])
  const renamed=JSON.parse(JSON.stringify(trees()).replaceAll('"projectId"','"projectID"'))
  assert.throws(()=>prepare(renamed),/\$\.data\[0\].name/)
  const extended=trees()
  extended.setup.data.push({name:'shadow',type:'str',initial:{expr:{op:'lit',value:''}}})
  assert.throws(()=>prepare(extended),/\$\.data/)
  for(const [tree,field] of [['read','outcome'],['permit','operation'],['route','selection']]) {
    const changed=trees()
    changed[tree]=JSON.parse(JSON.stringify(changed[tree]).replaceAll('"'+field+'"','"other"'))
    assert.throws(()=>prepare(changed),/\$\.input\.fields/)
  }
})

test('a viewer has one attempt per destination and independent expanded directories',jsOnly,async()=>{
  const {api,fetch,calls,cleared}=fixture()
  const owner=api.capture(),a=deferred(),b=deferred(),c=deferred()
  const first=fetch(owner,a.promise),second=fetch(owner,b.promise),last=fetch(owner,c.promise)
  assert.equal(api.peek('main').action,'Loading')
  a.resolve(patch('expired'))
  assert.equal(await first,'Drop')
  assert.equal(api.peek('main').action,'Loading')
  c.reject(Error('private crash'))
  assert.equal(await last,'Failure')
  b.resolve(patch('late'))
  assert.equal(await second,'Drop')
  assert.deepEqual(api.peek('main'),{action:'Failure',value:undefined})
  assert.deepEqual(cleared,['main','main'])
  const folder=deferred(),other=deferred()
  const p=fetch(owner,folder.promise,'folder-a','/a','Folder')
  const q=fetch(owner,other.promise,'folder-b','/b','Folder')
  other.resolve({ok:true,path:'/b',entries:[]})
  assert.equal(await q,'Blank')
  const body={ok:true,path:'/a',entries:[{name:'<файл>',unknown:'secret'}],recent:['/a']}
  folder.resolve(body)
  assert.equal(await p,'Show')
  body.entries[0].name='changed'
  assert.deepEqual(api.peek('folder-a').value.entries,[{name:'<файл>'}])
  assert.throws(()=>{api.peek('folder-a').value.recent[0]='y'},TypeError)
  assert.equal(await fetch(owner,null,'folder-a','/a','Folder',true),'Show')
  assert.equal(calls.length,5)
  assert.equal(await fetch(owner,{ok:true,path:'/c',entries:[]},'folder-a','/c','Folder',true),'Blank')
  assert.equal(calls.length,6)
  assert.equal(api.peek('folder-b').value.path,'/b')
  const git={ok:true,branch:'main',sources:['refs/heads/main'],isRepo:true,worktrees:['/old']}
  assert.equal(await fetch(owner,git,'refs','/c','Git'),'Show')
  git.worktrees[0]='/untested'
  assert.deepEqual(api.peek('refs').value.worktrees,['/old'])
  assert.ok(Object.isFrozen(calls[0].owner))
})

test('revocation clears values and refuses stale reads, errors and cache reuse',jsOnly,async()=>{
  const changes={account:'other',project:'other',trace:'new',daemon:'another',tree:'worktree',opening:'2',
    registration:'d2',generation:1,head:'new',base:'new',grant:2,access:'Denied'}
  for(const [key,value] of [...Object.entries(changes),['access','Unknown'],['grant',undefined],['access',true]]) {
    const {api,live,fetch,calls,cleared}=fixture()
    const owner=api.capture(),late=deferred()
    await fetch(owner,patch('sensitive'))
    const wait=fetch(owner,late.promise,'more')
    live[key]=value
    api.sync()
    assert.deepEqual(cleared,['main','more'],key)
    assert.equal(api.peek('main'),null)
    late.reject(Error('late'))
    assert.equal(await wait,'Drop')
    const result=await fetch(owner,patch('forbidden'),'main','/p','Patch',true)
    assert.ok(['Drop','Purge','Block','Refresh'].includes(result),key)
    assert.equal(calls.length,2)
    assert.equal(api.peek('main'),null)
  }
})

test('each reread checks registration, grant and ref pair before publishing',jsOnly,async()=>{
  for(const [change,expected] of [[{registration:'replacement'},'Drop'],[{opening:'3'},'Drop'],
    [{grant:2},'Refresh'],[{head:'next'},'Refresh'],[{base:'prev'},'Refresh'],
    [{access:'Unknown'},'Block'],[{access:'Denied'},'Purge']]) {
    const {api,live,fetch}=fixture()
    const pending=deferred()
    const done=fetch(api.capture(),pending.promise)
    Object.assign(live,change)
    let reads=0
    pending.resolve({get patch(){reads++;return 'expired'}})
    assert.equal(await done,expected)
    assert.equal(reads,0)
    assert.equal(api.peek('main'),null)
  }
  const {api,live,fetch}=fixture()
  const stale=api.capture()
  assert.equal(await fetch(stale,{get patch(){live.access='Denied'; return 'secret'}}),'Purge')
  live.access='Allowed'
  live.grant=2
  assert.equal(await fetch(stale,patch('old')),'Refresh')
  const owner=api.capture()
  assert.equal(await fetch(owner,patch('visible')),'Show')
  assert.equal(await fetch({...owner},patch('copy')),'Drop')
  assert.equal(await fetch(owner,null,'main','/p','Patch',true),'Show')
  const wait=deferred()
  const current=fetch(owner,wait.promise)
  api.destroy()
  wait.resolve(patch('after close'))
  assert.equal(await current,'Drop')
  assert.equal(api.peek('main'),null)
  assert.equal(api.allowed(owner),false)
})

test('partial, binary and malformed replies have no write or review material',jsOnly,async()=>{
  const {api,fetch}=fixture()
  const owner=api.capture()
  const bytes=new TextEncoder().encode('+текст💡').slice(0,-1)
  for(const [value,expected,content] of [
    [patch(''),'Blank',''],[patch('alpha'),'Show','alpha'],
    [{...patch(bytes),truncated:true},'Partial','+текст'],
    [patch(bytes),'Failure'],[patch('\ufffd'),'Partial','\ufffd'],
    [{binary:true,...patch('private')},'Partial',''],[patch('a\0b'),'Partial',''],
    [patch('Binary files a/file and b/file differ'),'Partial',''],
    [{...patch('a'),truncated:'false'},'Failure'],[{error:'do not leak'},'Failure'],[{},'Failure'],[null,'Failure']
  ]) {
    assert.equal(await fetch(owner,value),expected)
    const record=api.peek('main')
    assert.equal(record.action,expected)
    assert.equal(record.value?.patch,content)
    assert.equal(record.value?.hunks,undefined)
    assert.equal(record.value?.undo,undefined)
  }
})
