"""Exercise the native question dialog and its NovaUI replacement in createView."""
from playwright.sync_api import expect

from compare_preview import Pair, run_browser
from composer_preview import replace
from export_preview import write
from native_preview import HERE
from verify_create import page, ERRORS

ASK = '.ask-wrap '
TEXT = ASK+'.ask-text-input'
SEND = ASK+'.ask-send'
SKIP = ASK+'.ask-skip'
OPTION = ASK+'.ask-panel:visible .ask-input'


def build(root):
    write(root/'journal.mjs',(HERE/'ask/journal.mjs').read_text('utf-8'))
    app = (root/'original/app.js').read_text('utf-8')
    begin, end = ('\n  '+name+'(' for name in ('onAnswer', 'onSaveTaskDraft'))
    if app.count(begin)!=1 or app.count(end)!=1 or app.index(begin)>=app.index(end):
        raise ValueError('Unexpected Canopus answer handler')
    method = app[app.index(begin):app.index(end)]
    write(root/'fixture.mjs', replace((HERE/'ask/browser.mjs').read_text('utf-8'),
                                      '/* PINNED_ANSWER */', method))


def pair(browser, url, width):
    check = Pair(browser, url, width)
    step = check.step
    def press(key):
        return lambda p:p.keyboard.press(key)
    def called(n):
        return lambda s:len(s['calls'])==n
    def last(s):
        return s['calls'][-1][-1]

    step('empty', 'lab.draw()', called(0))
    step('single', "lab.question()", lambda s:s['checked']==[True,False] and s['focus'][3]=='0')
    step('keyboard number', press('2'), lambda s:s['checked']==[False,True] and s['focus'][3]=='1')
    step('keyboard next', press('ArrowDown'), lambda s:s['focus'][1]=='TEXTAREA')
    step('custom answer', lambda p:p.locator(TEXT).fill('  предложение 👀 '), called(0))
    step('newline', press('Shift+Enter'), called(0))
    step('host rejects', lambda p:(p.evaluate('lab.reply=false'),p.keyboard.press('Enter')),
         lambda s:len(s['calls'])==1 and s['calls'][0][:3]==['question_answer','A',5] and
                  last(s)['answers']==[{'index':0,'selected':[],'other':'предложение 👀'}])
    step('retry once', lambda p:(p.evaluate('lab.reply=true'),p.keyboard.press('Enter')), called(2))
    step('duplicate keys', press('Enter'), called(2))
    step('resolved', 'lab.clear()', lambda s:s['focus'][0]=='composer-input')
    step('tabs', "lab.question('tabs')", lambda s:sum(s['checked'])==0)
    step('empty Enter', press('Enter'), called(2))
    step('pick first', press('1'), lambda s:s['checked'][0])
    step('next question', press('Enter'), lambda s:s['focus'][3]=='0')
    step('multiple reversed', lambda p:(p.keyboard.press('3'), p.keyboard.press('1')),
         lambda s:s['checked']==[True,False,True,False,True])
    step('and text', lambda p:p.locator(TEXT).fill('и журнал'))
    step('previous tab', lambda p:p.locator(ASK+'.ask-prev').click(), lambda s:s['values']==[''])
    step('resume multi', lambda p:p.locator(ASK+'.ask-tab').nth(1).click(),
         lambda s:s['values']==['и журнал'])
    step('submit both', lambda p:p.locator(SEND).click(),
         lambda s:len(s['calls'])==3 and last(s)['answers']==[
             {'index':0,'selected':['Браузер'],'other':''},
             {'index':1,'selected':['Сборка','Отчёт'],'other':'и журнал'}])
    step('ordinary persistent', "lab.clear(); lab.question('persistent')", lambda s:not any(s['checked']))
    step('skip', press('Escape'), lambda s:last(s)=={'request':'q','skipped':True})
    step('permission first', "lab.clear();lab.question('single');lab.permission()",
         lambda s:len(s['calls'])==4 and not any(s['checked']))
    step('allow', lambda p:(p.keyboard.press('1'),p.keyboard.press('Enter')),
         lambda s:len(s['calls'])==5 and last(s)=={'request':'permission:p','permission_turn':'first',
           'skipped':False,'answers':[{'index':0,'selected':['Разрешить'],'other':''}]})
    step('underlying question', 'lab.call("A").pending=null;lab.draw()', lambda s:s['checked']==[True,False])
    step('decline', lambda p:(p.evaluate("lab.permission('first','other')"),p.keyboard.press('2'),
                              p.keyboard.press('Enter')),
         lambda s:len(s['calls'])==6 and last(s)['answers'][0]['selected']==['Отклонить'])
    step('free text', lambda p:(p.evaluate("lab.clear();lab.question('text')"),p.locator(TEXT).fill('Ответ A')),
         lambda s:s['focus'][1]=='TEXTAREA')
    step('second thread', lambda p:(p.evaluate("lab.select('B');lab.question('text')"),p.locator(TEXT).fill('Ответ Б')),
         lambda s:s['values']==['Ответ Б'])
    step('first thread restored', "lab.select('A')", lambda s:s['values']==['Ответ A'])
    step('second restored', "lab.select('B')", lambda s:s['values']==['Ответ Б'])
    step('filtered', "lab.clear();lab.question('filtered')", lambda s:s['checked']==[True,False])
    step('original index', press('Enter'), lambda s:last(s)['answers'][0]['index']==1 and
         s['calls'][-1][1]=='B' and len(s['calls'])==7)
    return check.finish()


