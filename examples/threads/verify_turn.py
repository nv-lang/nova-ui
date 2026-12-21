"""Active turns in the real pinned createView with isolated storage and ports."""
import subprocess
from verify_task import (Pair, page, build as task_build, choose_thread, ERRORS,
                         HERE, run_browser, expect, shared_context, fixture_get)

FIELD='#composer-input'
STEER='.box-row button:text-is("Уточнить текущий ход")'
QUEUE='.box-row button:text-is("Отправить следующим ходом")'
STOP='.box-row .cancel-btn'
STATUS='.turn-notice'


def build(root):
    task_build(root)
    out=root/'turn-reference'
    out.mkdir()
    subprocess.run(['node','--input-type=module','-e',
                    "import {createTurnReference} from './native.mjs';createTurnReference(process.env.CANOPUS,process.argv[1])",
                    str(out)],check=True,cwd=HERE/'turn/reference',timeout=60)
    (root/'fixture.mjs').write_text("""import {turnExample} from './turn-example.mjs'
import {turnHost} from './turn-reference/turn-reference.mjs'
import {railHost} from './rail-reference/rail-reference.mjs'
export async function launch(mode) {
  const {createView}=await import(mode==='original'?'./original/view.js':'./native/view.js')
  window.lab=await turnExample({createView,reference:railHost,turnHost,guarded:mode==='guarded'})
  window.turn=lab.task
  await turn.ready()
  const read=lab.state
  lab.state=()=>{
    const s=read()
    // UUIDs are private to each page. Compare every other field including
    // the destination and text. Individual request IDs are checked below.
    return {...s,calls:s.calls.map(([kind,trace,step,input])=>[kind,trace,step,
      kind==='steer_current' && typeof input.request==='string' && input.request.length===36?
        {...input,request:'uuid'}:input])}
  }
}""",encoding='utf-8',newline='\n')


def click(selector):
    return lambda p:p.locator(selector).click()


def opened(b,u,w):
    p=page(b,u,w,'guarded',fixture_get=fixture_get(u))
    expect(p.locator(STOP)).to_be_enabled()
    expect(p.locator(STEER)).to_be_disabled()
    return p


def flush(p):
    p.evaluate('turn.settled()')
    assert not ERRORS and not p.evaluate('turn.errors'),(ERRORS,p.evaluate('turn.errors'))


def commands(p):
    return p.evaluate("lab.sent.filter(e=>['cancel','steer_current'].includes(e.kind))")


def receipt(p,outcome,request=None):
    request=request or commands(p)[-1]['input']['request']
    return p.evaluate("""([outcome,request])=>turn.receive({
      trace:'s',kind:'steer_receipt',input:{outcome,request}})""",[outcome,request])


def parity(b,u,w,protected):
    pair=Pair(b,u,w)
    if protected:
        pair.pages[1].close()
        pair.pages[1]=page(b,u,w,'guarded')
        # Only here, let both sides wrap the row in a narrow column.
        # The unmodified pair above keeps the original overflow.
        if w<=560:
            pair.pages[0].evaluate("document.documentElement.toggleAttribute('data-turn-layout',true)")
    step=pair.step
    step('ready','undefined')
    step('type',lambda p:p.locator(FIELD).fill('  Проверьте две вкладки  '))
    step('selection',"""{
      const field=document.querySelector('#composer-input')
      field.focus();field.setSelectionRange(3,8,'backward')
    }""")
    step('line break',lambda p:p.keyboard.press('Shift+Enter'))
    step('change',lambda p:p.locator(FIELD).fill('  Повторите проверку  '))
    if not protected:
        step('send',click(STEER),lambda s:s['calls'][-1]==['steer_current','s',0,
             {'request':'uuid','dispatch':'d1','text':'Повторите проверку'}])
        step('applied',lambda p:receipt(p,'injected'),lambda s:not s['text'])
        # The pinned row puts Stop beyond the 390 px viewport. Activate
        # it with a real keyboard event in this unmodified pair.
        stop=click(STOP) if w>560 else lambda p:p.locator(STOP).press('Enter')
        step('cancel',stop,lambda s:s['calls'][-1][0]=='cancel' and s['calls'][-1][3]=={'turn':'t1'})
    return pair.finish()


