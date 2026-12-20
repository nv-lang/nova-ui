"""Test the real Canopus timeline, parser, fallback DOM and diagram entries."""
from functools import partial
from pathlib import Path
import tempfile
import threading

from playwright.sync_api import sync_playwright, expect
from verify_actions import FIXTURE
from verify_canopus import AssetServer, Assets, HERE
from chat_preview import chat_preview

SCENE = FIXTURE.replace('const view=createView(document,refs,{actions,',
                        (HERE/'chat-fixture.js').read_text('utf-8')+
                        '\nconst view=createView(document,refs,{actions:registry.actions,chatBlocks:registry.chatBlocks,')
BLOCK = '.nova-message-block'


def item(page,key):
    return page.locator(f'.thread .item-text[data-turn="{key}"]')


def run(browser,url,width):
    errors=[]
    requests=[]
    pages=[]
    for mod in ('./view.js','./candidate.js'):
        p=browser.new_page(viewport={'width':width,'height':800},device_scale_factor=1,
                           locale='ru-RU',timezone_id='UTC',reduced_motion='reduce')
        p.set_default_timeout(4000)
        p.on('pageerror',lambda error: errors.append(str(error)))
        p.on('requestfailed',lambda req: errors.append(str(req.failure)))
        p.route('**/api/stt/status',lambda route: route.fulfill(json={'available':False}))
        p.goto(url)
        if mod=='./candidate.js':
            for filename in ('diagram.css','message-blocks.css'):
                p.add_style_tag(url=url+'novaui/'+filename)
        p.add_style_tag(content='*,*::before,*::after{transition:none!important;animation:none!important}')
        p.evaluate(SCENE,mod)
        expect(item(p,'one')).to_be_visible()
        expect(p.locator(BLOCK)).to_have_count(0)
        for key in ('missing','quote','code','bad','unknown','partial','denied','inline','cut','stream'):
            expect(item(p,key)).to_contain_text('::')
        p.evaluate("document.fonts.ready.then(()=>true)")
        p.evaluate("document.querySelector('.log').scrollTop=0")
        p.mouse.move(5,5)
        pages.append(p)

    native,candidate=pages
    def snapshot(page):
        page.bring_to_front()
        region=page.locator('.chat')
        return region.locator('.thread').inner_html(),region.screenshot(animations='disabled',caret='hide')
    for offset in (0,0.5,1):
        for page in pages:
            page.evaluate("""fraction=>{
                const log=document.querySelector('.log')
                log.scrollTop=(log.scrollHeight-log.clientHeight)*fraction
            }""", offset)
        original,updated=snapshot(native),snapshot(candidate)
        assert original[0]==updated[0], ('Changed fallback DOM',offset)
        assert original[1]==updated[1], ('Changed fallback pixels',offset)
    print(width,'native timeline and fallback identical')
    assert not errors,errors
    candidate.on('request',lambda req: requests.append(req.url))
    candidate.evaluate("""()=>{
      window.kept=[...document.querySelectorAll('.thread .item')].filter(n=>!['one','two'].includes(n.dataset.turn))
        .map(n=>[n,n.innerHTML])
      chats.ready()
    }""")
    expect(candidate.locator(BLOCK)).to_have_count(2)
    assert candidate.evaluate("kept.every(([node,html])=>node.isConnected && html===node.innerHTML)")
    first=item(candidate,'one')
    second=item(candidate,'two')
    a=first.locator(BLOCK+' > button')
    b=second.locator(BLOCK+' > button')
    expect(first.locator('.prose > p')).to_have_text(['Сначала','Дальше'])
    expect(a).to_have_attribute('aria-expanded','false')
    a.press('Enter')
    expect(a).to_have_attribute('aria-expanded','true')
    expect(b).to_have_attribute('aria-expanded','false')
    expect(first.locator('.nova-diagram')).to_be_visible()
    expect(first.locator('svg')).to_contain_text('План')
    expect(second.locator('svg')).to_contain_text('Заявка')
    assert candidate.evaluate("!document.querySelector('.nova-diagram script,.nova-diagram a,.nova-diagram image')")
    candidate.evaluate("""()=>{
      const log=document.querySelector('.log')
      const button=document.querySelector('.nova-message-block button')
      window.savedButton=button
      button.scrollIntoView({block:'center'})
      log.scrollTop=Math.min(log.scrollTop,log.scrollHeight-log.clientHeight-180)
      window.y=log.scrollTop
    }""")
    assert candidate.evaluate('y>0')
    candidate.evaluate('chats.append()')
    assert candidate.evaluate('chats.stale()')==[False,False,False]
    expect(a).to_be_focused()
    expect(a).to_have_attribute('aria-expanded','true')
    assert candidate.evaluate("savedButton===document.activeElement && document.querySelector('.log').scrollTop===y")
    a.press('Escape')
    expect(a).to_have_attribute('aria-expanded','false')
    a.press('Space')
    expect(a).to_have_attribute('aria-expanded','true')
    b.click()
    candidate.evaluate('chats.edit()')
    expect(a).to_have_attribute('aria-expanded','false')
    expect(b).to_have_attribute('aria-expanded','true')
    expect(first.locator('svg')).to_contain_text('Правка')
    candidate.evaluate('savedButton.click()')
    expect(a).to_have_attribute('aria-expanded','false')
    expect(item(candidate,'stream').locator(BLOCK)).to_have_count(0)
    candidate.evaluate('chats.finish()')
    expect(item(candidate,'stream').locator(BLOCK)).to_have_count(1)
    candidate.evaluate('chats.revoke()')
    expect(candidate.locator(BLOCK)).to_have_count(1)
    expect(first).to_contain_text('::diagram')
    expect(b).to_have_attribute('aria-expanded','true')
    candidate.evaluate("window.oldA=document.querySelector('.nova-message-block button')")
    assert candidate.evaluate('chats.switchToB()')==[True,False,False]
    expect(candidate.locator(BLOCK)).to_have_count(1)
    expect(second.locator('svg')).to_contain_text('Другой поток')
    candidate.evaluate('oldA.click()')
    expect(b).to_have_attribute('aria-expanded','false')
    assert candidate.evaluate('chats.returnToA()')==[False,True]
    expect(second.locator('svg')).to_contain_text('Свежая схема')
    expect(b).to_have_attribute('aria-expanded','false')
    candidate.evaluate('chats.cleanup()')
    expect(candidate.locator(BLOCK)).to_have_count(0)
    assert candidate.evaluate('calls')==[]
    assert not requests and not errors,(requests,errors)
    print(width,'scope, streaming, disclosure, focus, scroll, edit and revocation passed')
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