def stale(browser,url):
    for original in (True,False):
        p=page(browser,url,1280,'original' if original else 'guarded')
        p.evaluate("""()=>{
          lab.permission()
          window.oldButton=document.querySelector('.ask-wrap .ask-send')
          window.oldField=document.querySelector('.ask-wrap .ask-text-input')
        }""")
        p.keyboard.press('1')
        p.evaluate("""()=>{
          lab.call('A').pending={...lab.call('A').pending,turn:'second',detail:'new-command'}
          lab.draw()
          oldButton.click()
        }""")
        if original:
            # A recorded native divergence. The old form still submits turn 1.
            assert p.evaluate('lab.calls.length===1 && lab.calls[0][3].permission_turn==="first"')
            expect(p.get_by_role('dialog')).to_contain_text('docs/example.txt')
        else:
            expect(p.get_by_role('dialog')).to_contain_text('new-command')
            assert p.evaluate('!oldButton.isConnected && !lab.calls.length')
            expect(p.locator(SEND)).to_be_disabled()
            p.evaluate("oldField.value='stale'; oldField.dispatchEvent(new Event('input'))")
            expect(p.locator(TEXT)).to_have_value('')
            p.keyboard.press('1')
            p.evaluate("lab.call('A').pending.detail='latest-command';lab.draw()")
            expect(p.locator(SEND)).to_be_disabled()
            expect(p.get_by_role('dialog')).to_contain_text('latest-command')
            p.keyboard.press('2')
            p.keyboard.press('Enter')
            assert p.evaluate("""lab.calls.length===1 && lab.calls[0][3].permission_turn==='second' &&
              lab.calls[0][3].answers[0].selected[0]==='Отклонить'""")
        p.close()
    print('Native stale permission reproduced. Changed turn or command invalidates old bindings.')


