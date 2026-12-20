"""Accept the standalone row indicator kit against the pinned native Canopus view.

Usage: python -B tests/indicator/verify.py /absolute/path/to/unpacked/kit

The kit is used through its entry point only (canopus-indicator.mjs, export
indicatorStatus). The native truth is the single `const status = glyph !== ...`
line of view.js at the pinned Canopus revision; it is copied verbatim into a
temporary module and never retyped here.
"""
from collections import Counter
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import zipfile

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright, expect

CANOPUS = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b'
BASE = Path(os.environ['CANOPUS'])
ENTRY = 'canopus-indicator.mjs'
ANCHOR = re.compile(r'^[ \t]*const status = glyph !== [^\r\n]*', re.M)
ADAPTED = 'indicatorStatus(glyph, merge, mailCount, unread)'
WIDTHS = (1280, 1024)
WINDOW = 6

# Runs under node. argv: kit copy, native view.js, directory for temporary modules, native status module, anchor.
NODE = r"""
import {cpSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const [kit,view,temp,referenceFile,anchor]=process.argv.slice(2)
const ENTRY='canopus-indicator.mjs'
const load=file=>import(pathToFileURL(file))
const glyphs=['done','running','question','permission','silent','error']
const merges=[null,{kind:'done'},{kind:'ready'},{kind:'unmerged'}]
const facts=()=>glyphs.flatMap(glyph=>merges.flatMap(merge=>[0,3].flatMap(mail=>
  [false,true].map(unread=>[glyph,merge,mail,unread]))))
const invalid=[['new',null,0,false],['done',undefined,0,false],['done',{},0,false],
  ['done',{kind:'other'},0,false],['done',null,null,false],['done',null,-1,false],
  ['done',null,0,0],['done',null,0],['done',null,1.5,false],[null,null,0,false]]
const report=[]
const fail=message=>report.push(message)

// The native truth: the single status line of view.js, copied verbatim into a module.
const source=readFileSync(view,'utf8')
const lines=source.match(new RegExp(anchor,'mg'))
if(!lines||lines.length!==1) throw Error('Expected one native status line, found '+(lines?lines.length:0))
mkdirSync(temp,{recursive:true})
writeFileSync(referenceFile,'export function reference(glyph, merge, mailCount, unread){\n  '+lines[0]+'\n  return status\n}\n')
const {reference}=await load(referenceFile)

async function compare(label,kitDir,entry){
  const {indicatorStatus}=await load(join(kitDir,entry))
  const mismatches=[]
  const seen=new Set()
  for(const fact of facts()){
    const native=reference(...fact)
    const result=indicatorStatus(...fact)
    if(result!==native) mismatches.push([fact,native,result])
    seen.add([fact[0],fact[1]?.kind??'null',fact[2],fact[3]].join('|'))
  }
  return {label,mismatches,distinct:seen.size}
}
const runs=[await compare('entry',kit,ENTRY)]
// The same kit imported relatively from a subdirectory.
mkdirSync(join(kit,'sub'))
writeFileSync(join(kit,'sub','entry.mjs'),"export {indicatorStatus} from '../"+ENTRY+"'\n")
runs.push(await compare('subdirectory',kit,'sub/entry.mjs'))

// Each control is a temporary copy whose entry wraps the shipped module; only its copy is edited.
function copyKit(name,body){
  const dir=join(temp,name)
  cpSync(kit,dir,{recursive:true})
  renameSync(join(dir,ENTRY),join(dir,'original.mjs'))
  writeFileSync(join(dir,ENTRY),"import {indicatorStatus as real} from './original.mjs'\n"+body)
  return dir
}
// Control 1: exactly one answer differs; must be noticed as a value, not as an import failure.
const control1=await compare('changed answer',copyKit('kit-changed',
  "export function indicatorStatus(...args){const r=real(...args);return r==='unread'?'idle':r}\n"),ENTRY)
if(control1.mismatches.length===0) fail('Control 1: a changed answer was not noticed')
// Control 2: no validation; must surface as a false Idle.
const lax=copyKit('kit-lax',
  "export function indicatorStatus(...args){try{return real(...args)}catch{return 'idle'}}\n")
const {indicatorStatus:laxStatus}=await load(join(lax,ENTRY))
const falseIdle=invalid.filter(fact=>laxStatus(...fact)==='idle').length
if(falseIdle===0) fail('Control 2: missing validation was not noticed')

for(const run of runs){
  for(const [fact,native,result] of run.mismatches) fail(run.label+': '+fact.join(' ')+' native '+native+' kit '+result)
  if(run.distinct!==96) fail(run.label+': '+run.distinct+' distinct facts')
}
const {indicatorStatus}=await load(join(kit,ENTRY))
const distribution={}
const falseIdleKit=[]
for(const fact of facts()){
  const native=reference(...fact)
  distribution[native]=(distribution[native]||0)+1
  if(native!=='idle'&&indicatorStatus(...fact)==='idle') falseIdleKit.push(fact.join(' '))
}
if(falseIdleKit.length) fail('False Idle for '+falseIdleKit.join('; '))
const thrown=invalid.filter(fact=>{try{indicatorStatus(...fact);return false}catch(e){return e instanceof TypeError}}).length
if(thrown!==invalid.length) fail('Invalid facts: TypeError for '+thrown+' of '+invalid.length)
console.log(JSON.stringify({line:lines[0],distribution,runs:runs.map(r=>({label:r.label,distinct:r.distinct,mismatches:r.mismatches.length})),
  control:[control1.mismatches.length,falseIdle],invalid:invalid.length,fail:report}))
"""


