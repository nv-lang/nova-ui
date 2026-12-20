"""First-turn parity on the actual native and exported createView with isolated hosts."""
from functools import partial
from io import BytesIO
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import zipfile

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

from composer_preview import replace
from export_preview import export_preview, write
from native_preview import HERE, BASE
from verify_canopus import AssetServer, Assets
from verify_composer import field, attach

ERRORS = []


def build(temp):
    root = temp/'preview'/'novaui'
    export_preview(root)
    data = subprocess.check_output(['git','-c','core.autocrlf=false','-C',os.environ['CANOPUS'],
                                    'archive','--format=zip',BASE,'src/web'])
    with zipfile.ZipFile(BytesIO(data)) as z:
        z.extractall(temp)
    web = temp/'src/web'
    app = (web/'app.js').read_text('utf-8')
    def fragment(a,b):
        a,b = ('\n  '+key+'(' for key in (a,b))
        if app.count(a)!=1 or app.count(b)!=1 or app.index(a)>=app.index(b):
            raise ValueError('Unexpected draft handler in '+BASE)
        return app[app.index(a):app.index(b)]
    methods = ''.join(fragment(a,b) for a,b in [
        ('onNewChild','onOpenSideChat'),('onNewToggle','onConnectDraftDaemon'),
        ('onDraftFolder','onDraftProjectCreated'),('onSwitchAgent','onChoose'),
        ('onApproval','onTerminalAuth'),('onDraftSource','onDraftWorktree')])
    write(root/'original-handler.mjs',replace((HERE/'create/reference-host.mjs').read_text('utf-8'),
                                              '/* PINNED_DRAFT_HANDLERS */',methods))
    ref=temp/'native reference'
    ref.mkdir()
    subprocess.run(['node','--input-type=module','-e',
                    "import {createReference} from './native.mjs'; createReference(process.env.CANOPUS,process.argv[1])",
                    str(ref)],check=True,cwd=HERE/'create/reference')
    shutil.copyfile(ref/'reference.mjs',root/'reference.mjs')
    shutil.copyfile(HERE/'create/fixture.mjs',root/'fixture.mjs')
    shutil.copytree(web,root/'original')
    html=replace((root/'index.html').read_text('utf-8'),'<script type="module" src="./bootstrap.mjs"></script>','')
    write(root/'compare.html',html)


def page(browser,url,width,original=False,demo=False,*,fixture_get=None):
    p=browser.new_page(viewport={'width':width,'height':840},device_scale_factor=1,locale='ru-RU',
                       timezone_id='UTC',reduced_motion='reduce',service_workers='block')
    p.set_default_timeout(3800)
    # The export intentionally has no recording service. Give the reference
    # browser the same capability set before any native module runs.
    p.add_init_script("""for (const name of ['SpeechRecognition','webkitSpeechRecognition'])
        Object.defineProperty(window,name,{value:undefined})
      Object.defineProperty(navigator,'mediaDevices',{value:undefined})""")
    p.clock.install(time=1788854400000)
    p.clock.set_fixed_time(1788854400000)
    p.on('pageerror',lambda err:ERRORS.append(str(err)))
    def intercept(route):
        u=route.request.url
        if u.startswith(url) and route.request.method=='GET':
            if fixture_get and not demo:
                fixture_get(route)
            else:
                route.continue_()
        elif not demo and u==url.partition('/preview/')[0]+'/api/stt/status':
            route.fulfill(status=503,json={'available':False})
        else:
            ERRORS.append(u)
            route.abort()
    p.route('**/*',intercept)
    p.goto(url if demo else url+'compare.html')
    p.add_style_tag(content='*,*::before,*::after{animation:none!important;transition:none!important}')
    if not demo:
        p.evaluate("async x=>(await import('./fixture.mjs')).launch(x)",original)
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    return p


def option(p,name):
    return p.locator('.menu-item:visible').filter(has_text=name).first