def guard(browser, url):
    p=page(browser,url,1280,'guarded')
    p.evaluate("lab.question('persistent')")
    expect(p.get_by_role('dialog',name='Выберите среду')).to_be_visible()
    expect(p.get_by_role('radiogroup',name='Выберите среду')).to_be_visible()
    expect(p.get_by_role('radio',name='БраузерChromium',exact=True)).to_be_visible()
    p.locator(TEXT).fill('   ')
    expect(p.locator(SEND)).to_be_disabled()
    p.locator(TEXT).fill('первый')
    p.evaluate("""document.activeElement.dispatchEvent(new CompositionEvent('compositionstart'))""")
    p.keyboard.press('Enter')
    p.evaluate("""document.activeElement.dispatchEvent(new CompositionEvent('compositionend'))""")
    p.evaluate("""document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
      {key:'Enter',keyCode:229,bubbles:true,cancelable:true}))""")
    assert p.evaluate('lab.calls.length')==0
    p.evaluate('lab.lateAck=true')
    p.keyboard.down('Enter')
    p.evaluate("lab.clear();lab.question('single','A','new')")
    p.keyboard.down('Enter')
    p.keyboard.up('Enter')
    expect(p.locator(SEND)).to_be_enabled()
    assert p.evaluate('lab.calls.length')==1
    p.evaluate("lab.late.shift()(false)")
    expect(p.locator(SEND)).to_be_enabled()
    p.evaluate("lab.lateAck=false;lab.pause=true")
    # The request is revoked between local selection and the actual handler.
    p.keyboard.press('Enter')
    p.evaluate("lab.gate='Denied';lab.draw();lab.paused.shift()()")
    expect(p.get_by_role('dialog')).to_have_count(0)
    expect(p.locator('#composer-input')).to_be_focused()
    assert p.evaluate('lab.calls.length')==1
    p.evaluate("lab.gate='Open';lab.revision++;lab.draw()")
    for patch in ["lab.call('A').agent='qoder'", "lab.call('A').source={pool:'p',level:'new'}",
                  "lab.generation='new'", "lab.call('A').incarnation='next'",
                  "lab.call('A').pendingQuestion.questions[0].options.reverse()",
                  "lab.call('A').pendingQuestion.revision=3", "lab.call('A').projectId='other'"]:
        p.locator(SEND).click()
        p.evaluate(patch+';lab.draw();lab.paused.shift()()')
        assert p.evaluate('lab.calls.length')==1,patch
        expect(p.locator(SEND)).to_be_enabled()
    p.evaluate("lab.call('A').pendingQuestion.expiresAt=lab.time+1;lab.draw()")
    p.locator(SEND).click()
    p.evaluate("lab.time++;lab.paused.shift()();lab.draw()")
    expect(p.locator(SEND)).to_be_disabled()
    expect(p.locator(SKIP)).to_be_disabled()
    assert p.evaluate('lab.calls.length')==1
    p.evaluate("lab.pause=false;lab.clear();lab.permission()")
    p.locator(TEXT).fill('Разрешить')
    p.keyboard.press('Enter')
    assert p.evaluate("lab.tickets.at(-1).ticket.signal==='decline' && lab.calls.length===2")
    p.evaluate("lab.clear();lab.permission('first','skipped')")
    p.keyboard.press('Escape')
    assert p.evaluate("lab.calls.length===3 && lab.calls.at(-1)[3].skipped && lab.tickets.at(-1).ticket.signal==='skip'")
    p.evaluate("lab.clear();lab.question('multi','B','x');lab.select('B')")
    expect(p.get_by_role('group',name='Какие этапы проверить? Можно выбрать несколько')).to_have_count(1)
    p.evaluate("lab.reply=null")
    p.keyboard.press('2')
    p.keyboard.press('Enter')
    p.keyboard.press('Enter')
    p.keyboard.press('Escape')
    assert p.evaluate("lab.calls.length===4")
    assert not p.evaluate("lab.view.answerReceipt({ticket:lab.tickets[0].ticket,signal:'accept'})")
    expect(p.locator(SEND)).to_be_disabled()
    assert p.evaluate("lab.view.answerReceipt({ticket:lab.tickets.at(-1).ticket,signal:'absent'})")
    expect(p.locator(SEND)).to_be_enabled()
    p.evaluate("lab.reply=true")
    p.locator(SEND).evaluate('(button)=>{button.click();button.click()}')
    assert p.evaluate('lab.calls.length')==5
    p.close()
    print('Guarded focus, IME, expiry, revocation, source, option revision, denial and recovery OK')


