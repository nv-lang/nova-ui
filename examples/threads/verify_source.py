"""Compare the pinned active-chat model picker to its Alula-backed replacement."""
from functools import partial
from io import BytesIO
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

from native_preview import HERE
from verify_canopus import AssetServer, Assets
from verify_composer import field, attach
from verify_create import page, build as build_first, ERRORS, option


def build(folder):
    build_first(folder)
    root=folder/'preview'/'novaui'
    subprocess.run(['node','--input-type=module','-e',
                    "import {sourceReference} from './reference.mjs';sourceReference(process.env.CANOPUS,process.argv[1])",
                    str(root/'source-reference.mjs')],check=True,cwd=HERE/'source')
    shutil.copyfile(HERE/'source/fixture.mjs',root/'source-fixture.mjs')
    shutil.copyfile(HERE/'source/replay.mjs',root/'replay.mjs')
    shutil.copyfile(HERE/'source/browser.mjs',root/'fixture.mjs')


def compare(label,left,right):
    for key,value in left.items():
        other=right[key]
        if value==other:
            continue
        if isinstance(value,str) and isinstance(other,str):
            i=next((n for n,(a,b) in enumerate(zip(value,other)) if a!=b),min(len(value),len(other)))
            raise AssertionError((label,key,i,value[max(0,i-70):i+100],other[max(0,i-70):i+100]))
        raise AssertionError((label,key,value,other))


def pair(browser,url,width):
    pages=[page(browser,url,width,mode) for mode in ('original','candidate')]
    count=0
    def step(name,run,check=None):
        nonlocal count
        states,screens=[],[]
        for p in pages:
            p.bring_to_front()
            run(p)
            p.mouse.move(1,1)
            p.evaluate("""async()=>{
              await document.fonts.ready
              await Promise.all([...document.querySelectorAll('.attach img')].map(i=>i.decode()))
              await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
            }""")
            states.append(p.evaluate('lab.state()'))
            screens.append(p.screenshot(animations='disabled',caret='hide'))
        assert not ERRORS,ERRORS
        compare((width,name),*states)
        if screens[0]!=screens[1]:
            delta=ImageChops.difference(*(Image.open(BytesIO(s)).convert('RGB') for s in screens))
            assert not delta.getbbox(),(width,name,delta.getbbox(),delta.getextrema())
        if check:
            assert check(states[0]),(width,name,states[0]['calls'],states[0]['handoff'])
        count+=1
    picker='.agent-picker-button'
    step('focus',lambda p:field(p).focus(),lambda s:s['focus'][0]=='composer-input')
    step('picker',lambda p:p.locator(picker).press('Enter'))
    step('switch',lambda p:option(p,'Модель 2').press('Enter'),
         lambda s:s['handoff']['phase']=='selected' and s['handoff']['source']['family']=='nova')
    step('message',lambda p:field(p).fill('Продолжи проверку'))
    step('image',lambda p:attach(p,'first.png','picker'),lambda s:s['files']==1)
    def submit(p):
        field(p).press('Enter')
        p.wait_for_function("lab.ui.handoffStatus.get('A')?.phase==='preparing'")
    step('preparing',submit,lambda s:s['handoff']['clientId']==s['calls'][-1][1]['id'] and
         s['calls'][-1][1]['input']['handoff']['family']=='nova')
    step('progress',lambda p:p.evaluate("lab.notice('handoff_progress',{phase:'compacting'})"))
    step('approval',lambda p:p.evaluate("lab.handlers.onApproval('A','nova','once')"),
         lambda s:s['approvals']==[['nova','once']])
    step('next source',lambda p:p.evaluate('lab.pick(lab.C)'),lambda s:s['handoff']['nextSource']['effort']=='high')
    step('cancel',lambda p:p.evaluate("lab.handlers.onCancel('A')"),lambda s:s['calls'][-1][1]['kind']=='cancel')
    def late(p):
        p.evaluate("lab.notice('session_source',lab.B)")
        expect(field(p)).to_have_value('')
    step('late B',late,lambda s:s['handoff']['phase']=='deferred' and not s['approvals'] and s['files']==0)
    step('resume C',lambda p:p.evaluate('lab.driver.drain();lab.draw()'),lambda s:s['handoff']['phase']=='selected')
    step('pool menu',lambda p:p.locator(picker).click())
    step('pool',lambda p:option(p,'Demo · light').click(),lambda s:s['handoff']['source']=={'pool':'Demo','level':'light'})
    step('applied',lambda p:p.evaluate("lab.notice('session_source',lab.Pool)"),lambda s:s['handoff'] is None)
    def direct(p):
        field(p).fill('Отправить в пул')
        p.locator('.send-btn').click()
        expect(field(p)).to_have_value('')
    step('send to pool',direct,lambda s:len([c for c in s['calls'] if c[0]=='wire' and c[1]['kind']=='user_message'])==2)
    def rollback(p):
        p.evaluate("lab.control.offline=true;lab.handlers.onSwitchAgent('A','codex')")
        assert p.evaluate("lab.read().sessions.A.switchingTo")==''
    step('failed switch undo',rollback,lambda s:s['calls'][-2][1]['kind']=='session_agent')
    for p in pages:
        p.close()
    print(width,count,'exact comparisons including native controls, wire commands and pixels',flush=True)
    return count