def parity(browser,url,width):
    pages=[page(browser,url,width,original) for original in (True,False)]
    checks=[]
    def step(label,perform,validate=None):
        states,images=[],[]
        for p in pages:
            p.bring_to_front()
            perform(p)
            p.mouse.move(1,1)
            p.evaluate("async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}")
            state=p.evaluate('lab.state()')
            assert not state['errors'] and not ERRORS,(label,state['errors'],ERRORS)
            states.append(state)
            images.append(p.screenshot(caret='hide',animations='disabled'))
        diff={k:(states[0][k],states[1][k]) for k in states[0] if states[0][k]!=states[1][k]}
        assert not diff,(width,label,str(diff)[:2200])
        if images[0]!=images[1]:
            delta=ImageChops.difference(*(Image.open(BytesIO(x)).convert('RGB') for x in images))
            raise AssertionError((width,label,delta.getbbox(),delta.getextrema()))
        if validate:
            assert validate(states[0]),(width,label,states[0]['calls'],states[0]['focus'])
        checks.append(label)
    step('empty',lambda p:expect(p.locator('.sidebar-new')).to_be_visible())
    step('new',lambda p:p.locator('.sidebar-new').press('Enter'),lambda s:s['draft'])
    step('projects',lambda p:p.locator('.project-chip').click())
    step('project',lambda p:option(p,'Canopus').press('Enter'),lambda s:s['focus'][1]=='composer-input')
    folder='select.draft-folder:visible'
    step('plain',lambda p:p.locator(folder).select_option('/plain'))
    step('git',lambda p:p.locator(folder).select_option('/repo'))
    step('daemons',lambda p:p.locator('.daemon-picker').click())
    remote='.menu-item[data-daemon-id="lab"]'
    step('remote tree',lambda p:p.locator(remote).nth(1).press('Enter'))
    step('branch',lambda p:p.locator('[aria-label="Создать от ветки"]').select_option('refs/heads/stable'))
    step('model menu',lambda p:p.locator('.agent-picker-button').click())
    step('model',lambda p:option(p,'Модель 2').press('Enter'))
    def compose(p):
        f=field(p)
        f.fill('Первый ход')
        f.evaluate("""e=>{
          e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
          e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}))
          e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
        }""")
        f.press('Shift+Enter')
        p.keyboard.insert_text('строка 2')
        ime=p.context.new_cdp_session(p)
        ime.send('Input.imeSetComposition',{'text':'かな','selectionStart':2,'selectionEnd':2})
        ime.send('Input.insertText',{'text':'仮名'})
        ime.detach()
    step('IME and newline',compose,lambda s:s['calls']==[] and s['text'].endswith('仮名'))
    step('attachment',lambda p:attach(p,'photo.png','picker'),lambda s:s['files']==1)
    def enter(p):
        field(p).press('Enter')
        expect(field(p)).to_have_value('')
    def created(s):
        saved,command,message=s['calls']
        c=command[2]
        return (not s['draft'] and s['files']==0 and c['workspace_explicit'] and c['daemon_id']=='lab'
                and c['source']=={'family':'nova','model':'two','effort':'low'} and c['agent']=='nova'
                and c['environment_mode']=='worktree' and c['worktree'] and c['source_branch']=='refs/heads/stable'
                and [saved[0],command[0],message[0]]==['store','session_created','user_message']
                and c['creation_client']==saved[4]['id']==message[4]['id']
                and saved[2:4]==message[2:4] and len(message[3])==1)
    step('commit',enter,created)
    def add_child(p):
        p.evaluate("lab.handlers.onNewChild('root')")
        expect(p.locator('[aria-label="Профиль агента"]')).to_be_visible()
    step('child',add_child,lambda s:s['draft'])
    step('profile',lambda p:p.locator('[aria-label="Профиль агента"]').select_option('Обзор'))
    def choose_path(p):
        p.locator('.daemon-picker').click()
        p.locator(remote).first.click()
        p.locator('.daemon-picker').click()
        option(p,'/demo/previous').click()
    step('reuse',choose_path)
    def pool(p):
        p.locator('.agent-picker-button').click()
        option(p,'Demo · light').click()
    step('pool',pool)
    def click(p):
        field(p).fill('Второй поток')
        p.locator('.send-btn').click()
        expect(field(p)).to_have_value('')
    def reused(s):
        c=s['calls'][-2][2]
        return (len(s['calls'])==6 and c['source']=={'pool':'Demo','level':'light'} and c['parent']=='root'
                and c['agent_profile']=='Обзор' and c['environment_mode']=='reuse' and not c['worktree']
                and c['environment_path']=='/demo/previous' and c['creation_client']=='first-2')
    step('child submit',click,reused)
    def planning(p):
        p.evaluate("lab.handlers.onNewToggle(true,'p')")
        p.locator('.agent-picker-button').click()
        option(p,'Модель 2').click()
        assert p.evaluate("lab.source.model.sessions[lab.ui.selected].source.family")=='nova'
        p.evaluate("lab.handlers.onSwitchAgent(lab.ui.selected,'codex')")
        assert p.evaluate("lab.source.model.sessions[lab.ui.selected].source") is None
        p.evaluate("lab.patch({route:'planning',daemonId:'lab',worktree:true})")
    step('change agent and plan',planning)
    def planned(s):
        c=s['calls'][-2][2]
        return (len(s['calls'])==9 and 'source' not in c and c['agent']=='codex'
                and c['route']=='planning' and not c['worktree'] and c['environment_mode']=='checkout')
    step('planning submit',click,planned)
    def refusal(p):
        p.evaluate("lab.handlers.onNewToggle(true);lab.mode('offline')")
        field(p).fill('Нет связи')
        field(p).press('Enter')
        expect(field(p)).to_have_value('Нет связи')
        expect(p.locator('.send-btn')).to_be_enabled()
    step('creation refused',refusal,lambda s:s['draft'] and len(s['calls'])==11 and
         s['calls'][-1][0]=='session_created' and 'daemon_id' not in s['calls'][-1][2])
    for p in pages:p.close()
    print(width,len(checks),'native and preview exact, including first command and input',flush=True)
    return len(checks)


