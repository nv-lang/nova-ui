"""Verify a full export, not an injected view. All HTTP requests are observed."""
from functools import partial
from pathlib import Path
from urllib.parse import urlsplit
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright
from export_preview import export_preview, verify
from verify_canopus import AssetServer, Assets
from verify_actions import menu, pick, ROW

PREFIX = '/preview/novaui/'
# Same page and modules, alternate trusted bootstrap. The only items it may
# project are the records of its synthetic authorized data source.
READ_ONLY = """import {mountPreview} from './preview-host.mjs'
import {initialModel,reduce} from './native/state.js'
function snapshot(revision, empty = false, generation = 'read') {
  let model=initialModel()
  const projects=[{id:'one',name:'Only project',folders:[]}]
  const grants=new Map()
  if (!empty) {
    const send=(step,kind,input)=>{
      model=reduce(model,{trace:'visible',id:'e'+step,step,time:1,kind,input})
    }
    send(0,'session_created',{agent:'codex',name:'Allowed '+revision,project_id:'one'})
    const text='::diagram[Private]{id:demo}'
    send(1,'user_message',{turn:'a',text:'Question'})
    send(2,'agent_chunk',{turn:'a',text})
    send(3,'agent_done',{turn:'a'})
    if(revision===2) grants.set('visible',[{id:'a:a',revision:1,source:text,blocks:[
      {kind:'diagram',id:'demo',data:{version:1,nodes:[{id:'ok',label:'Granted'}],edges:[]}}]}])
  }
  return {complete:true,generation,revision,selected:'visible',model,projects,grants}
}
const app=mountPreview(snapshot(1,true))
window.refreshPreview=(...args)=>app.update(snapshot(...args))
window.repeatMount=()=>{try {mountPreview(snapshot(1))} catch(e) {return e.message} }
window.failure=()=>!app.update(null) && !app.update({...snapshot(10),model:{sessions:[]}})
window.pair=(revision, ids, {complete=true,generation='read',fresh=false}={})=>{
  const projects=[{id:'one',name:'One',folders:[]},{id:'two',name:'Two',folders:[]}]
  let model=initialModel()
  for(const id of ids){
    const send=(step,kind,input)=>{
      model=reduce(model,{trace:id,id:'pair-'+id+step,step,time:1,kind,input})
    }
    send(0,'session_created',{agent:'codex',name:fresh?'New '+id:'Title '+id,
                                project_id:fresh?'two':'one'})
    if (id==='A' && !fresh) {
      send(1,'user_message',{turn:'a',text:'Question A'})
      send(2,'agent_chunk',{turn:'a',text:'Old chunk A'})
    }
  }
  return app.update({complete,generation,revision,selected:ids.at(0),model,projects,grants:new Map()})
}
"""

SENTINEL = """()=>{
  const seed = { 'canopus.sidebar-layout':'{"hidden":["canopus"]}', 'canopus.drafts':'{"workspace":"keep"}' }
  if (!sessionStorage.getItem('test-loaded')) {
    for(const [key,value] of Object.entries(seed)) localStorage.setItem(key,value)
    sessionStorage.setItem('test-loaded','yes')
  }
  window.originalStorage=JSON.stringify(seed)
}"""


def storage(p):
    assert p.evaluate("""()=>{
      const original=JSON.parse(originalStorage)
      return Object.keys(localStorage).length===2 && Object.entries(original).every(([k,v])=>localStorage.getItem(k)===v)
        && sessionStorage.length===1 && sessionStorage.getItem('test-loaded')==='yes'
    }"""), 'Preview touched host storage'


