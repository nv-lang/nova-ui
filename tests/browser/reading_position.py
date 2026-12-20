"""Exercise reading anchors in real layout, with and without native scroll anchoring."""
from pathlib import Path
from playwright.sync_api import sync_playwright

CLIENT = Path(__file__).resolve().parents[2]/'client'
BASE = 'http://127.0.0.1:48101/'
HTML = """<!doctype html>
<style>
body {margin:0}
#viewport {height:255px;overflow:auto;border:2px solid black}
article {min-height:68px;padding:6px}
img {width:100%;display:block}
</style>
<input value="Untouched">
<div id="viewport"><div id="items"></div></div>
<script type="module">
import {bindReadingPosition} from './index.js'
const port=document.querySelector('#viewport'),list=document.querySelector('#items')
const make=i=>{
  const node=document.createElement('article')
  node.dataset.id=String(i)
  node.textContent='Sample line '+i
  return node
}
for(let i=0;i<30;i++) list.append(make(i))
const row=id=>list.querySelector('[data-id="'+id+'"]')
const top=id=>row(id).getBoundingClientRect().top
const wait=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
const input=document.querySelector('input')
input.focus()
input.setSelectionRange(2,6,'backward')
port.scrollTop=695
window.lab={port,list,make,wait,top,input,row,api:bindReadingPosition(port,list,{key:n=>n.dataset.id})}
</script>"""


def check(browser, width, anchor):
    p=browser.new_page(viewport={'width':width,'height':720}, service_workers='block')
    errors=[]
    def route(r):
        url=r.request.url
        name=url.removeprefix(BASE)
        if url==BASE:
            r.fulfill(content_type='text/html',body=HTML)
        elif name!=url and '/' not in name and name.endswith('.js') and (CLIENT/name).is_file():
            r.fulfill(content_type='text/javascript',body=(CLIENT/name).read_bytes())
        else:
            errors.append(url)
            r.abort()
    p.route('**/*',route)
    p.on('pageerror',lambda error:errors.append(str(error)))
    p.goto(BASE)
    p.wait_for_function('window.lab',timeout=5000)
    result=p.evaluate("""async anchor=>{
      const {port,list,make,wait,top,input,row,api}=lab
      port.style.overflowAnchor=anchor
      await wait()
      const baseline=top('8')
      api.update(()=>list.prepend(make(-1),make(-2)))
      await wait()
      const errors=[top('8')-baseline]
      port.scrollTop=1348
      const fresh=top('14')
      api.update(()=>list.prepend(make(-3)))
      await wait()
      errors.push(top('14')-fresh)
      const img=document.createElement('img')
      row('1').append(img)
      img.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="240"></svg>')
      await img.decode()
      await wait()
      errors.push(top('14')-fresh)
      const caret=[input===document.activeElement,input.selectionStart,input.selectionEnd,input.selectionDirection]
      input.blur()
      const selection=getSelection()
      const selected=row('15').firstChild
      selection.setBaseAndExtent(selected,10,selected,2)
      api.update(()=>{row('14').replaceWith(make(14));list.prepend(make(-4))})
      await wait()
      errors.push(top('14')-fresh)
      const offsets=[selection.anchorNode===selected,selection.anchorOffset,selection.focusOffset]
      const ordered=()=>[...list.children]
      const before=ordered()
      const moveUp=[...before]
      moveUp.splice(moveUp.indexOf(row('15')),1)
      moveUp.splice(moveUp.indexOf(row('14')),0,row('15'))
      const attempts=[()=>api.order(moveUp),()=>api.update(()=>api.order([...before,before[0]])),
        ()=>api.update(()=>api.order(before.slice(1))),()=>api.update(()=>api.order([...before,input]))]
      for (const attempt of attempts) {
        let failed=false
        try { attempt() } catch { failed=true }
        if (!failed || before.some((n,i)=>list.children[i]!==n)) throw Error('Invalid order mutated the list')
      }
      const checkRange=()=>{
        if (selection.anchorNode!==selected || selection.focusNode!==selected ||
            selection.anchorOffset!==10 || selection.focusOffset!==2) throw Error('Changed selection')
      }
      api.update(()=>api.order(moveUp))
      checkRange()
      api.update(()=>api.order(before))
      checkRange()
      selection.removeAllRanges()
      const local=input.cloneNode()
      row('15').append(local)
      local.focus({preventScroll:true})
      local.setSelectionRange(1,5,'forward')
      const fallback=list.moveBefore
      list.moveBefore=undefined
      api.update(()=>api.order([make(-5),...moveUp]))
      list.moveBefore=fallback
      if (document.activeElement!==local || local.selectionStart!==1 || local.selectionEnd!==5)
        throw Error('Lost focus or caret')
      local.blur()
      selection.removeAllRanges()
      api.update(()=>api.order(ordered().reverse()))
      if (!selection.isCollapsed) throw Error('Reinstated an old selection')
      port.scrollTop=port.scrollHeight
      await wait()
      api.update(()=>list.append(make(30)))
      await wait()
      errors.push(port.scrollHeight-port.clientHeight-port.scrollTop)
      api.destroy()
      return {errors,caret,offsets}
    }""",anchor)
    assert not errors,errors
    assert max(map(abs,result['errors']))<=0.5,(width,anchor,result)
    assert result['caret']==[True,2,6,'backward'] and result['offsets']==[True,10,2],result
    p.close()
    print(width,anchor,'anchor deviations',result['errors'])


if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch()
        try:
            for w in (1280,1024,390):
                for behavior in ('auto','none'):
                    check(b,w,behavior)
        finally:
            b.close()