def accepted(b,u,w):
    p=opened(b,u,w)
    for outcome in ['injected','queued']:
        p.locator(FIELD).fill('  Проверить оба варианта  ')
        p.locator(STEER).click()
        flush(p)
        e=commands(p)[-1]
        assert e['trace']=='s' and e['kind']=='steer_current' and e['step']==0
        assert e['input']=={'text':'Проверить оба варианта','dispatch':'d1','request':e['id']}
        expect(p.locator(STEER)).to_be_disabled()
        expect(p.locator(QUEUE)).to_be_disabled()
        expect(p.locator(STOP)).to_be_enabled()
        assert receipt(p,outcome,'another')=='Drop'
        assert receipt(p,outcome)=='AcceptClear'
        assert receipt(p,outcome)=='Drop'
        expect(p.locator(FIELD)).to_have_value('')
        expect(p.locator(STATUS)).to_contain_text('принял уточнение')
        assert p.evaluate('[turn.state().rows.length,turn.deliveries.length]')==[0,0]
    assert len({e['input']['request'] for e in commands(p)})==2
    p.close()


def refusal(b,u,w):
    p=opened(b,u,w)
    p.locator(FIELD).fill('не потерять')
    for outcome in ['unavailable','promptRequired','failed']:
        p.locator(STEER).click()
        flush(p)
        assert receipt(p,outcome)==('Check' if outcome=='failed' else 'Reject')
        expect(p.locator(FIELD)).to_have_value('не потерять')
    expect(p.locator(STEER)).to_be_disabled()
    expect(p.locator('.turn-check')).to_be_visible()
    p.locator('.turn-check').click()
    flush(p)
    assert len(commands(p))==3
    assert receipt(p,'queued')=='AcceptClear'
    p.close()


def reopen(p,u):
    p.goto(u+'compare.html')
    p.evaluate("async ()=>(await import('./fixture.mjs')).launch('guarded')")
    p.wait_for_function('turn.state()!==null')


def stopped(b,u,w):
    p=opened(b,u,w)
    p.locator(FIELD).fill('в очередь')
    p.locator(QUEUE).click()
    flush(p)
    expect(p.locator(FIELD)).to_have_value('')
    expect(p.locator('.item-queued')).to_contain_text('в очередь')
    step=p.evaluate('turn.current().step')
    p.locator(STOP).click()
    flush(p)
    [event]=commands(p)
    assert (event['kind'],event['trace'],event['step'],event['input'])==('cancel','s',step,{'turn':'t1'})
    expect(p.locator(STOP)).to_be_disabled()
    expect(p.locator('.item-queued')).to_contain_text('на паузе')
    assert p.evaluate("""turn.receive({kind:'turn_stop_failed',trace:'s',
            input:{turn:'t1',reason:'timeout'}})""")=='Check'
    expect(p.locator(STATUS)).to_contain_text('Исход отмены неизвестен')
    assert p.evaluate("turn.barrier({serial:1,pending:true,manual:false})")
    assert p.evaluate("turn.barrier({serial:2,pending:false,manual:false})")
    assert p.evaluate("turn.receive({kind:'cancel',trace:'s',input:{turn:'t1',source:'owner'}})")=='Observe'
    expect(p.locator(STATUS)).to_contain_text('Ход завершён, исход отмены неизвестен')
    assert len(commands(p))==1
    reopen(p,u)
    expect(p.locator(STOP)).to_be_hidden()
    expect(p.locator('.item-queued')).to_contain_text('на паузе')
    expect(p.locator(STATUS)).to_contain_text('Ход завершён, исход отмены неизвестен')
    assert p.evaluate('turn.state().handed')==0
    p.locator('.turn-check').click()
    flush(p)
    assert not commands(p)
    p.locator('.turn-resume').click()
    flush(p)
    expect(p.locator('.item-queued')).to_have_count(0)
    assert p.evaluate('[turn.state().handed,turn.deliveries.length,turn.state().pause]')==[1,1,None]
    assert p.evaluate('turn.deliveries[0].command.text')=='в очередь'
    reopen(p,u)
    assert p.evaluate('[turn.state().handed,turn.deliveries.length]')==[1,0]
    p.close()


