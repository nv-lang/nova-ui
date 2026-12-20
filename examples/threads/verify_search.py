"""Full native search and split view comparisons with isolated, controllable history."""
import shutil
from playwright.sync_api import expect

from compare_preview import Pair, run_browser
from native_preview import HERE
from verify_create import page, ERRORS

MAIN='#composer-input'
FIELD='.search-field'
RESULT='.search-row'
SPLIT='.split-pane'
DRAFT='.split-form textarea'
SEND='.split-form button'
CLOSE='.split-head .icon-btn'
ACTIVE='.search-check input'


def build(root):
    shutil.copyfile(HERE/'search/browser.mjs',root/'fixture.mjs')


def start(p):
    p.keyboard.press('Control+k')


def press(key):
    return lambda p:p.keyboard.press(key)


def click(selector):
    return lambda p:p.locator(selector).click()


def type_in(selector,text):
    return lambda p:p.locator(selector).fill(text)


def pair(browser,url,width):
    check=Pair(browser,url,width)
    step=check.step
    step('independent main editor',type_in(MAIN,'Основной черновик'))
    step('Ctrl+K',start,lambda s:s['focus'][2]=='search-field' and s['requests']==[[
        '/api/thread-search?q=&scope=active&sort=relevance&dir=desc&limit=20','no-store',False]])
    step('recents',"lab.reply(-1,['A','B'],{next_cursor:'c+/?',total:3})",
         lambda s:s['pick']=='thread-search-item-A')
    step('next',press('ArrowDown'),lambda s:s['pick'].endswith('-B'))
    step('end',press('End'),lambda s:s['pick'].endswith('more_active'))
    step('page',press('Enter'),lambda s:'cursor=c%2B%2F%3F' in s['requests'][-1][0])
    step('overlapping page',"lab.reply(-1,['B','C'],{total:3})",lambda s:s['dialog'].count('data-id="B"')==1)
    step('first',press('Home'),lambda s:s['pick'].endswith('-A'))
    step('wrap',press('ArrowUp'),lambda s:s['pick'].endswith('-C'))
    step('query',type_in(FIELD,'браузер'),lambda s:len(s['requests'])==2)
    step('150ms',"lab.tick(150)",lambda s:len(s['requests'])==3)
    step('excerpt',"""lab.reply(-1,[lab.row('B','turn-2','agent','<img src=x> Браузер 🖥')])""",
         lambda s:'<mark>Браузер</mark>' in s['dialog'] and '&lt;img src=x&gt;' in s['dialog'])
    step('Tab loop backwards',press('Shift+Tab'),lambda s:s['focus'][2]=='search-sort')
    step('Tab loop forwards',press('Tab'),lambda s:s['focus'][2]=='search-field')
    step('escape',press('Escape'),lambda s:s['dialog'] is None and s['focus'][0]=='composer-input')
    step('reopen',start,lambda s:s['field']=='')
    step('failure','lab.reply(-1,[],{},500)',lambda s:not s['pick'])
    step('add archive',lambda p:p.locator(ACTIVE).nth(1).check(),lambda s:'scope=archived' in s['requests'][-1][0])
    step('active group',"lab.reply(-2,['A'])")
    step('two groups',"lab.reply(-1,['X'])",lambda s:s['dialog'].count('class="search-group"')==2)
    step('by update',lambda p:p.locator('.search-sort').select_option('updated'),
         lambda s:'sort=updated' in s['requests'][-1][0])
    step('reverse',click('.search-dir'),lambda s:'dir=asc' in s['requests'][-1][0])
    step('archive only',lambda p:p.locator(ACTIVE).first.uncheck())
    step('must keep one',lambda p:p.locator(ACTIVE).nth(1).click())
    step('short',type_in(FIELD,'Б'))
    step('short response','lab.tick(150);lab.reply(-1)')
    step('no matches',type_in(FIELD,'Без совпадений'))
    step('empty response','lab.tick(150);lab.reply(-1)')
    step('archived query',type_in(FIELD,'Архив'))
    step('read archive',"lab.tick(150);lab.reply(-1,['X'])")
    step('archived result',press('Control+Enter'),
         lambda s:s['split']['id']=='X' and not s['edit'] and not s['send'])
    step('close split',click(CLOSE),lambda s:s['hidden'] and s['main']=='Основной черновик')
    step('keep preferences',start,lambda s:'sort=updated&dir=asc' in s['requests'][-1][0])
    step('add active',lambda p:p.locator(ACTIVE).first.check())
    step('active only',lambda p:p.locator(ACTIVE).nth(1).uncheck())
    step('still indexing',"lab.reply(-1,['A'],{pending:2})")
    step('retry after 400ms','lab.tick(400)')
    step('history match',"""lab.ui.historyPending.add('A');lab.reply(-1,[
             lab.row('A','turn-5','user','Что произошло на шаге?'),'B'])""")
    step('hit beside main',lambda p:p.locator(FIELD).press('Control+Enter'),lambda s:s['split']=={
         'id':'A','turn':'turn-5','role':'user','scrolled':True} and
         s['calls'][-1]==['history','A'] and s['edit'] and not s['send'] and s['scroll'][1]>0)
    step('write during load',type_in(DRAFT,'  Ответ A  '))
    step('load complete',"lab.ui.historyPending.delete('A');lab.draw()",lambda s:s['edit'] and s['send'])
    step('send refused',lambda p:(p.evaluate('lab.accept=false'),click(SEND)(p)),
         lambda s:s['calls'][-1]==['send','A','Ответ A',[],False,True] and s['other']=='  Ответ A  ')
    step('send accepted',lambda p:(p.evaluate('lab.accept=true'),p.locator(SEND).press('Enter')),
         lambda s:s['other']=='')
    step('busy',lambda p:(p.evaluate("lab.session('A').state='answering';lab.draw()"),type_in(DRAFT,'В очередь')(p)))
    step('busy queue',click(SEND),lambda s:s['calls'][-1]==['queue','A','В очередь',[],True])
    step('pending question',lambda p:(p.evaluate("""lab.session('A').state='done'
        lab.event('A','question_request',{turn:'turn-17',request:'req',
          questions:[{question:'Выбор',options:[{label:'Да'}]}]});lab.draw()"""),type_in(DRAFT,'Отложено')(p)))
    step('question queue',click(SEND),lambda s:s['calls'][-1]==['queue','A','Отложено',[],True])
    step('split draft',type_in(DRAFT,'Черновик рядом'))
    step('scroll up',"document.querySelector('.split-feed').scrollTop=22",lambda s:s['scroll'][1]==22)
    step('another search',start)
    step('other pane',"lab.reply(-1,[lab.row('B','turn-2'),'C'])")
    step('other target',press('Control+Enter'),lambda s:s['other']=='' and s['split']['id']=='B')
    step('line feed',lambda p:(type_in(DRAFT,'Черновик Б')(p),p.keyboard.press('Enter')),
         lambda s:s['other']=='Черновик Б\n')
    step('search again',start)
    step('A again',"lab.reply(-1,['A','B'])")
    step('draft restored',press('Control+Enter'),lambda s:s['other']=='Черновик рядом' and s['main']=='Основной черновик')
    step('close',click(CLOSE))
    step('empty target',start)
    step('no messages',"lab.reply(-1,['C'])")
    step('blank split',press('Control+Enter'),lambda s:s['split']['id']=='C' and not s['other'])
    step('open in main',click('.split-head .link-btn'),lambda s:s['selected']=='C' and s['hidden'])
    step('select result',start)
    step('results with title',"lab.reply(-1,['M','cold'])")
    step('mouse activation',click('.search-row[data-id="M"]'),
         lambda s:s['main']=='Основной черновик' and s['calls'][-1]==['select','M'])
    step('index pending',start)
    step('only cold',"lab.reply(-1,['cold'])")
    step('wait for index',press('Enter'),lambda s:s['awaiting']=='cold' and s['selected']=='M')
    return check.finish()


