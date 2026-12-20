"""Task draft, legacy preparation and task card on the pinned view in Chromium."""
import subprocess
from playwright.sync_api import expect
from compare_preview import run_browser, Pair
from native_preview import HERE
from verify_create import page, ERRORS
from verify_rail import build as build_rail

CARD='.task-draft-card'
EDITOR=CARD+' textarea'
SAVE=CARD+' .route-btn:not(.primary):not(.task-check)'
START=CARD+' .primary'
CLOSE='.task-close-btn'
YES='.confirm-ok'
NO='.confirm-cancel'
REVIEW='.task-check'
NUMBER='button.task-no'
TITLE='Проверить список файлов и сохранить выбранную ветку.'


# Immutable module bytes from this exact fixture build, shared only by
# the synthetic race tests. Parity and exported pages go through HTTP.
_modules={}


def build(root):
    build_rail(root)
    _modules.clear()
    for file in (root/'assets').rglob('*'):
        if file.suffix in ('.js','.mjs') and file.is_file():
            _modules[file.relative_to(root).as_posix()]=file.read_bytes()
    out=root/'task-reference'
    out.mkdir()
    subprocess.run(['node','--input-type=module','-e',
                    "import {createTaskReference} from './native.mjs'; createTaskReference(process.env.CANOPUS,process.argv[1])",
                    str(out)],check=True,cwd=HERE/'task/reference',timeout=60)
    (root/'fixture.mjs').write_text("""import {taskExample} from './task-example.mjs'
import {railHost} from './rail-reference/rail-reference.mjs'
import {taskHost} from './task-reference/task-reference.mjs'
export async function launch(mode) {
  const {createView}=await import(mode==='original'?'./original/view.js':'./native/view.js')
  window.lab=await taskExample({createView,reference:railHost,taskHost,guarded:mode==='guarded'})
  const read=lab.state
  lab.state=()=>{
    const field=document.querySelector('.task-draft-card textarea')
    return {...read(),draft:field.value,dialog:document.querySelector('.confirm-dialog')?.outerHTML??''}
  }
  window.task=lab.task
  window.snapshot=()=>task.get()?.state()
}""",encoding='utf-8',newline='\n')

def click(selector):
    return lambda p:p.locator(selector).click()


def choose_thread(p,trace):
    row=p.locator('.session-item[data-thread-menu-id="'+trace+'"]')
    if not row.is_visible() and p.locator('.chat-back').is_visible():
        p.locator('.chat-back').click()
    row.click()


def select(p,trace):
    choose_thread(p,trace)
    p.evaluate('task.ready()')


def parity(b,u,width,protected=True):
    pair=Pair(b,u,width)
    if protected:
        pair.pages[1].close()
        pair.pages[1]=page(b,u,width,'guarded')
    step=pair.step
    step('initial','undefined')
    step('edit',lambda p:p.locator(EDITOR).fill('Исправить карточку\nв примере.'))
    step('selection',"""{
      const field=document.querySelector('.task-draft-card textarea')
      field.focus();field.setSelectionRange(2,9,'backward')
    }""")
    step('conflict',"task.update({manual:'Изменено в другом окне'})")
    step('confirm replacing',click(SAVE))
    step('keep',click(NO))
    step('restore',lambda p:p.locator(EDITOR).fill('Изменено в другом окне'))
    step('start',click(START))
    step('cancel',click(NO))
    step('legacy',lambda p:select(p,'legacy'))
    step('propose legacy',click(START))
    step('cancel legacy',click(NO))
    step('task',lambda p:select(p,'b'))
    step('details',click(NUMBER))
    if not protected:
        step('direct close on reference port only',click(CLOSE),
             lambda s:s['calls'][-1][0]=='route_task_close' and s['calls'][-1][-1]=={})
        step('manual again',lambda p:select(p,'s'))
        step('new save',lambda p:p.locator(EDITOR).fill('Обновлено'))
        step('write',click(SAVE),lambda s:s['calls'][-1][0]=='task_draft_save')
    return pair.finish()

def fixture_get(url):
    def serve(route):
        request=route.request
        if request.url.startswith(url) and request.method=='GET' and request.resource_type=='script':
            data=_modules.get(request.url[len(url):])
            if data is not None:
                route.fulfill(content_type='text/javascript',body=data)
                return
        route.continue_()
    return serve


