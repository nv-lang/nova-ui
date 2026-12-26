"""Exercise the optional local delivery port with a real browser and synthetic data."""
from functools import partial
from pathlib import Path
import tempfile
import threading

from playwright.sync_api import sync_playwright, expect
from export_preview import export_preview
from verify_canopus import AssetServer, Assets, HERE
from verify_composer import attach, field

ERRORS = []


def open_page(context, url):
    p = context.new_page()
    p.set_default_timeout(5500)
    # Loading 160 preview assets also happens on reload and in both tabs.
    # Keep the shorter deadline for the actual delivery and state checks.
    p.set_default_navigation_timeout(30000)
    p.on('pageerror', lambda error: ERRORS.append(str(error)))
    p.goto(url)
    if '/demo/' not in url:
        p.wait_for_function('window.lab?.ready')
    return p


def run(p, query):
    return p.evaluate('async()=>(' + query + ')')


def reload(p):
    p.reload()
    p.wait_for_function('window.lab?.ready')


def files(context, url):
    p = open_page(context, url)
    for kind, reason in [('abort','AbortError'), ('quota','QuotaExceededError'), ('clone','DataCloneError')]:
        run(p, f"lab.fault('{kind}')")
        assert run(p, "lab.caught(()=>lab.box.stage('x',lab.message()))") == reason
        assert run(p, "lab.inspect()") == []
        assert run(p, "lab.calls") == []
    staged = run(p, "lab.box.stage('x',lab.message())")
    assert staged == {'id':'x','state':'Stored','revision':1}
    assert run(p, "lab.box.stage('x',lab.message())") == staged
    for other in ["'NEW'", "'alpha',['one','Two']", "'alpha',['two','one']"]:
        assert run(p, f"lab.caught(()=>lab.box.stage('x',lab.message({other})))") == 'ConstraintError'
    reload(p)
    rows = run(p, 'lab.inspect()')
    assert [file['bytes'] for file in rows[0]['images']] == ['one','two']
    assert rows[0]['text'] == 'alpha'
    run(p, "lab.replies.push({status:'uploaded',n:42},{status:'failed'})")
    paused = run(p, "lab.box.pump('x')")
    assert paused['state'] == 'Paused'
    assert [call['address']['fileId'] for call in run(p,'lab.calls')] == ['p0','p1']
    reload(p)
    assert [file['n'] for file in run(p,'lab.inspect()')[0]['images']] == [42,None]
    assert run(p, "lab.box.pump('x')") == paused
    assert run(p, "lab.box.retry('x',1)") is None
    assert run(p, "lab.calls") == []
    rev = paused['revision']
    retried = run(p, f"Promise.all([lab.box.retry('x',{rev}),lab.box.retry('x',{rev})])")
    assert sum(bool(v) for v in retried) == 1
    run(p, "lab.replies.push({status:'uploaded',n:43},{status:'accepted'})")
    assert run(p, "lab.box.pump('x')")['state'] == 'Accepted'
    assert run(p, "lab.box.pump('x')")['state'] == 'Accepted'
    calls = run(p, "lab.calls")
    assert [c['kind'] for c in calls] == ['upload','send']
    assert calls[0]['address']['fileId'] == 'p1'
    assert calls[1]['images'] == [{'id':'p0','name':'same.png','n':42},{'id':'p1','name':'same.png','n':43}]
    legacy = run(p, "lab.box.missing('old',{text:'legacy',images:[{name:'old.png'}]})")
    assert legacy['state'] == 'Missing'
    assert run(p, "lab.box.pump('old')") == legacy
    assert run(p, "lab.box.retry('old',1)") is None
    assert run(p,'lab.calls.length') == 2
    print('Blob handoff, transaction failures, reload, partial upload, conditional retry and legacy metadata OK')


