"""Exercise optional queue-to-card transactions in a real IndexedDB origin."""
import shutil
from compare_preview import run_browser
from native_preview import HERE
from verify_create import ERRORS


def build(root):
    shutil.copyfile(HERE/'queue/journal-fixture.mjs',root/'journal-fixture.mjs')


def open_tab(context,url,legacy=False):
    p=context.new_page()
    p.set_default_timeout(4500)
    p.on('pageerror',lambda e:ERRORS.append(str(e)))
    def route(request):
        req=request.request
        if req.url.startswith(url) and req.method=='GET':
            request.continue_()
        else:
            ERRORS.append(req.url)
            request.abort()
    p.route('**/*',route)
    p.goto(url+'compare.html')
    if legacy:
        p.evaluate("""()=>new Promise((resolve,reject)=>{
          const scope=JSON.stringify(['demo','g','a','old'])
          const db=indexedDB.open('novaui.preview.outbox.v1',1)
          db.onupgradeneeded=()=>{
            const cards=db.result.createObjectStore('cards',{keyPath:['scope','id']})
            cards.createIndex('scope','scope')
            cards.add({scope,id:'old',forgotten:true})
            db.result.createObjectStore('revoked').put(true,JSON.stringify(['removed','g','a','old']))
          }
          db.onsuccess=()=>{db.result.close();resolve()}
          db.onerror=()=>reject(db.error)
        })""")
    attach(p)
    return p


def attach(p):
    p.evaluate("async()=>{await import('./journal-fixture.mjs')}")
    p.wait_for_function('lab.ready')


def reload(p):
    p.reload()
    attach(p)


def run(p,code):
    return p.evaluate("async()=>("+code+")")


def race(a,b,left,right):
    for p,operation in ((a,left),(b,right)):
        p.evaluate("lab.result=null;lab.race=async()=>("+operation+");true")
    a.evaluate("lab.start()")
    b.wait_for_function('lab.result!==null')
    return [run(p,'lab.result') for p in (a,b)]


def blank(browser,url):
    context=browser.new_context(service_workers='block')
    return context,open_tab(context,url),open_tab(context,url)


def boundary(browser,url):
    context,a,b=blank(browser,url)
    r=lambda code:run(a,code)
    for kind,name in [('abort','AbortError'),('quota','QuotaExceededError'),('clone','DataCloneError')]:
        r("lab.fail('"+kind+"','queues','put')")
        assert r("lab.error(()=>lab.q.append('A',lab.message()))")==name
        assert not r('(await lab.snapshot()).items.length')
    r("lab.q.append('A',lab.message())")
    r("lab.q.append('B',lab.message())")
    assert r("lab.error(()=>lab.q.append('A',lab.message()))")=='TypeError'
    assert r('lab.other("second")')==[0,0]
    head,tail=r('(await lab.snapshot()).items')
    assert head['id']=='A' and tail['id']=='B' and head['text']==tail['text']
    assert not r("lab.q.reserve((await lab.snapshot()).items[1])")
    r("lab.record=await lab.q.reserve((await lab.snapshot()).items[0])")
    old=r('lab.record')
    assert old['turn']=='one'
    assert not run(b,"lab.q.reserve((await lab.snapshot()).items[0])")
    reload(a)
    ticket=r("lab.ticket=(await lab.snapshot()).pending[0]")
    assert ticket==old
    assert not r("lab.q.receipt(lab.ticket)")
    assert r("lab.q.cancel(lab.ticket)") and not r("lab.q.transfer(lab.ticket)")
    assert not a.evaluate("old=>lab.q.reserve(old)",head)
    r("lab.ticket=await lab.q.reserve((await lab.snapshot()).items[0])")
    assert not a.evaluate("old=>lab.q.cancel(old)",old)
    for kind,store,operation,name in [
        ('quota','cards','add','QuotaExceededError'),('clone','cards','add','DataCloneError'),
        ('abort','cards','add','AbortError'),('abort','queues','put','AbortError'),
        ('quota','queues','put','QuotaExceededError')]:
        r(f"lab.fail('{kind}','{store}','{operation}')")
        assert r('lab.error(()=>lab.q.transfer(lab.ticket))')==name
        view=run(b,'lab.snapshot()')
        assert not view['cards'] and not view['receipts'] and len(view['pending'])==1
        assert not r('lab.calls')
    r("lab.q.writeDraft(0,lab.message('новый текст',false))")
    ticket=r('lab.ticket')
    # Lose the response from a committed transfer. The second tab and a
    # reloaded first tab must agree on both sides of the same transaction.
    a.evaluate("()=>{lab.inflight=lab.q.transfer(lab.ticket)}")
    b.wait_for_function("async()=>(await lab.snapshot()).cards.length===1")
    reload(a)
    result=a.evaluate("ticket=>lab.q.receipt(ticket)",ticket)
    for p in (a,b):
        view=run(p,'lab.snapshot()')
        assert len(view['cards'])==1 and view['receipts']==[result] and not view['pending']
        assert [x['id'] for x in view['items']]==['B']
        card=view['cards'][0]
        assert card['id']==result['cardId'] and card['clientTurn']==result['clientTurn']!=card['id']
        assert card['origin']=='A' and card['asText'] and card['images']==head['images']
        assert card['text']=='  /help  ' and view['draft']['text']=='новый текст'
        assert not p.evaluate("ticket=>lab.q.transfer(ticket)",ticket)
        assert not p.evaluate("ticket=>lab.q.cancel(ticket)",ticket)
        assert not p.evaluate("ticket=>lab.q.receipt({...ticket,key:'wrong'})",ticket)
        assert not run(p,'lab.calls')
    assert not r("lab.q.reserve((await lab.snapshot()).items[0])")
    r("lab.q.revoke()")
    assert run(b,"lab.error(()=>lab.q.inspect())")=='NotAllowedError'
    assert run(b,'lab.raw()')==[0,0]
    context.close()
    print('Before, during and after card commit, rollback, reload, one receipt and revocation OK')