def deadlines(browser,url):
    for mode in ('original','guarded'):
        for archive_first in (True,False):
            p=page(browser,url,1024,mode)
            start(p)
            p.locator(ACTIVE).nth(1).check()
            ack="lab.reply(1,['A'])"
            pending="lab.reply(2,[],{},503)"
            p.evaluate(pending if archive_first else ack)
            p.evaluate(ack if archive_first else pending)
            expected=0 if mode=='original' and archive_first else 1
            assert p.evaluate('lab.tasks.size')==expected
            assert p.evaluate('lab.tick(400)')==expected
            requests=p.evaluate('lab.state().requests')
            assert len(requests)==3+expected
            if expected:
                assert 'scope=archived' in requests[-1][0] and requests[-1]==requests[2]
                p.evaluate("lab.reply(-1,[],{},503)")
                assert p.evaluate('lab.tasks.size')==1
                p.evaluate("window.expired=Array.from(lab.tasks.values())[0].fn;true")
                p.locator(FIELD).press('Escape')
                p.evaluate('expired()')
                assert not p.evaluate('lab.tasks.size'),(mode,archive_first,p.evaluate('[lab.tasks.size,lab.state().requests]'))
                assert p.evaluate('lab.requests.length')==4
            p.close()

    p=page(browser,url,1024,'guarded')
    start(p)
    p.locator(ACTIVE).nth(1).check()
    p.evaluate("lab.reply(1,[],{},503)")
    p.evaluate("lab.reply(2,[],{},503)")
    assert p.evaluate("lab.tick(400)") == 2
    p.evaluate("lab.reply(4,['X'])")
    p.evaluate("lab.reply(3,['A'])")
    assert p.evaluate('lab.tasks.size')==0
    assert p.evaluate('lab.state().pick')=='thread-search-item-X'
    p.close()
    print('Native 503 retry lost after active results. Independent waits, reverse order, close OK')


