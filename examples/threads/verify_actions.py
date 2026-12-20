"""Exercise native actions on fixture data. No production services or session."""
import tempfile
import threading
from functools import partial
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from verify_canopus import AssetServer, Assets, MOUNT
from action_preview import instrument

ERRORS = []
FACTS = """
  let revision=1
  const policy=new Map()
  let generation='fixture'
  const read=()=>({generation,revision,
    project:id=>(id===''||ui.projects.some(p=>p.id===id)) && (policy.get('project:'+id)??'Allowed')==='Allowed',
    facts(action,id){
    const s=model.sessions[id]
    if(!s) return null
    return {lifecycle:s.archived?'Archived':'Live',capability:policy.get(action+':'+id)??'Allowed'}
  }})
  window.rejects=[]
  const denied=id=>{
    rejects.push(id)
    const button=[...document.querySelectorAll('.session-item')].find(n=>n.dataset.threadMenuId===id)
    const focus=button??document.querySelector('.search input')
    focus?.focus({preventScroll:true})
  }
  const {threadActions}=await import('./novaui/canopus-actions.mjs')
  const actions=threadActions(read,denied)
  window.revoke=(action,id,cap='Denied')=>{policy.set(action+':'+id,cap)}
  window.bump=()=>revision++
  window.remove=id=>{delete model.sessions[id];revision++;draw()}
  window.switchChild=()=>{
    model.sessions.child.parent='branch'
    model.sessions.leaf.parent='root'
    revision++
    draw()
  }
  window.markUnread=id=>{ui.unread={[id]:true};draw()}
  window.setArchived=(id,value)=>{model.sessions[id].archived=value;revision++;draw()}
"""

HANDLERS = """
    onPin(id,pinned){calls.push(['pin',id,pinned]);ui.pins[id]=pinned;revision++;draw()},
    onNewChild(id){calls.push(['child',id])},
    onArchiveThread(id,value,ids=[]){
      calls.push(['archive',id,value,ids])
      for(const key of [id,...ids]) model.sessions[key].archived=value
      revision++
      draw()
    }
"""

FIXTURE = MOUNT.replace('const view=createView(document,refs,{', FACTS+'const view=createView(document,refs,{actions,').replace(
    "onPin(id,pinned){calls.push(['pin',id,pinned])}", HANDLERS)
ROW = '.session-item[data-thread-menu-id="{}"]'
MENU = '.session-menu'


def mount(browser,url,width,file,fixture=FIXTURE):
    p=browser.new_page(viewport={'width':width,'height':800},device_scale_factor=1,
                       locale='ru-RU',timezone_id='UTC',reduced_motion='reduce')
    p.set_default_timeout(4500)
    p.on('pageerror',lambda err: ERRORS.append(str(err)))
    p.route('**/api/stt/status',lambda route: route.fulfill(json={'available':False}))
    p.on('requestfailed',lambda req: ERRORS.append((req.url,req.failure)))
    p.goto(url)
    p.add_style_tag(content='*,*::before,*::after{animation:none!important;transition:none!important}')
    p.evaluate(fixture,file)
    # A CSS mask is requested only when the browser lays out a visible
    # logo. Check the actual masks before navigation, including on mobile.
    p.wait_for_function("""() => {
      const loaded = performance.getEntriesByType('resource').filter(e =>
        e.initiatorType === 'css' && e.responseEnd > 0 && e.encodedBodySize > 0 &&
        e.responseStatus === 200)
      return [...document.querySelectorAll('.provider-logo')].every(logo =>
        !logo.getClientRects().length ||
        loaded.some(e => getComputedStyle(logo).maskImage.includes(e.name)))
    }""")
    return p


def menu(p,key,mouse=False):
    button=p.locator(ROW.format(key))
    if mouse:
        button.click(button='right')
    else:
        button.press('Shift+F10')
    expect(p.locator(MENU)).to_be_visible()


def pick(p,label):
    return p.locator(MENU).locator('button.menu-item').filter(has=p.get_by_text(label,exact=True))