def check_node(kit, view, temp, reference):
    # `reference` receives the module with the native line; the browser imports it too.
    """96 facts, type errors and mutation controls under node."""
    # The script and the generated module live outside the kit and the native tree; paths go through argv.
    temp.mkdir()
    script = temp / 'node-check.mjs'
    script.write_text(NODE, encoding='utf-8')
    work = temp / 'node-work'
    shutil.copytree(kit, work / 'kit')
    run = subprocess.run(['node', str(script), str(work / 'kit'), str(view), str(work), str(reference), ANCHOR.pattern],
                         capture_output=True, text=True, timeout=120)
    if run.returncode:
        raise AssertionError('node check failed: ' + run.stderr.strip()[:900])
    result = json.loads(run.stdout)
    print('native line:', result['line'].strip())
    print('distribution:', ', '.join(f'{k}={v}' for k, v in sorted(result['distribution'].items())))
    print('node:', ' | '.join(f"{r['label']}: {r['distinct']}/96, {r['mismatches']} mismatches" for r in result['runs']),
          '| controls:', f"changed answer {result['control'][0]} mismatches, no validation {result['control'][1]} false Idle",
          f"| TypeError {result['invalid']} of {result['invalid']}")
    assert not result['fail'], result['fail']
    assert sum(result['distribution'].values()) == 96


class AssetServer(ThreadingHTTPServer):
    # Concurrent ES module imports can exceed the default five waiting connections.
    request_queue_size = 128
    daemon_threads = True


def make_handler(directory, api):
    class Assets(SimpleHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript',
                          '.mjs': 'text/javascript', '.css': 'text/css'}

        def log_message(self, *args):
            pass

        def do_GET(self):
            path = self.path.split('?')[0]
            if path.startswith('/api/'):
                api.append(path)
                body = b'{"available":false,"model":""}' if path == '/api/stt/status' else b'{}'
                self.send_response(200 if path == '/api/stt/status' else 404)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

    return partial(Assets, directory=str(directory))


INDEX = """async file=>{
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
  // Same facts for both views: session fields and sidebar state change only through here.
  window.facts=(patch,uiPatch={})=>{
    for(const [id,fields] of Object.entries(patch)) Object.assign(model.sessions[id],fields)
    Object.assign(ui,uiPatch)
    draw()
  }
  window.moveChild=parent=>{model=reduce(model,{id:'change-'+parent,trace:'child',step:1,time:100,
    kind:'session_parent_changed',input:{parent}});draw()}
  window.renameExternally=(id,title)=>{model.sessions[id].name=title;draw()}
  window.transfer=(id,project)=>{model.sessions[id].projectId=project;draw()}
  window.forget=id=>{delete model.sessions[id];draw()}
  window.change=id=>{ui.unread={[id]:true};model.sessions[id].name='Updated';draw()}
  document.documentElement.setAttribute('data-booted','1')
  await document.fonts.ready
}"""

