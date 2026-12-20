"""Page FIFO, visible actions, local receipts and the isolated durable queue."""
from playwright.sync_api import expect

from compare_preview import Pair, run_browser
from composer_preview import replace
from native_preview import HERE
from verify_create import page, ERRORS
from verify_composer import attach

FIELD='#composer-input'
NOW='.item-queued .msg-now'
BACK='.item-queued button[aria-label="Вернуть на редактирование"]'
RETRY='.item-user[data-state="failed"] .msg-now'


def build(root):
    app=(root/'original/app.js').read_text('utf-8')
    source=(HERE/'queue/browser.mjs').read_text('utf-8')
    for tag,a,b in [('DRAIN',670,696),('RETRY',517,521),('QUEUE',741,785),('SEND',1007,1016)]:
        lines=app.splitlines()[a-1:b]
        assert len(lines)==b-a+1
        source=replace(source,'/* PINNED_'+tag+' */','\n'.join(lines))
    (root/'fixture.mjs').write_text(source,encoding='utf-8',newline='\n')


def type_in(text):
    return lambda p:p.locator(FIELD).fill(text)


def enter(p):
    p.locator(FIELD).press('Enter')


def pick(selector,index=0):
    return lambda p:p.locator(selector).nth(index).click()


def pair(browser,url,width):
    check=Pair(browser,url,width)
    step=check.step
    step('busy', 'undefined',lambda s:s['status']=='answering')
    step('type',type_in('Один'))
    step('enqueue',enter,lambda s:len(s['queue'])==1 and not s['text'] and not s['calls'])
    step('second',type_in('Два'))
    step('enqueue second',enter,lambda s:len(s['queue'])==2)
    step('remove first',pick(BACK),lambda s:s['text']=='Один' and s['focus'][0]=='composer-input'
         and len(s['queue'])==1 and s['queue'][0][1]=='Два')
    step('send first now',pick(NOW),lambda s:s['calls'][0][:6]==['submit','A','Два',[],True,False])
    step('requeue first',enter,lambda s:len(s['queue'])==1)
    step('literal',"lab.push('/help',true)")
    step('preserve queue in B',"lab.select('B')",lambda s:not s['queue'] and s['selected']=='B')
    step('add B',"lab.push('Третий')",lambda s:s['queue'][0][1]=='Третий')
    step('return to A',"lab.select('A')",lambda s:len(s['queue'])==2)
    step('start restoring',"lab.ui.historyPending.add('A'); lab.finish()",
         lambda s:s['status']=='idle' and len(s['queue'])==2)
    step('restore pending',"lab.ui.historyPending.clear();lab.ui.restoreQueued.set('A',{});lab.flush()",
         lambda s:len(s['queue'])==2)
    step('already sent',"lab.ui.restoreQueued.clear();lab.recent.add('A');lab.flush()",lambda s:len(s['queue'])==2)
    step('deferred',"lab.recent.clear();lab.ui.handoffStatus.set('A',{phase:'deferred'});lab.flush()",
         lambda s:len(s['queue'])==2)
    step('pause',"lab.ui.handoffStatus.clear();lab.queue.pause('A');lab.flush()",lambda s:s['paused'])
    step('automatic refusal',"lab.effect='refuse';lab.queue.resume('A');lab.flush()",
         lambda s:len(s['queue'])==2 and s['calls'][-1][2]=='Один')
    step('store before leaving queue',"""lab.effect='card'
         lab.before=document.querySelector('.item-queued')
         lab.flush()""",lambda s:len(s['delivery'])==len(s['queue'])==1 and s['delivery'][0][1]=='sending')
    for p in check.pages:
        assert p.evaluate("lab.before===document.querySelector('.item-delivery')")
    step('card in flight',pick(NOW),lambda s:len(s['calls'])==4 and len(s['queue'])==1)
    step('local failure',"lab.card('local-2','failed',{reason:'offline'})",
         lambda s:s['delivery'][0][1]=='not_sent' and s['delivery'][0][-1])
    step('failure actions',pick('.failure-more > summary'))
    step('restore a copy',pick('.delivery-actions button',0),
         lambda s:s['text']=='Один' and len(s['delivery'])==1 and len(s['queue'])==1)
    step('new editor text',type_in('Другой текст'))
    step('retry',pick(RETRY),lambda s:s['calls'][-1][:3]==['retry','A','local-2'] and s['text']=='Другой текст')
    step('accepted before echo',"lab.card('local-2','receipt',{accepted:true,turn:'server-1'});lab.flush()",
         lambda s:s['delivery'][0][1]=='accepted' and len(s['queue'])==1)
    step('history',"lab.card('local-2','history',{turn:'server-1',text:'Один'})",
         lambda s:not s['delivery'] and len(s['queue'])==1 and s['text']=='Другой текст')
    step('next turn','lab.finish()',lambda s:not s['queue'] and s['calls'][-2][2:6]==['/help',[],False,True])
    step('explicit refusal',"lab.card('local-6','receipt',{accepted:false,not_sent:true,reason:'offline'})",
         lambda s:s['delivery'][0][1]=='not_sent')
    step('forget menu',pick('.failure-more > summary'))
    step('forget local only',pick('.delivery-actions button:last-child'),
         lambda s:not s['delivery'] and s['text']=='Другой текст' and len(s['calls'])==7)
    step('second trace',"lab.select('B')",lambda s:len(s['queue'])==1)
    step('stop turn',"lab.handlers.onCancel('B'); lab.finish('B')",lambda s:
         s['calls'][-1]==['stop','B'] and s['paused'] and len(s['queue'])==1)
    step('manual resume',pick(NOW),lambda s:not s['paused'] and not s['queue'] and s['calls'][-2][4] is False)
    step('back to draft',"lab.select('A')",lambda s:s['text']=='Другой текст')
    return check.finish()


