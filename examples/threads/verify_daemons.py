"""Verify the pinned dialog and the two NovaUI modes, without a hub or a daemon."""
from functools import partial
from pathlib import Path
import os
import subprocess
import tempfile
import threading

from playwright.sync_api import sync_playwright, expect
from export_preview import export_preview
from verify_canopus import AssetServer, Assets, HERE
from native_preview import BASE

FIXTURE=HERE.parent/'daemons'/'native'/'fixture.mjs'
DIALOG='.daemon-settings'
ROWS='.daemon-entry'
POLICY='.daemon-policy'
CREDENTIAL='.daemon-credential'
ERRORS=[]
STATES=['online','offline','checking','pending','expired','refused','revoked']


def begin(browser, url, mode, width=1280, preset='normal'):
    p=browser.new_page(viewport={'width':width,'height':820},device_scale_factor=1,
                       locale='ru-RU',timezone_id='UTC',reduced_motion='reduce',service_workers='block')
    p.set_default_timeout(4800)
    def local(route):
        request=route.request
        if request.method=='GET' and request.url.startswith(url):
            route.continue_()
        else:
            ERRORS.append(request.method+' '+request.url)
            route.abort()
    p.route('**/*',local)
    p.on('pageerror',lambda error: ERRORS.append(str(error)))
    p.on('response',lambda r: ERRORS.append(f'{r.status} {r.url}') if r.status>=400 else None)
    p.add_init_script('Date.now=()=>1788854400000')
    p.goto(url+('?'+mode if mode else ''))
    p.add_style_tag(content='*,*::before,*::after{animation:none!important;transition:none!important}')
    p.evaluate("document.fonts.ready.then(()=>true)")
    if mode:
        p.wait_for_function('window.lab?.ready')
        p.evaluate('name=>{lab.set(name);lab.open()}',preset)
        p.wait_for_function("lab.count()===1 && document.querySelector('.daemon-list').children.length>0")
    return p


def run(p, code):
    return p.evaluate('async()=>{'+code+'}')


def click(p, label):
    p.get_by_role('button',name=label,exact=True).first.click()


def state(p):
    p.mouse.move(0,0)
    p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    dialog=p.locator(DIALOG)
    dom=dialog.evaluate("""d=>{
      const active=document.activeElement
      const nodes=[d,...d.querySelectorAll('*')]
      return [d.outerHTML,d.scrollTop,d.scrollHeight,nodes.indexOf(active),
        nodes.map(n=>[n.value,n.checked,n.disabled,...['x','y','width','height'].map(k=>n.getBoundingClientRect()[k])]),
        lab.calls,lab.confirmations]
    }""")
    shot=p.screenshot(animations='disabled',caret='hide')
    return dom,shot