def revocation(p):
    editor=p.locator('#composer-input')
    a=p.locator(ROW.format('A'))
    b=p.locator(ROW.format('B'))
    assert p.evaluate("pair(5,['A','B'])")
    expect(p.locator('.item-text')).to_contain_text('Old chunk A')
    b.click()
    editor.fill('B draft')
    a.click()
    editor.fill('A draft')
    with p.expect_file_chooser() as event:
        p.locator('.plus-btn').click()
    event.value.set_files({'name':'private-A.png','mimeType':'image/png',
                           'buffer':a.screenshot(caret='hide',animations='disabled')})
    expect(p.locator('.attach-img')).to_have_count(1)
    attachment=p.locator('.attach-img').get_attribute('src')
    assert attachment.startswith('blob:'+p.evaluate('location.origin')+'/')
    # Local filters, an incomplete page, and a failed fetch are not revocations.
    search=p.locator('.search input')
    search.fill('Title B')
    expect(a).to_have_count(0)
    expect(editor).to_have_value('A draft')
    assert not p.evaluate("pair(6,['B'],{complete:false})")
    assert p.evaluate('failure()')
    expect(p.locator('.attach-img')).to_have_count(1)
    search.fill('')
    expect(a).to_be_visible()
    editor.focus()
    assert p.evaluate("pair(6,['B'])")
    expect(b).to_have_attribute('aria-current','true')
    expect(editor).to_have_value('B draft')
    expect(p.locator('.attach-img')).to_have_count(0)
    assert not p.evaluate("pair(5,['A','B'])")
    assert not p.evaluate("pair(7,['A','B'],{generation:'earlier'})")
    assert p.evaluate("""()=>!['Old chunk A','Title A','Question A','private-A.png'].some(
      name=>document.body.innerHTML.includes(name))""")
    # Same ID in a different project after a fresh grant: no old text or attachment.
    assert p.evaluate("pair(7,['A','B'],{fresh:true})")
    a.click()
    expect(editor).to_have_value('')
    expect(p.locator('.item-text, .attach-img')).to_have_count(0)
    b.click()
    expect(editor).to_have_value('B draft')
    editor.evaluate("el=>{el.focus();el.setSelectionRange(1,5,'backward')}")
    assert p.evaluate("pair(8,['B'],{fresh:true})")
    expect(editor).to_be_focused()
    assert editor.evaluate('el=>[el.selectionStart,el.selectionEnd,el.selectionDirection]')==[1,5,'backward']
    assert p.evaluate('pair(9,[])')
    expect(search).to_be_focused()
    expect(editor).to_have_value('')
    assert p.evaluate("pair(10,['A'],{fresh:true})")
    expect(editor).to_have_value('')
    search.focus()
    assert p.evaluate('pair(11,[])')
    expect(search).to_be_focused()
    # Global search is local too. Discard a visible excerpt and an open
    # second timeline on authoritative revocation, even in read-only mode.
    assert p.evaluate("pair(12,['B','A'])")
    editor.fill('Draft B')
    p.keyboard.press('Control+k')
    p.locator('.search-field').fill('Old chunk')
    hit=p.locator('.search-row[data-id="A"]')
    expect(hit).to_contain_text('Old chunk A')
    assert not p.evaluate("pair(13,['B'],{complete:false})")
    expect(hit).to_be_visible()
    assert p.evaluate("pair(13,['B','A'])")
    expect(p.locator('.search-field')).to_be_focused()
    expect(p.locator('.search-field')).to_have_value('Old chunk')
    expect(hit).to_be_visible()
    p.keyboard.press('Control+Enter')
    expect(p.locator('.split-message[data-hit="true"]')).to_contain_text('Old chunk A')
    expect(p.locator('.split-form textarea')).to_be_disabled()
    expect(p.locator('.split-form button')).to_be_disabled()
    p.keyboard.press('Control+k')
    p.locator('.search-field').fill('Old chunk')
    expect(hit).to_be_visible()
    assert p.evaluate("pair(14,['B'])")
    expect(p.locator('.search-layer')).to_have_count(0)
    expect(p.locator('.split-pane')).to_be_hidden()
    expect(editor).to_have_value('Draft B')
    assert p.evaluate("!document.body.innerHTML.includes('Old chunk A')")
    assert p.evaluate("pair(15,[])")
    return attachment


