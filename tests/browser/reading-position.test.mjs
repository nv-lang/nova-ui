import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindReadingPosition} from '../../client/index.js'

function lab(follow) {
  const listeners = new Set()
  let scroll = 85, callback, stopped = false
  const list = {children:[],getBoundingClientRect:()=>({top:20})}
  const port = {
    contains:node=>node===list,
    clientHeight:130, clientTop:2,
    get scrollHeight() {return list.children.reduce((n,row)=>n+row.height,0)},
    get scrollTop() {return scroll},
    set scrollTop(n) {scroll=Math.min(Math.max(0,this.scrollHeight-this.clientHeight),Math.max(0,n))},
    getBoundingClientRect:()=>({top:18}),
    addEventListener:(name,fn)=>listeners.add(fn),
    removeEventListener:(name,fn)=>listeners.delete(fn),
    ownerDocument:{defaultView:{ResizeObserver:class {
      constructor(cb) {callback=cb}
      observe() {}
      disconnect() {stopped=true}
    }}}
  }
  function row(id,height=60) {
    return {id,height,parentNode:list,getBoundingClientRect(){
      const at=list.children.indexOf(this)
      assert.notEqual(at,-1,'measured a detached row')
      const top=20-scroll+list.children.slice(0,at).reduce((n,r)=>n+r.height,0)
      return {top,bottom:top+this.height}
    }}
  }
  list.children=Array.from('abcdefg',id=>row(id))
  const settings={key:r=>r.id,follow}
  const api=bindReadingPosition(port,list,settings)
  return {api,port,list,settings,row,listeners,resize:()=>callback(),stopped:()=>stopped}
}

test('a prepend and late image preserve the visible row even with native compensation',()=>{
  const {port,api,list,row,resize}=lab()
  const start=list.children[1]
  const value=api.update(()=>{
    list.children.unshift(row('new',71))
    port.scrollTop+=14
    return 'ok'
  })
  assert.equal(value,'ok')
  assert.equal(port.scrollTop,156)
  assert.equal(start.getBoundingClientRect().top,-5)
  list.children[0].height+=79
  resize()
  assert.equal(port.scrollTop,235)
  list.children.at(-1).height+=50
  resize()
  assert.equal(port.scrollTop,235)
  assert.equal(start.getBoundingClientRect().top,-5)
})

test('replacing a shell uses its unique key and deleting it falls back to the next visible row',()=>{
  const {port,list,row,api}=lab()
  api.update(()=>{
    list.children[1].parentNode=null
    list.children[1]=row('b',80)
    list.children.unshift(row('new',25))
  })
  assert.equal(port.scrollTop,110)
  api.update(()=>{list.children.splice(2,1)[0].parentNode=null})
  assert.equal(port.scrollTop,30)
  api.update(()=>{
    list.children[1].parentNode=null
    list.children.splice(1,1,row('a',28),row('a',24))
  })
  assert.equal(port.scrollTop,22)
})

test('scrolling while waiting supersedes a prior sample and a later resize follows the new reader',()=>{
  const {port,list,row,api,resize,listeners}=lab()
  port.scrollTop=210
  api.update(()=>{list.children[2].height+=20})
  assert.equal(port.scrollTop,230)
  port.scrollTop=90
  for (const callback of listeners) callback()
  list.children[2].height+=25
  resize()
  assert.equal(port.scrollTop,90)
  api.update(()=>list.children.unshift(row('n',5)))
  assert.equal(port.scrollTop,95)
})

test('tail policy follows appends and late sizes only while following',()=>{
  const {port,list,row,api,resize,listeners}=lab()
  port.scrollTop=port.scrollHeight
  api.update(()=>list.children.push(row('tail',117)))
  assert.equal(port.scrollTop,port.scrollHeight-port.clientHeight)
  list.children.at(-1).height+=91
  resize()
  assert.equal(port.scrollTop,port.scrollHeight-port.clientHeight)
  port.scrollTop-=12
  for(const fn of listeners) fn()
  const before=port.scrollTop
  list.children.push(row('last'))
  resize()
  assert.equal(port.scrollTop,before)
  const fixed=lab(()=>false)
  fixed.port.scrollTop=fixed.port.scrollHeight
  const previous=fixed.port.scrollTop
  fixed.api.update(()=>fixed.list.children.push(fixed.row('tail')))
  assert.equal(fixed.port.scrollTop,previous)
})

test('a single owner detaches, releases old rows and ignores late callbacks',()=>{
  const {port,list,settings,api,listeners,resize,stopped}=lab()
  assert.equal(bindReadingPosition(port,list,settings),api)
  assert.equal(listeners.size,1)
  assert.throws(()=>bindReadingPosition(port,list,{}),TypeError)
  assert.throws(()=>api.update(undefined),TypeError)
  assert.throws(()=>api.update(()=>api.update(()=>{})),/unavailable/)
  assert.throws(()=>api.update(()=>{throw Error('host')}),/host/)
  api.destroy()
  api.destroy()
  assert.equal(stopped(),true)
  assert.equal(listeners.size,0)
  list.children[0].height=0
  resize()
  assert.equal(port.scrollTop,85)
  assert.throws(()=>api.update(()=>{}),/unavailable/)
  assert.notEqual(bindReadingPosition(port,list,settings),api)
})

test('a hidden port and a replacement list never inherit stale positions',()=>{
  const {api,port,list,resize}=lab()
  port.clientHeight=0
  api.reset()
  list.children[0].height+=148
  port.clientHeight=130
  resize()
  assert.equal(port.scrollTop,85)
  assert.throws(()=>bindReadingPosition(port,{}),TypeError)
  assert.throws(()=>bindReadingPosition(port,list,{follow:false}),TypeError)
})