def protected(browser,url):
    """Intentional differences are assertions against the contract, outside the image count."""
    def draft(mode='ok', waits=True):
        p=page(browser,url,1280)
        p.evaluate("""([m,w])=>{
          lab.mode(m)
          if (w) { lab.catalog.registry='Loading';lab.catalog.checkout='Working' }
          lab.handlers.onNewToggle(true,'p')
          lab.handlers.onDraftSource('draft-1',{family:'codex',model:'one',effort:'low'})
        }""",[mode,waits])
        f=field(p)
        f.fill('Текст A')
        attach(p,'a.png','picker')
        f.press('Enter')
        if waits:
            p.wait_for_function("lab.status('draft-1')?.phase==='Loading'")
            f.press('Enter')
            p.locator('.send-btn').evaluate('e=>e.click()')
            assert p.evaluate("lab.calls")==[['Loading','draft-1']]
        return p
    def project_ready(p):
        p.evaluate("lab.catalog.registry='Known';lab.release()")
        p.wait_for_function("lab.status('draft-1')?.phase==='Waiting'")
        assert p.evaluate('lab.calls')==[['Loading','draft-1'],['Waiting','draft-1']]
    def finish(p):
        p.evaluate("lab.catalog.checkout='Ready';lab.release()")
        p.wait_for_function('lab.reports.length>0')
        assert not p.evaluate('lab.state().errors')
    def stored(p,trace,text,files,draft=True):
        p.evaluate("trace=>lab.select(trace)",trace)
        state=p.evaluate('lab.state()')
        assert (state['id'],state['text'],state['files'],state['draft'])==(trace,text,files,draft),str(state)[:1000]

    for change in [
        "lab.denied('draft-1')",
        "lab.catalog.agents.shift()",
        "lab.catalog.daemons[0].registration='local-2'",
        "lab.catalog.families.codex=[]",
        "lab.source.projects[0].incarnation='P2'",
        "lab.catalog.version='v2'",
        "",
    ]:
        p=draft()
        p.evaluate("lab.handlers.onNewToggle(true)")
        field(p).fill('Текст Б')
        attach(p,'b.png','picker')
        field(p).focus()
        field(p).evaluate("e=>e.setSelectionRange(2,5,'backward')")
        before=p.evaluate('lab.state().focus')
        project_ready(p)
        if change:
            p.evaluate(change)
        finish(p)
        current=p.evaluate('lab.state()')
        assert current['id']=='draft-2' and current['text']=='Текст Б' and current['files']==1
        assert current['focus']==before,(change,before,current['focus'])
        calls=current['calls']
        if change:
            assert len(calls)==2,(change,calls)
            stored(p,'draft-1','Текст A',1)
        else:
            assert [e[0] for e in calls[2:]]==['store','session_created','user_message'],calls
            assert calls[2][4]['id']==calls[3][2]['creation_client']==calls[4][4]['id']=='first-1'
            assert calls[2][3]==calls[4][3] and calls[2][3][0][0]=='a.png'
            stored(p,'draft-1','',0,False)
        stored(p,'draft-2','Текст Б',1)
        p.close()

    p=draft()
    project_ready(p)
    field(p).fill('правка')
    field(p).fill('Текст A')
    attach(p,'добавлено.png','picker')
    finish(p)
    assert p.evaluate("lab.calls.filter(([k])=>k==='session_created').length") == 1
    stored(p,'draft-1','Текст A',1,False)
    p.close()
    p=draft()
    project_ready(p)
    assert p.evaluate("lab.cancel('draft-1')")
    finish(p)
    assert len(p.evaluate('lab.calls'))==2
    stored(p,'draft-1','Текст A',1)
    p.close()

    for mode,count in [('full',1),('throw',2),('unknown',3)]:
        p=draft(mode,False)
        p.wait_for_function('lab.reports.length===1')
        stored(p,'draft-1','Текст A',1)
        assert len(p.evaluate('lab.calls'))==count
        if mode=='full':
            assert p.evaluate('lab.reports[0].receipt')=='Rejected'
            expect(p.locator('.send-btn')).to_be_enabled()
        else:
            assert p.evaluate('lab.reports[0].receipt')=='Unknown'
            expect(p.locator('.send-btn')).to_be_disabled()
            ack="""()=>{
                const {registration,environment,message}=lab.status('draft-1').evidence
                const a=registration.address
                const bad=lab.observe({...a,client:'other'},'accept')
                const good=lab.observe(a,'accept')
                const again=lab.observe(a,'accept')
                const s=lab.status('draft-1').evidence
                return [bad,good,again,s.registration.state,s.environment.state,s.message?.state||null]
            }"""
            assert p.evaluate(ack)==[False,True,False,'Accepted','Checking' if count==2 else 'Pending',
                                     None if count==2 else 'Checking']
            field(p).press('Enter')
            assert len(p.evaluate('lab.calls'))==count
            stored(p,'draft-1','Текст A',1)
        p.close()

    p=page(browser,url,1024,demo=True)
    p.locator('.sidebar-new').click()
    field(p).fill('Локальный первый ход')
    field(p).press('Enter')
    expect(p.locator('.item-delivery')).to_have_count(1)
    expect(p.locator('.item-delivery')).to_contain_text('Локальный первый ход')
    expect(field(p)).to_have_value('')
    p.reload()
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    expect(p.locator('.item-delivery')).to_have_count(0)
    p.close()
    print('PASS guarded first turn: waits, cancellation, revisions, refusal, receipts and demo reload',flush=True)


def main():
    with tempfile.TemporaryDirectory() as path:
        root=Path(path)
        build(root)
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=root)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                url=f'http://127.0.0.1:{server.server_port}/preview/novaui/'
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
                    total=sum(parity(browser,url,w) for w in (1280,1024,390))
                    protected(browser,url)
                    browser.close()
                    assert not ERRORS,ERRORS
                    print('PASS',total,'comparisons')
            finally:
                server.shutdown()


if __name__=='__main__':
    main()