def uncertain(context, url):
    p = open_page(context, url)
    run(p, "lab.box.stage('a',lab.message('A',[]))")
    run(p, "lab.replies.push('hold')")
    run(p, "lab.start('a')")
    p.wait_for_function("lab.calls.length===1")
    address = run(p, "lab.calls[0].address")
    assert run(p,"lab.calls[0].kind") == 'send'
    reload(p)
    run(p, "lab.replies.push('offline',{status:'accepted',address:{}})")
    for _ in range(2):
        assert run(p,"lab.box.pump('a')")['state']=='Unknown'
    run(p, "lab.replies.push({status:'accepted'})")
    assert run(p,"lab.box.pump('a')")['state']=='Accepted'
    assert all(c['kind']=='check' and c['address']==address for c in run(p,"lab.calls"))
    # The acknowledgement reached the page but was not committed to IndexedDB.
    run(p,"lab.box.stage('b',lab.message('B',[]))")
    run(p,"lab.replies.push({status:'accepted'})")
    run(p,"lab.fault('abort','Accepted')")
    assert run(p,"lab.caught(()=>lab.box.pump('b'))")=='AbortError'
    assert run(p,"lab.inspect()")[1]['state']=='Sending'
    address_b=run(p,"lab.calls.at(-1).address")
    assert address_b['attempt']!=address['attempt']
    reload(p)
    p.evaluate("a=>lab.replies.push({status:'accepted',address:a},{status:'rejected'})",address)
    assert run(p,"lab.box.pump('b')")['state']=='Unknown'
    assert run(p,"lab.box.pump('b')")['state']=='Rejected'
    assert run(p,"lab.box.retry('b',4)") is None
    assert all(c['kind']=='check' and c['address']==address_b for c in run(p,"lab.calls"))
    assert run(p,"lab.calls.length")==2
    print('Reload during send, failed ACK commit, unavailable and foreign receipts, no repeated submit OK')


def receipt_identity(context, url):
    p = open_page(context,url)
    for key in ('a','b'):
        run(p,f"lab.box.stage('{key}',lab.message('same',['{key}']))")
        run(p,"lab.replies.push('offline')")
        assert run(p,f"lab.box.pump('{key}')")['state']=='CheckingFile'
    first, second = run(p,"lab.calls.map(c=>c.address)")
    assert first['fingerprint'] != second['fingerprint']
    for field in ('cardId','attempt','scope','fingerprint','operation','fileId'):
        fake = dict(second)
        fake[field]='foreign'
        p.evaluate("a=>lab.replies.push({status:'uploaded',address:a,n:7})",fake)
        assert run(p,"lab.box.pump('b')")['state']=='CheckingFile'
    run(p,"lab.replies.push({status:'uploaded',n:9},{status:'accepted'})")
    assert run(p,"lab.box.pump('b')")['state']=='Accepted'
    run(p,"lab.replies.push({status:'absent'})")
    paused=run(p,"lab.box.pump('a')")
    assert paused['state']=='Paused'
    assert [c['kind'] for c in run(p,'lab.calls') if c['kind']!='check']==['upload','upload','send']
    assert run(p,"lab.calls.find(c=>c.kind==='send').images[0].n")==9
    print('Per-file identity, exact opening, reconciliation and authoritative negative receipt OK')