def typing(b,u,w):
    p=opened(b,u,w)
    field=p.locator(FIELD)
    field.fill('Текст A')
    p.locator(STEER).click()
    flush(p)
    field.press('End')
    field.press('x')
    field.press('Backspace')
    expect(field).to_have_value('Текст A')
    field.evaluate("e=>e.setSelectionRange(1,5,'backward')")
    assert receipt(p,'queued')=='AcceptKeep'
    expect(field).to_have_value('Текст A')
    expect(field).to_be_focused()
    assert field.evaluate('e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]')==[1,5,'backward']
    p.locator(STEER).click()
    flush(p)
    field.focus()
    cdp=p.context.new_cdp_session(p)
    cdp.send('Input.imeSetComposition',{'text':'試作','selectionStart':2,'selectionEnd':2})
    composing=field.input_value()
    assert '試作' in composing
    assert receipt(p,'injected')=='AcceptKeep'
    p.evaluate("turn.move({dispatch:'d2'})")
    assert p.evaluate("turn.current().editor.composing")
    expect(field).to_be_focused()
    expect(field).to_have_value(composing)
    expect(p.locator(STEER)).to_be_disabled()
    cdp.send('Input.insertText',{'text':'試作'})
    expect(p.locator(STEER)).to_be_enabled()
    assert len(commands(p))==2
    field.fill('я'*32768+'a')
    expect(p.locator(STEER)).to_be_disabled()
    field.fill('я'*32768)
    expect(p.locator(STEER)).to_be_enabled()
    p.close()


def stale_buttons(b,u,w):
    for selector in [STOP,STEER,QUEUE,SEND]:
        p=opened(b,u,w)
        p.locator(FIELD).fill('Черновик')
        if selector==SEND:
            p.locator(URGENT).check()
        p.locator(selector).evaluate("""button=>{
          window.previous=button
          document.addEventListener('click',e=>{
            if(!button.contains(e.target))return
            window.trusted=e.isTrusted
            window.roll=turn.move({dispatch:'d2'})
          },{once:true,capture:true})
        }""")
        p.locator(selector).click()
        p.evaluate('window.roll')
        flush(p)
        assert p.evaluate('window.trusted && !previous.isConnected')
        p.evaluate('previous.click()')
        flush(p)
        assert not commands(p)
        assert p.evaluate('[turn.state().pause,turn.state().rows.length,turn.state().handed]')==[None,0,0]
        expect(p.locator(FIELD)).to_have_value('Черновик')
        await_turn=p.evaluate("turn.move({turn:'t2',dispatch:'d3'}).then(()=>turn.state().who.turn)")
        assert await_turn=='t2'
        p.evaluate('previous.click()')
        flush(p)
        assert not commands(p)
        p.close()


def late_and_switch(b,u,w):
    p=opened(b,u,w)
    p.locator(FIELD).fill('Не изменить')
    p.locator(STEER).click()
    flush(p)
    [first]=commands(p)
    p.evaluate('window.oldFrame=turn.control.address()')
    p.evaluate("turn.move({dispatch:'d2'})")
    assert receipt(p,'injected',first['id'])=='AcceptKeep'
    expect(p.locator(FIELD)).to_have_value('Не изменить')
    p.locator(STEER).click()
    flush(p)
    p.evaluate("turn.receive({kind:'agent_done',trace:'s',input:{turn:'t1'}},oldFrame)")
    assert p.evaluate("turn.state().steer.state==='SteerWaiting' && !turn.state().ended")
    p.evaluate("lab.select('b');turn.ready()")
    p.locator(FIELD).fill('Соседний поток')
    assert receipt(p,'queued')=='Drop'
    expect(p.locator(FIELD)).to_have_value('Соседний поток')
    p.evaluate("lab.select('s');turn.ready()")
    expect(p.locator(FIELD)).to_have_value('Не изменить')
    assert receipt(p,'queued')=='AcceptKeep'
    expect(p.locator(FIELD)).to_have_value('Не изменить')
    p.close()