def opened(b,u,width):
    p=page(b,u,width,'guarded',fixture_get=fixture_get(u))
    expect(p.locator(EDITOR)).to_have_value(TITLE)
    expect(p.locator(START)).to_be_enabled()
    return p


def wait(p,state):
    p.wait_for_function('state=>snapshot()?.state===state',arg=state)
    assert not p.evaluate('task.errors') and not ERRORS, ERRORS


def confirm(p,button=START):
    p.locator(button).click()
    p.locator(YES).click()


def saved_and_started(b,u,width):
    p=opened(b,u,width)
    text='Новая задача\nСохранить «это» и <порядок> 🙂'
    p.locator(EDITOR).fill(text)
    p.locator(SAVE).click()
    wait(p,'WaitingChange')
    assert p.evaluate('lab.sent.find(e=>e.kind==="task_draft_save").input')==dict(base=TITLE,text=text)
    assert p.evaluate('task.finish(0)')=='Completed'
    expect(p.locator(EDITOR)).to_have_value(text)
    expect(p.locator(SAVE)).to_be_disabled()
    confirm(p)
    wait(p,'Waiting')
    assert p.evaluate('lab.sent.find(e=>e.kind==="task_draft_start").input')==dict(base=text,legacy=False,confirmed=True)
    assert p.evaluate('task.receipt(1,{accepted:false,turn:""})')=='Wait'
    assert p.evaluate('task.finish(1)')=='Started'
    assert p.evaluate('snapshot().turn')
    expect(p.locator(NUMBER)).to_be_hidden()
    expect(p.locator(CARD)).to_be_hidden()
    p.evaluate('task.showCard()')
    expect(p.locator(NUMBER)).to_have_text('038')
    p.locator(NUMBER).click()
    expect(p.locator(CLOSE)).to_be_enabled()
    p.locator(CLOSE).click()
    p.locator(NO).click()
    assert p.evaluate('task.commands.length')==2
    confirm(p,CLOSE)
    wait(p,'WaitingChange')
    assert p.evaluate('task.finish(2)')=='Completed'
    expect(p.locator(CLOSE)).to_have_count(0)
    assert p.evaluate('task.effects.map(e=>[e.intent, e.task, !!e.turn])')==[
        ['Save',None,False],['Start',None,True],['Close','task-s',False]]
    assert p.evaluate('new Set(task.commands.map(x=>x.command.id)).size')==3
    assert p.evaluate('lab.sent.filter(e=>e.kind==="route_task_close").map(e=>e.input)')==[{}]
    assert not ERRORS, ERRORS
    p.close()


def reopen(p,url):
    p.goto(url+'compare.html')
    p.evaluate("async ()=>(await import('./fixture.mjs')).launch('guarded')")


def restore(b,u,width):
    for intent in ['Save','Start','Leave','Close']:
        p=opened(b,u,width)
        if intent=='Save':
            p.locator(EDITOR).fill('Правка')
            p.locator(SAVE).click()
        elif intent=='Start':
            confirm(p)
        elif intent=='Leave':
            select(p,'legacy')
            expect(p.locator(EDITOR)).to_be_hidden()
            expect(p.locator(START)).to_have_text('Перейти к выполнению')
            confirm(p)
        else:
            select(p,'b')
            p.locator(NUMBER).click()
            confirm(p,CLOSE)
        wait(p,'Waiting' if intent=='Start' else 'WaitingChange')
        original=p.evaluate('task.commands[0].command')
        assert p.evaluate('task.finish(0,"Commit",false)')==('Checking' if intent=='Start' else 'CheckingChange')
        assert p.evaluate('task.effects.length')==1
        if intent=='Leave':
            assert p.evaluate('lab.sent.find(e=>e.kind==="task_draft_start").input')==dict(
                base=None,legacy=True,confirmed=True)
            assert p.evaluate('task.effects[0].turn') is None
        reopen(p,u)
        if intent in ['Leave','Close']:
            select(p,'legacy' if intent=='Leave' else 'b')
        wait(p,'Checking' if intent=='Start' else 'CheckingChange')
        assert p.evaluate('snapshot().id')==original['id']
        p.locator(REVIEW).click()
        wait(p,'Started' if intent=='Start' else 'Completed')
        assert p.evaluate('[task.commands.length,task.effects.length]')==[0,0]
        if intent=='Save':
            expect(p.locator(EDITOR)).to_have_value('Правка')
            expect(p.locator(START)).to_be_enabled()
        else:
            expect(p.locator(CARD)).to_be_hidden()
        p.close()