def guard(browser,url):
    def handoff(mode='guarded',pause=False):
        p=page(browser,url,1280,mode)
        p.evaluate("pause=>{lab.control.pause=pause;lab.pick(lab.B)}",pause)
        field(p).fill('Сохрани текст')
        if pause:
            attach(p,'one.png','picker')
            attach(p,'two.png','picker')
        field(p).press('Enter')
        if pause:
            p.wait_for_function("lab.calls.some(c=>c[0]==='post')")
        else:
            p.wait_for_function("lab.count('user_message')===1")
        return p

    # Record the native upload race without counting it as an improvement.
    original=handoff('original',True)
    original.evaluate('lab.pick(lab.C);lab.control.pause=false;lab.release()')
    original.wait_for_function("lab.count('user_message')===1")
    assert original.evaluate("lab.calls.filter(c=>c[0]==='post').length") == 2
    assert original.evaluate("lab.ui.handoffStatus.get('A').source.family") == 'nova'
    original.close()
    for edit in ['lab.pick(lab.C)','lab.control.allow=false',"lab.control.registration='r-2'",
                 "lab.control.removed='two'","lab.handlers.onCancel('A')"]:
        p=handoff(pause=True)
        p.evaluate(edit+';lab.control.pause=false;lab.release()')
        p.wait_for_function('lab.reports.length===1')
        assert p.evaluate("lab.calls.filter(c=>c[0]==='post').length") == 1
        assert p.evaluate("lab.count('user_message')===0 && !lab.records.length")
        if edit=='lab.pick(lab.C)':
            assert p.evaluate("lab.ui.handoffStatus.get('A').source.effort")=='high'
        expect(field(p)).to_have_value('Сохрани текст')
        expect(p.locator('.attach-img')).to_have_count(2)
        p.close()

    for first in ['source','message']:
        p=handoff()
        a=p.evaluate('lab.address()')
        source="a=>lab.notice('session_source',lab.B,a)"
        message="a=>lab.notice('message_delivery',{client_id:a.client,accepted:true},a)"
        one,two=(source,message) if first=='source' else (message,source)
        assert not p.evaluate(source,{**a,'attempt':'wrong'})
        assert not p.evaluate(message,{**a,'revision':a['revision']+1})
        assert p.evaluate(one,a)
        assert not p.evaluate(one,a)
        assert p.evaluate('lab.fire(370000)')
        p.wait_for_function("lab.reports[0]?.receipt==='Unknown'")
        expect(field(p)).to_have_value('Сохрани текст')
        expect(p.locator('.send-btn')).to_be_disabled()
        p.evaluate('lab.pick(lab.C);lab.pick(lab.B)')
        field(p).press('Enter')
        assert p.evaluate("lab.count('user_message')===1")
        assert p.evaluate(two,a)
        expect(field(p)).to_have_value('')
        assert p.evaluate("lab.ui.handoffStatus.get('A').phase==='deferred'")
        assert p.evaluate("lab.count('user_message')===1")
        p.close()

    # The ordinary, self-contained host includes the same switch adapter.
    p=page(browser,url,1280,demo=True)
    p.locator('.agent-picker-button').click()
    option(p,'Модель 2').press('Enter')
    field(p).fill('Локальная смена источника')
    attach(p,'file.png','picker')
    field(p).press('Enter')
    expect(field(p)).to_have_value('')
    expect(p.locator('.item-delivery')).to_have_count(1)
    expect(p.locator('.item-delivery')).to_contain_text('Локальная смена источника')
    expect(p.locator('.item-delivery .thumb-img')).to_have_count(1)
    expect(p.locator('.agent-picker-button')).to_contain_text('Модель 2')
    p.close()
    print('Native upload race reproduced. Guarded cancellation, stale source, both ACK orders and demo OK',flush=True)