def compare(browser, url, width):
    pages=[begin(browser,url,mode,width,'none') for mode in ('original','candidate')]
    count=0
    def same(label,action=None):
        nonlocal count
        if action:
            for p in pages:
                action(p)
        a,b=map(state,pages)
        if a[0]!=b[0]:
            for index,(left,right) in enumerate(zip(a[0],b[0])):
                if left!=right:
                    la,lb=str(left),str(right)
                    at=next((i for i,(x,y) in enumerate(zip(la,lb)) if x!=y),min(len(la),len(lb)))
                    raise AssertionError((width,label,index,at,la[max(0,at-55):at+90],lb[max(0,at-55):at+90]))
        assert a[1]==b[1],(width,label,'pixels')
        count+=1

    def select(name):
        same(name,lambda p:run(p,f"lab.set('{name}');lab.publish()"))
    try:
        same('empty')
        for key in ('local','catalog','long','lost','progress','normal'):
            select(key)
            for p in pages:
                if key=='catalog':
                    assert p.locator(ROWS+' .daemon-status').evaluate_all('nodes=>nodes.map(n=>n.dataset.status)')==STATES
                if key=='long':
                    assert p.locator(DIALOG).evaluate("d=>d.scrollWidth<=d.clientWidth+1"),width
        same('policy',lambda p:click(p,'Допуск возможностей'))
        selector=POLICY+' [name=approved-workspace]'
        same('choice',lambda p:p.locator(selector).check())
        same('contact while editing',lambda p:run(p,"lab.change({last_contact:1730000000000});await lab.tick()"))
        for p in pages:
            expect(p.locator(selector)).to_be_checked()
        same('apply',lambda p:click(p,'Сохранить допуск'))
        same('update',lambda p:click(p,'Обновить'))
        same('revoke',lambda p:click(p,'Отозвать'))
        for key in ('hub','direct'):
            select(key)
            same(key+' reissue',lambda p:click(p,'Перевыпустить ключ'))
            for p in pages:
                expect(p.locator(CREDENTIAL+' textarea')).to_have_value('TEST-ONLY')
        for p in pages:
            calls=p.evaluate('lab.calls')
            assert [c[0] for c in calls]==['capabilities','update','revoke','issue','issue'],calls
            assert calls[0][1]['approved_capabilities']==['workspace','remote_turn']
            assert calls[1][1]=={'id':'one','version':'1.2.4'}
            assert calls[3][1]=={'id':'one','hub':'https://hub.example','platform':'linux','cwd':'/work'}
            assert calls[4][1]=={'id':'one','host':'linux.example','port':9050,'cwd':'/work'}
            p.keyboard.press('Escape')
            expect(p.locator(DIALOG)).not_to_be_visible()
            p.wait_for_function('!lab.running()')
            run(p,'lab.open({add:true})')
        same('add by keyboard',lambda p:p.keyboard.press('Tab'))
        assert not ERRORS,ERRORS
        print(width,count,'native comparisons of daemon DOM, controls, focus, bounds, scroll, calls and pixels')
    finally:
        for p in pages:
            p.close()


def guarded(browser, url):
    p=begin(browser,url,'guarded')
    buttons=p.locator(ROWS+' > button')
    assert buttons.all_text_contents()==['Обновить','Допуск возможностей','Отозвать']
    assert buttons.evaluate_all('nodes=>nodes.every(n=>!n.disabled)')
    run(p,"window.row=document.querySelector('.daemon-entry');lab.stale()")
    buttons.nth(1).focus()
    run(p,"lab.change({last_contact:1});await lab.tick()")
    assert run(p,"return row===document.querySelector('.daemon-entry')")
    expect(buttons.nth(1)).to_be_focused()
    p.keyboard.press('Enter')
    sel=p.locator(POLICY+' [name=approved-workspace]')
    sel.check()
    run(p,"lab.change({last_contact:2});await lab.tick()")
    expect(sel).to_be_focused()
    expect(sel).to_be_checked()
    run(p,"lab.offline=true;await lab.tick()")
    expect(sel).to_be_checked()
    expect(p.locator(POLICY+' button[type=submit]')).to_be_disabled()
    assert buttons.evaluate_all('nodes=>nodes.every(n=>n.disabled)')
    run(p,"lab.offline=false;await lab.tick()")
    expect(sel).to_be_checked()
    expect(p.locator(POLICY+' button[type=submit]')).to_be_enabled()
    run(p,"lab.rights('Policy',false);await lab.tick()")
    expect(sel).to_have_count(0)
    expect(buttons.nth(1)).to_be_disabled()
    expect(p.get_by_role('button',name='Закрыть',exact=True)).to_be_focused()
    # A disabled native button, a synthetic stale click and Tab cannot reach the editor.
    buttons.nth(1).dispatch_event('click')
    buttons.nth(0).focus()
    p.keyboard.press('Tab')
    expect(buttons.nth(2)).to_be_focused()
    expect(sel).to_have_count(0)
    for change in ["lab.change({target_build:'1.3'})", "lab.rights('Update',false)",
                   "lab.change({registration:'r2'})","lab.set('none')",
                   "lab.change({status:'offline'})","lab.generation('g2')"]:
        run(p, "lab.set('normal');lab.publish();lab.before(()=>{"+change+"})")
        buttons.first.press('Enter')
        assert run(p,"return lab.calls.length===0 && lab.events.length===0")
    # A stale button from g1 must not touch the same ID in g2.
    run(p,"lab.fireStale()")
    assert run(p,"return lab.events.length")==0
    p.keyboard.press('Escape')
    p.wait_for_function('!lab.running()')
    run(p,"lab.set('normal');lab.open()")
    expect(buttons).to_have_count(3)
    run(p,"lab.before(()=>lab.change({last_contact:123}))")
    p.get_by_role('button',name='Обновить').press('Enter')
    assert run(p,"return lab.calls")==[['update',{'id':'one','version':'1.2.4'}]]
    run(p,"lab.set('normal');lab.change({status:'revoked'});lab.publish()")
    expect(buttons).to_have_count(1)
    expect(buttons).to_have_text('Допуск возможностей')
    expect(buttons).to_be_disabled()
    run(p,"lab.change({status:'new-status'});lab.publish()")
    expect(buttons).to_have_count(0)
    run(p,"lab.set('normal');lab.change({actionRevision:undefined});lab.publish()")
    assert buttons.evaluate_all('nodes=>nodes.length===3 && nodes.every(n=>n.disabled)')
    run(p,"lab.set('normal');lab.rights('Update',undefined);lab.publish()")
    expect(buttons.first).to_be_disabled()
    assert not ERRORS,ERRORS
    p.close()
    print('Guarded policy draft, refresh failure, stale dialog controls and confirmation changes OK')