def before_render(browser,url):
    p=page(browser,url,1024,'guarded')
    for i in (0,1):
        p.evaluate("""idx=>{
          lab.clear();lab.permission('start'+idx,'same'+idx)
          window.previous=[...document.querySelectorAll('.ask-wrap button')]
        }""",i)
        p.keyboard.press(str(i+1))
        p.evaluate("""idx=>{
          const next={...lab.call('A').pending,turn:'next'+idx,detail:'replacement'}
          lab.replaceBeforeRender('A',{pending:next})
          document.querySelector('.ask-send').click()
          document.querySelector('.ask-skip').click()
        }""",i)
        p.keyboard.press('Enter')
        p.keyboard.press('Escape')
        assert p.evaluate("lab.calls.length")==i
        p.evaluate('lab.draw();previous.forEach(button=>button.click())')
        expect(p.locator(SEND)).to_be_disabled()
        expect(p.locator(SKIP)).to_be_enabled()
        assert p.evaluate("lab.calls.length")==i
        p.keyboard.press(str(i+1))
        p.keyboard.press('Enter')
        p.keyboard.press('Enter')
        assert p.evaluate("lab.calls.length")==i+1
        assert p.evaluate("lab.calls.at(-1)[3].permission_turn")=='next'+str(i)
        assert p.evaluate("lab.calls.at(-1)[3].answers[0].selected")==[['Разрешить'],['Отклонить']][i]
    p.close()
    print('Both previous choices, submit and skip before and after redraw are inert. New turn delivered once.')


def labels(browser,url):
    pages=[page(browser,url,1280,m) for m in ('original','accessible')]
    for p in pages:
        p.evaluate("lab.question('persistent')")
        p.mouse.move(1,1)
    expect(pages[0].get_by_role('radio',name='БраузерChromium',exact=True)).to_have_count(1)
    p=pages[1]
    expect(p.get_by_role('radio',name='Браузер Chromium',exact=True)).to_have_count(1)
    assert pages[0].screenshot(animations='disabled')==p.screenshot(animations='disabled')
    p.evaluate("lab.call('A').pendingQuestion.questions[0].options[0].description='';lab.draw()")
    expect(p.get_by_role('radio',name='Браузер',exact=True)).to_have_count(1)
    p.evaluate("lab.call('A').pendingQuestion.questions[0].options[0].description='Новый';lab.draw()")
    radio=p.get_by_role('radio',name='Браузер Новый',exact=True)
    expect(radio).to_have_count(1)
    p.locator(ASK+'.ask-name').first.click()
    expect(radio).to_be_checked()
    p.keyboard.press('Enter')
    assert p.evaluate("lab.calls.at(-1)[3].answers[0].selected")==['Браузер']
    p.evaluate("""lab.clear();lab.question('multi');
      lab.call('A').pendingQuestion.questions[0].options[1].description='Обычная';lab.draw()""")
    p.keyboard.press('2')
    expect(p.get_by_role('checkbox',name='Проверка Обычная',exact=True)).to_be_checked()
    p.keyboard.press('Enter')
    assert p.evaluate("lab.calls.at(-1)[3].answers[0].selected")==['Проверка']
    for p in pages:
        p.close()
    print('Accessible names, descriptions, radio/checkbox, pointer, keyboard and original payloads OK')


def demo(browser,url):
    from verify_actions import ROW
    p=page(browser,url,1280,demo=True)
    p.locator(ROW.format('review')).click()
    expect(p.get_by_role('dialog')).to_contain_text('Показать отчёт')
    p.keyboard.press('2')
    p.keyboard.press('Enter')
    expect(p.get_by_role('dialog')).to_be_hidden()
    assert p.evaluate('document.activeElement.id')=='composer-input'
    p.locator(ROW.format('policy')).click()
    p.keyboard.press('1')
    p.keyboard.press('2')
    p.keyboard.press('Enter')
    p.keyboard.press('1')
    p.keyboard.press('Enter')
    expect(p.get_by_role('dialog')).to_be_hidden()
    expect(p.locator('.log')).to_contain_text('Порядок правил, Повтор после сбоя')
    expect(p.locator('.log')).to_contain_text('В браузере')
    p.close()
    print('Default bootstrap, local permission and ordinary answer in the timeline OK')