def tabs(browser,url):
    with browser.new_context(service_workers='block') as ctx:
        def intercept(route):
            if route.request.url.startswith(url) and route.request.method=='GET':
                route.continue_()
            else:
                ERRORS.append(route.request.url)
                route.abort()
        ctx.route('**/*',intercept)
        def open_tab():
            p=ctx.new_page()
            p.on('pageerror',lambda err:ERRORS.append(str(err)))
            p.goto(url+'compare.html')
            p.evaluate("async()=>{await (await import('./replay.mjs')).connect()}")
            return p
        left=open_tab()
        right=open_tab()
        assert left.evaluate("journal.submit('before',1,true)")
        left.close()
        left=open_tab()
        assert left.evaluate('journal.restart()')=='NotSent'
        assert left.evaluate('journal.inspect().then(s=>s.count)')==0
        for p,name in [(left,'A'),(right,'B')]:
            p.evaluate("key=>{window.result=journal.submit(key,1)}",name)
        claimed=[p.evaluate('window.result') for p in [left,right]]
        assert sum(bool(a) for a in claimed)==1,claimed
        old=next(a for a in claimed if a)
        left.close()
        left=open_tab()
        assert left.evaluate('journal.restart()')=='Checking'
        assert right.evaluate("journal.choose('C')")==2
        assert not right.evaluate("journal.submit('C',2)")
        assert right.evaluate("a=>journal.observe(a,'switched')",old)=='AwaitMessage'
        assert not left.evaluate("a=>journal.observe(a,'switched')",old)
        assert left.evaluate('journal.restart()')=='AwaitMessage'
        assert left.evaluate("journal.inspect()")=={'count':1,'revision':2,'source':'C','state':'AwaitMessage'}
        assert not left.evaluate("a=>journal.observe(a,'received')",{**old,'client':'C'})
        assert left.evaluate("a=>journal.observe(a,'received')",old)=='Complete'
        assert right.evaluate("journal.choose('B')")==3
        current=right.evaluate("journal.submit('new-B',3)")
        assert current['source']==old['source'] and current['attempt']!=old['attempt']
        assert not right.evaluate("a=>journal.observe(a,'received')",old)
        assert left.evaluate("journal.inspect()")=={'count':2,'revision':3,'source':'B','state':'Sent'}
        assert left.evaluate("a=>journal.observe(a,'switched')",current)=='AwaitMessage'
        assert right.evaluate("a=>journal.observe(a,'messageDenied')",current)=='SelectedOnly'
    print('One origin, two tabs, persisted reservation, missing ACK and ABA after restart OK',flush=True)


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
                    total=sum(pair(browser,url,w) for w in (1280,1024,390))
                    guard(browser,url)
                    tabs(browser,url)
                    browser.close()
                    assert not ERRORS,ERRORS
                    print('PASS',total,'source comparisons')
            finally:
                server.shutdown()


if __name__=='__main__':
    main()