BROWSER_96 = """async()=>{
  const {reference}=await import('./native-status.mjs')
  const {indicatorStatus}=await import('./kit/ENTRY')
  const glyphs=['done','running','question','permission','silent','error']
  const merges=[null,{kind:'done'},{kind:'ready'},{kind:'unmerged'}]
  const rows=[]
  for(const glyph of glyphs) for(const merge of merges) for(const mail of [0,3]) for(const unread of [false,true]){
    const fact=[glyph,merge,mail,unread]
    rows.push([[glyph,merge?.kind??'null',mail,unread].join('|'),reference(...fact),indicatorStatus(...fact)])
  }
  return rows
}""".replace('./kit/ENTRY', './kit/' + ENTRY)


def extract(temp):
    """The native tree from a fresh archive of the pinned revision."""
    archive = temp / 'web.zip'
    subprocess.run(['git', '-c', 'core.autocrlf=false', '-C', str(BASE), 'archive', '--format=zip',
                    '-o', str(archive), CANOPUS, 'src/web'], check=True)
    with zipfile.ZipFile(archive) as z:
        z.extractall(temp)
    return temp / 'src/web'


def decorate(web, kit):
    """The untouched kit and two view copies beside the native tree."""
    shutil.copytree(kit, web / 'kit')
    shutil.copytree(web / 'kit', web / 'kit-mutant')
    original = web / 'kit-mutant' / ENTRY
    original.rename(original.with_name('original.mjs'))
    # Control: the shipped module with one answer changed; the entry is the only edited file.
    original.with_name(ENTRY).write_text(
        "import {indicatorStatus as real} from './original.mjs'\n"
        "export function indicatorStatus(...args){const r=real(...args);return r==='unread'?'idle':r}\n",
        encoding='utf-8')
    source = (web / 'view.js').read_text('utf-8')
    anchors = list(ANCHOR.finditer(source))
    if len(anchors) != 1:
        raise ValueError('Expected one native status line, found ' + str(len(anchors)))
    line = anchors[0]
    for name, target in [('candidate-indicator.js', './kit/'), ('control-indicator.js', './kit-mutant/')]:
        # Exactly one added import and exactly one replaced line; no other instrumentation.
        body = source[:line.start()] + 'const status = ' + ADAPTED + ';' + source[line.end():]
        (web / name).write_text(f"import {{indicatorStatus}} from '{target}{ENTRY}';\n" + body, encoding='utf-8')
    html = (web / 'index.html').read_text('utf-8')
    for script in ['<script src="boot-guard.js" async></script>', '<script src="theme.js" defer></script>',
                   '<script type="module" src="app.js"></script>']:
        if html.count(script) != 1:
            raise ValueError(script)
        html = html.replace(script, '')
    (web / 'index.html').write_text(html, encoding='utf-8')
    return web


SNAPSHOT = """el=>[calls,el.querySelector('.groups').scrollTop,
  [...el.querySelectorAll('.session-item,.session-glyph,.fold-btn,.unread,.mail-count,.session-loader')].map(n=>{
    const r=n.getBoundingClientRect()
    return [n.outerHTML,n.className,r.x,r.y,r.width,r.height]
  }),
  [...document.querySelectorAll('.session-menu')].map(n=>n.outerHTML),
  (()=>{const a=document.activeElement
    return a?[a.tagName,a.className,a.dataset.threadMenuId||'',a.matches(':focus-visible'),
      a.selectionStart,a.selectionEnd]:null})()]"""

LAUNCH = ['--disable-gpu', '--disable-threaded-scrolling', '--disable-partial-raster']
EPOCH = '2026-01-01T00:00:00Z'


def open_menu(p):
    p.locator('.session-item[data-thread-menu-id=child]').press('Shift+F10')
    expect(p.locator('.session-menu').first).to_be_visible()
    expect(p.locator('.session-menu .menu-item').first).to_be_focused()


def close_menu(p):
    p.keyboard.press('Escape')
    expect(p.locator('.session-menu')).to_have_count(0)


def drag(p):
    rows = p.locator('.group[data-project=true]').nth(1).locator('.session')
    rows.nth(0).drag_to(rows.nth(1), target_position={'x': 80, 'y': 24})
    assert p.evaluate("calls.filter(c=>c[0]==='order').length===1")


