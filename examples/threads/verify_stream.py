"""Exercise streaming agent text while the viewport or selection is held."""
import tempfile
import threading
from pathlib import Path
from functools import partial

from playwright.sync_api import sync_playwright, expect
from verify_chat import SCENE, item, BLOCK, chat_preview, AssetServer, Assets

STREAM = SCENE.replace('const view=createView(document,refs,{actions:',"""
answer('live','Ответ 🟢 с выделением',false)
window.chunk=(text,finish=false)=>{
  if(text){
    feed('agent_chunk','live',text)
    sources.set('live',sources.get('live')+text)
  }
  if(finish) feed('agent_done','live')
  publish(++cursor,[grant('live','Старт',cursor)])
  draw()
}
window.reconnect=()=>{
  generation='hub-2'
  registry.select({generation,threadId:ui.selected})
  draw()
}
window.nextMessage=()=>{
  answer('next','Ответ 🟢 с выделением',false)
  draw()
}
let cursor=8
const view=createView(document,refs,{actions:""")

SCROLL = """()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))"""
AT_END = """()=>{const el=document.querySelector('.log')
  return Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<=1}"""


def check_boundaries(page):
    # Exercise the public primitive directly: Markdown can replace the element
    # containing an endpoint while leaving the selected text unchanged.
    page.evaluate("""async()=>{
      const {updateTextStream}=await import('./novaui/stream-text.js')
      const el=(name,...children)=>{const n=document.createElement(name);n.append(...children);return n}
      document.activeElement.blur()
      const root=el('div',el('span','А🟢'),el('span','Бета'))
      document.body.append(root)
      const s=getSelection()
      const check=(ok,why)=>{if(!ok) throw Error(why)}
      const start=root.firstChild.firstChild, end=root.lastChild.firstChild
      s.setBaseAndExtent(end,2,start,1)
      updateTextStream(root,el('div',el('p','А',el('strong','🟢'),'Бета!')))
      check(s.toString()==='🟢Бе' && s.anchorOffset===2 && s.focusOffset===1,'UTF-16 range after structure change')
      s.setBaseAndExtent(root.firstChild.childNodes[1].firstChild,0,root.firstChild.lastChild,2)
      updateTextStream(root,el('div',el('p','А🟢Бета ещё')))
      check(s.toString()==='🟢Бе' && s.anchorOffset===1 && s.focusOffset===5,'forward range')
      updateTextStream(root,el('div',el('p','А🔴Бета ещё')))
      check(s.isCollapsed,'changed text must not revive selection')
      updateTextStream(root,el('div',el('p','А🟢Бета ещё')))
      check(s.isCollapsed,'former text is not permission to reselect')
      s.removeAllRanges()
      const composer=el('textarea')
      document.body.append(composer)
      composer.value='черновик'
      composer.focus()
      composer.setSelectionRange(1,5,'backward')
      composer.dispatchEvent(new CompositionEvent('compositionstart',{data:'文',bubbles:true}))
      updateTextStream(root,el('div',el('p','А🟢Бета ещё текст')))
      check(document.activeElement===composer && composer.selectionStart===1 && composer.selectionEnd===5 &&
        composer.selectionDirection==='backward' && composer.value==='черновик','composer focus during composition')
      composer.dispatchEvent(new CompositionEvent('compositionend',{data:'文',bubbles:true}))
      composer.remove()
      root.remove()
    }""")


def check_context(page):
    page.evaluate(r"""()=>{
      const live=()=>document.querySelector('.item-text[data-turn=live] .prose p').firstChild
      const s=getSelection()
      const check=(ok,why)=>{if(!ok) throw Error(why)}
      const select=()=>s.setBaseAndExtent(live(),2,live(),10)
      select()
      reconnect()
      check(s.isCollapsed,'generation changed')
      select()
      chats.switchToB()
      check(s.isCollapsed,'different thread, same ID')
      chats.returnToA()
      check(s.isCollapsed,'no stale range after returning')
      select()
      nextMessage()
      const next=document.querySelector('.item-text[data-turn=next]')
      check(!next.contains(s.anchorNode) && !next.contains(s.focusNode),'same text in another message')
      s.removeAllRanges()
    }""")


