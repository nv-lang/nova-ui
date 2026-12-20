"""Compare an unmodified Canopus sidebar with a test-only native list adapter."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import subprocess
import tempfile
import threading
import zipfile
from playwright.sync_api import sync_playwright, expect

BASE = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b'
HERE = Path(__file__).resolve().parent


class AssetServer(ThreadingHTTPServer):
    # Concurrent ES module imports can exceed the default five waiting connections.
    request_queue_size = 128

    # Keep module fetches on a small reusable pool of loopback connections.
    daemon_threads = True


class Assets(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript',
                      '.mjs': 'text/javascript', '.css': 'text/css'}

    def log_message(self, *args):
        pass


def prepare(tmp, builder='build-canopus.mjs'):
    archive = tmp / 'web.zip'
    subprocess.run(['git', '-C', os.environ['CANOPUS'], 'archive', '--format=zip',
                    '-o', str(archive), BASE, 'src/web'], check=True)
    with zipfile.ZipFile(archive) as z:
        z.extractall(tmp)
    web = tmp / 'src/web'
    out = web / 'novaui'
    subprocess.run(['node', str(HERE/builder), os.environ['ALULA_JS'], str(out)], check=True)
    source = (web/'view.js').read_text('utf-8')
    lists = (web/'lists.js').read_text('utf-8')
    priority = 'glyphPriority[status] > glyphPriority[worst] ? status : worst'
    assert lists.count(priority)==1
    (web/'candidate-lists.js').write_text(
        "import {pickGlyph} from './novaui/canopus-list.mjs';\n"+lists.replace(priority,'pickGlyph(worst,status)'),
        encoding='utf-8')
    source = source.replace("from './lists.js'", "from './candidate-lists.js'")
    changes = [
        ("const groupsBox = h(doc, 'nav', { class: 'groups', 'aria-label': t('sessions.title') });",
         "const managed = canopusLists(doc, groupsBox);"),
        ("const item = h(doc, 'li', {}, row);", "managed.mark(item,data.session.id);"),
        ('sideKit.afterRender(groupsBox);', 'managed.afterRender();')]
    for anchor, extra in changes:
        assert source.count(anchor) == 1, anchor
        source = source.replace(anchor, anchor+'\n'+extra)
    start = source.index('function threadRows(')
    end = source.index('return list;',start)
    source = source[:end]+'return managed.forest(gctx.key,list);'+source[end+len('return list;'):]
    for before, after in [
        ("glyph !== 'done' ? glyph : merge?.kind || (mailCount || unread ? 'unread' : 'idle')",
         'indicatorStatus(glyph, merge, mailCount, unread)'),
        ('sideKit.rebuild(() => {', 'managed.rebuild(() => sideKit.rebuild(() => {'),
        ('});\n    if (stickyObserver) measureStickyRows();', '}));\n    if (stickyObserver) measureStickyRows();')]:
        assert source.count(before) == 1, before
        source = source.replace(before, after)
    (web/'candidate.js').write_text(
        "import {canopusLists,indicatorStatus} from './novaui/canopus-list.mjs';\n"+source, encoding='utf-8')
    html = (web/'index.html').read_text('utf-8')
    for script in ['<script src="boot-guard.js" async></script>', '<script src="theme.js" defer></script>',
                   '<script type="module" src="app.js"></script>']:
        assert html.count(script)==1
        html=html.replace(script,'')
    (web/'index.html').write_text(html,encoding='utf-8')
    return web


MOUNT = """async file=>{
  const {createView}=await import(file)
  const {initialModel,reduce}=await import('./state.js')
  let model=initialModel()
  const add=(id,project_id,parent='')=>{
    model=reduce(model,{id:'event-'+id,trace:id,step:0,time:50,kind:'session_created',
      input:{name:id,agent:'codex',project_id,parent}})
  }
  add('root','p')
  add('child','p','root')
  add('branch','p')
  add('leaf','p','branch')
  for(let i=0;i<6;i++) add('sub'+i,'p','branch')
  for(let i=0;i<14;i++) add('s'+i,'q')
  const refs=Object.fromEntries(['app','side','main','rail','status','overlay'].map(k=>[k,document.getElementById(k)]))
  const ui={pane:'list',projects:[{id:'p',name:'Первый',folders:[]},{id:'q',name:'Второй',folders:[]}],pins:{},theme:'system'}
  window.calls=[]
  const draw=()=>view.render(model,ui,{state:'connected'})
  const view=createView(document,refs,{agents:[{id:'codex'}],now:()=>100,handlers:{
    queued:()=>0,queuedItems:()=>[],
    onRename(id,name){calls.push(['rename',id,name]);model.sessions[id].name=name;draw()},
    onSelect(id){calls.push(['select',id]);ui.selected=id;draw()},
    onReorderThreads(ids){calls.push(['order',ids]);ids.forEach((id,i)=>model.sessions[id].rank=i);draw()},onPin(id,pinned){calls.push(['pin',id,pinned])}
  }})
  draw()
  window.moveChild=parent=>{
    model=reduce(model,{id:'change-'+parent,trace:'child',step:1,time:100,
      kind:'session_parent_changed',input:{parent}})
    draw()
  }
  window.renameExternally=(id,title)=>{model.sessions[id].name=title;draw()}
  window.transfer=(id,project)=>{model.sessions[id].projectId=project;draw()}
  window.forget=id=>{delete model.sessions[id];draw()}
  window.change=id=>{ui.unread={[id]:true};model.sessions[id].name='Updated';draw()}
  document.documentElement.setAttribute('data-booted','1')
  await document.fonts.ready
}"""


def compare(browser, url, width):
    pages = []
    errors = []
    for file in ['./view.js', './candidate.js']:
        p = browser.new_page(viewport={'width':width,'height':800}, device_scale_factor=1,
                             timezone_id='UTC', locale='ru-RU', reduced_motion='reduce')
        p.set_default_timeout(4000)
        p.on('requestfailed', lambda r: errors.append((r.url,r.failure)))
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(url)
        p.add_style_tag(content='*,*::before,*::after{transition:none!important;animation:none!important}')
        p.evaluate(MOUNT, file)
        p.evaluate("""()=>{
          window.item=document.querySelectorAll('.group[data-project=true]')[1].querySelector('.session-item')
          window.shell=item.closest('li')
          window.key=item.dataset.threadMenuId
        }""")
        pages.append(p)

    def check(label):
        results=[]
        for p in pages:
            p.bring_to_front()
            p.mouse.move(600,400)
            p.evaluate('document.fonts.ready.then(()=>true)')
            side=p.locator('#side')
            data=side.evaluate("""el=>[calls,el.querySelector('.groups').scrollTop,
              [...el.querySelectorAll('.session-item,.session-glyph,.fold-btn')].map(n=>{
                const r=n.getBoundingClientRect()
                return [n.outerHTML,r.x,r.y,r.width,r.height]
              })]""")
            results.append((data,side.screenshot(animations='disabled',caret='hide')))
        assert not errors, errors
        if label!='negative control' and results[0][0]!=results[1][0]:
            a,b=results[0][0],results[1][0]
            print(a[:2],b[:2],next(((x[0][:100],x[1:],y[0][:100],y[1:]) for x,y in zip(a[2],b[2]) if x!=y),None))
        assert results[0][0]==results[1][0], (width,label,'DOM, bounds, scroll or events')
        if results[0][1]!=results[1][1]:
            from PIL import Image, ImageChops
            from io import BytesIO
            print('pixel bounds', ImageChops.difference(*(Image.open(BytesIO(x[1])).convert('RGB') for x in results)).getbbox())
        assert results[0][1]==results[1][1], (width,label,'pixels')
        print(width,label,'identical')

    check('initial')
    # A deliberate 1px regression must fail the same comparison as the real run.
    mutation=pages[1].add_style_tag(content='.session-item{transform:translateX(1px)!important}')
    try:
        check('negative control')
    except AssertionError as exc:
        if exc.args != ((width,'negative control','DOM, bounds, scroll or events'),):
            raise
        print(width,'detected 1px regression')
    else:
        raise AssertionError('Missed 1px regression')
    finally:
        mutation.evaluate('el=>el.remove()')
    assert pages[1].evaluate("""async()=>{
      const {indicatorStatus,pickGlyph}=await import('./novaui/canopus-list.mjs')
      const ranks=['done','running','silent','permission','question','error']
      for(const a of ranks) for(const b of ranks){
        if(pickGlyph(a,b)!==ranks[Math.max(ranks.indexOf(a),ranks.indexOf(b))]) return false
      }
      try{pickGlyph('done','invalid');return false}catch(e){if(!(e instanceof TypeError))throw e}
      let count=0
      for(const glyph of ['done','running','question','permission','silent','error'])
        for(const merge of [null,{kind:'done'},{kind:'ready'},{kind:'unmerged'}])
          for(const mail of [0,3])
            for(const unread of [false,true]){
              const expected=glyph!=='done'?glyph:merge?.kind||(mail||unread?'unread':'idle')
              if(indicatorStatus(glyph,merge,mail,unread)!==expected) return false
              count++
            }
      for(const args of [['new',null,0,false],['done',undefined,0,false],['done',{},0,false],
                         ['done',null,null,false],['done',null,0,0],['done',null,0]]){
        try{indicatorStatus(...args);return false}catch(e){if(!(e instanceof TypeError))throw e}
      }
      return count===96
    }""")
    for p in pages:
        p.evaluate('item.click()')
        assert p.evaluate('calls.length===1 && calls[0][1]===key')
    assert pages[1].evaluate('shell.isConnected && shell.querySelector(".session-item").dataset.threadMenuId===key')
    check('selection')
    for p in pages:
        p.evaluate('change(key)')
    check('unread and rename')
    for p in pages:
        p.evaluate("""()=>{
          const item=id=>document.querySelector('[data-thread-menu-id="'+id+'"]')
          window.childShell=item('child').closest('li')
          moveChild('branch')
        }""")
        expect(p.locator('.session-item[data-thread-menu-id=child]')).to_have_count(1)
        assert p.evaluate("""()=>document.querySelector('.session-item[data-thread-menu-id=child]')
          .closest('.thread-children').parentElement.querySelector('.session-item').dataset.threadMenuId==='branch'""")
    assert pages[1].evaluate("childShell===document.querySelector('.session-item[data-thread-menu-id=child]').closest('li')")
    check('reparent')
    for p in pages:
        p.evaluate("""()=>{
          const port=document.querySelector('.groups')
          port.style.maxHeight='270px'
          const anchor=document.querySelector('.session-item[data-thread-menu-id=branch]').closest('.session')
          port.scrollTop+=anchor.getBoundingClientRect().top-port.getBoundingClientRect().top+12
        }""")
        p.wait_for_function("""()=> {
          const anchor=document.querySelector('.session-item[data-thread-menu-id=branch]').closest('.session')
          return anchor.classList.contains('sidebar-sticky') && document.querySelector('.groups').scrollTop>0 &&
            Math.abs(anchor.getBoundingClientRect().top-document.querySelector('.groups').getBoundingClientRect().top-
              parseFloat(anchor.style.getPropertyValue('--sidebar-sticky-top')))<2
        }""")
    check('sticky after reparent')
    for p in pages:
        p.evaluate("document.querySelector('.groups').scrollTop=0;document.querySelector('.groups').style.maxHeight=''")
    for p in pages:
        p.locator('.search input').fill('Updated')
        expect(p.locator('.search input')).to_be_focused()
        p.locator('.search input').blur()
    check('filter')
    for p in pages:
        p.locator('.search input').fill('')
        p.locator('.session.has-kids').first.hover()
        p.locator('.fold-btn').first.click()
        p.mouse.move(600,400)
    check('fold')
    for p in pages:
        p.evaluate("document.querySelector('.groups').style.maxHeight='340px';document.querySelector('.groups').scrollTop=60")
        assert p.evaluate("document.querySelector('.groups').scrollTop>0")
    check('scroll')
    for p in pages:
        p.bring_to_front()
        project=p.locator('.group[data-project=true]').nth(1)
        rows=project.locator('.session')
        rows.nth(0).drag_to(rows.nth(1),target_position={'x':80,'y':24})
        p.mouse.move(600,400)
        assert p.evaluate("calls.filter(c=>c[0]==='order').length===1")
    check('native drag')
    for p in pages:
        p.bring_to_front()
        p.locator('.group[data-project=true]').nth(1).locator('.session-item').first.press('Shift+F10')
        expect(p.locator('.session-menu').first).to_be_visible()
        expect(p.locator('.session-menu .menu-item').first).to_be_focused()
    check('menu')
    for p in pages:
        p.bring_to_front()
        p.keyboard.press('Escape')
        expect(p.locator('.session-menu')).to_have_count(0)
    candidate=pages[1]
    for p in pages:
        p.bring_to_front()
        p.locator('.session.has-kids').first.hover()
        p.locator('.fold-btn').first.click()
        p.mouse.move(600,400)
        p.evaluate("""()=>{
          const row=document.querySelector('.session-item[data-thread-menu-id=child]').closest('.session')
          window.dragged=row
          const transfer=new DataTransfer()
          row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:transfer}))
          renameExternally('child','First update')
          renameExternally('child','Last update')
          if(!row.isConnected || row.textContent.includes('update')) throw Error('Early rebuild during drag')
          row.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}))
        }""")
        expect(p.locator('.session-item[data-thread-menu-id=child] .session-name-text')).to_have_text('Last update')
        assert p.evaluate("!document.querySelector('.is-dragging')")
    check('deferred updates')
    for p in pages:
        p.bring_to_front()
        p.locator('.session-item[data-thread-menu-id=child]').press('Shift+F10')
        p.locator('.session-menu .menu-item').filter(has_text='Переименовать').click()
        field=p.locator('.session-rename')
        field.fill('Edited title')
        field.evaluate("el=>el.setSelectionRange(2,7,'backward')")
        p.evaluate("renameExternally('leaf','New leaf')")
        expect(field).to_have_value('Edited title')
        expect(field).to_be_focused()
        if p is candidate:
            assert field.evaluate('el=>[el.selectionStart,el.selectionEnd,el.selectionDirection]')==[2,7,'backward']
        field.press('Enter')
        assert p.evaluate("calls.filter(c=>c[0]==='rename')")==[['rename','child','Edited title']]
    for p in pages:
        p.bring_to_front()
        p.keyboard.press('Tab')
        p.evaluate("""()=>{
          const item = document.querySelector('.session-item[data-thread-menu-id=s2]')
          item.focus({preventScroll:true})
          transfer('s2','p')
        }""")
        moved=p.locator('.session-item[data-thread-menu-id=s2]')
        expect(moved).to_have_count(1)
        expect(p.locator('.group[data-project=true]').first.locator('.session-item[data-thread-menu-id=s2]')).to_have_count(1)
        if p is candidate:
            expect(moved).to_be_focused()
        moved.press('Shift+F10')
        p.locator('.session-menu .menu-item').filter(has_text='Переименовать').click()
        p.locator('.session-rename').fill('Removed while editing')
        p.evaluate("forget('s2')")
        expect(moved).to_have_count(0)
        expect(p.locator('.session-rename')).to_have_count(0)
        assert p.evaluate("calls.filter(c=>c[0]==='rename').length===1")
    candidate.bring_to_front()
    candidate.keyboard.press('Tab')
    candidate.evaluate("""()=>{
      const target=document.querySelectorAll('.group[data-project=true]')[1].querySelector('.session-item')
      target.focus({preventScroll:true})
      window.key=target.dataset.threadMenuId
      window.oldTop=document.querySelector('.groups').scrollTop
      target.click()
    }""")
    assert candidate.evaluate('document.activeElement.dataset.threadMenuId===key && calls.filter(c=>c[0]==="select").length===2 && document.querySelector(".groups").scrollTop===oldTop')
    assert not errors, errors
    assert candidate.evaluate("""async()=>{
      const {nativeRows}=await import('./novaui/native-rows.js')
      const list=document.createElement('ul')
      const rows=nativeRows(list,{key:r=>r.id,shell:()=>document.createElement('li'),
        render:r=>{const el=document.createElement('button');el.textContent=r.id;return el},
        retain:(a,b)=>a===b})
      const a={id:'a'}, b={id:'b'}
      rows.update(1,[a,b])
      const original=list.firstChild.firstChild
      rows.update(2,[b,a])
      try{rows.update(3,[b,b]);return false}catch(e){if(!(e instanceof TypeError))throw e}
      return !rows.update(1,[a])&&list.lastChild.firstChild===original&&rows.revision===2
    }""")
    for p in pages:
        p.close()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as temp:
        web=prepare(Path(temp))
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=web)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch()
                    for width in (1280,1024):
                        compare(browser, f'http://127.0.0.1:{server.server_port}/', width)
                    browser.close()
            finally:
                server.shutdown()