def hold(p,state,issued=False):
    # Delay only the notification. Other transactions see the committed row.
    p.evaluate("""([phase,issued])=>{
      const proto=IDBObjectStore.prototype,put=proto.put
      proto.put=function(row,key){
        const request=put.call(this,row,key)
        const r=row.value?.records?.at(-1)
        if (r?.point?.state===phase && r.issued===issued) {
          proto.put=put
          const tx=request.transaction,notify=tx.oncomplete
          tx.oncomplete=e=>{window.release=()=>{window.release=null;notify.call(tx,e)}}
        }
        return request
      }
    }""",[state,issued])


def priority(b,u,w):
    for phase,issued in [('SteerReady',False),('SteerWaiting',False),('SteerWaiting',True)]:
        context,blocked=shared_context(b,u,w)
        try:
            p,q=context.new_page(),context.new_page()
            reopen(p,u)
            reopen(q,u)
            p.locator(FIELD).fill('Поправка')
            hold(p,phase,issued)
            p.locator(STEER).click()
            p.wait_for_function('!!window.release')
            q.locator(STOP).click()
            flush(q)
            assert [e['kind'] for e in commands(q)]==['cancel']
            p.evaluate('release()')
            flush(p)
            assert [e['kind'] for e in commands(p)]==(['steer_current'] if issued else [])
            if issued:
                assert receipt(p,'queued')=='AcceptKeep'
            want='Accepted' if issued else 'Withdrawn' if phase=='SteerReady' else 'Unsent'
            p.wait_for_function('s=>turn.state().steer.state===s',arg=want)
            assert p.evaluate('turn.state().pause')==commands(q)[0]['id']
            expect(p.locator(FIELD)).to_have_value('Поправка')
            expect(p.locator(STOP)).to_be_disabled()
            assert not blocked,blocked
        finally:
            context.close()


def restoration(b,u,w):
    for phase in ['StopReady','StopWaiting','SteerReady','SteerWaiting']:
        context,blocked=shared_context(b,u,w)
        try:
            p,q=context.new_page(),context.new_page()
            reopen(p,u)
            stop=phase.startswith('Stop')
            button=STOP if stop else STEER
            p.locator(FIELD).fill('Сохранить текст')
            hold(p,phase)
            p.locator(button).click()
            p.wait_for_function('!!window.release')
            reopen(q,u)
            mode='stop' if stop else 'steer'
            state=q.evaluate('k=>turn.state()[k].state',mode)
            if phase.endswith('Ready'):
                assert state=='Withdrawn',state
                q.locator(FIELD).fill('Новая команда')
                q.locator(button).click()
                flush(q)
                assert len(commands(q))==1
            else:
                assert state==mode.title()+'Checking',state
                q.locator('.turn-check').click()
                flush(q)
                assert not commands(q)
                expect(q.locator(button)).to_be_disabled()
            p.evaluate('release()')
            flush(p)
            assert len(commands(p))==int(phase.endswith('Waiting'))
            assert len(commands(p)+commands(q))==1
            assert not blocked,blocked
        finally:
            context.close()


def grant(b,u,w):
    for phase in ['SteerReady','StopWaiting']:
        p=opened(b,u,w)
        p.locator(FIELD).fill('Парная вкладка')
        hold(p,phase)
        p.locator(STEER if phase.startswith('Steer') else STOP).click()
        p.wait_for_function('!!window.release')
        p.evaluate("lab.set({grant:2,access:'Denied'});release()")
        flush(p)
        expect(p.locator(FIELD)).to_have_value('')
        expect(p.locator(STOP)).to_be_disabled()
        assert p.evaluate('turn.state()===null')
        assert not commands(p)
        p.evaluate("lab.set({grant:3,access:'Allowed'});turn.ready()")
        expect(p.locator(FIELD)).to_have_value('')
        assert not commands(p)
        p.close()


