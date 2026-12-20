"""Compare native transfer commands separately from simulated interruptions."""
import tempfile
import threading
from functools import partial
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from verify_canopus import AssetServer, Assets, HERE
from verify_actions import FIXTURE, HANDLERS, ERRORS, ROW, mount, menu
from action_preview import instrument

CODE = (HERE/'transfer-fixture.js').read_text('utf-8')
assert FIXTURE.count('const view=createView') == FIXTURE.count(HANDLERS) == 1
SCENE = FIXTURE.replace('const view=createView', CODE+'\nconst view=createView').replace(
    HANDLERS, HANDLERS+',...transfers')
PINNED = SCENE.replace('pins:{}', "pins:{s0:true}")
PLACED = PINNED.replace('const view=createView',
    """localStorage.setItem('canopus.sidebar-layout',JSON.stringify({sessions:[['s0','recent']]}))
       const view=createView""")
CANDIDATE = './candidate.js'


def options(p, key, sub, mouse=False):
    menu(p,key,mouse)
    button=p.locator(f'.session-menu [data-submenu="{sub}"]')
    if mouse:
        button.click()
    else:
        button.press('ArrowRight')
    group=p.locator('.thread-project-submenu')
    expect(group).to_be_visible()
    return group


def entry(p, text):
    return p.locator('.thread-project-submenu button').filter(has=p.get_by_text(text,exact=True))


def parity(browser, url, width):
    pages=[mount(browser,url,width,file,PINNED) for file in ('./view.js',CANDIDATE)]
    def same(label):
        items=[]
        for p in pages:
            p.bring_to_front()
            p.mouse.move(700,450)
            state=p.evaluate("""()=>[calls,document.querySelector('.groups').scrollTop,
              document.activeElement.className,[...document.querySelectorAll('.session-menu button')].map(el=>
                [el.textContent,el.getAttribute('aria-checked'),el.getAttribute('aria-disabled'),el.disabled])]""")
            items.append((state,p.locator('#side').screenshot(animations='disabled',caret='hide')))
        assert items[0][0]==items[1][0],(label,items[0][0],items[1][0])
        assert items[0][1]==items[1][1],(label,width,'different pixels')
        print(width,label,'identical')

    for key,sub,label,expected,mouse in [
        ('child','parent','root',[],False),
        ('child','parent','На верхний уровень',[['parent','child','']],True),
        ('child','parent','branch',[['parent','child','branch']],False),
        ('s0','move','Второй',[],True),
        ('s0','move','Без проекта',[['project','s0','']],False),
        ('s0','move','Первый',[['project','s0','p']],True),
    ]:
        for p in pages:
            p.evaluate('calls.length=0')
            options(p,key,sub,mouse)
        same('menu '+label)
        for p in pages:
            item=entry(p,label)
            if mouse:
                item.click()
            else:
                item.press('Enter')
            assert p.evaluate('calls')==expected,(label,p.evaluate('calls'))
            expect(p.locator('.session-menu')).to_have_count(0)
            # No server reply yet. Keep the baseline snapshot for the next opening.
        same('pick '+label)
    for source,target,area in [('child','branch','into'),('child','leaf','after'),('s0','Первый','project')]:
        for p in pages:
            p.evaluate('([id,t,a])=>{calls.length=0;drag(id,t,a);drop()}',[source,target,area])
            calls=p.evaluate('calls')
            if area=='into':
                assert calls==[['parent','child','branch']],calls
            elif area=='after':
                assert len(calls)==2 and calls[0]==['parent','child','branch'] and calls[1][0]=='order',calls
                ids=calls[1][1]
                assert ids.index('child')==ids.index('leaf')+1 and len(ids)==len(set(ids)),ids
            else:
                assert calls==[['pin','s0',False],['project','s0','p']],calls
        same('native drop '+area)
    for p in pages:
        p.close()


def stale(browser,url):
    for sub,label,change in [
        ('parent','branch',"remove('branch')"),
        ('parent','branch',"revoke('Move','branch')"),
        ('parent','branch',"revoke('Move','child')"),
        ('parent','branch',"setArchived('child',true)"),
        ('parent','branch','replaceGeneration()'),
        ('move','Второй',"unregister('q')"),
        ('move','Второй',"revoke('project','q')"),
        ('move','Второй','bump()'),
        ('move','Второй',"remove('child')"),
    ]:
        p=mount(browser,url,1280,CANDIDATE,SCENE)
        options(p,'child',sub)
        old=entry(p,label).element_handle()
        p.evaluate(change)
        if change.startswith('setArchived'):
            expect(p.locator('.thread-project-submenu')).to_have_count(0)
            p.evaluate("setArchived('child',false)")
            expect(p.locator('.thread-project-submenu')).to_have_count(0)
        old.evaluate('button=>button.click()')
        assert p.evaluate('calls')==[],change
        assert p.evaluate('rejects')==['child'],change
        if change=="remove('child')":
            expect(p.locator('.search input')).to_be_focused()
        else:
            expect(p.locator(ROW.format('child'))).to_be_focused()
        p.close()

    p=mount(browser,url,1280,CANDIDATE,SCENE)
    menu(p,'child')
    p.evaluate('bump()')
    p.locator('.session-menu [data-submenu="move"]').press('ArrowRight')
    entry(p,'Второй').press('Enter')
    assert p.evaluate('[calls,rejects]')==[[],['child']]
    p.evaluate("revoke('Move','child')")
    menu(p,'child')
    button=p.locator('.session-menu [data-submenu="move"]')
    expect(button).to_have_attribute('aria-disabled','true')
    button.press('ArrowRight')
    expect(p.locator('.thread-project-submenu')).to_have_count(0)
    p.close()
    print('Stale parent/project menu, changed generation, disabled keyboard path passed')