def agents(browser, url):
    p=begin(browser,url,'guarded')
    for change in ["[{id:'new',label:'Пример',available:true},list[1]]","list.slice(1)",
                   "[{...list[0],available:false},list[1]]"]:
        run(p,"lab.set('normal');lab.publish()")
        click(p,'Допуск возможностей')
        run(p,"const list=lab.snapshot().daemon_details[0].agents;lab.change({agents:"+change+"})")
        click(p,'Сохранить допуск')
        expect(p.locator(POLICY)).to_be_hidden()
        assert run(p,"return lab.calls.length+lab.events.length")==0
    run(p,"lab.set('normal');lab.publish()")
    click(p,'Допуск возможностей')
    run(p,"lab.change({agents:lab.snapshot().daemon_details[0].agents.reverse()});lab.publish()")
    expect(p.locator(ROWS+' li').first).to_contain_text('недоступен службе')
    expect(p.locator(POLICY)).to_be_visible()
    click(p,'Сохранить допуск')
    assert run(p,"return lab.calls.length")==1
    run(p,"lab.set('set');lab.publish();window.old=document.querySelector('.daemon-entry')")
    p.locator(ROWS+' > button').first.focus()
    run(p,"lab.set('set',{daemon_details:lab.snapshot().daemon_details.reverse()});lab.publish()")
    assert run(p,"return document.querySelectorAll('.daemon-entry')[1]===old && old.contains(document.activeElement)")
    run(p,"lab.set('none');lab.publish()")
    expect(p.get_by_role('button',name='Закрыть',exact=True)).to_be_focused()
    p.close()
    print('Same label with new agent ID, unavailable and missing agents, harmless reorder and focus OK')