def guard(browser,url):
    for width in (1280,1024,390):
        p=page(browser,url,width,'guarded')
        ev=p.evaluate
        field=p.locator(FIELD)
        ev("lab.push('/help',true)")
        pick(BACK)(p)
        expect(field).to_have_value('/help')
        expect(field).to_be_focused()
        ev("lab.select('B');lab.select('A');lab.finish()")
        enter(p)
        assert ev("lab.calls")==[['submit','A','/help',[],False,True,False,'']]
        ev("lab.session('A').state='answering';lab.push('Текст')")
        field.fill('   ')
        ev("""const field=document.querySelector('#composer-input');field.focus();field.setSelectionRange(1,3,'backward')""")
        before=ev('lab.state().focus')
        pick(BACK)(p)
        assert ev("lab.state().focus")==before
        assert ev("lab.state().text")=='   ' and ev("lab.state().queue.length")==1
        field.fill('')
        # Text changed twice between pointerdown and click.
        p.locator(BACK).dispatch_event('pointerdown',{'button':0})
        field.fill('x')
        field.fill('')
        p.locator(BACK).dispatch_event('click')
        expect(p.locator(BACK)).to_have_count(1)
        expect(field).to_have_value('')
        field.dispatch_event('compositionstart')
        pick(BACK)(p)
        expect(field).to_have_value('')
        field.dispatch_event('compositionend')
        attach(p,'вложение.png','picker')
        expect(p.locator('.attach-img')).to_have_count(1)
        pick(BACK)(p)
        expect(field).to_have_value('')
        expect(p.locator('.attach-img')).to_have_count(1)
        expect(p.locator(BACK)).to_have_count(1)
        # The same outer ID with new credentials cannot consume this entry.
        ev("lab.session('A').incarnation='new'")
        pick(NOW)(p)
        assert len(ev("lab.calls"))==1
        p.close()

    p=page(browser,url,1280,'guarded')
    ev=p.evaluate
    field=p.locator(FIELD)
    field.fill('Ровно один раз')
    attach(p,'один.png','picker')
    attach(p,'два.png','picker')
    enter(p)
    expect(p.locator('.attach-img')).to_have_count(0)
    expect(p.locator(BACK)).to_have_count(1)
    saved=ev("lab.state().queue[0]")
    assert saved[3]==['один.png','два.png'],saved
    pick(BACK)(p)
    expect(p.locator('.attach-img')).to_have_count(2)
    expect(field).to_have_value('Ровно один раз')
    ev("lab.finish()")
    enter(p)
    assert [f[0] for f in ev("lab.calls[0][3]")]==saved[3] and len(ev("lab.calls"))==1
    p.close()

    p=page(browser,url,1280,'guarded')
    ev=p.evaluate
    ev("lab.effect='hold';lab.push('До обрыва')")
    ev("lab.oldNow=document.querySelector('.item-queued .msg-now');lab.finish()")
    ev("lab.select('B');lab.deferred[0].reject(Error('lost'))")
    type_in('Второй поток')(p)
    ev("lab.select('A');lab.oldNow.click();lab.flush()")
    assert ev("lab.ack.length===1 && lab.calls.length===1 && lab.owner.items('A')[0].checking")
    expect(p.locator(NOW)).to_have_count(0)
    expect(p.locator(BACK)).to_have_count(0)
    type_in('Новое сообщение')(p)
    assert ev("lab.ack[0].resolve(true) && !lab.ack[0].resolve(false)")
    expect(p.locator(FIELD)).to_have_value('Новое сообщение')
    ev("lab.flush();lab.select('B')")
    expect(p.locator(FIELD)).to_have_value('Второй поток')
    assert len(ev("lab.calls"))==1
    p.close()

    p=page(browser,url,1280,'guarded')
    ev=p.evaluate
    ev("lab.effect='card';lab.push('Повтор');lab.finish();lab.card('local-2','failed',{reason:'offline'})")
    type_in('Мой текст')(p)
    ev("""lab.delivery.receipt({client_id:'local-2',accepted:true,turn:'own'})
          document.querySelector('.item-delivery .msg-now').click()
          for (const b of document.querySelectorAll('.delivery-actions button')) b.click()""")
    assert ev("lab.calls.length===2 && lab.state().delivery[0][1]==='accepted'")
    expect(p.locator(FIELD)).to_have_value('Мой текст')
    p.close()
    print('Protected draft, literal command, files, IME, late callback and stale delivery actions OK')


