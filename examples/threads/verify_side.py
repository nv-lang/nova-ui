"""Compare the native side chat, preserve its callbacks and test stale replies."""
import shutil
from playwright.sync_api import expect

from compare_preview import Pair, run_browser
from native_preview import HERE
from verify_create import page, ERRORS

SIDE='.side-chat-panel '
FIELD='.side-chat-form textarea'
SEND='.side-chat-form button'
QUICK='.side-chat-question button'
PICK='.side-chat-head select'


def build(root):
    shutil.copyfile(HERE/'panels/browser.mjs',root/'fixture.mjs')
    shutil.copyfile(HERE/'ask/journal.mjs',root/'journal.mjs')


def toggle(p):
    p.get_by_role('button',name='Боковые чаты').click()


def switch(p,id):
    p.locator(PICK).select_option(id)


def put(p,text):
    p.locator(FIELD).fill(text)


def submit(p):
    p.locator(SEND).click()


def pair(browser,url,width):
    compare=Pair(browser,url,width)
    step=compare.step
    step('closed',lambda p:p.locator('#composer-input').fill('Основной черновик'),
         lambda s:s['main']=='Основной черновик' and s['hidden'])
    step('toggle latest',toggle,lambda s:s['history']==['A'] and s['recipient']=='A')
    step('draft A',lambda p:put(p,'  Черновик A  '),lambda s:s['focus'][1]=='TEXTAREA')
    step('textarea Enter',lambda p:p.keyboard.press('Enter'),
         lambda s:'\n' in s['other'] and not s['calls'])
    step('B',lambda p:switch(p,'B'),lambda s:s['other']=='' and s['history']==['A','B'])
    step('draft B',lambda p:put(p,'Черновик Б'))
    step('return',lambda p:switch(p,'A'),lambda s:s['other'].strip()=='Черновик A')
    step('loading', "lab.ui.historyPending.add('A');lab.draw()",lambda s:s['edit'] and not s['submit'])
    step('input pending',lambda p:put(p,'  Проверить заново  '),lambda s:not s['calls'])
    step('blocked',"lab.ui.historyPending.clear();lab.call('A').setup={status:'blocked'};lab.draw()",
         lambda s:s['edit'] and not s['submit'])
    step('pending setup',"lab.call('A').setup.status='pending';lab.draw()",
         lambda s:s['edit'] and not s['submit'])
    step('ready',"lab.call('A').setup=null;lab.reply=false;lab.draw()",lambda s:s['edit'] and s['submit'])
    step('host rejection',submit,lambda s:s['other']=='  Проверить заново  ' and
         s['calls']==[['send','A','Проверить заново',[],False,True]])
    step('one accepted',lambda p:(p.evaluate('lab.reply=true'),p.locator(SEND).press('Enter')),
         lambda s:len(s['calls'])==2 and s['other']=='')
    step('busy',lambda p:(p.evaluate("lab.call('A').state='answering';lab.draw()"), put(p,'Занят')),
         lambda s:s['submit'])
    step('busy queues',submit,lambda s:s['calls'][-1]==['queue','A','Занят',[],True])
    step('waiting',lambda p:(p.evaluate("lab.call('A').state='done';lab.question()"),put(p,'Пока ждём')))
    step('question queues',submit,lambda s:s['calls'][-1]==['queue','A','Пока ждём',[],True])
    step('declined handoff',lambda p:(p.evaluate('lab.reply=false'),p.locator(QUICK).first.click()),
         lambda s:len(s['calls'])==5 and s['calls'][-1][0]=='question_answer')
    step('quick answer',lambda p:(p.evaluate('lab.reply=true'),p.locator(QUICK).nth(1).press('Enter')),
         lambda s:len(s['calls'])==6 and s['calls'][-1][:2]==['question_answer','A'] and
           s['calls'][-1][3]=={'request':'q','skipped':False,'answers':[{'index':0,'selected':['Нет'],'other':''}]})
    step('pending cleared',"lab.call('A').pendingQuestion=null;lab.draw()")
    step('forward',lambda p:p.get_by_role('button',name='Отправить в основной поток').click(),
         lambda s:s['calls'][-1]==['side_chat_forward','A',0,{'turn':'A1'}])
    step('forwarded once',"lab.event('A','side_chat_forwarded',{turn:'A1'});lab.draw()",
         lambda s:len(s['calls'])==7)
    step('queue changes',"lab.queued.A=[{text:'Сначала'},{text:'Потом'}];lab.draw()",
         lambda s:'В очереди: Потом' in s['content'])
    step('reorder',"lab.queued.A.reverse();lab.draw()")
    step('dequeue',"lab.queued.A.shift();lab.draw()",lambda s:'В очереди: Потом' not in s['content'])
    step('change target',lambda p:switch(p,'B'),lambda s:s['other']=='Черновик Б')
    step('non-single', "lab.question('B',2)",lambda s:'Вопрос B 0' not in s['content'])
    step('checkbox',"lab.call('B').pendingQuestion=null;lab.question('B',1,true)",
         lambda s:'side-chat-question' not in s['content'])
    step('permission',"lab.call('B').pendingQuestion=null;lab.event('B','permission_request',{turn:'B1',request:'p'});lab.draw()",
         lambda s:'Открыть боковой поток для ответа' in s['content'])
    step('archived',"lab.call('B').archived=true;lab.draw()",lambda s:not s['edit'] and not s['submit'])
    step('back to A',lambda p:p.evaluate("lab.handlers.onSelectSideChat('M','A')"),lambda s:s['recipient']=='A')
    step('close',lambda p:p.get_by_role('button',name='Закрыть боковой чат').click(),
         lambda s:s['hidden'] and s['main']=='Основной черновик')
    step('reopen',toggle,lambda s:not s['hidden'])
    step('open quoted', "lab.creation=false;lab.handlers.onOpenSideChat('M',19,'Точная цитата')",
         lambda s:s['calls'][-1]==['side_chat_open','create-1',0,
           {'source_thread':'M','source_seq_end':19,'quote':'Точная цитата'}])
    step('repeat',lambda p:(p.evaluate('lab.creation=true'),p.locator('.side-chat-panel .link-btn:visible').first.click()),
         lambda s:s['calls'][-1]==s['calls'][-2] and len(s['calls'])==9)
    step('timeout', "lab.timers[0].fn()", lambda s:'Повторить открытие' in s['content'])
    return compare.finish()