def conflict(b,u,width):
    p=opened(b,u,width)
    p.locator(EDITOR).fill('Мой текст')
    p.evaluate('task.update({manual:"Внешний текст"})')
    expect(p.locator(CARD+' .muted')).to_contain_text('другом окне')
    p.locator(SAVE).click()
    p.evaluate('task.update({manual:"Новая база"});task.update({manual:"Внешний текст"})')
    expect(p.locator(YES)).to_have_count(0)
    p.evaluate('task.get().settled()')
    assert p.evaluate('task.commands.length')==0
    confirm(p,SAVE)
    wait(p,'WaitingChange')
    p.locator(EDITOR).fill('Новая правка')
    assert p.evaluate('task.finish()')=='Completed'
    expect(p.locator(EDITOR)).to_have_value('Новая правка')
    assert p.evaluate('snapshot().dirty && snapshot().conflict')
    assert p.evaluate('task.commands[0].command.base')=='Внешний текст'
    assert p.evaluate('task.commands[0].command.text')=='Мой текст'
    p.close()

def editing(b,u,width):
    for mode in ['base','lost','composition','selection']:
        p=opened(b,u,width)
        e=p.locator(EDITOR)
        e.press('End')
        p.keyboard.insert_text('X')
        p.locator(SAVE).click()
        wait(p,'WaitingChange')
        e.press('End')
        if mode=='composition':
            cdp=p.context.new_cdp_session(p)
            cdp.send('Input.imeSetComposition',dict(text='試作',selectionStart=2,selectionEnd=2))
        elif mode=='selection':
            e.fill('Другая правка 🙂\nСтрока два')
            e.evaluate("e=>e.setSelectionRange(3,9,'backward')")
        else:
            e.press('Backspace')
            expect(e).to_have_value(TITLE)
        e.evaluate("e=>{window.originalEditor=e}")
        position="e=>[e.value,e.selectionStart,e.selectionEnd,e.selectionDirection,e.scrollTop]"
        before=e.evaluate(position)
        lost=mode=='lost'
        assert p.evaluate('reply=>task.finish(0,"Commit",reply)',not lost)==('CheckingChange' if lost else 'Completed')
        assert e.evaluate('e=>e===window.originalEditor && e===document.activeElement'),mode
        assert e.evaluate(position)==before,mode
        if lost:
            p.locator(REVIEW).click()
            wait(p,'Completed')
            assert e.evaluate(position)==before
        if mode=='composition':
            expect(e).to_have_value(TITLE+'X試作')
            p.evaluate('document.querySelector(".task-draft-card .primary").click()')
            expect(p.locator(YES)).to_have_count(0)
            cdp.send('Input.insertText',dict(text='試作'))
            expect(e).to_have_value(TITLE+'X試作')
        assert p.evaluate('snapshot().dirty && snapshot().conflict'),mode
        assert p.evaluate('[task.source().manual,task.commands.length,task.effects.length]')==[TITLE+'X',1,1]
        expect(p.locator(START)).to_be_disabled()
        expect(p.locator(SAVE)).to_be_enabled()
        p.locator(SAVE).click()
        expect(p.locator(YES)).to_be_visible()
        p.locator(NO).click()
        p.close()

def provisional(b,u,width):
    p=opened(b,u,width)
    confirm(p)
    wait(p,'Waiting')
    expect(p.locator(EDITOR)).to_be_disabled()
    p.evaluate('''async()=>{
      const event={kind:'message_delivery',input:{accepted:true,client_id:snapshot().id,turn:'alien'}}
      await task.get().receive({...event,trace:'b'})
      await task.receipt(0,{accepted:false,turn:''})
      await task.get().receive({trace:'s',kind:'error',input:{code:'task_draft_refused'}})
    }''')
    wait(p,'Waiting')
    p.evaluate('task.receipt(0,{accepted:true,budget_queued:true,turn:""})')
    wait(p,'Deferred')
    expect(p.locator(START)).to_be_disabled()
    p.evaluate('task.get().lost(snapshot().id)')
    wait(p,'Checking')
    p.locator(REVIEW).click()
    p.evaluate('task.get().settled()')
    wait(p,'Checking')
    p.evaluate('task.receipt(0,{accepted:false,not_sent:true,turn:""})')
    wait(p,'Refused')
    expect(p.locator(EDITOR)).to_be_enabled()
    expect(p.locator(START)).to_be_enabled()
    confirm(p)
    wait(p,'Waiting')
    assert p.evaluate('task.receipt(0,{accepted:true,turn:"old"})')=='Drop'
    assert p.evaluate('task.commands.length')==2
    p.close()