def faults(browser,url):
    # These scenarios intentionally differ from the unguarded native callbacks.
    # Each case gets independent storage. A lookup must never repeat a command.
    for kind,setup,commands,verdict in [
        ('branch',"fault('parent')", ['parent'],'AtStart'),
        ('branch',"fault('order')", ['parent','order'],'Partial'),
        ('branch',"fault('',()=>revoke('Move','leaf'))", ['parent'],'Partial'),
        ('branch',"fault('remote')", ['parent','order'],'AtStart'),
        ('branch',"revoke('Move','branch')", [],'AtStart'),
        ('branch',"revoke('Move','sub3')", [],'AtStart'),
        ('branch',"markUnread('root')", ['parent','order'],'AtGoal'),
        ('project',"fault('pin')", ['pin'],'AtStart'),
        ('project',"fault('project')", ['pin','project'],'Partial'),
        ('project',"fault('',()=>revoke('Move','s0'))", ['pin'],'Partial'),
        ('project',"fault('',()=>unregister('p'))", ['pin'],'Partial'),
        ('project',"revoke('Pin','s0')", [],'AtStart'),
        ('project',"revoke('project','p')", [],'AtStart'),
        ('project',"replaceGeneration()", [],'Obsolete'),
        ('project',"markUnread('root')", ['pin','project'],'AtGoal'),
    ]:
        branch=kind=='branch'
        p=mount(browser,url,1280,CANDIDATE,SCENE if branch else PLACED)
        if branch:
            p.evaluate("""()=>{
              begin('child',{parentId:'branch',beforeId:'sub0'})
              drag('child','leaf','after')
            }""")
        else:
            p.evaluate("""()=>{
              begin('s0',{projectId:'p',beforeId:'',pinned:false,sectionId:''})
              drag('s0','Первый','project')
            }""")
        p.evaluate(setup)
        p.evaluate("()=>{drop();publish()}")
        calls=p.evaluate('calls')
        assert [c[0] for c in calls]==commands,(kind,setup,calls)
        observed=p.evaluate('inspect()')
        assert observed['result']=={'$variant':'PlacementResult','name':verdict},(kind,setup,observed)
        assert observed['fork']=='Assess' and observed['end']=='End'+verdict
        assert observed['row']==['Obsolete','Unverified','Diverged','AtGoal','AtStart','Partial'].index(verdict)+1
        assert p.evaluate('inspect()')==observed and p.evaluate('calls')==calls
        assert p.evaluate("!document.querySelector('.is-dragging,.drop-into,.drop-before,.drop-after')")
        if verdict=='AtGoal':
            p.evaluate("swap()" if branch else "remotePin('s0',true)")
            changed=p.evaluate('inspect()')
            assert changed['result']['name']==('Diverged' if branch else 'Partial'),changed
            assert p.evaluate('calls')==calls
            # Reload the witness, not the mutation. Even an exact match cannot clear it.
            p.reload()
            result=p.evaluate("""async actual=>{
              const {placementCheck}=await import('./novaui/placement-check.mjs')
              const track=placementCheck(sessionStorage,'preview:user:operation')
              const {requestId,before}=track.pending()
              const reply={requestId,generation:before.generation,threadId:before.threadId,status:'applied'}
              const first=track.inspect(actual).result.name
              const wrong=track.settle({...reply,generation:'other'})
              const unknown=track.inspect(null).result.name
              const stale=track.inspect({...actual,revision:0}).result.name
              let blocked=false
              try { track.begin('different',before,before) } catch { blocked=true }
              return [first,wrong,unknown,stale,blocked,track.settle(reply),track.pending()]
            }""",observed['actual'])
            assert result==['AtGoal',False,'Unverified','Unverified',True,True,None],result
        p.close()
    print('15 separate transfer interruption and reconciliation cases passed')


def verify(browser,url):
    stale(browser,url)
    faults(browser,url)
    for width in (1280,1024):
        parity(browser,url,width)


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        web=instrument(Path(temp),'build-transfer.mjs')
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=web)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(args=['--disable-gpu','--disable-threaded-scrolling','--disable-partial-raster'])
                    verify(browser,f'http://127.0.0.1:{server.server_port}/')
                    browser.close()
                    assert not ERRORS,ERRORS
            finally:
                server.shutdown()