def contention(browser,url):
    for merge in ('drain','edit','both'):
        context,a,b=blank(browser,url)
        run(a,"lab.q.append('A',lab.message())")
        for p in (a,b):
            run(p,'lab.old=await lab.snapshot()')
        restore='lab.q.restore(lab.old.items[0],lab.old.seen)'
        reserve='lab.q.reserve(lab.old.items[0])'
        if merge=='both':
            result=race(a,b,reserve,reserve)
        elif merge=='edit':
            result=race(a,b,restore,reserve)
        else:
            result=race(a,b,reserve,restore)
        wins=[item for item in result if item]
        assert len(wins)==1,wins
        if 'key' in wins[0]:
            for p in (a,b):
                p.evaluate('ticket=>{lab.ticket=ticket}',wins[0])
            result=race(a,b,'lab.q.transfer(lab.ticket)','lab.q.transfer(lab.ticket)')
            assert len([x for x in result if x])==1,result
            view=run(a,'lab.snapshot()')
            assert len(view['cards'])==1 and view['draft']['text']==''
        else:
            view=run(a,'lab.snapshot()')
            assert not view['cards'] and view['draft']['text']=='  /help  '
            assert view['draft']['images']==run(b,'lab.old.items[0].images')
        assert not view['items'] and len(view['receipts'])==1
        assert not run(a,'lab.calls') and not run(b,'lab.calls')
        context.close()
    print('Two real tabs compete for one queue entry and for one card OK')