def stale(browser,url):
    p=page(browser,url,1024,'guarded')
    def query(text):
        p.locator(FIELD).fill(text)
        assert p.evaluate("lab.tick(150)")==1
    start(p)
    query('Поиск')
    p.evaluate("lab.reply(-1,['A'],{next_cursor:'c1'})")
    p.locator('.search-more').click()
    previous=p.evaluate("lab.requests.length-1")
    query('Другое')
    p.locator(FIELD).press('Escape')
    start(p)
    query('Поиск')
    p.evaluate("lab.reply(-1,['A'],{next_cursor:'c1'})")
    p.locator('.search-more').click()
    assert p.evaluate('i=>lab.requests[i].signal.aborted && lab.requests[i].url===lab.requests.at(-1).url',previous)
    p.evaluate("lab.reply(-1,['B','A','B'],{pending:1,next_cursor:'c2'})")
    p.locator(FIELD).press('ArrowDown')
    before=p.evaluate('lab.state()')
    assert p.evaluate('lab.tasks.size')==1
    p.evaluate("i=>lab.reply(i,['C'],{next_cursor:'old'})",previous)
    p.evaluate("i=>lab.reply(i+1,[],{},503)",previous)
    assert p.evaluate('lab.state()')==before
    assert p.evaluate('lab.tasks.size')==1
    expect(p.locator(RESULT)).to_have_count(2)
    expect(p.locator(RESULT+'[data-id=B]')).to_have_count(1)
    p.evaluate("window.oldTimer=Array.from(lab.tasks.values())[0].fn;true")
    p.locator('.search-more').click()
    assert p.evaluate("lab.tasks.size")==0
    last=p.evaluate('lab.requests.length')
    p.evaluate("oldTimer();lab.reply(-1,['C'],{next_cursor:'c1'})")
    expect(p.locator(RESULT)).to_have_count(3)
    expect(p.locator('.search-more')).to_have_count(0)
    assert p.evaluate('lab.requests.length')==last
    # A promise may be inside response.json when the dialog closes.
    query('Ожидание')
    p.evaluate("""lab.requests.at(-1).resolve({ok:true,status:200,
      json:()=>new Promise(resolve=>{window.oldJSON=resolve})})""")
    # Keep the cursor off rows exposed when the dialog closes.
    p.mouse.move(1,1)
    p.keyboard.press('Escape')
    start(p)
    p.evaluate("lab.reply(-1,['A'])")
    before=p.evaluate("lab.state()")
    p.evaluate("oldJSON({items:[lab.row('B')],pending:5})")
    assert p.evaluate("lab.state()")==before and not p.evaluate('lab.tasks.size')
    item=p.locator(RESULT).first
    item.evaluate("el=>{window.previous=el}")
    p.evaluate("lab.session('A').incarnation='v2'")
    item.click()
    assert not p.evaluate('lab.calls.length')
    p.locator(FIELD).press('Control+Enter')
    assert not p.evaluate('lab.calls.length')
    query('Обсуждение')
    p.evaluate("""previous.click();lab.reply(-1,[
      {...lab.row('A'),incarnation:'v1'},{...lab.row('B'),project_id:'p'},lab.row('A')])""")
    expect(p.locator(RESULT)).to_have_count(1)
    assert not p.evaluate("lab.calls.length")
    p.evaluate("lab.blocked.add('A')")
    p.locator(FIELD).press('Control+Enter')
    assert not p.evaluate('lab.calls.length')
    p.evaluate("lab.revoke('A')")
    expect(p.locator('.search-layer')).to_have_count(0)
    assert p.evaluate("""()=>{const popup=lab.search.dialog, data=popup.state()
        return !popup.dialog.textContent.includes('Обсуждение клиента') &&
          data.query==='' && data.byScope.active.items.length===0 && data.byScope.archived.items.length===0}""")
    assert not p.evaluate('lab.calls.length')
    p.close()
    p=page(browser,url,1280,'guarded')
    start(p)
    p.evaluate("lab.reply(-1,['A'])")
    field=p.locator(FIELD)
    field.evaluate("e=>e.dispatchEvent(new CompositionEvent('compositionstart'))")
    p.keyboard.press('Control+Enter')
    assert not p.evaluate("lab.calls.length")
    field.evaluate("e=>e.dispatchEvent(new CompositionEvent('compositionend'))")
    for attrs in ('repeat:true','keyCode:229','isComposing:true'):
        field.evaluate("e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,ctrlKey:true,"+attrs+"}))")
        assert not p.evaluate("lab.calls.length")
    field.evaluate("""e=>{
      for(let i=0;i<2;i++) e.dispatchEvent(new KeyboardEvent('keydown',{
        key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}))
    }""")
    assert p.evaluate("lab.calls")==[['history','A']]
    p.close()
    print('Search reopening, stale JSON, page overlap, repeated cursor, IME, permissions and scope OK')