def guarded(browser,url):
    # Keep the A -> B -> A change separate from ordinary native equivalence.
    for mode,expected in [('original',''),('guarded','Точно тот же текст')]:
        p=page(browser,url,1024,mode)
        toggle(p)
        p.evaluate('lab.hold=true')
        put(p,'Точно тот же текст')
        submit(p)
        put(p,'Исправление')
        put(p,'Точно тот же текст')
        p.evaluate('lab.held.shift().resolve(true)')
        expect(p.locator(FIELD)).to_have_value(expected)
        assert p.evaluate('lab.calls.length')==1
        p.close()

    for width in (1280,390):
        p=page(browser,url,width,'guarded')
        toggle(p)
        p.evaluate('lab.hold=true')
        put(p,'Письмо A')
        submit(p)
        submit(p)
        assert p.evaluate("lab.calls.length===1")
        switch(p,'B')
        put(p,'Черновик Б')
        p.evaluate("lab.question('B')")
        submit(p)
        assert p.evaluate("lab.calls.length===1")
        p.locator(FIELD).focus()
        p.locator(FIELD).evaluate("e=>e.setSelectionRange(1,6,'backward')")
        before=p.evaluate('lab.state()')
        p.evaluate("lab.held.shift().resolve(true)")
        assert p.evaluate('lab.state()')==before
        expect(p.locator(FIELD)).to_be_focused()
        expect(p.locator(QUICK)).to_have_count(2)
        switch(p,'A')
        expect(p.locator(FIELD)).to_have_value('')
        put(p,'текст')
        submit(p)
        switch(p,'B')
        p.locator(FIELD).focus()
        p.evaluate("lab.held.shift().reject(new Error('lost'))")
        expect(p.locator(FIELD)).to_be_focused()
        assert p.evaluate("lab.lost.length===1 && lab.lost[0].trace==='A'")
        switch(p,'A')
        expect(p.locator(SEND)).to_be_disabled()
        expect(p.locator(FIELD)).to_have_value('текст')
        put(p,'поздняя правка')
        p.evaluate("lab.lost[0].resolve(true);lab.lost[0].resolve(true)")
        expect(p.locator(FIELD)).to_have_value('поздняя правка')
        expect(p.locator(SEND)).to_be_enabled()
        assert p.evaluate('lab.calls.length')==2
        submit(p)
        switch(p,'B')
        p.evaluate("lab.replace('A',{incarnation:'new'});lab.draw()")
        switch(p,'A')
        expect(p.locator(FIELD)).to_have_value('')
        put(p,'новая A')
        p.evaluate("lab.held.shift().resolve(true)")
        expect(p.locator(FIELD)).to_have_value('новая A')
        p.evaluate("lab.lost[0].resolve(false)")
        expect(p.locator(FIELD)).to_have_value('новая A')
        # Never clear after an agent or recipient change with a matching ID.
        for patch in ["lab.call('A').agent='other'", "lab.revision++",
                      "lab.call('A').source={family:'other',model:'one'}"]:
            submit(p)
            assert p.evaluate('lab.held.length')==1
            p.evaluate(patch+";lab.draw();lab.held.shift().resolve(true)")
            expect(p.locator(FIELD)).to_have_value('новая A')
        p.evaluate('lab.hold=false')
        p.locator(FIELD).evaluate("e=>e.dispatchEvent(new CompositionEvent('compositionstart'))")
        submit(p)
        assert p.evaluate('lab.calls.length')==6
        switch(p,'B')
        p.locator(FIELD).evaluate("""e=>{
          e.value='старый ввод'
          e.dispatchEvent(new CompositionEvent('compositionend'))
        }""")
        expect(p.locator(FIELD)).to_have_value('Черновик Б')
        p.locator(SEND).evaluate("b=>b.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))")
        switch(p,'A')
        p.locator(SEND).evaluate('b=>b.click()')
        assert p.evaluate('lab.calls.length')==6
        p.evaluate("lab.drop('A')")
        assert p.evaluate("""!document.querySelector('.side-chat-panel').innerHTML.includes('Проверка в браузере') &&
          !document.querySelector('.side-chat-panel').innerHTML.includes('Результат для Проверка')""")
        expect(p.locator(FIELD)).to_have_value('')
        toggle(p)
        expect(p.locator(FIELD)).to_have_value('Черновик Б')
        p.close()
    print('Native ABA reproduced, guarded late callbacks, shared lock, IME, replacement and revocation OK')