def timeout(b,u,w):
    p=opened(b,u,w)
    p.locator(FIELD).fill('Уточнение')
    p.locator(STEER).click()
    flush(p)
    p.clock.fast_forward(30001)
    flush(p)
    expect(p.locator(STATUS)).to_contain_text('не подтвердил')
    expect(p.locator(STEER)).to_be_disabled()
    p.locator('.turn-check').click()
    flush(p)
    expect(p.locator(FIELD)).to_have_value('Уточнение')
    assert len(commands(p))==1
    assert receipt(p,'queued')=='AcceptClear'
    p.locator(STOP).click()
    flush(p)
    p.clock.fast_forward(2001)
    flush(p)
    expect(p.locator(STATUS)).to_contain_text('Исход отмены неизвестен')
    assert len(commands(p))==2
    assert p.evaluate('!!turn.state().pause && !turn.state().ended')
    p.close()


SEND='.box-row .send-btn'
URGENT='.composer-urgent input'
SILENT='.silent-cancel'


def urgent_and_send(b,u,w):
    p=opened(b,u,w)
    p.locator(FIELD).fill('Срочное сообщение')
    p.locator(URGENT).check()
    expect(p.locator(SEND)).to_be_enabled()
    p.locator(SEND).click()
    flush(p)
    expect(p.locator(FIELD)).to_have_value('')
    assert p.evaluate("turn.deliveries.map(d=>[d.action,d.command.text])")==[['Urgent','Срочное сообщение']]
    p.locator(FIELD).fill('Подождёт')
    p.locator(QUEUE).click()
    flush(p)
    p.locator(STOP).click()
    flush(p)
    assert p.evaluate("turn.receive({kind:'cancel',trace:'s',input:{turn:'t1',source:'owner'}})")=='Observe'
    p.locator(FIELD).fill('Новая команда')
    p.locator(SEND).click()
    flush(p)
    expect(p.locator(FIELD)).to_have_value('')
    expect(p.locator('.item-queued')).to_contain_text('на паузе')
    assert p.evaluate("turn.deliveries.map(d=>[d.action,d.command.text])")==[
        ['Urgent','Срочное сообщение'],['Send','Новая команда']]
    assert len(commands(p))==1
    p.close()


def second_stop(b,u,w):
    p=opened(b,u,w)
    def silence():
        # Age the timestamp, leave the visibility decision to the original tick.
        p.locator('.silent-note').evaluate("e=>{e.dataset.last=String(Number(e.dataset.last)-86400000);lab.view.tick()}")
        expect(p.locator(SILENT)).to_be_visible()
    silence()
    p.locator(SILENT).evaluate('e=>{window.oldStop=e}')
    p.evaluate("turn.move({turn:'t2',dispatch:'d2'})")
    p.evaluate('oldStop.click()')
    flush(p)
    assert not commands(p)
    silence()
    p.locator(SILENT).click()
    flush(p)
    [event]=commands(p)
    assert event['kind']=='cancel' and event['input']=={'turn':'t2'}
    expect(p.locator(STOP)).to_be_disabled()
    p.close()


def edit_queue(b,u,w):
    p=opened(b,u,w)
    field=p.locator(FIELD)
    field.fill('Вернуть в поле')
    p.locator(QUEUE).click()
    flush(p)
    edit=p.locator('.item-queued [title="Вернуть на редактирование"]')
    edit.evaluate("e=>{window.oldEdit=e;window.oldNow=e.parentElement.querySelector('.msg-now')}")
    p.evaluate("turn.move({dispatch:'d2'})")
    p.evaluate("oldEdit.click();oldNow.click()")
    flush(p)
    assert p.evaluate('[turn.state().rows.length,turn.deliveries.length]')==[1,0]
    expect(field).to_have_value('')
    edit.click()
    flush(p)
    expect(field).to_have_value('Вернуть в поле')
    expect(p.locator('.item-queued')).to_have_count(0)
    assert p.evaluate("!turn.state().edit && !turn.state().handed")
    p.close()