def stale_consent(b,u,width):
    p=opened(b,u,width)
    for change in ['task.update({manual:"B"}); task.update({manual:original})',
                   'task.update({route:"interactive"});task.update({route:"planning"})',
                   'lab.select("b");lab.select("s")',
                   'lab.place("B");lab.place("A");lab.set({opening:lab.meta.opening+1})',
                   'lab.set({registration:"new",instance:"new"})',
                   'lab.set({grant:lab.meta.grant+1})',
                   'lab.set({access:"Denied"})']:
        p.locator(START).click()
        p.evaluate('{const original=task.source().manual;'+change+'}')
        if p.locator(YES).count():
            p.locator(YES).click()
        p.evaluate('task.ready()')
        p.evaluate('task.get()?.settled()')
        assert p.evaluate('task.commands.length')==0,change
    expect(p.locator(CARD)).to_be_hidden()
    expect(p.locator(EDITOR)).to_have_value('')
    assert not ERRORS, ERRORS
    p.close()


def stale_close(b,u,width):
    p=opened(b,u,width)
    select(p,'b')
    p.locator(NUMBER).click()
    expect(p.locator(CLOSE)).to_be_enabled()
    p.locator(CLOSE).click()
    p.evaluate('task.update({task:{...task.source().task,id:"replacement",opening:2}})')
    if p.locator(YES).count():
        p.locator(YES).click()
    p.evaluate('task.get().settled()')
    assert p.evaluate('task.commands.length')==0
    assert p.evaluate('lab.reader.state("details").state')=='Draining'
    p.evaluate('lab.push(lab.details(97,"Старая задача","active"))')
    assert p.evaluate('lab.reader.state("details").state')=='Waiting'
    expect(p.locator('#rail')).not_to_contain_text('Старая задача')
    p.evaluate('lab.push(lab.details(98,"Текущая задача","active"))')
    expect(p.locator('#rail')).to_contain_text('Текущая задача')
    confirm(p,CLOSE)
    wait(p,'WaitingChange')
    p.evaluate('task.update({task:{...task.source().task,id:"third",opening:3}})')
    p.evaluate('task.finish()')
    assert p.evaluate('task.source().task.id')=='third'
    assert p.evaluate('task.source().task.state')=='active'
    assert p.evaluate('task.effects.length')==0
    p.evaluate('''{
      task.update({task:{...task.source().task,state:"ready",closeable:false}})
      lab.push(lab.details(99,"Устаревшая карточка","active"))
      lab.push(lab.details(100,"Новая карточка со старым статусом","active"))
    }''')
    assert p.locator('.task-close-btn:enabled').count()==0
    p.close()


def detail_status(b,u,width):
    for status in ['done','ready','bogus','', 'running']:
        p=opened(b,u,width)
        select(p,'b')
        p.locator(NUMBER).click()
        p.locator(CLOSE).click()
        expect(p.locator(YES)).to_be_visible()
        p.evaluate('status=>lab.push(lab.details(97,"UNVERIFIED",status))',status)
        if status=='running':
            expect(p.locator(YES)).to_be_visible()
            expect(p.locator('#rail')).to_contain_text('UNVERIFIED')
            p.locator(NO).click()
        else:
            expect(p.locator(YES)).to_have_count(0)
            expect(p.locator('#rail')).to_contain_text('требуют сверки')
            expect(p.locator('#rail')).not_to_contain_text('UNVERIFIED')
            expect(p.locator(CLOSE)).to_have_count(0)
            assert p.evaluate('snapshot().actions.Close')=='Invalid'
            p.evaluate('lab.reader.request("details"); lab.push(lab.details(98,"VERIFIED","active"))')
            expect(p.locator('#rail')).to_contain_text('VERIFIED')
            expect(p.locator(CLOSE)).to_be_enabled()
        assert p.evaluate('[task.commands.length,task.effects.length]')==[0,0]
        p.close()

