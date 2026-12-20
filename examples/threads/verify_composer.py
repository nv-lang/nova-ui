"""Compare the pinned native editor with NovaUI and test explicit draft protection."""
import base64
from functools import partial
from pathlib import Path
import tempfile
import threading

from playwright.sync_api import sync_playwright, expect
from verify_actions import FIXTURE, ERRORS, mount
from verify_canopus import AssetServer, Assets, HERE
from composer_preview import composer_preview, replace
from export_preview import export_preview

SCENE = replace(FIXTURE, 'const view=createView(document,refs,{actions,',
                (HERE/'composer/fixture.js').read_text('utf-8')+"""
  const view=createView(document,refs,{actions,onHandoff:r=>reports.push(r),
    onUncertain:r=>open.push(r),""")
SCENE = replace(SCENE, 'queued:()=>0,queuedItems:()=>[],', """queued:()=>0,queuedItems:()=>[],
    onSend(...args){return next('send',args)},
    onQueue(...args){return next('queue',args)},""")
PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='


def field(page):
    return page.locator('#composer-input')


def attach(page, name, method='paste'):
    if method == 'picker':
        with page.expect_file_chooser() as popup:
            page.locator('.plus-btn').click()
        popup.value.set_files({'name':name, 'mimeType':'image/png','buffer':base64.b64decode(PNG)})
    else:
        page.evaluate('args=>scenario.paste(...args)', [PNG,name,method])
    page.evaluate("Promise.all(Array.from(document.querySelectorAll('.attach img'),i=>i.decode()))")


def stats(page):
    return page.evaluate('scenario.stats()')


def compare(browser, url, width):
    pages = [mount(browser,url,width,name,SCENE) for name in ('./view.js','./candidate.js')]
    native,candidate = pages
    checks = []

    def same(name, pixels=True):
        data, snaps = [], []
        for p in pages:
            p.bring_to_front()
            p.mouse.move(4,4)
            p.evaluate("document.fonts.ready.then(()=>true)")
            data.append(stats(p))
            if pixels:
                snaps.append(p.locator('.composer').screenshot(caret='hide',animations='disabled'))
        assert data[0]==data[1], (width,name,data)
        assert not data[0]['duplicates'], (name,data[0])
        assert not snaps or snaps[0]==snaps[1], (width,name,'editor pixels')
        assert not ERRORS, ERRORS
        checks.append(name)
        return data[1]

    for p in pages:
        expect(field(p)).to_be_visible()
        field(p).focus()
        # The native picker is created before the button is inserted. Count
        # actual dialogs rather than looking for a hidden input in the DOM.
        p.on('filechooser',lambda event,p=p: p.evaluate('window.picks=(window.picks||0)+1'))
    same('first frame')
    for p in pages:
        f=field(p)
        f.fill('Текст 👋')
        f.press('Shift+Enter')
        p.keyboard.insert_text('после переноса')
    assert same('multiline')['text']=='Текст 👋\nпосле переноса'
    for p in pages:
        f=field(p)
        f.press('Control+Enter')
        f.press('Meta+Enter')
        f.evaluate("""e=>{
          e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
          e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true}))
          e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
        }""")
    assert same('composing')['calls']==[]
    for p in pages:
        session=p.context.new_cdp_session(p)
        session.send('Input.imeSetComposition',{'text':'かな','selectionStart':2,'selectionEnd':2})
        session.send('Input.insertText',{'text':'仮名'})
        session.detach()
    assert same('IME commit')['text'].endswith('仮名')
    for p in pages:
        field(p).press('Enter')
    state=same('Enter once')
    assert len(state['calls'])==1 and state['calls'][0][2].endswith('仮名') and state['text']==''
    for p in pages:
        p.evaluate("scenario.change('refuse')")
        field(p).fill('  оставь  ')
        p.locator('.send-btn').click()
    state=same('refusal')
    assert state['text']=='  оставь  ' and state['calls'][-1][2]=='оставь' and len(state['calls'])==2

    for p in pages:
        attach(p,'first.png','picker')
        assert p.evaluate('window.picks')==1
        attach(p,'paste.png')
        attach(p,'also.png','mixed')
        attach(p,'drop.png','drop')
        p.locator('.attach-x').nth(2).click()
        field(p).press('Enter')
    state=same('picker paste mixed drop and remove')
    assert state['urls']==3 and [i[1] for i in state['calls'][-1][3]]==['first.png','paste.png','drop.png']
    for p in pages:
        p.evaluate("scenario.select('child')")
        field(p).fill('Черновик Б')
        attach(p,'child.png')
    assert same('independent draft')['urls']==1
    for p in pages:
        p.evaluate("scenario.select('root')")
        p.evaluate("scenario.change('pending')")
        field(p).press('Enter')
        field(p).press('Enter')
        field(p).fill('дописано')
        attach(p,'extra.png')
    state=same('one in flight')
    assert len(state['calls'])==4 and state['button'][0] and state['urls']==4
    for p in pages:
        p.evaluate('scenario.answer(true)')
    state=same('accepted old files only')
    assert state['urls']==1 and state['text']=='дописано' and 'extra.png' in state['files'][0][1]
    for p in pages:
        field(p).press('Enter')
        p.evaluate("scenario.select('child')")
        field(p).evaluate("e=>{e.focus();e.setSelectionRange(1,4,'backward')}")
        p.evaluate('scenario.answer(true)')
    state=same('inactive receipt')
    assert state['text']=='Черновик Б' and state['range']==[1,4,'backward'] and state['focused']
    for p in pages:
        p.evaluate("scenario.select('root')")
    state=same('cleared inactive draft')
    assert state['text']=='' and not state['files']
    for p in pages:
        p.evaluate("scenario.change('sync')")
        field(p).fill('/help')
        field(p).press('Enter')
    state=same('known command')
    assert state['calls'][-1][2:5]==['/help',[],2]
    for p in pages:
        field(p).fill('/missing')
        field(p).press('Enter')
    state=same('unknown command')
    assert state['text']=='/missing' and len(state['calls'])==6
    for p in pages:
        p.locator('.command-send-text').click()
    state=same('send as text')
    assert state['calls'][-1][-2:]==[False,True] and state['text']==''
    for p in pages:
        field(p).fill('Одна\nДве\nТри\nЧетыре\nПять\nШесть\nСемь')
        field(p).evaluate("e=>e.setSelectionRange(1,7,'backward')")
        p.evaluate('scenario.stream()')
    state=same('agent begins')
    assert state['input'][1]>state['input'][0] and state['focused']
    for p in pages:
        p.evaluate('scenario.chunk()')
    refreshed=same('agent chunk')
    for k in ['text','range','focused','input','size']:
        assert refreshed[k]==state[k], (k,state[k],refreshed[k])
    for p in pages:
        field(p).fill('в очередь')
        field(p).press('Enter')
    state=same('busy queues')
    assert state['calls'][-1][:3]==['queue','root','в очередь'] and state['text']==''
    for p in pages:
        p.locator('.composer-urgent input').check()
        field(p).fill('срочно')
        field(p).press('Enter')
    state=same('urgent bypasses queue')
    assert state['calls'][-1][:6]==['send','root','срочно',[],4,True]
    for p in pages:
        p.evaluate('scenario.done()')
        field(p).press('ArrowUp')
    assert same('history')['text']=='Initial question'
    for p in pages:
        field(p).press('ArrowDown')
    assert same('restored history')['text']==''
    print(width,len(checks),'native editor comparisons including pixels, handlers, IME, files and streaming')
    for p in pages:
        p.close()