def test_page(browser, url, width, demo):
    errors=[]
    requests=[]
    attachment=None
    context=browser.new_context(viewport={'width':width,'height':800}, device_scale_factor=1,
                                locale='ru-RU', timezone_id='UTC', reduced_motion='reduce')
    context.add_init_script('('+SENTINEL+')()')
    context.on('request',lambda r:requests.append((r.method,r.url)))
    context.on('requestfailed',lambda r:errors.append((r.url,r.failure)))
    context.on('response',lambda r:errors.append((r.url,r.status)) if r.status>=400 else None)
    p=context.new_page()
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('websocket',lambda ws:errors.append(('socket',ws.url)))
    p.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
    p.set_default_timeout(5000)

    def ready():
        p.wait_for_function("document.documentElement.dataset.booted==='1'")
        p.evaluate('document.fonts.ready.then(()=>true)')
        p.wait_for_load_state('networkidle')
        assert p.url==url
        assert not errors,errors
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        expect(p.locator('.session-item')).to_have_count(9 if demo else 0)
        storage(p)

    assert p.goto(url).status==200
    ready()
    if demo:
        row=p.locator(ROW.format('workspace'))
        expect(row).to_be_visible()
        expect(p.locator('.side .groups')).to_contain_text('Canopus')
        expect(p.locator('.side .groups')).to_contain_text('Nova')
        button=p.locator('.nova-message-block button')
        expect(button).to_have_attribute('aria-expanded','false')
        button.press('Enter')
        expect(button).to_have_attribute('aria-expanded','true')
        expect(p.locator('.nova-diagram__svg')).to_be_visible()
        expect(p.locator('.nova-diagram__svg')).to_contain_text('Перенос')
        button.press('Escape')
        expect(button).to_have_attribute('aria-expanded','false')
        p.locator(ROW.format('chat')).click()
        expect(button).to_have_text('Показать этапы отрисовки')
        button.click()
        expect(p.locator('.nova-diagram__svg')).to_contain_text('Данные')
        expect(p.locator('.nova-diagram__svg')).not_to_contain_text('Перенос')
        row.press('Enter')
        expect(button).to_have_text('Порядок переноса потока')
        expect(button).to_have_attribute('aria-expanded','false')
        menu(p,'chat')
        pick(p,'Закрепить').press('Enter')
        expect(p.locator('.session.is-pinned '+ROW.format('chat'))).to_have_count(1)
        menu(p,'chat',True)
        pick(p,'Открепить').click()
        expect(p.locator('.session.is-pinned '+ROW.format('chat'))).to_have_count(0)
        # Native parent menu operates only on the in-memory fixture.
        menu(p,'drag')
        p.locator('.session-menu [data-submenu="parent"]').press('ArrowRight')
        p.locator('.thread-project-submenu button').filter(has=p.get_by_text('На верхний уровень',exact=True)).click()
        expect(p.locator(ROW.format('drag')).locator('..')).to_have_attribute('data-depth','0')
        p.locator('.search input').fill('Диаграммы')
        expect(p.locator(ROW.format('chat'))).to_be_visible()
        expect(row).to_have_count(0)
        p.locator('.search input').fill('')
        expect(row).to_be_visible()
        editor=p.locator('#composer-input')
        editor.fill('Local preview handoff')
        editor.press('Enter')
        expect(editor).to_have_value('')
        expect(p.locator('.item-delivery')).to_have_count(1)
        expect(p.locator('.item-delivery')).to_contain_text('Local preview handoff')
    else:
        assert p.evaluate('repeatMount()')=='One preview per document'
        assert p.evaluate('refreshPreview(2)')
        expect(p.locator('.session-item')).to_have_count(1)
        p.locator('.nova-message-block button').click()
        expect(p.locator('.nova-diagram__svg')).to_contain_text('Granted')
        editor=p.locator('#composer-input')
        editor.fill('Read-only draft')
        editor.press('Enter')
        expect(editor).to_have_value('Read-only draft')
        expect(p.locator('.item-delivery')).to_have_count(0)
        assert not p.evaluate("refreshPreview(10,true,'other')")
        assert not p.evaluate("refreshPreview(1,true)")
        expect(p.locator('.nova-diagram__svg')).to_be_visible()
        assert p.evaluate('refreshPreview(3)')
        expect(p.locator('.nova-message-block')).to_have_count(0)
        expect(p.locator('.item-text .prose')).to_contain_text('::diagram[Private]')
        menu(p,'visible')
        expect(pick(p,'Закрепить')).to_have_count(0)
        p.keyboard.press('Escape')
        assert p.evaluate('refreshPreview(4,true)')
        expect(p.locator('.session-item')).to_have_count(0)
        expect(p.locator('.item-text')).to_have_count(0)
        assert not p.evaluate('refreshPreview(3)')
        assert p.evaluate("!document.body.innerHTML.includes('Allowed 3')")
        attachment=revocation(p)
    storage(p)
    assert p.reload().status==200
    ready()
    if demo:
        expect(p.locator(ROW.format('drag')).locator('..')).to_have_attribute('data-depth','1')
        expect(p.locator('.item-delivery')).to_have_count(0)
        p.locator('.nova-message-block button').press('Space')
        expect(p.locator('.nova-message-block button')).to_have_attribute('aria-expanded','true')
    else:
        assert p.evaluate('refreshPreview(2)')
        expect(p.locator('.nova-message-block')).to_have_count(1)
    storage(p)
    assert len(context.pages)==1
    context.close()
    assert not errors,errors
    # Chromium can report a memory-backed attachment as a request. Only the
    # exact blob URL of the file picked in this test is allowed in addition to HTTP.
    if attachment:
        assert requests.count(('GET',attachment))<=1
        requests=[r for r in requests if r!=('GET',attachment)]
    invalid=[(method,u) for method,u in requests if method!='GET' or not u.startswith(url)]
    assert not invalid,invalid
    paths=[urlsplit(u).path[len(PREFIX):] for _,u in requests]
    assert paths.count('')==2 and {'app.css','bootstrap.mjs','native/view.js','assets/canopus-preview.mjs',
                                   'assets/alula/index.mjs','assets/diagram.css'} <= set(paths)
    assert any(path.startswith('fonts/') for path in paths)
    print('fixture' if demo else 'read-only',width,len(requests),'local GETs, reload, storage, action checks OK')