def beside(p,id,turn='turn-4',role='agent'):
    start(p)
    p.evaluate("""([id,turn,role])=>lab.reply(-1,[lab.row(id,turn,role)])""",[id,turn,role])
    p.locator(FIELD).press('Control+Enter')
    expect(p.locator(SPLIT)).to_be_visible()
    assert p.evaluate("lab.ui.split.id")==id


def split_tails(browser,url):
    for mode in ('original','guarded'):
        p=page(browser,url,1280,mode)
        beside(p,'A')
        keep=p.evaluate("""()=>{
          const feed=document.querySelector('.split-feed')
          const match=window.match=feed.querySelector('[data-hit=true]')
          const node=window.textNode=document.createTreeWalker(match.querySelector('.prose'),4).nextNode()
          getSelection().setBaseAndExtent(node,9,node,0)
          window.locate=()=>[match.isConnected,getSelection().toString(),getSelection().anchorNode===textNode,
              getSelection().anchorOffset,getSelection().focusOffset,match.getBoundingClientRect().top]
          return locate()
        }""")
        assert keep[1].startswith('История A') and keep[2] and keep[3:5]==[9,0],keep
        before=p.evaluate('lab.state().scroll')
        p.evaluate("""lab.session('A').state='answering'
            lab.queue.A=[{id:'old',text:'Первый'},{id:'next',text:'Второй'}];lab.draw()""")
        wanted=mode=='guarded'
        expect(p.locator('.split-pending')).to_have_count(int(wanted))
        expect(p.locator('.split-queued')).to_have_count(2 if wanted else 0)
        assert p.evaluate('lab.state().scroll')==before
        assert p.evaluate('locate()')==keep
        if wanted:
            p.evaluate("lab.queue.A.reverse();lab.draw()")
            expect(p.locator('.split-queued').first).to_contain_text('Второй')
            p.evaluate("lab.session('A').state='done';lab.queue.A.shift();lab.draw()")
            expect(p.locator('.split-pending')).to_have_count(0)
            expect(p.locator('.split-queued')).to_have_count(1)
            expect(p.locator('.split-queued')).to_contain_text('Первый')
            assert p.evaluate('locate()')==keep
            p.evaluate("""()=>{
              const s=lab.session('A')
              s.messages=Array.from({length:5},(_,i)=>({role:'agent',key:'earlier'+i,turn:'other'+i,
                status:'done',text:'Ранее '+i})).concat(s.messages)
              lab.draw()
            }""")
            after=p.evaluate('locate()')
            # scrollTop is integral at device scale 1. Prepending five rows
            # adds a fractional CSS height. Verify the closest attainable top.
            assert after[:-1]==keep[:-1],(keep,after)
            assert abs(after[-1]-keep[-1])<=0.5,(keep,after)
            assert p.evaluate("Number.isInteger(document.querySelector('.split-feed').scrollTop)")
            assert p.evaluate('lab.state().scroll[1]')>before[1]
            p.evaluate("""document.querySelector('.split-feed').scrollTop=73
                lab.session('A').messages.at(-1).text+=' Продолжение';lab.draw()""")
            assert p.evaluate("lab.state().scroll")[:2]==[before[0],73],(p.evaluate("lab.state().scroll"),before)
            assert p.evaluate("lab.ui.split.scrolled")
        p.close()
    print('Original missing tail refresh reproduced. Selection, anchor and one jump verified')