def tabs(context, url):
    p = open_page(context,url)
    q = open_page(context,url)
    run(p,"lab.box.stage('m',lab.message('private',[]))")
    run(p,"lab.replies.push('hold')")
    run(p,"lab.start('m')")
    p.wait_for_function("lab.calls.length===1")
    assert run(q,"lab.box.pump('m')") is None
    assert run(q,"lab.calls")==[]
    run(p,"lab.release({status:'accepted'})")
    assert run(p,"lab.pending")['state']=='Accepted'
    assert run(q,"lab.box.pump('m')")['state']=='Accepted'
    assert run(p,"lab.calls.length")==1 and run(q,"lab.calls.length")==0
    for key in ('account','generation','incarnation','trace'):
        assert run(q,"lab.inspect({"+key+":'other'})")==[]
    assert run(q,"lab.box.forget('m')")
    assert run(q,"lab.caught(()=>lab.box.stage('m',lab.message('private',[])))")=='ConstraintError'
    run(p,"lab.box.stage('f',lab.message())")
    run(p,"lab.replies.push('hold')")
    run(p,"lab.start('f')")
    p.wait_for_function("lab.calls.length===2")
    assert run(q,"lab.box.forget('f')")
    run(p,"lab.release({status:'uploaded',n:3})")
    assert run(p,"lab.pending") is None
    assert run(p,"lab.calls.length")==2
    assert run(q,"lab.inspect()")==[]
    tombstones=run(q,"lab.raw()")
    assert len(tombstones)==2
    for tombstone in tombstones:
        assert tombstone['keys']==['forgotten','id','point','revision','scope']
    run(p,"lab.box.stage('r',lab.message())")
    run(p,"lab.replies.push('hold')")
    run(p,"lab.start('r')")
    p.wait_for_function("lab.calls.length===3")
    run(q,"lab.box.revoke()")
    run(p,"lab.release({status:'uploaded',n:4})")
    assert run(p,"lab.caught(()=>lab.pending)") in (None,'NotAllowedError')
    assert run(p,"lab.calls.length")==3
    assert run(p,"lab.raw()")==[]
    reload(p)
    assert run(p,"lab.caught(()=>lab.inspect())")=='NotAllowedError'
    assert run(p,"lab.caught(()=>lab.box.stage('r',lab.message()))")=='NotAllowedError'
    assert run(p,"lab.raw()")==[]
    print('Two tabs, scoped reads, terminal and live deletion, cross-tab revocation and redaction OK')


def permission(context, url):
    p=open_page(context,url)
    run(p,"lab.box.stage('p',lab.message())")
    run(p,"lab.replies.push('hold')")
    run(p,"lab.start('p')")
    p.wait_for_function("lab.calls.length===1")
    run(p,"lab.permit(false)")
    run(p,"lab.release({status:'uploaded',n:3})")
    assert run(p,"lab.pending") is None
    assert run(p,"lab.caught(()=>lab.inspect())")=='NotAllowedError'
    assert run(p,"lab.calls.length")==1
    run(p,"lab.permit(true)")
    assert run(p,"lab.box.pump('p')")['state']=='CheckingFile'
    assert run(p,"lab.calls.map(c=>c.kind)")==['upload','check']
    print('Permission change during upload stops further requests OK')


def editor(context, url):
    p=open_page(context,url+'?editor')
    f=field(p)
    f.fill('protected')
    attach(p,'same.png','picker')
    for i,kind in enumerate(('abort','quota','clone'),1):
        run(p,f"lab.fault('{kind}')")
        f.press('Enter')
        p.wait_for_function(f"lab.reports.length==={i}")
        expect(f).to_have_value('protected')
        expect(p.locator('.attach-img')).to_have_count(1)
        assert run(p,'lab.calls.length')==0 and run(p,'lab.raw()')==[]
        assert run(p,'lab.reports.at(-1).receipt')=='Rejected'
    assert run(p,'lab.errors')==['AbortError','QuotaExceededError','DataCloneError']
    run(p,"lab.replies.push({status:'uploaded',n:5},{status:'failed'})")
    run(p,"lab.pauseHandoff()")
    f.press('Enter')
    f.fill('changed')
    f.fill('protected')
    run(p,"lab.resumeHandoff()")
    p.wait_for_function("lab.rows()[0]?.[0]==='unknown'")
    expect(f).to_have_value('protected')
    assert run(p,'lab.reports.at(-1).action')=='Retain'
    expect(p.locator('.attach-img')).to_have_count(0)
    assert run(p,"lab.calls.map(c=>c.kind)")==['upload','send']
    assert run(p,"lab.rows()")==[['unknown',1,'protected']]
    reload(p)
    p.wait_for_function("lab.calls.length===1")
    assert run(p,"lab.calls[0].kind")=='check'
    assert run(p,"lab.rows()")==[['unknown',1,'protected']]
    thumb=p.locator('.item-delivery .thumb-img')
    expect(thumb).to_have_count(1)
    thumb.evaluate('img=>img.decode()')
    assert thumb.evaluate("img=>img.naturalWidth===1 && img.src.startsWith('blob:')")
    p.evaluate("""() => {
      window.previewURL=document.querySelector('.thumb-img').src
      const revoke=URL.revokeObjectURL.bind(URL)
      window.revoked=[]
      URL.revokeObjectURL=url=>{revoked.push(url);revoke(url)}
    }""")
    assert run(p,"lab.withdraw()")
    assert run(p,"revoked.filter(url=>url===previewURL).length")==1
    expect(thumb).to_have_count(0)
    p.wait_for_function("async()=>!(await lab.raw()).length")
    assert run(p,"lab.rows()")==[]
    assert 'protected' not in p.locator('body').inner_text()
    print('Native editor handoff on abort/quota/clone, ABA, reload and live access removal OK')