def ordering(browser,url):
    p=begin(browser,url,'guarded')
    run(p,"lab.delay=true;lab.set('lost');lab.tick()")
    p.wait_for_function("lab.refreshes.length===1")
    run(p,"lab.set('local');lab.tick()")
    p.wait_for_function("lab.refreshes.length===2")
    run(p,"lab.refreshes[1]()")
    expect(p.locator(ROWS+' strong')).to_have_text('Демон хаба')
    run(p,"lab.refreshes[0]()")
    expect(p.locator(ROWS+' strong')).to_have_text('Демон хаба')
    run(p,"lab.delay=false;lab.set('normal');await lab.tick();lab.pause='before';lab.reenter=true")
    click(p,'Обновить')
    p.wait_for_function('lab.deferred.length===1')
    run(p,"lab.rights('Update',false);lab.deferred.shift()()")
    p.wait_for_function("lab.log.length===1")
    assert p.evaluate('lab.calls')==[]
    run(p,"lab.set('normal');await lab.tick();lab.outcome='throw';lab.pause='after'")
    click(p,'Обновить')
    p.wait_for_function("lab.deferred.length===1")
    run(p,"lab.close()")
    p.wait_for_function('!lab.running()')
    run(p,"lab.set('normal');lab.change({registration:'new'});lab.open()")
    expect(p.locator(ROWS)).to_have_count(1)
    run(p,"lab.deferred.shift()()")
    expect(p.locator(DIALOG+' > p[role=status]')).to_have_text('')
    assert len(p.evaluate('lab.calls'))==1
    assert p.evaluate('lab.log')==['rejected','rejected']
    run(p,"lab.destroy()")
    expect(p.locator(DIALOG)).to_have_count(0)
    assert not p.evaluate("lab.running()")
    run(p,"lab.pause=null;lab.outcome=null;lab.bind();lab.open()")
    expect(p.locator(DIALOG)).to_have_count(1)
    click(p,'Обновить')
    assert len(p.evaluate('lab.calls'))==2
    assert not ERRORS,ERRORS
    p.close()
    print('Reversed replies, host recheck before effect, duplicate commit and close/reopen/dispose OK')

def matrix(browser,url):
    p=begin(browser,url,'candidate')
    outcome=run(p,"""
      const reference=await import('./native/reference.js')
      const make=reference.createDaemonSettings(document,{refresh:async()=>({daemon_details:[]})})
      const rows=[]
      for (const status of ['online','pending','expired','refused','revoked','offline'])
      for (const phase of ['pending','active','revoked'])
      for (const update_mode of ['hub-binary','hub','manual'])
      for (const target_build of ['v2','v1'])
      for (const progress of ['queued','failed'])
      for (const transport of ['direct','local']) {
        rows.push({...lab.presets.normal[0],id:'d'+rows.length,status,phase,update_mode,build:'v1',
          target_build,update:{phase:progress},transport})
      }
      const packet=lab.snapshot()
      packet.daemon_details=rows
      lab.publish(packet)
      make.render(rows,packet.relay)
      const [a,b]=document.querySelectorAll('.daemon-list')
      const groups=new Set([...a.children].map(row=>[...row.querySelectorAll('button')].map(el=>el.innerText).join()))
      return [a.children.length,a.innerHTML===b.innerHTML,groups.size,lab.calls.length]
    """)
    assert outcome==[432,True,9,0],outcome
    p.close()
    print('Native 432-row DOM matrix matches 1728 visibility answers with nine button sets')