def split_guard(browser,url):
    for width in (1280,390):
        p=page(browser,url,width,'guarded')
        p.locator(MAIN).fill('Текст в основном чате')
        p.evaluate("""document.querySelector('.log').scrollTop=120
           lab.ui.historyPending.add('A');lab.ui.historyPending.add('B');lab.draw()""")
        beside(p,'A')
        p.locator(DRAFT).fill('Текст A')
        beside(p,'B')
        p.locator(DRAFT).fill('Текст Б')
        p.locator(DRAFT).evaluate("e=>e.setSelectionRange(1,4,'backward')")
        visible=p.evaluate('lab.state()')
        assert not p.evaluate("lab.publish(0,'Старый ответ A')")
        assert p.evaluate("lab.state()")==visible
        assert p.evaluate("lab.publish(1,'Получена история Б')")
        assert not p.evaluate("lab.publish(1,'Ещё раз')")
        expect(p.locator('.split-feed')).to_contain_text('Получена история Б')
        expect(p.locator(DRAFT)).to_have_value('Текст Б')
        expect(p.locator(DRAFT)).to_be_focused()
        expect(p.locator(SEND)).to_be_enabled()
        beside(p,'A')
        assert not p.evaluate("lab.publish(0,'Запоздалый ответ A')")
        assert p.evaluate("lab.publish(2,'Новый ответ A')")
        expect(p.locator('.split-feed')).to_contain_text('Новый ответ A')
        expect(p.locator('.split-feed')).not_to_contain_text('Запоздалый ответ A')
        expect(p.locator(DRAFT)).to_have_value('Текст A')
        p.evaluate("lab.hold=true")
        click(SEND)(p)
        click(SEND)(p)
        p.locator(DRAFT).fill('Правка')
        p.locator(DRAFT).fill('Текст A')
        beside(p,'B')
        p.locator(DRAFT).focus()
        before=p.evaluate('lab.state()')
        p.evaluate('lab.held.shift().resolve(true)')
        assert p.evaluate('lab.state()')==before
        beside(p,'A')
        expect(p.locator(DRAFT)).to_have_value('Текст A')
        assert p.evaluate("lab.calls.filter(c=>c[0]==='send').length")==1
        click(SEND)(p)
        p.evaluate("lab.held.shift().reject(new Error('lost'))")
        expect(p.locator(SEND)).to_be_disabled()
        assert p.evaluate("lab.lost.length")==1
        p.locator(DRAFT).fill('Следующая версия')
        p.evaluate('lab.lost[0].resolve(true);lab.lost[0].resolve(true)')
        expect(p.locator(SEND)).to_be_enabled()
        expect(p.locator(DRAFT)).to_have_value('Следующая версия')
        click(CLOSE)(p)
        expect(p.locator(MAIN)).to_have_value('Текст в основном чате')
        expect(p.locator(MAIN)).to_be_focused()
        assert not p.evaluate("lab.publish(4,'Ответ после закрытия')")
        beside(p,'M','turn-4')
        expect(p.locator(DRAFT)).to_have_value('')
        p.locator(DRAFT).fill('Другое поле того же потока')
        p.locator(MAIN).fill('Отдельная правка')
        expect(p.locator(DRAFT)).to_have_value('Другое поле того же потока')
        click(CLOSE)(p)
        expect(p.locator(MAIN)).to_have_value('Отдельная правка')
        beside(p,'A')
        expect(p.locator(DRAFT)).to_have_value('Следующая версия')
        click(SEND)(p)
        p.evaluate("lab.session('A').incarnation='next';lab.draw()")
        expect(p.locator(DRAFT)).to_have_value('')
        p.locator(DRAFT).fill('Новый экземпляр')
        p.evaluate('lab.held.shift().resolve(true)')
        expect(p.locator(DRAFT)).to_have_value('Новый экземпляр')
        assert not p.evaluate("lab.publish(6,'Предыдущая регистрация')")
        p.evaluate("lab.blocked.add('A')")
        click(SEND)(p)
        click('.split-head .link-btn')(p)
        assert p.evaluate("lab.ui.selected==='M' && lab.held.length===0")
        p.evaluate("lab.revoke('A')")
        expect(p.locator(DRAFT)).to_have_value('')
        expect(p.locator(SPLIT)).to_be_hidden()
        assert p.evaluate("""!document.querySelector('.split-pane').innerHTML.includes('История A')""")
        expect(p.locator(MAIN)).to_have_value('Отдельная правка')
        p.close()
    print('Fresh history only, independent drafts, shared submit lock, late receipt, focus and revoke OK')