def browse(browser,root,demo):
    with AssetServer(('127.0.0.1',0),partial(Assets,directory=root)) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            for width in (1280,1024):
                test_page(browser,f'http://127.0.0.1:{server.server_port}'+PREFIX,width,demo)
        finally:
            server.shutdown()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        fixture=root/'www'/PREFIX.strip('/')
        other=root/'auth'/PREFIX.strip('/')
        source=root/'replacement bootstrap.mjs'
        source.write_text(READ_ONLY,encoding='utf-8')
        doc=export_preview(fixture)
        repeated=export_preview(root/'copy')
        assert doc==repeated and (fixture/'manifest.json').read_bytes()==(root/'copy/manifest.json').read_bytes()
        replacement=export_preview(other,source)
        assert replacement['synthetic'] is False
        assert doc['files'].keys()==replacement['files'].keys()
        assert [key for key,info in doc['files'].items() if info!=replacement['files'][key]]==['bootstrap.mjs']
        for path in ('index.html','assets/diagram.css','native/view.js','extra.js'):
            changed=root/'copy'/path
            original=changed.read_bytes() if changed.is_file() else None
            changed.write_bytes((original or b'')+b' ')
            try:
                verify(root/'copy')
            except ValueError:
                pass
            else:
                raise AssertionError('undetected export modification: '+path)
            if original is None:
                changed.unlink()
            else:
                changed.write_bytes(original)
            assert verify(root/'copy')==doc
        print('Two identical builds;',len(doc['files']),'files; only bootstrap differs; 4 changes detected')
        with sync_playwright() as pw:
            browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
            try:
                browse(browser,root/'www',True)
                browse(browser,root/'auth',False)
            finally:
                browser.close()


if __name__=='__main__':
    main()