def old_controls(b,u,width):
    from verify_rail import in_capture
    for selector in [START,SAVE,NUMBER,CLOSE]:
        p=opened(b,u,width)
        if selector in [NUMBER,CLOSE]:
            select(p,'b')
        if selector==CLOSE:
            p.locator(NUMBER).click()
        if selector==SAVE:
            p.locator(EDITOR).fill('Старый текст')
        before=p.evaluate('lab.calls.filter(e=>e[0]==="task_details_get").length')
        in_capture(p,selector,'task')
        p.locator(selector).click()
        p.evaluate('task.ready()')
        p.evaluate('task.get().settled()')
        assert p.evaluate('window.captured')
        expect(p.locator(YES)).to_have_count(0)
        assert p.evaluate('task.commands.length')==0
        if selector==NUMBER:
            assert p.evaluate('lab.calls.filter(e=>e[0]==="task_details_get").length')==before
        if selector==SAVE:
            expect(p.locator(EDITOR)).to_have_value(TITLE)
        p.close()


def encoded_and_composing(b,u,width):
    p=opened(b,u,width)
    p.locator(EDITOR).fill('Я'*32769)
    expect(p.locator(SAVE)).to_be_disabled()
    expect(p.locator(CARD+' .muted')).to_contain_text('64 КиБ')
    p.locator(EDITOR).fill('😀'*16384)
    expect(p.locator(SAVE)).to_be_enabled()
    p.locator(EDITOR).fill(' \t\n')
    p.locator(SAVE).click()
    wait(p,'WaitingChange')
    p.evaluate('task.finish()')
    expect(p.locator(START)).to_be_disabled()
    p.locator(EDITOR).fill('')
    p.locator(EDITOR).focus()
    cdp=p.context.new_cdp_session(p)
    cdp.send('Input.imeSetComposition',dict(text='試作',selectionStart=2,selectionEnd=2))
    p.evaluate('document.querySelector(".task-draft-card .primary").click()')
    assert p.evaluate('task.commands.length')==1
    expect(p.locator(YES)).to_have_count(0)
    cdp.send('Input.insertText',dict(text='試作'))
    expect(p.locator(EDITOR)).to_have_value('試作')
    expect(p.locator(SAVE)).to_be_enabled()
    p.locator(EDITOR).press('Enter')
    expect(p.locator(EDITOR)).to_have_value('試作\n')
    assert p.evaluate('task.commands.length')==1
    p.close()

def authority(b,u,width):
    p=opened(b,u,width)
    p.locator(EDITOR).fill('Только для Альфы')
    p.locator(SAVE).click()
    wait(p,'WaitingChange')
    assert p.evaluate('task.finish()')=='Completed'
    p.evaluate('lab.place("B");task.ready()')
    expect(p.locator(EDITOR)).to_have_value(TITLE)
    assert 'Только для Альфы' not in p.evaluate('JSON.stringify([document.body.innerHTML,lab.state().draft,snapshot(),task.source()])')
    p.locator(START).click()
    p.evaluate('lab.set({access:"Denied"})')
    expect(p.locator(YES)).to_have_count(0)
    expect(p.locator(CARD)).to_be_hidden()
    assert p.evaluate('task.commands.length')==1
    p.close()

    p=opened(b,u,width)
    confirm(p)
    wait(p,'Waiting')
    p.evaluate('lab.connect();task.ready()')
    wait(p,'Checking')
    assert p.evaluate('task.receipt(0,{accepted:true,turn:"old"})')=='Drop'
    wait(p,'Checking')
    assert p.evaluate('task.commands.length')==1
    p.close()


def shared_context(b,u,width):
    # Two real pages on the same origin and in the same profile.
    context=b.new_context(viewport={'width':width,'height':840},locale='ru-RU',
                          reduced_motion='reduce',service_workers='block')
    context.set_default_timeout(4000)
    context.on('weberror',lambda event:ERRORS.append(str(event.error)))
    blocked=[]
    serve=fixture_get(u)
    def route(r):
        if r.request.url.startswith(u) and r.request.method=='GET':
            serve(r)
        else:
            blocked.append(r.request.url)
            r.abort()
    context.route('**/*',route)
    return context,blocked