def boundaries(browser,url):
    # Revocation and a new session cut off all outstanding reads.
    p=page(browser,url,1280,'guarded')
    start(p)
    p.evaluate("lab.reply(-1,['A'],{next_cursor:'read'})")
    click('.search-more')(p)
    p.evaluate("""lab.generation='other-user';lab.revision++
        lab.search.dialog.invalidate()
        lab.reply(-1,[lab.row('A','turn-4','agent','Предыдущий аккаунт')],{pending:7})""")
    assert not p.evaluate('lab.tasks.size')
    assert p.evaluate("!lab.search.dialog.dialog.textContent.includes('Предыдущий аккаунт')")
    start(p)
    p.evaluate("lab.setup('a:b','Служебный идентификатор');lab.setup('a_b','Другой идентификатор')")
    p.evaluate("lab.reply(-1,['a:b','a_b'])")
    assert p.evaluate("""()=>{
      const list=document.querySelectorAll('.search-row')
      return list.length===2 && list[0].id!==list[1].id}""")
    p.keyboard.press('ArrowDown')
    assert p.evaluate("""document.querySelector('.search-field').getAttribute('aria-activedescendant')
      ===document.querySelector('[data-id=a_b].search-row').id""")
    p.keyboard.press('Enter')
    assert p.evaluate("lab.ui.selected==='a_b'")
    p.close()

    # Returning focus is synchronous and can revoke a row before navigation.
    p=page(browser,url,1280,'guarded')
    p.locator(MAIN).focus()
    start(p)
    p.evaluate("lab.reply(-1,['A'])")
    p.locator(MAIN).evaluate("e=>e.addEventListener('focus',()=>lab.blocked.add('A'),{once:true})")
    p.keyboard.press('Control+Enter')
    assert p.evaluate("lab.blocked.has('A') && !lab.ui.split && lab.calls.length===0")
    p.close()
    print('Account change, colliding DOM IDs and revocation during focus return OK')


def demo(browser,url):
    for width in (1280,1024,390):
        p=page(browser,url,width,demo=True)
        p.locator(MAIN).fill('Мой текст')
        start(p)
        p.locator(FIELD).fill('идентификатор привязан')
        hit=p.locator('.search-row[data-id="chat"]')
        expect(hit).to_be_visible()
        expect(hit.locator('.search-row-text mark')).to_have_count(2)
        p.keyboard.press('Control+Enter')
        expect(p.locator('.split-message[data-hit="true"]')).to_have_count(1)
        expect(p.locator('.split-message[data-hit="true"]')).to_contain_text('Идентификатор привязан')
        expect(p.locator(MAIN)).to_have_value('Мой текст')
        p.locator(DRAFT).fill('Вторая панель')
        click(SEND)(p)
        expect(p.locator(DRAFT)).to_have_value('')
        click(CLOSE)(p)
        expect(p.locator(MAIN)).to_have_value('Мой текст')
        expect(p.locator(MAIN)).to_be_focused()
        assert not ERRORS,ERRORS
        p.close()
    print('Exported local history search and split send OK')


def run(browser,url):
    deadlines(browser,url)
    stale(browser,url)
    boundaries(browser,url)
    split_tails(browser,url)
    split_guard(browser,url)
    demo(browser,url)
    total=sum(pair(browser,url,w) for w in (1280,1024,390))
    print('PASS',total,'history search and split comparisons')


if __name__=='__main__':
    run_browser(build,run)