def reissue(browser,url):
    p=begin(browser,url,'guarded',preset='direct')
    button=p.get_by_role('button',name='Перевыпустить ключ')
    run(p,"lab.pause='after';lab.outcome='lost';lab.reenter=true")
    button.focus()
    p.keyboard.press('Enter')
    p.keyboard.press('Enter')
    run(p,"document.querySelector('.daemon-entry button').click()")
    p.wait_for_function("lab.deferred.length===1")
    assert len(p.evaluate('lab.calls'))==1
    assert p.evaluate('lab.log')==['rejected']
    run(p,"lab.deferred.shift()()")
    expect(button).to_be_disabled()
    expect(button).to_have_attribute('title','Исход предыдущей операции уточняется')
    expect(p.locator(CREDENTIAL)).to_be_hidden()
    original=p.evaluate('lab.events[0][1]')
    for faulty in (None,{'status':'accepted','address':{**original,'requestId':'foreign'}},
                   {'status':'accepted','address':{**original,'fingerprint':'foreign'}}):
        p.evaluate("async answer=>{lab.evidence=answer;await lab.tick()}",faulty)
        expect(button).to_be_disabled()
        assert p.evaluate('lab.lookups.at(-1)')==original
        assert len(p.evaluate('lab.calls'))==1
    run(p,"lab.rights('Reissue',false);await lab.tick()")
    expect(button).to_have_attribute('title','Действие недоступно')
    assert len(p.evaluate('lab.lookups'))==3
    run(p,"lab.rights('Reissue',true);lab.evidence='hold';lab.tick()")
    p.wait_for_function('lab.lookups.length===4')
    run(p,"lab.change({registration:'replacement'});lab.publish()")
    expect(button).to_be_enabled()
    run(p,"lab.evidenceReady({status:'accepted',result:{enroll_key:'OLD'}})")
    expect(p.locator(CREDENTIAL)).to_be_hidden()
    assert p.locator(CREDENTIAL+' textarea').input_value()==''
    assert len(p.evaluate('lab.calls'))==1
    run(p,"lab.outcome=null")
    button.click()
    p.wait_for_function("lab.deferred.length===1")
    run(p,"lab.change({registration:'replacement2'});lab.publish();lab.deferred.shift()()")
    expect(p.locator(CREDENTIAL)).to_be_hidden()
    assert p.locator(CREDENTIAL+' textarea').input_value()==''
    assert p.evaluate("lab.events[1][1].requestId!==lab.events[0][1].requestId")
    run(p,"lab.pause=null;lab.set('hub');lab.change({registration:'hub'});lab.publish()")
    button.click()
    expect(p.locator(CREDENTIAL)).to_be_visible()
    expect(p.locator(CREDENTIAL+' textarea')).to_have_value('TEST-ONLY')
    run(p,"lab.rights('Reissue',false);lab.publish()")
    expect(p.locator(CREDENTIAL)).to_be_hidden()
    expect(p.locator(CREDENTIAL+' textarea')).to_have_value('')
    expect(p.locator(CREDENTIAL+' label span')).to_have_text('')
    expect(p.locator(CREDENTIAL+' p')).to_have_text('')
    assert len(p.evaluate('lab.calls'))==3
    p.close()
    print('Reissue has one effect, a lost result requires the same request and body, no foreign credentials OK')


def sample(browser,url):
    p=begin(browser,url,'')
    opener=p.get_by_role('button',name='Демоны',exact=True)
    opener.focus()
    p.keyboard.press('Enter')
    expect(p.locator(ROWS)).to_have_count(3)
    p.on('dialog',lambda dlg:dlg.accept())
    click(p,'Допуск возможностей')
    expect(p.locator(POLICY)).to_be_visible()
    click(p,'Отмена')
    click(p,'Обновить')
    expect(p.get_by_role('button',name='Обновить',exact=True)).to_have_count(0)
    expect(p.locator(DIALOG+' > p[role=status]')).to_have_text('')
    p.keyboard.press('Escape')
    expect(p.locator(DIALOG)).to_be_hidden()
    expect(opener).to_be_focused()
    opener.click()
    expect(p.locator(DIALOG)).to_have_count(1)
    expect(p.locator(ROWS)).to_have_count(3)
    click(p,'Перевыпустить ключ')
    expect(p.locator(CREDENTIAL+' textarea')).to_have_value('Демонстрация. Подключение отключено.')
    assert not ERRORS,ERRORS
    p.close()
    print('Default createView opens the isolated dialog, focus returns and reopening does not duplicate it')



if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        dest=root/'preview'/'novaui'
        export_preview(dest,FIXTURE)
        reference=subprocess.check_output(['git','-C',os.environ['CANOPUS'],'show',
                                           BASE+':src/web/daemon-settings.js'])
        (dest/'native'/'reference.js').write_bytes(reference)
        export_preview(root/'demo')
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=root)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
                    origin=f'http://127.0.0.1:{server.server_port}/'
                    url=origin+'preview/novaui/'
                    for w in (1280,1024,390):
                        compare(browser,url,w)
                    matrix(browser,url)
                    guarded(browser,url)
                    agents(browser,url)
                    ordering(browser,url)
                    reissue(browser,url)
                    sample(browser,origin+'demo/')
                    assert not ERRORS, ERRORS
                    browser.close()
            finally:
                server.shutdown()