def tabs(browser,url):
    with browser.new_context(service_workers='block',viewport={'width':1280,'height':840}) as ctx:
        def intercept(route):
            if route.request.url.startswith(url) and route.request.method=='GET':
                route.continue_()
            else:
                ERRORS.append(route.request.url)
                route.abort()
        ctx.route('**/*',intercept)
        def new(p=None):
            if p is None:
                p=ctx.new_page()
                p.set_default_timeout(4200)
                p.on('pageerror',lambda e:ERRORS.append(str(e)))
                p.goto(url+'compare.html')
            else:
                p.reload()
            p.evaluate("""async()=>{
              await (await import('./fixture.mjs')).launch('guarded')
              await (await import('./journal.mjs')).connect(lab)
              lab.question('text')
              lab.loseAck=true
            }""")
            return p
        a,b=new(),new()
        a.locator(TEXT).fill('Сохранить при отказе')
        a.evaluate("lab.abort=true")
        a.keyboard.press('Enter')
        a.wait_for_function("lab.changes===2")
        assert a.evaluate("lab.calls.length")==0
        expect(a.locator(TEXT)).to_have_value('Сохранить при отказе')
        expect(a.locator(SEND)).to_be_enabled()
        a.evaluate("lab.abort=false;lab.changes=0")
        for p,answer in ((a,'Ответ из A'),(b,'Другая версия из Б')):
            p.locator(TEXT).fill(answer)
        for p in (a,b):
            p.evaluate("document.querySelector('.ask-wrap .ask-send').click()")
        for p in (a,b):
            p.wait_for_function("lab.changes===2")
            expect(p.locator(SEND)).to_be_disabled()
        effects=a.evaluate('lab.calls')+b.evaluate('lab.calls')
        assert len(effects)==1,effects
        receipt=a.evaluate("lab.journal.read('peer')")
        ticket=receipt['ticket']
        assert ticket['payload']==effects[0][3]
        assert receipt['signal']=='accept'
        # The same persistent open question reappears. No retry before lookup.
        a=new(a)
        assert a.evaluate("lab.journal.restart()")
        expect(a.locator(TEXT)).to_have_value(ticket['payload']['answers'][0]['other'])
        a.keyboard.press('Enter')
        a.keyboard.press('Escape')
        assert a.evaluate("lab.calls.length")==0
        assert not a.evaluate("""r=>lab.view.answerReceipt({...r,ticket:{...r.ticket,attempt:'wrong'}})""",receipt)
        assert a.evaluate("async()=>lab.view.answerReceipt(await lab.journal.reconcile())")
        assert not a.evaluate("r=>lab.view.answerReceipt(r)",receipt)
        assert a.evaluate("lab.journal.read('local').then(x=>x.checkpoint.state)")=='Committed'
        a=new(a)
        a.evaluate("lab.call('A').incarnation='second';lab.draw()")
        assert not a.evaluate("lab.journal.restart()")
        a.locator(TEXT).fill('Новая сессия')
        assert not a.evaluate("r=>lab.view.answerReceipt(r)",receipt)
        expect(a.locator(TEXT)).to_have_value('Новая сессия')
        expect(a.locator(SEND)).to_be_enabled()
        a.evaluate('lab.journal.forget()')
        assert not a.evaluate("lab.journal.read('local')")
    print('Two live forms, one answer, aborted write, lost ACK, reload and exact reconciliation OK')


def run(browser,url):
    tabs(browser,url)
    demo(browser,url)
    before_render(browser,url)
    labels(browser,url)
    stale(browser,url)
    guard(browser,url)
    total=sum(pair(browser,url,w) for w in (1280,1024,390))
    print('PASS',total,'answer comparisons')


if __name__=='__main__':
    run_browser(build,run)