def scroll(p):
    p.evaluate("document.querySelector('.groups').style.maxHeight='340px';document.querySelector('.groups').scrollTop=60")
    assert p.evaluate("document.querySelector('.groups').scrollTop>0")


# (label, what every page does). Same facts, selection and pointer position for both views.
STEPS = [
    ('initial', None),
    ('selection', lambda p: p.evaluate('item.click()')),
    ('unread and rename', lambda p: p.evaluate('change(key)')),
    ('mail', lambda p: p.evaluate("facts({[key]:{}},{unviewedMail:{[key]:[1,2]}})")),
    ('running', lambda p: p.evaluate("facts({s0:{state:'answering'}})")),
    ('permission and question', lambda p: p.evaluate(
        "facts({s1:{waitingReason:'ждёт разрешения'},s2:{waitingReason:'ждёт ответа владельца'}},{unviewedMail:{}})")),
    ('error', lambda p: p.evaluate("facts({branch:{state:'error'}})")),
    ('merge ready', lambda p: p.evaluate("facts({s3:{routeState:{task:{number:1,state:'ready'}}}})")),
    ('reparent', lambda p: p.evaluate("moveChild('branch')")),
    ('transfer and forget', lambda p: p.evaluate("transfer('s2','p');forget('s5')")),
    ('filter', lambda p: (p.locator('.search input').fill('Updated'), expect(p.locator('.search input')).to_be_focused(),
                          p.locator('.search input').blur())),
    ('filter cleared', lambda p: p.locator('.search input').fill('')),
    ('menu open', open_menu),
    ('menu closed', close_menu),
    ('reorder by drag', drag),
    ('fold', lambda p: (p.locator('.session.has-kids').first.hover(), p.locator('.fold-btn').first.click())),
    ('scroll', scroll),
]


def open_page(browser, url, width, file, errors, outside):
    p = browser.new_page(viewport={'width': width, 'height': 800}, device_scale_factor=1,
                         timezone_id='UTC', locale='ru-RU', reduced_motion='reduce')
    p.set_default_timeout(4000)

    def guard(route):
        # Refused before the request leaves the page; only this server and inline data may be fetched.
        target = route.request.url
        if target.startswith(url) or target.startswith('data:'):
            route.continue_()
        else:
            outside.append(target)
            route.abort()

    p.route('**/*', guard)
    p.on('requestfailed', lambda r: errors.append((r.url, r.failure)))
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.clock.install(time=EPOCH)
    p.clock.resume()
    p.add_style_tag(content='*,*::before,*::after{transition:none!important;animation:none!important}')
    p.evaluate(INDEX, file)
    p.evaluate("""()=>{
      window.item=document.querySelectorAll('.group[data-project=true]')[1].querySelector('.session-item')
      window.shell=item.closest('li')
      window.key=item.dataset.threadMenuId
    }""")
    return p


def snapshot(p):
    """DOM, bounds, focus and exact pixels of the sidebar once its frames stopped changing.

    Page time is fixed and fonts are loaded before anything is measured. Native
    focus rings fade for a fraction of a second, and the tail of the fade moves
    by less than one level per frame. A frame counts as settled when it equals
    the frame taken WINDOW frames earlier.
    """
    p.bring_to_front()
    p.mouse.move(600, 400)
    p.evaluate('document.fonts.ready.then(()=>true)')
    assert p.evaluate("document.fonts.status==='loaded'")
    side = p.locator('#side')
    shots = []
    for _ in range(20):
        p.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
        shots.append(side.screenshot(animations='disabled', caret='hide'))
        if len(shots) > WINDOW and shots[-1] == shots[-1 - WINDOW]:
            break
    else:
        raise AssertionError('The sidebar did not settle')
    return side.evaluate(SNAPSHOT), shots[-1]


def images(results):
    return [Image.open(BytesIO(r[1])).convert('RGB') for r in results]


def difference(a, b):
    if a[0] != b[0]:
        return 'DOM, bounds, focus or events'
    if a[1] != b[1]:
        return 'pixels'
    return None