def compare(browser,url,width):
    pages=[mount(browser,url,width,file) for file in ('./view.js','./candidate.js')]
    def same(label):
        results=[]
        for p in pages:
            p.bring_to_front()
            p.mouse.move(700,450)
            p.evaluate('document.fonts.ready.then(()=>true)')
            actions=p.locator('.session-menu .menu-item').evaluate_all("""items=>items.map(n=>[
              n.textContent,n.disabled,n.getAttribute('aria-disabled'),n.getAttribute('aria-checked')])""")
            results.append((actions,p.evaluate('calls'),p.locator('#side').screenshot(animations='disabled',caret='hide')))
        if results[0][-1]!=results[1][-1]:
            from PIL import Image, ImageChops
            from io import BytesIO
            print('bounds',ImageChops.difference(*(Image.open(BytesIO(x[-1])).convert('RGB') for x in results)).getbbox())
        assert results[0]==results[1],(label,width,results[0][:2],results[1][:2])
        print(width,label,'identical')
    for p in pages:
        menu(p,'s0',True)
    same('context menu')
    for p in pages:
        pick(p,'Закрепить').click()
        expect(p.locator('.session.is-pinned '+ROW.format('s0'))).to_have_count(1)
        assert p.evaluate('calls')==[['pin','s0',True]]
    same('pin')
    for p in pages:
        menu(p,'s0')
        pick(p,'Открепить').press('Enter')
        assert p.evaluate('calls.at(-1)')==['pin','s0',False]
    same('unpin')
    for p in pages:
        menu(p,'s0')
        pick(p,'В архив').click()
        assert p.evaluate('calls.at(-1)')==['archive','s0',True,[]]
    same('archive')
    for p in pages:
        menu(p,'s0')
        expect(pick(p,'Новый дочерний поток')).to_have_count(0)
    same('archive menu')
    for p in pages:
        pick(p,'Восстановить из архива').click()
        assert p.evaluate('calls')==[['pin','s0',True],['pin','s0',False],
                                     ['archive','s0',True,[]],['archive','s0',False,[]]]
    same('restore')
    for p in pages:
        p.close()


def guard(browser,url):
    p=mount(browser,url,1280,'./candidate.js')
    menu(p,'s0')
    p.evaluate("revoke('Pin','s0')")
    pick(p,'Закрепить').click()
    expect(p.locator(ROW.format('s0'))).to_be_focused()
    assert p.evaluate('calls')==[]
    menu(p,'s0')
    expect(pick(p,'Закрепить')).to_have_attribute('aria-disabled','true')
    p.keyboard.press('Escape')
    p.evaluate("revoke('Pin','s0','Unavailable')")
    menu(p,'s0')
    expect(pick(p,'Закрепить')).to_have_count(0)
    p.keyboard.press('Escape')
    menu(p,'s1')
    p.evaluate('bump()')
    pick(p,'Закрепить').press('Enter')
    assert p.evaluate('calls')==[]
    menu(p,'s1')
    action=pick(p,'Закрепить').element_handle()
    p.evaluate("remove('s1')")
    action.evaluate('button=>button.click()')
    assert p.evaluate('calls')==[]
    p.close()

    for revoked in (False,True):
        p=mount(browser,url,1280,'./candidate.js')
        menu(p,'s0')
        if revoked:
            p.evaluate("revoke('Child','s0')")
        pick(p,'Новый дочерний поток').click()
        assert p.evaluate('calls')==([] if revoked else [['child','s0']])
        p.close()

    for change in ["markUnread('s1')","revoke('Move','s0')","revoke('Move','s1')","revoke('Move','s2')","remove('s1')","bump()"]:
        p=mount(browser,url,1280,'./candidate.js')
        p.evaluate("""change=>{
          const row=id=>document.querySelector('.session-item[data-thread-menu-id="'+id+'"]').closest('.session')
          const source=row('s0'),target=row('s1'), dataTransfer=new DataTransfer()
          const fire=(el,type)=>el.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,
            cancelable:true,clientY:target.getBoundingClientRect().bottom-1}))
          fire(source,'dragstart')
          window.finishDrag=()=>{fire(target,'dragover');fire(target,'drop');fire(source,'dragend')}
        }""",change)
        p.evaluate(change)
        p.evaluate('finishDrag()')
        if change.startswith('mark'):
            calls=p.evaluate('calls')
            assert len(calls)==1 and calls[0][0]=='order' and calls[0][1][:2]==['s1','s0'],calls
        else:
            assert p.evaluate('calls')==[],change
        assert p.evaluate("!document.querySelector('.is-dragging,.drop-before,.drop-after,.drop-into')")
        p.close()

    for change in ["revoke('Archive','child')","switchChild()","markUnread('child')"]:
        p=mount(browser,url,1280,'./candidate.js')
        menu(p,'root')
        pick(p,'В архив').click()
        dialog=p.get_by_role('dialog')
        accept=dialog.get_by_role('button',name='В архив',exact=True)
        expect(accept).to_be_visible()
        p.evaluate(change)
        accept.click()
        if change=='switchChild()':
            expect(accept).to_be_visible()
            assert p.evaluate('calls')==[]
            accept.click()
            assert p.evaluate('calls')==[['archive','root',True,['leaf']]]
        elif change.startswith('revoke'):
            expect(dialog).to_have_count(0)
            assert p.evaluate('calls')==[] and p.evaluate('rejects')==['root']
        else:
            assert p.evaluate('calls')==[['archive','root',True,['child']]]
        p.close()
    print('Stale actions, revoked rights and archive membership passed')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        web=instrument(Path(temp))
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=web)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
                    url=f'http://127.0.0.1:{server.server_port}/'
                    guard(browser,url)
                    for width in (1280,1024):
                        compare(browser,url,width)
                    browser.close()
                    assert not ERRORS,ERRORS
            finally:
                server.shutdown()