def same_command(b,u,w):
    for button in (STEER,STOP):
        ctx,blocked=shared_context(b,u,w)
        try:
            pages=ctx.new_page(),ctx.new_page()
            for p in pages:
                reopen(p,u)
                p.locator(FIELD).fill('Одна команда')
                # Both start with the same journal version. Pause the two reads
                # after success so that both choose from their own snapshot.
                p.evaluate("""()=>{
                  const proto=IDBObjectStore.prototype,get=proto.get
                  proto.get=function(key){
                    const req=get.call(this,key)
                    if (String(key).includes('turn-v1')) {
                      proto.get=get
                      req.addEventListener('success',()=>{
                        const tx=req.transaction,done=tx.oncomplete
                        tx.oncomplete=e=>{window.release=()=>done.call(tx,e)}
                      })
                    }
                    return req
                  }
                }""")
            for p in pages:
                p.locator(button).click()
                p.wait_for_function('!!window.release')
            for p in pages:
                p.evaluate('release()')
            for p in pages:
                flush(p)
            events=[e for p in pages for e in commands(p)]
            assert len(events)==1,events
            for p in pages:
                expect(p.locator(button)).to_be_disabled()
                expect(p.locator(FIELD)).to_have_value('Одна команда')
            assert not blocked,blocked
        finally:
            ctx.close()


def rollback(b,u,w):
    for phase,issued in [('SteerReady',False),('StopWaiting',False),('StopWaiting',True)]:
        p=opened(b,u,w)
        p.locator(FIELD).fill('Не терять при откате')
        p.evaluate("""([state,issued])=>{
          const proto=IDBObjectStore.prototype,put=proto.put
          proto.put=function(row,key){
            const request=put.call(this,row,key)
            const r=row.value?.records?.at(-1)
            if (r?.point?.state===state && r.issued===issued) {
              proto.put=put
              request.addEventListener('success',()=>{window.aborted=true;request.transaction.abort()})
            }
            return request
          }
        }""",[phase,issued])
        p.locator(STEER if phase.startswith('Steer') else STOP).click()
        p.evaluate("turn.settled()")
        assert p.evaluate('window.aborted && turn.errors.length===1 && !turn.state().pause')
        assert not commands(p)
        expect(p.locator(FIELD)).to_have_value('Не терять при откате')
        expect(p.locator(STATUS)).to_contain_text('Не удалось проверить')
        p.locator('.turn-check').click()
        p.evaluate("turn.settled()")
        assert p.evaluate('turn.errors.length===1')
        assert not commands(p)
        expect(p.locator(STATUS).filter(has_text='Не удалось проверить')).to_have_count(0)
        assert p.evaluate('turn.state().stop?.state??null')==(
            'StopChecking' if issued else 'Withdrawn' if phase=='StopWaiting' else None)
        assert not ERRORS,ERRORS
        p.close()