def quick(browser,url):
    from verify_ask import SEND as ANSWER
    for width in (1280,390):
        p=page(browser,url,width,'guarded')
        toggle(p)
        p.evaluate("lab.hold=true;lab.question('A')")
        option=p.locator(QUICK).first
        option.click()
        expect(option).to_be_disabled()
        p.evaluate("lab.select('A')")
        expect(p.locator(ANSWER)).to_be_disabled()
        p.keyboard.press('2')
        p.keyboard.press('Enter')
        assert p.evaluate('lab.calls.length')==1
        p.evaluate('lab.held.shift().resolve(false)')
        expect(p.locator(ANSWER)).to_be_enabled()
        p.locator('.ask-wrap .ask-input').nth(1).check()
        p.locator(ANSWER).click()
        p.evaluate("lab.select('M')")
        expect(option).to_be_disabled()
        first,second=p.evaluate("lab.answers.map(r=>r.ticket)")
        assert first['address']==second['address'] and first['attempt']!=second['attempt']
        assert [t['payload']['answers'][0]['selected'] for t in (first,second)]==[['Выбор A'],['Нет']]
        assert not p.evaluate("ticket=>lab.view.answerReceipt({ticket,signal:'accept'})",first)
        switch(p,'B')
        put(p,'Текст в Б')
        p.evaluate("lab.question('B')")
        p.locator(FIELD).focus()
        before=p.evaluate("lab.state()")
        p.evaluate("lab.held.shift().resolve(true)")
        assert p.evaluate("ticket=>lab.view.answerReceipt({ticket,signal:'accept'})",second)
        assert p.evaluate("lab.state()")==before
        expect(option).to_be_enabled()
        switch(p,'A')
        expect(option).to_be_disabled()
        p.get_by_role('button',name='Закрыть боковой чат').click()
        expect(p.get_by_role('button',name='Боковые чаты')).to_be_focused()
        toggle(p)
        expect(option).to_be_disabled()
        assert p.evaluate('lab.calls.length')==2
        p.close()

    p=page(browser,url,1280,'guarded')
    toggle(p)
    p.evaluate("lab.question('A')")
    # The live model may have changed before the next render. Never dispatch
    # an answer using the old request, option, permission or recipient.
    for change in ("""lab.call('A').pendingQuestion.questions.push(
                       structuredClone(lab.call('A').pendingQuestion.questions[0]))""",
                   "lab.call('A').pendingQuestion.questions[0].options[0].label='Другое'",
                   "lab.call('A').agent='web'", "lab.revision++", "lab.blocked.add('A')",
                   "lab.call('A').pending={request:'priv',turn:'A1'}"):
        p.evaluate("window.saved=document.querySelector('.side-chat-question button')")
        p.evaluate(change)
        p.evaluate("saved.click()")
        assert not p.evaluate("lab.calls.length")
        p.evaluate("""lab.call('A').pendingQuestion=null;lab.call('A').pending=null;lab.blocked.clear()
                     lab.draw();lab.question('A');saved.click()""")
        assert not p.evaluate("lab.calls.length")
    p.evaluate("""lab.call('A').messages.find(m=>m.role==='agent').text='Исправленный ответ'""")
    p.get_by_role('button',name='Отправить в основной поток').click()
    assert not p.evaluate("lab.calls.length")
    p.evaluate("lab.draw()")
    p.get_by_role('button',name='Отправить в основной поток').click()
    assert p.evaluate("lab.calls.map(c=>c[0])")==['side_chat_forward']
    p.close()
    print('Shared question opening, changed recipients, stale buttons, focus and late answers OK')