def race(b,u,width):
    context,blocked=shared_context(b,u,width)
    p,q=context.new_page(),context.new_page()
    reopen(p,u)
    reopen(q,u)
    for tab in [p,q]:
        tab.locator(START).click()
    # Both confirmations were granted against version zero. Neither tab
    # may silently issue a request against the other tab's newer version.
    for tab in [p,q]:
        tab.locator(YES).click()
    for tab in [p,q]:
        tab.evaluate('task.get().settled()')
    counts=[tab.evaluate('task.commands.length') for tab in [p,q]]
    assert sorted(counts)==[0,1],counts
    winner,other=(p,q) if counts[0]==1 else (q,p)
    assert winner.evaluate('task.finish()')=='Started'
    other.locator(REVIEW).click()
    wait(other,'Started')
    expect(other.locator(CARD)).to_be_hidden()
    assert winner.evaluate('snapshot().turn')==other.evaluate('snapshot().turn')
    assert other.evaluate('task.commands.length')==0
    assert not blocked,blocked
    context.close()


def pause_notification(p,phase):
    # Delay only notification of a real transaction that committed. The
    # other page can already observe the write, but this sender cannot.
    p.evaluate("""phase=>{
      const proto=IDBObjectStore.prototype,original=proto.put
      proto.put=function(record,key){
        const request=original.call(this,record,key)
        if ((record.value?.checkpoint??record.value?.review?.checkpoint)?.state===phase) {
          proto.put=original
          const tx=request.transaction,notify=tx.oncomplete
          tx.oncomplete=e=>{window.resumeCommit=()=>notify.call(tx,e)}
        }
        return request
      }
    }""",phase)


def paused(b,u,width):
    for action in ['Start','Close','Save']:
        for admitted in [False,True]:
            context,blocked=shared_context(b,u,width)
            try:
                p,q=context.new_page(),context.new_page()
                reopen(p,u)
                if action=='Close':
                    select(p,'b')
                    p.locator(NUMBER).click()
                if action=='Save':
                    p.locator(EDITOR).fill('Сохранить после отмены')
                phase=('Waiting' if admitted else 'Ready')+('' if action=='Start' else 'Change')
                pause_notification(p,phase)
                if action=='Save':
                    p.locator(SAVE).click()
                else:
                    confirm(p,CLOSE if action=='Close' else START)
                p.wait_for_function('!!window.resumeCommit')
                reopen(q,u)
                if action=='Close':
                    select(q,'b')
                expected='Checking' if action=='Start' else 'CheckingChange'
                wait(q,expected if admitted else 'Cancelled')
                assert q.evaluate('task.commands.length')==0
                if not admitted:
                    expect(q.locator(CARD)).to_contain_text('отменено до отправки')
                    if action=='Save':
                        expect(q.locator(EDITOR)).to_have_value('Сохранить после отмены')
                p.evaluate('window.resumeCommit();task.get().settled()')
                assert p.evaluate('task.commands.length')==int(admitted)
                if admitted:
                    expected='Started' if action=='Start' else 'Completed'
                    assert p.evaluate('task.finish()')==expected
                else:
                    expected='Cancelled'
                for tab in [q,p]:
                    assert tab.evaluate('task.get().check()')==expected
                assert p.evaluate('task.effects.length')==int(admitted)
                assert q.evaluate('[task.commands.length, task.effects.length]')==[0,0]
                assert not blocked,blocked
            finally:
                context.close()


def restored_edit(b,u,width):
    for move in ['reconnect','switch']:
        context,blocked=shared_context(b,u,width)
        try:
            p=context.new_page()
            reopen(p,u)
            if move=='reconnect':
                p.evaluate('lab.connect();task.ready()')
            else:
                select(p,'b')
                select(p,'s')
            assert p.evaluate('task.source().opening')>1
            text='Моя правка после возврата 🙂'
            p.locator(EDITOR).fill(text)
            pause_notification(p,'ReadyChange')
            p.locator(SAVE).click()
            p.wait_for_function('!!window.resumeCommit')
            p.close()
            q=context.new_page()
            for _ in range(2):
                reopen(q,u)
                wait(q,'Cancelled')
                expect(q.locator(EDITOR)).to_have_value(text)
                expect(q.locator(SAVE)).to_be_enabled()
                expect(q.locator(START)).to_be_disabled()
                assert q.evaluate('snapshot().dirty && task.commands.length===0')
            q.evaluate('lab.set({grant:2});task.ready()')
            expect(q.locator(EDITOR)).to_have_value(TITLE)
            assert text not in q.evaluate('JSON.stringify(snapshot())')
            assert not blocked,blocked
        finally:
            context.close()