def guarded(browser, url):
    # These improvements have separate expectations. In particular the native
    # afterSendText compares only the two strings and loses the ABA edit.
    native, candidate = [mount(browser,url,1024,name,SCENE) for name in ('./view.js','./candidate.js')]
    for page in (native,candidate):
        page.evaluate("scenario.change('pending')")
        f=field(page)
        f.fill('A')
        f.press('Enter')
        f.fill('B')
        f.fill('A')
        page.evaluate('scenario.answer(true)')
    expect(field(native)).to_have_value('')
    expect(field(candidate)).to_have_value('A')
    native.close()
    p=candidate
    f=field(p)
    assert p.evaluate("scenario.reports.at(-1).action")=='Retain'
    # A completing file must not remove another blob with the same name.
    attach(p,'same.png')
    f.press('Enter')
    p.locator('.attach-x').click()
    attach(p,'same.png')
    before = p.locator('.attach-img').get_attribute('src')
    p.evaluate('scenario.answer(true)')
    expect(f).to_have_value('')
    expect(p.locator('.attach-img')).to_have_attribute('src',before)
    assert stats(p)['urls']==1
    f.fill('A')
    f.press('Enter')
    f.fill('B')
    f.fill('A')
    p.evaluate("scenario.select('child')")
    f.fill('other')
    p.evaluate('scenario.answer(true)')
    assert stats(p)['text']=='other'
    p.evaluate("scenario.select('root')")
    expect(f).to_have_value('A')
    expect(p.locator('.attach-img')).to_have_count(0)
    assert stats(p)['urls']==0
    f.press('Enter')
    f.fill('after')
    p.evaluate('scenario.answer(false)')
    expect(f).to_have_value('after')
    for mode in ('unknown','throw','pending'):
        f.fill('retained')
        p.evaluate("mode=>scenario.change(mode)",mode)
        f.press('Enter')
        if mode=='pending':
            p.evaluate('scenario.reject()')
        expect(p.locator('.send-btn')).to_be_disabled()
        expect(f).to_have_value('retained')
        assert p.evaluate("scenario.reports.at(-1).action")=='Wait'
        count=len(stats(p)['calls'])
        f.press('Enter')
        assert len(stats(p)['calls'])==count, 'submission repeated before reconciliation'
        p.evaluate("scenario.open.at(-1).resolve(true)")
        expect(f).to_have_value('')
        f.fill('new owner')
        p.evaluate("scenario.open.at(-1).resolve(true)")
        assert p.evaluate("scenario.reports.at(-1).action")=='Ignore'
        expect(f).to_have_value('new owner')
    # A real composition with isComposing=false on a key still owns Enter.
    count=len(stats(p)['calls'])
    p.evaluate("scenario.change('sync')")
    f.evaluate("""e=>{
      e.dispatchEvent(new CompositionEvent('compositionstart'))
      e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',cancelable:true}))
      e.dispatchEvent(new CompositionEvent('compositionend'))
      e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,cancelable:true}))
    }""")
    assert len(stats(p)['calls'])==count
    f.press('Enter')
    assert len(stats(p)['calls'])==count+1
    assert not ERRORS, ERRORS
    p.close()
    print('Separate guarded cases: edited A-B-A, inactive draft, replacement file, ambiguous and late receipts, IME')