def competing(browser,url):
    from verify_ask import SEND as ANSWER
    with browser.new_context(service_workers='block',viewport={'width':1280,'height':840}) as ctx:
        def restrict(route):
            if route.request.method=='GET' and route.request.url.startswith(url):
                route.continue_()
            else:
                ERRORS.append(route.request.url)
                route.abort()
        ctx.route('**/*',restrict)
        def new(p=None):
            if p is None:
                p=ctx.new_page()
                p.set_default_timeout(5000)
                p.on('pageerror',lambda e:ERRORS.append(str(e)))
                p.goto(url+'compare.html')
            else:
                p.reload()
            p.evaluate("""async()=>{
              await (await import('./fixture.mjs')).launch('guarded')
              await (await import('./journal.mjs')).connect(lab)
              lab.question('A')
              lab.loseAck=true
            }""")
            return p
        main,side=new(),new()
        main.evaluate("lab.select('A')")
        toggle(side)
        main.locator('.ask-wrap .ask-input').nth(1).check()
        side.locator(QUICK).first.evaluate("b=>b.click()")
        main.locator(ANSWER).evaluate("b=>b.click()")
        for p in (main,side):
            p.wait_for_function("lab.changes===2")
        expect(main.locator(ANSWER)).to_be_disabled()
        expect(side.locator(QUICK).first).to_be_disabled()
        sent=main.evaluate('lab.calls')+side.evaluate('lab.calls')
        assert len(sent)==1,sent
        one,two=(p.evaluate("lab.answers[0].ticket") for p in (main,side))
        assert one['address']==two['address'] and one['payload']!=two['payload']
        reply=side.evaluate("lab.journal.read('peer')")
        assert reply['ticket']['payload']==sent[0][3]
        side=new(side)
        toggle(side)
        assert side.evaluate("lab.journal.restart()")
        expect(side.locator(QUICK).first).to_be_disabled()
        side.evaluate("lab.select('A')")
        expect(side.locator(ANSWER)).to_be_disabled()
        assert side.evaluate("async()=>lab.view.answerReceipt(await lab.journal.reconcile())")
        assert not side.evaluate("r=>lab.view.answerReceipt(r)",reply)
        side.evaluate("lab.select('M')")
        expect(side.locator(QUICK).first).to_be_disabled()
        assert side.evaluate('lab.calls.length')==0
        side=new(side)
        side.evaluate("lab.replace('A',{incarnation:'next'});lab.draw()")
        toggle(side)
        assert not side.evaluate("lab.journal.restart()")
        assert not side.evaluate("r=>lab.view.answerReceipt(r)",reply)
        expect(side.locator(QUICK).first).to_be_enabled()
    print('One answer for competing main and side clients, restart and reconciliation OK')