def run(browser,url,width):
    pages=[]
    errors=[]
    for file in ('./view.js','./candidate.js'):
        p=browser.new_page(viewport={'width':width,'height':800},device_scale_factor=1,
                           locale='ru-RU',timezone_id='UTC',reduced_motion='reduce')
        p.on('pageerror',lambda err: errors.append(str(err)))
        p.set_default_timeout(4000)
        p.route('**/api/stt/status',lambda route: route.fulfill(json={'available':False}))
        p.goto(url)
        if file=='./candidate.js':
            for style in ['diagram.css','message-blocks.css']:
                p.add_style_tag(url=url+'novaui/'+style)
        p.add_style_tag(content='*,*::before,*::after{animation:none!important;transition:none!important}')
        p.evaluate(STREAM,file)
        p.evaluate(SCROLL)
        p.wait_for_function(AT_END)
        p.evaluate("""()=>{
          const live=document.querySelector('.item-text[data-turn=live]')
          window.neighbors=[...document.querySelectorAll('.item-text:not([data-turn=live])')].map(n=>[n,n.innerHTML])
          window.initial=live.querySelector('.prose p').firstChild
          // Reverse range across a non-BMP character.
          getSelection().setBaseAndExtent(initial,10,initial,2)
          window.chosen=getSelection().toString()
        }""")
        pages.append(p)
    native,candidate=pages

    def emit(text,done=False):
        for p in pages:
            p.evaluate('([text,done])=>chunk(text,done)',[text,done])
            p.evaluate(SCROLL)
            assert p.evaluate('neighbors.every(([n,html])=>n.isConnected&&n.innerHTML===html)')
        assert not errors,errors

    def same(stage):
        captures=[]
        for p in pages:
            p.bring_to_front()
            pane=p.locator('.log')
            captures.append((item(p,'live').inner_html(),pane.evaluate('n=>[n.scrollTop,n.scrollHeight,n.clientHeight]'),
                             pane.screenshot(caret='hide',animations='disabled')))
        assert captures[0][:2]==captures[1][:2],(stage,captures[0][1],captures[1][1])
        assert captures[0][2]==captures[1][2],(stage,'pixels')
        print(width,stage,'identical')

    emit(' — первая часть')
    assert candidate.evaluate("""()=>{ const s=getSelection()
      return chosen.length>0 && chosen===s.toString() && s.anchorNode===initial && s.anchorOffset===10 &&
        s.focusNode===initial && s.focusOffset===2 }""")
    print(width,'selection retained by native',native.evaluate("getSelection().toString()===chosen"))
    for p in pages:
        p.evaluate('getSelection().removeAllRanges()')
        assert p.evaluate(AT_END)
    same('append')
    candidate.evaluate('getSelection().setBaseAndExtent(initial,1,initial,9)')
    emit(' и продолжение')
    assert candidate.evaluate("""()=>{const s=getSelection()
      return s.anchorNode===initial && s.anchorOffset===1 && s.focusOffset===9 &&
        s.toString()===initial.data.slice(1,9)}""")
    candidate.evaluate('getSelection().collapse(initial,4)')
    emit(' ещё')
    assert candidate.evaluate('getSelection().isCollapsed && getSelection().anchorOffset===4')
    candidate.evaluate('getSelection().removeAllRanges()')
    emit(' часть')
    assert candidate.evaluate('getSelection().rangeCount===0')
    emit('\n\n```js\nconst a = 1;\n::diagram[Пример]{id:demo}')
    expect(item(candidate,'live').locator('pre code')).to_contain_text('::diagram')
    expect(item(candidate,'live').locator(BLOCK)).to_have_count(0)
    same('open fence')
    emit('\n```\n\nДалее **важно**.\n\n'+'\n\n'.join('Строка '+str(i) for i in range(18)))
    for p in pages:
        assert p.evaluate(AT_END)
        p.evaluate("document.querySelector('.log').scrollTop-=240")
        p.evaluate(SCROLL)
        p.evaluate("window.savedTop=document.querySelector('.log').scrollTop")
    emit('\n\n::diagram[Схема]{id:de')
    emit('mo}')
    for p in pages:
        assert p.evaluate("savedTop>0 && document.querySelector('.log').scrollTop===savedTop")
    expect(item(candidate,'live').locator(BLOCK)).to_have_count(0)
    same('reading above the tail')
    candidate.evaluate("""()=>{
      const code=document.querySelector('.item-text[data-turn=live] pre code')
      const n=document.createTreeWalker(code,NodeFilter.SHOW_TEXT).nextNode()
      getSelection().setBaseAndExtent(n,5,n,0)
      if (getSelection().toString() !== 'const') throw Error('expected selected keyword')
    }""")
    emit('',True)
    assert candidate.evaluate("getSelection().toString()==='const' && getSelection().anchorOffset===5")
    candidate.evaluate('getSelection().removeAllRanges()')
    expect(item(candidate,'live').locator(BLOCK)).to_have_count(1)
    expect(item(candidate,'live').locator('pre code')).to_contain_text('::diagram')
    assert candidate.evaluate("document.querySelector('.log').scrollTop===savedTop")
    expect(item(candidate,'live').locator('.stream-caret')).to_have_count(0)
    button=item(candidate,'live').locator(BLOCK+' button')
    button.press('Enter')
    expect(button).to_have_attribute('aria-expanded','true')
    assert candidate.evaluate('calls')==[] and not errors,errors
    check_boundaries(candidate)
    check_context(candidate)
    assert not errors,errors
    print(width,'selection, range edits, composition, scope, scroll, code and final disclosure passed')
    for p in pages:
        p.close()


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        web=chat_preview(Path(temp))
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=web)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
                    for width in (1280,1024):
                        run(browser,f'http://127.0.0.1:{server.server_port}/',width)
                    browser.close()
            finally:
                server.shutdown()