# A test port hooked up through the exported bridge. No direct access to the
# draft tracker and no live WebSocket, application storage or commands.
HANDOFF = """import {mountPreview} from './preview-host.mjs'
import {initialModel,reduce} from './native/state.js'
const pending=[], observed=[], seen=[], unknown=[], purged=[]
function projection(revision,ids) {
  let model=initialModel()
  for(const [id,incarnation] of ids){
    model=reduce(model,{trace:id,id:'setup-'+id,step:0,time:10,kind:'session_created',
      input:{agent:'codex',name:id,project_id:'one'}})
    model.sessions[id].incarnation=incarnation
  }
  return {complete:true,generation:'handoff',revision,selected:ids[0]?.[0],
    model,projects:[{id:'one',name:'Example',folders:[]}],grants:new Map()}
}
const localMailbox={
  connect(){}, close(){}, items(){return []},
  discard(trace){purged.push(trace)},
  onHandoff:report=>observed.push(report),
  onUncertain:query=>unknown.push(query),
  submit(command) {
    const {trace,incarnation,text,images}=command
    seen.push({trace,incarnation,text,ids:images.map(file=>file.id)})
    return new Promise(resolve=>pending.push(resolve))
  }
}
const app=mountPreview(projection(1,[['A','1'],['B','1']]),{fixture:true,localMailbox})
window.lab={seen, observed, purged,
  update:(revision,ids)=>app.update(projection(revision,ids)),
  finish:(index,value)=>pending[index](value), check:(index,value)=>unknown[index].resolve(value)}
"""


def handoff(browser, url):
    p=browser.new_page()
    p.set_default_timeout(5000)
    p.on('pageerror',lambda error: ERRORS.append(str(error)))
    p.goto(url)
    f=field(p)
    f.fill('A1 private')
    attach(p,'version-one.png','picker')
    f.press('Enter')
    assert p.evaluate('lab.seen.length')==1
    assert p.evaluate("lab.update(2,[['A','2'],['B','1']])")
    expect(f).to_have_value('')
    expect(p.locator('.attach')).to_have_count(0)
    f.fill('A2 private')
    attach(p,'version-two.png','picker')
    f.press('Enter')
    f.fill('A2 preserved')
    p.evaluate('lab.finish(0,true)')
    expect(f).to_have_value('A2 preserved')
    expect(p.locator('.attach-img')).to_have_count(1)
    expect(p.locator('.send-btn')).to_be_disabled()
    assert p.evaluate("lab.observed.at(-1).state")=='Revoked'
    assert p.evaluate("lab.observed.at(-1).action")=='Ignore'
    assert p.evaluate("lab.update(3,[['B','1']])")
    f.fill('B')
    f.evaluate("el=>el.setSelectionRange(0,1,'backward')")
    p.evaluate('lab.finish(1,true)')
    expect(f).to_have_value('B')
    expect(f).to_be_focused()
    assert f.evaluate('e=>e.selectionDirection')=='backward'
    assert not p.evaluate("lab.update(2,[['A','1']])")
    assert p.evaluate('lab.purged')==['A','A']
    f.press('Enter')
    p.evaluate('lab.finish(2,null)')
    f.press('Enter')
    assert p.evaluate('lab.seen.length')==3
    f.fill('new B')
    p.evaluate('lab.check(0,true)')
    expect(f).to_have_value('new B')
    assert p.evaluate('lab.observed.at(-1).action')=='Retain'
    assert p.evaluate("lab.update(4,[])")
    expect(f).to_have_value('')
    assert p.evaluate("lab.update(5,[['B','2']])")
    expect(f).to_have_value('')
    assert not ERRORS, ERRORS
    p.close()
    print('Exported host: replacement, removal during transfer, late callbacks and reconciliation passed')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        web=composer_preview(Path(temp))
        source=Path(temp)/'replacement.mjs'
        source.write_text(HANDOFF,encoding='utf-8')
        export_preview(web/'handoff',source)
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=web)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
                    for width in (1280,1024,390):
                        compare(browser,f'http://127.0.0.1:{server.server_port}/',width)
                    guarded(browser,f'http://127.0.0.1:{server.server_port}/')
                    handoff(browser,f'http://127.0.0.1:{server.server_port}/handoff/')
                    browser.close()
            finally:
                server.shutdown()