def demo(browser,url):
    for width in (1280,390):
        p=browser.new_page(viewport={'width':width,'height':840},service_workers='block')
        p.on('pageerror',lambda e:ERRORS.append(str(e)))
        p.on('websocket',lambda ws:ERRORS.append(ws.url))
        p.set_default_timeout(5000)
        def intercept(route):
            if route.request.url.startswith(url) and route.request.method=='GET':
                route.continue_()
            else:
                ERRORS.append(route.request.url)
                route.abort()
        p.route('**/*',intercept)
        p.goto(url)
        p.wait_for_function("document.documentElement.dataset.booted==='1'")
        main=p.locator('#composer-input')
        main.fill('Набросок в основном чате')
        toggle(p)
        expect(p.locator(QUICK)).to_have_count(2)
        p.locator(QUICK).first.click()
        expect(p.locator(QUICK)).to_have_count(0)
        put(p,'Боковая проверка')
        submit(p)
        expect(p.locator(FIELD)).to_have_value('')
        expect(p.locator('.side-chat-agent').last).to_contain_text('принято локально')
        forward=p.get_by_role('button',name='Отправить в основной поток').first
        forward.click()
        expect(forward).to_be_disabled()
        expect(p.locator('.side-chat-notice')).to_contain_text('Ответ в очереди основного потока')
        put(p,'Неотправленный текст')
        p.get_by_role('button',name='Закрыть боковой чат').click()
        expect(main).to_have_value('Набросок в основном чате')
        toggle(p)
        expect(p.locator(FIELD)).to_have_value('Неотправленный текст')
        p.locator('.side-chat-recipient').click()
        expect(main).to_have_value('Неотправленный текст')
        expect(p.locator('.side-chat-panel')).to_be_hidden()
        assert not ERRORS,ERRORS
        p.close()
    print('Exported side chat, local question, draft promotion and forward OK')


def run(browser,url):
    demo(browser,url)
    guarded(browser,url)
    quick(browser,url)
    competing(browser,url)
    total=sum(pair(browser,url,w) for w in (1280,1024,390))
    print('PASS',total,'side chat comparisons')


if __name__=='__main__':
    run_browser(build,run)