def late_status(b,u,width):
    for state in ['ReadyChange','WaitingChange']:
        p=opened(b,u,width)
        select(p,'b')
        p.locator(NUMBER).click()
        pause_notification(p,state)
        confirm(p,CLOSE)
        p.wait_for_function('!!window.resumeCommit')
        p.evaluate('lab.push(lab.details(98,"CONFLICT","done"))')
        expect(p.locator('#rail')).to_contain_text('требуют сверки')
        p.evaluate('window.resumeCommit();task.get().settled()')
        wait(p,'Cancelled' if state=='ReadyChange' else 'Unsent')
        assert p.evaluate('[task.commands.length,task.effects.length]')==[0,0]
        p.close()


def aborted_write(b,u,width):
    p=opened(b,u,width)
    p.evaluate("""()=>{
      const put=IDBObjectStore.prototype.put
      window.aborted=0
      IDBObjectStore.prototype.put=function(...args) {
        const request=put.apply(this,args)
        IDBObjectStore.prototype.put=put
        request.addEventListener('success',()=>{
          window.aborted++
          this.transaction.abort()
        })
        return request
      }
    }""")
    confirm(p)
    wait(p,'Unavailable')
    assert p.evaluate('[window.aborted,task.commands.length]')==[1,0]
    expect(p.locator(START)).to_be_disabled()
    p.locator(REVIEW).click()
    wait(p,'Idle')
    assert p.evaluate('task.commands.length')==0
    confirm(p)
    wait(p,'Waiting')
    assert p.evaluate('task.commands.length')==1
    p.close()


def export_recovery(b,u,width):
    p=page(b,u,width,False,True)
    p.goto(u+'?task=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    choose_thread(p,'b')
    expect(p.locator(NUMBER)).to_have_text('038')
    choose_thread(p,'s')
    expect(p.locator(START)).to_be_enabled()
    text='Начать только с этой правкой'
    p.locator(EDITOR).fill(text)
    pause_notification(p,'ReadyChange')
    p.locator(SAVE).click()
    p.wait_for_function('!!window.resumeCommit')
    for _ in range(2):
        p.reload()
        expect(p.locator('html')).to_have_attribute('data-booted','1')
        assert p.evaluate('typeof window.lab')=='undefined'
        expect(p.locator(EDITOR)).to_have_value(text)
        expect(p.locator(START)).to_be_disabled()
        expect(p.locator(SAVE)).to_be_enabled()
    p.locator(SAVE).click()
    expect(p.locator(START)).to_be_enabled()
    confirm(p)
    expect(p.locator(NUMBER)).to_have_text('038')
    expect(p.locator('.log').get_by_text(text,exact=True)).to_have_count(1)
    p.close()


def exported(b,u,width):
    p=page(b,u,width,False,True)
    p.goto(u+'?task=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    assert p.evaluate("typeof window.lab")=='undefined'
    p.locator(EDITOR).fill('Проверить новую постановку')
    p.locator(SAVE).click()
    expect(p.locator(START)).to_be_enabled()
    p.reload()
    expect(p.locator(EDITOR)).to_have_value('Проверить новую постановку')
    confirm(p)
    expect(p.locator(NUMBER)).to_have_text('038')
    for closed in [False,True]:
        p.reload()
        expect(p.locator('html')).to_have_attribute('data-booted','1')
        expect(p.locator(NUMBER)).to_have_text('038')
        expect(p.locator('.log').get_by_text('Получена карточка',exact=False)).to_have_count(1)
        expect(p.locator('.log').get_by_text('Проверить новую постановку',exact=True)).to_have_count(1)
        p.locator(NUMBER).click()
        if not closed:
            expect(p.locator(CLOSE)).to_be_enabled()
            confirm(p,CLOSE)
        expect(p.locator(CLOSE)).to_have_count(0)
        expect(p.locator('#rail')).to_contain_text('Выполнена')
    assert not ERRORS,ERRORS
    p.close()


def run(browser,url):
    total=groups=0
    for width in (1280,1024,390):
        for guarded in (False,True):
            total+=parity(browser,url,width,guarded)
        for probe in (saved_and_started,restore,conflict,editing,provisional,stale_consent,stale_close,detail_status,
                      old_controls,encoded_and_composing,authority,race,paused,restored_edit,late_status,aborted_write,export_recovery,exported):
            probe(browser,url,width)
            assert not ERRORS,ERRORS
            groups+=1
            print(width,probe.__name__,'OK')
    assert (total,groups)==(96,54),(total,groups)
    print('PASS',total,'task comparisons and',groups,'guarded scenarios')


if __name__=='__main__':
    run_browser(build,run)