def exported(b,u,w):
    p=page(b,u,w,False,True)
    p.goto(u+'?turn=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    assert p.evaluate("typeof window.lab==='undefined' && typeof window.turn==='undefined'")
    p.locator(FIELD).fill('Пример уточнения')
    p.locator(STEER).click()
    expect(p.locator(FIELD)).to_have_value('')
    expect(p.locator(STATUS)).to_contain_text('принял уточнение')
    p.locator(FIELD).fill('Новое сообщение')
    p.locator(QUEUE).click()
    expect(p.locator('.item-queued')).to_contain_text('Новое сообщение')
    p.locator(STOP).click()
    expect(p.locator(STATUS)).to_contain_text('Ход завершён')
    expect(p.locator('.item-queued')).to_contain_text('на паузе')
    p.reload()
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    expect(p.locator('.item-queued')).to_contain_text('на паузе')
    p.locator('.turn-resume').click()
    expect(p.locator('.item-queued')).to_have_count(0)
    echo=p.locator('.log').get_by_text('Сообщение принято в этом примере.',exact=True)
    expect(echo).to_have_count(1)
    p.reload()
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    expect(p.locator('.item-queued')).to_have_count(0)
    expect(echo).to_have_count(1)
    p.close()


def toolbar(b,u,touch):
    class Device:
        def new_page(self,**kw):
            return b.new_page(has_touch=touch,is_mobile=touch,**kw)
    p=opened(Device(),u,390)
    field=p.locator(FIELD)
    field.fill('Сохранить фокус')
    field.evaluate("e=>e.setSelectionRange(2,7,'backward')")
    dims=(280,320,360,375,390,414,500,560,640,767,768,800,980,1024,1100,1101,1180,1280,1440)
    for width in dims:
        p.set_viewport_size({'width':width,'height':840})
        p.evaluate("""async()=>{await document.fonts.ready;await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)))}""")
        report=p.evaluate("""()=>{
          const row=document.querySelector('.box-bar > .box-row'),box=row.parentElement
          const stop=row.querySelector('.cancel-btn'),send=row.querySelector('.send-btn')
          const urgent=row.querySelector('.composer-urgent input')
          const errors=[]
          const center=b=>{const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}
          function check(){
            for (const el of [...row.querySelectorAll(':scope > .link-btn'),stop,urgent,send]) {
              if (el===send && send.hidden) continue
              const r=el.getBoundingClientRect()
              if (!el.contains(document.elementFromPoint(...center(el))) ||
                  r.left<0 || r.right>innerWidth || r.top<0 || r.bottom>innerHeight)
                errors.push([el.className,r.left,r.right,innerWidth])
            }
          }
          const toggle=on=>{urgent.checked=on;urgent.dispatchEvent(new Event('change'))}
          check()
          const atStop=center(stop)
          toggle(true)
          check()
          if (send.hidden || send.disabled || send.contains(document.elementFromPoint(...atStop)))
            errors.push('stop to send')
          const atSend=center(send)
          toggle(false)
          check()
          if (!send.hidden || stop.contains(document.elementFromPoint(...atSend))) errors.push('send to stop')
          if (row.scrollWidth>box.clientWidth+1) errors.push('too wide')
          const input=document.querySelector('#composer-input')
          if (document.activeElement!==input || input.selectionStart!==2 || input.selectionEnd!==7 ||
              input.selectionDirection!=='backward') errors.push('selection')
          return errors
        }""")
        assert not report,(width,touch,report)
    p.set_viewport_size({'width':390,'height':840})
    act=lambda locator:locator.tap() if touch else locator.click()
    act(p.locator(URGENT))
    act(p.locator(SEND))
    flush(p)
    expect(field).to_have_value('')
    assert p.evaluate("turn.deliveries.map(d=>d.action)")==['Urgent']
    act(p.locator(STOP))
    flush(p)
    [event]=commands(p)
    assert event['kind']=='cancel' and event['input']=={'turn':'t1'}
    p.close()
    return len(dims)


def run(b,u):
    steps=groups=0
    for w in (1280,1024,390):
        for protected in (False,True):
            steps+=parity(b,u,w,protected)
        for check in (accepted,refusal,stopped,typing,stale_buttons,late_and_switch,
                      priority,restoration,grant,timeout,urgent_and_send,second_stop,
                      edit_queue,same_command,rollback,exported):
            check(b,u,w)
            assert not ERRORS,ERRORS
            groups+=1
            print(w,check.__name__,'OK')
    assert (steps,groups)==(39,48)
    columns=sum(toolbar(b,u,touch) for touch in (False,True))
    assert columns==38
    print('PASS',steps,'turn comparisons,',groups,'guarded scenarios and',columns,'toolbar layouts')


if __name__=='__main__':
    run_browser(build,run)