def describe(results):
    """Bounds, values and focus for a pixel mismatch; DOM and accessibility are equal by then."""
    native, other = images(results)
    delta = ImageChops.difference(native, other)
    bounds = delta.getbbox()
    x, y = bounds[:2]
    count = sum(1 for a, b in zip(native.getdata(), other.getdata()) if a != b)
    return {'bounds': bounds, 'pixels differing': count,
            'max channel delta': max(hi for _, hi in delta.getextrema()),
            'native pixel': native.getpixel((x, y)), 'other pixel': other.getpixel((x, y)),
            'focus [tag, class, id, focus-visible, selection]': [r[0][3] for r in results]}


def changed_by_one_pixel(png):
    """The same screenshot with one channel of one pixel moved by one level."""
    image = Image.open(BytesIO(png)).convert('RGB')
    pixel = next((x, y) for y in range(image.height) for x in range(image.width)
                 if image.getpixel((x, y))[0] < 255)
    r, g, b = image.getpixel(pixel)
    image.putpixel(pixel, (r + 1, g, b))
    out = BytesIO()
    image.save(out, format='PNG')
    return out.getvalue()


def compare(browser, url, width, errors, outside):
    pages = [open_page(browser, url, width, f, errors, outside) for f in ['./view.js', './candidate-indicator.js']]
    try:
        rows = pages[1].evaluate(BROWSER_96)
        assert len(rows) == 96 and len({r[0] for r in rows}) == 96
        assert all(r[1] == r[2] for r in rows), [r for r in rows if r[1] != r[2]]
        print(width, 'Chromium: 96 facts, native line and kit agree')
        previous = None
        for label, step in STEPS:
            for p in pages:
                if step:
                    step(p)
            results = [snapshot(p) for p in pages]
            how = difference(*results)
            assert how is None, (width, label, how, describe(results) if how else None)
            # The step must do something on the native page; a step that changes nothing proves nothing.
            state = results[0][0]
            if step is not None:
                assert state != previous, (width, label, 'did not change the native page')
            previous = state
            shown = Counter(re.findall('data-glyph="([a-z-]+)"', ''.join(node[0] for node in state[2])))
            print(width, label, 'identical;', ', '.join(f'{k}={v}' for k, v in sorted(shown.items())))
        assert not errors, errors
    finally:
        for p in pages:
            p.close()


def control(browser, url, errors, outside):
    """Two controls: one changed kit answer through the full createView, and one changed pixel."""
    pages = [open_page(browser, url, WIDTHS[0], f, errors, outside)
             for f in ['./view.js', './control-indicator.js']]
    try:
        results = [snapshot(p) for p in pages]
        assert difference(*results) is None, ('control before unread', difference(*results))
        # One channel of one pixel of one side, by one level.
        assert difference(results[0], (results[1][0], changed_by_one_pixel(results[1][1]))) == 'pixels'
        assert difference(results[0], (results[1][0], results[1][1])) is None
        for p in pages:
            p.evaluate('change(key)')
        how = difference(snapshot(pages[0]), snapshot(pages[1]))
        assert how == 'DOM, bounds, focus or events', ('control mutation', how)
        assert not errors, errors
        print('control: one changed pixel fails as pixels; one changed kit answer is visible through createView')
    finally:
        for p in pages:
            p.close()


def main(kit):
    kit = Path(kit).resolve()
    if not (kit / ENTRY).is_file():
        raise SystemExit('No ' + ENTRY + ' in ' + str(kit))
    with tempfile.TemporaryDirectory(prefix='indicator-') as temp:
        temp = Path(temp)
        web = extract(temp)
        check_node(kit, web / 'view.js', temp / 'node-temp', web / 'native-status.mjs')
        decorate(web, kit)
        errors, outside, api = [], [], []
        server = AssetServer(('127.0.0.1', 0), make_handler(web, api))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/'
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(args=LAUNCH)
                for width in WIDTHS:
                    compare(browser, url, width, errors, outside)
                control(browser, url, errors, outside)
                browser.close()
        finally:
            server.shutdown()
            server.server_close()
        assert not errors, errors
        assert not outside, outside
        assert all(path == '/api/stt/status' for path in api), sorted(set(api))
        print('network: loopback only, no request outside it,', len(api), 'STT status request(s) answered by the local fixture')
    print('ACCEPTED', kit)


if __name__ == '__main__':
    import sys
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