def native_retry(context, url):
    p=open_page(context,url+'?editor')
    f=field(p)
    f.fill('retry this')
    attach(p,'photo.png','picker')
    run(p,"lab.replies.push({status:'failed'})")
    f.press('Enter')
    retry=p.locator('.item-delivery .msg-now')
    expect(retry).to_be_enabled()
    reload(p)
    expect(retry).to_be_enabled()
    run(p,"lab.replies.push({status:'uploaded',n:12},{status:'accepted'})")
    retry.press('Enter')
    p.wait_for_function("lab.rows()[0]?.[0]==='accepted'")
    assert run(p,"lab.calls.map(c=>c.kind)")==['upload','send']
    run(p,"lab.box.missing('legacy',{text:'legacy',images:[{name:'old.png'}]})")
    card=p.locator('.item-delivery').filter(has_text='legacy')
    expect(card.locator('.msg-now')).to_be_disabled()
    expect(card.locator('.msg-delivery-reason')).to_contain_text('Прикрепите')
    card.locator('.failure-more > summary').click()
    card.locator('.delivery-actions button').first.click()
    expect(f).to_have_value('legacy')
    card.locator('.failure-more > summary').click()
    card.locator('.delivery-actions button').last.click()
    expect(card).to_have_count(0)
    assert run(p,'lab.calls.length')==2
    print('Native keyboard retry, request to reattach, restore text and forget through the card OK')


def demo(context, url):
    p=open_page(context,url.replace('/preview/novaui/','/demo/'))
    f=field(p)
    f.fill('demo receipt')
    attach(p,'small.png','picker')
    f.press('Enter')
    expect(f).to_have_value('')
    expect(p.get_by_text('demo receipt',exact=True)).to_have_count(1)
    p.reload()
    expect(p.get_by_text('demo receipt',exact=True)).to_have_count(1)
    print('Optional standalone delivery bootstrap renders one local message across reload OK')


def test(browser,url):
    for case in (files, uncertain, receipt_identity, tabs, permission, editor, native_retry, demo):
        with browser.new_context(service_workers='block') as context:
            def local(route):
                req=route.request
                if req.method!='GET' or not req.url.startswith((url,url.replace('/preview/novaui/','/demo/'),'blob:')):
                    ERRORS.append(req.method+' '+req.url)
                    route.abort()
                else:
                    route.continue_()
            context.route('**/*',local)
            context.on('response',lambda r: ERRORS.append(f'{r.status} {r.url}') if r.status>=400 else None)
            case(context,url)
            assert not ERRORS, ERRORS


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        root=Path(temp)
        export_preview(root/'preview/novaui',HERE/'composer/outbox-fixture.mjs')
        export_preview(root/'demo',HERE/'composer/demo-bootstrap.mjs')
        with AssetServer(('127.0.0.1',0),partial(Assets,directory=root)) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch()
                    test(browser, f'http://127.0.0.1:{server.server_port}/preview/novaui/')
                    browser.close()
            finally:
                server.shutdown()