def stale_buttons(browser,url):
    for mode in ('original','guarded'):
        p=page(browser,url,1280,mode)
        ev=p.evaluate
        ev("""lab.push('Одинаковый'); lab.push('Одинаковый')
           lab.ids=lab.state().queue.map(row=>row[0])
           lab.old=document.querySelector('.item-queued .msg-now')
           lab.oldBack=document.querySelector('.item-queued [aria-label="Вернуть на редактирование"]')
           lab.oldBack.click();lab.old.click()""")
        assert ev("lab.state().text")== 'Одинаковый'
        if mode=='original':
            assert ev("lab.calls.length===1 && lab.calls[0].at(-1)===lab.ids[1]")
        else:
            assert ev("!lab.calls.length && lab.state().queue[0][0]===lab.ids[1]")
        p.close()
    print('Stale native index targets a different row, guarded ticket does not')


def demo(browser,url):
    for width in (1280,1024,390):
        p=page(browser,url,width,demo=True)
        p.goto(url+'?queue=guarded')
        expect(p.locator('html')).to_have_attribute('data-booted','1')
        type_in('Первая запись')(p)
        attach(p,'изображение.png','picker')
        enter(p)
        expect(p.locator(NOW)).to_have_count(1)
        type_in('Вторая запись')(p)
        enter(p)
        expect(p.locator(NOW)).to_have_count(2)
        type_in('Мой новый черновик')(p)
        answer=p.get_by_text("Сообщение принято в этом примере.",exact=True)
        expect(answer).to_have_count(1,timeout=7000)
        expect(p.locator(NOW)).to_have_count(1)
        expect(answer).to_have_count(2,timeout=7000)
        expect(p.locator(NOW)).to_have_count(0)
        expect(p.locator(FIELD)).to_have_value('Мой новый черновик')
        photo=p.locator('.item-user').filter(has_text='Первая запись').locator('img')
        expect(photo).to_have_count(1)
        assert photo.evaluate("async i=>{await i.decode();return i.src.startsWith('blob:') && i.naturalWidth===1}")
        expect(p.locator(FIELD)).to_be_focused()
        for text in ('Первая запись','Вторая запись'):
            expect(p.locator('.item-user').filter(has_text=text)).to_have_count(1)
        p.close()
    print('Exported busy to idle to next turn demo OK')


def run(browser,url):
    guard(browser,url)
    stale_buttons(browser,url)
    demo(browser,url)
    print('PASS',sum(pair(browser,url,w) for w in (1280,1024,390)),'queue comparisons')


if __name__=='__main__':
    run_browser(build,run)