def editing(browser,url):
    context,a,b=blank(browser,url)
    r=lambda code:run(a,code)
    r("lab.q.append('A',lab.message())")
    r("lab.old=await lab.snapshot()")
    assert run(b,"lab.q.edit((await lab.snapshot()).items[0],lab.message())")
    assert not r("lab.q.restore(lab.old.items[0],lab.old.seen)")
    assert not r("lab.q.reserve(lab.old.items[0])")
    r("lab.old=await lab.snapshot()")
    for name in ('uploading','composing'):
        r('lab.model.'+name+'=true')
        assert not r('lab.q.restore(lab.old.items[0],lab.old.seen)')
        r('lab.model.'+name+'=false')
    for rev,text,files in [(0,' ',False),(1,'',True),(2,'',False)]:
        assert run(b,f"lab.q.writeDraft({rev},lab.message('{text}',{str(files).lower()}))")==rev+1
        if rev<2:
            assert not r("lab.q.restore(lab.old.items[0],(await lab.snapshot()).seen)")
    assert not r('lab.q.restore(lab.old.items[0],lab.old.seen)')
    assert r('lab.q.restore(lab.old.items[0],(await lab.snapshot()).seen)')
    reload(a)
    saved=r('lab.snapshot()')
    assert saved['draft']['text']=='  /help  ' and saved['draft']['asText']
    assert [(i['id'],i['bytes']) for i in saved['draft']['images']]==[('left','ABC'),('right','DEF')]
    assert not saved['items'] and not saved['cards'] and not r('lab.calls')
    context.close()
    print('Atomic move to an empty unchanged draft, exact file bytes and ABA controls OK')


def lost(browser,url):
    context,a,b=blank(browser,url)
    r=lambda code:run(a,code)
    r("lab.q.append('A',lab.message())")
    r('lab.ticket=await lab.q.reserve((await lab.snapshot()).items[0])')
    r('lab.model.session.archived=true')
    assert r('lab.error(()=>lab.q.transfer(lab.ticket))')=='NotAllowedError'
    r('lab.model.session.archived=false')
    tx=r('lab.q.transfer(lab.ticket)')
    key=tx['cardId']
    for p in (a,b):
        p.evaluate('id=>{lab.id=id}',key)
    r("lab.replies.push({status:'uploaded',n:41},{status:'failed'})")
    assert r("lab.box.pump(lab.id)")['state']=='Paused'
    assert [x['bytes'] for x in r('lab.calls')]==['ABC','DEF']
    reload(a)
    a.evaluate('id=>{lab.id=id}',key)
    card=r('(await lab.snapshot()).cards[0]')
    assert card['images'][0]['n']==41 and card['images'][1]['n'] is None
    r(f"lab.box.retry(lab.id,{card['revision']})")
    r("lab.replies.push({status:'uploaded',n:42},{status:'accepted'})")
    r("lab.fail('abort','cards','put','Accepted')")
    assert r('lab.error(()=>lab.box.pump(lab.id))')=='AbortError'
    calls=r('lab.calls')
    assert [x['kind'] for x in calls]==['upload','send'] and calls[0]['bytes']=='DEF'
    assert [x['n'] for x in calls[1]['images']]==[41,42] and calls[1]['asText']
    reload(a)
    a.evaluate('id=>{lab.id=id}',key)
    r("lab.replies.push('lost',{status:'accepted'})")
    assert r('lab.box.pump(lab.id)')['state']=='Unknown'
    assert not r("lab.q.transfer((await lab.snapshot()).receipts[0].reservation)")
    assert r('lab.box.pump(lab.id)')['state']=='Accepted'
    assert run(b,'lab.box.pump(lab.id)')['state']=='Accepted'
    assert [x['kind'] for x in r('lab.calls')]==['check','check']
    assert all(x['address']==calls[1]['address'] for x in r('lab.calls'))
    assert calls[1]['address']['fingerprint']==tx['fingerprint']
    assert not run(b,'lab.calls')
    context.close()
    print('Partial upload, server acceptance before a failed local write, recovery by ID only OK')


def upgrade(browser,url):
    context=browser.new_context(service_workers='block')
    p=open_tab(context,url,legacy=True)
    assert run(p,'lab.raw()')==[0,1]
    assert run(p,"lab.error(()=>lab.other('removed'))")=='NotAllowedError'
    assert run(p,"lab.error(()=>lab.box.stage('old',lab.message()))")=='ConstraintError'
    assert run(p,"lab.q.append('first',lab.message())")
    assert run(p,'lab.raw()')==[1,1]
    context.close()
    print('Version 1 tombstone and revoked scope survive the schema upgrade OK')


def test(browser,url):
    upgrade(browser,url)
    boundary(browser,url)
    editing(browser,url)
    contention(browser,url)
    lost(browser,url)


if __name__=='__main__':
    run_browser(build,test)
