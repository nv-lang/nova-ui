"""Owner finish questions on the pinned view and isolated service."""
from verify_task import (Pair, build, choose_thread, opened, page, reopen, select,
                         shared_context, run_browser, expect, ERRORS, pause_notification)
from verify_ask import ASK, OPTION, SEND, SKIP

OFFER='.task-report button:has-text("Закончить задачу")'
RESULT='.finish-result'
CHECK='.finish-check'
LABELS=['Оставить как есть','Слить изменения','Принять результат и закрыть задачу',
        'Быстрая задача','Полный путь']


def parity(b,u,w,trace):
    pair=Pair(b,u,w)
    ready=trace=='ready'
    pair.step('select '+trace,lambda p:select(p,trace))
    pair.step('ask owner',lambda p:p.locator(OFFER).click(),
              lambda v:v['calls'][-1][0]=='owner_action' and
              v['calls'][-1][-1]=={'action':'finish_task','proposal':0})
    labels=LABELS[:3] if ready else LABELS[:2]+LABELS[3:]
    event=dict(kind='question_request',trace=trace,id='question',step=12,time=1788854400000,
               input=dict(persistent=True,request='mcp-1',questions=[dict(
                   question='Как завершить задачу 038?',options=[dict(label=v) for v in labels])]))
    pair.step('one persistent question',lambda p:p.evaluate('e=>lab.push(e)',event))
    pair.step('keyboard choice',lambda p:p.keyboard.press('3'))
    pair.step('answer',lambda p:p.locator(SEND).click(),
              lambda v:v['calls'][-1][0]=='question_answer' and
              v['calls'][-1][-1]=={'request':'mcp-1','skipped':False,
                                   'answers':[dict(index=0,selected=[labels[2]],other='')]})
    return pair.finish()


def ask(p,trace):
    select(p,trace)
    p.locator(OFFER).click()
    expect(p.locator(OPTION)).to_have_count(3 if trace=='ready' else 4)
    expect(p.locator(ASK+'.ask-input:checked')).to_have_count(0)
    expect(p.locator(OFFER)).to_be_disabled()
    return p.evaluate('task.review.state().request')


def wait(p,phase):
    p.wait_for_function('s=>task.review.state()?.state===s',arg=phase)
    assert not ERRORS and not p.evaluate('task.errors'),ERRORS


def pick(p,index):
    p.locator(ASK+'.ask-opt').nth(index).click()
    expect(p.locator(OPTION).nth(index)).to_be_checked()


def send(p,number):
    if number:
        p.keyboard.press(str(number))
        expect(p.locator(OPTION).nth(number-1)).to_be_checked()
        p.locator(SEND).click()
    else:
        p.locator(SKIP).click()


def effects(b,u,w):
    for trace,index,outcome,expected in [
        ('ready',3,'Closed',['close']),('ready',2,'MergeRequested',['merge']),
        ('early',3,'FastRequested',['route_set:fast','route_run:fast']),
        ('early',4,'FullRequested',['route_set:full','route_run:full']),
        ('ready',1,'Dismissed',[]),('early',0,'Dismissed',[])
    ]:
        p=opened(b,u,w)
        request=ask(p,trace)
        send(p,index)
        wait(p,outcome)
        expect(p.locator(RESULT)).to_be_visible()
        assert p.evaluate('task.review.state().effects')==expected
        assert p.evaluate('task.source().task.state==="done"')==(outcome=='Closed')
        events=p.evaluate('lab.sent.filter(e=>["owner_action","question_answer","route_task_close"].includes(e.kind))')
        assert [e['kind'] for e in events]==['owner_action','question_answer']
        assert all(e['trace']==trace for e in events)
        assert events[0]['input']==dict(action='finish_task',proposal=0)
        answer=events[1]['input']
        assert answer['request']==request and answer['skipped']==(index==0)
        if index:
            label=LABELS[index-1 if trace=='ready' or index<3 else index]
            assert answer['answers']==[dict(index=0,selected=[label],other='')]
        assert events[1]['id']==p.evaluate('task.review.state().answerId')
        p.close()


def changed(b,u,w):
    for mutation in ['fingerprint:"changed"','opening:7,id:"reopened"','branch:"another"','title:"old"']:
        p=opened(b,u,w)
        previous=ask(p,'ready')
        p.keyboard.press('3')
        p.evaluate("""()=>{
          const old=document.querySelector('.ask-wrap .ask-send')
          document.addEventListener('click',e=>{
            if (!old.contains(e.target)) return
            window.replaced=true
            task.update({task:{...task.source().task,"""+mutation+"""}})
          },{capture:true,once:true})
        }""")
        p.locator(SEND).click()
        assert p.evaluate('window.replaced')
        expect(p.locator(RESULT)).to_contain_text('Условия изменились')
        assert p.evaluate('lab.sent.filter(e=>e.kind==="question_answer").length')==0
        assert p.evaluate('task.source().task.state')=='ready'
        p.locator(CHECK).click()
        wait(p,'Expired')
        if p.evaluate('task.source().detailsBlocked'):
            expect(p.locator(OFFER)).to_be_disabled()
            p.evaluate("lab.push(lab.details(51,'Old opening','ready'))")
            p.evaluate("lab.push(lab.details(52,'Current opening','ready'))")
        p.locator(OFFER).click()
        wait(p,'Open')
        assert p.evaluate('task.review.state().request')!=previous
        p.close()


def authority(b,u,w):
    p=opened(b,u,w)
    ask(p,'ready')
    pick(p,2)
    p.evaluate("""()=>{
      window.retired=document.querySelector('.ask-wrap .ask-send')
      lab.set({access:'Denied'})
    }""")
    expect(p.locator(OPTION)).to_have_count(0)
    p.evaluate("lab.set({access:'Allowed',grant:2}); task.ready()")
    p.evaluate("window.retired.click()")
    expect(p.locator(OPTION)).to_have_count(0)
    assert p.evaluate('lab.sent.every(e=>e.kind!=="question_answer")')
    assert p.evaluate('task.source().task.state')=='ready'
    p.close()

    p=opened(b,u,w)
    ask(p,'early')
    send(p,2)
    wait(p,'MergeRequested')
    expect(p.locator('.log')).to_contain_text(LABELS[1])
    for patch in [dict(access='Denied'),dict(access='Allowed',grant=2),dict(registration='new')]:
        p.evaluate('s=>{lab.set(s);return task.ready()}',patch)
        expect(p.locator('.log')).not_to_contain_text(LABELS[1])
        expect(p.locator(RESULT)).to_have_count(0)
    p.close()


def interrupted(b,u,w):
    for mode,outcome in [('Restart','Rejected'),('Crash','Recorded'),('Lost','Unknown')]:
        p=opened(b,u,w)
        request=ask(p,'ready')
        p.evaluate('mode=>task.review.setPlan(mode)',mode)
        send(p,3)
        wait(p,outcome)
        assert p.evaluate('task.source().task.state')=='ready'
        if mode=='Restart':
            expect(p.locator(RESULT)).to_contain_text('после перезапуска')
        else:
            expect(p.locator(CHECK)).to_be_visible()
            p.locator(CHECK).click()
            expect(p.locator(OFFER)).to_be_disabled()
        reopen(p,u)
        select(p,'ready')
        wait(p,outcome)
        assert p.evaluate('task.review.state().request')==request
        assert p.evaluate('task.source().task.state')=='ready'
        assert p.evaluate('lab.sent.filter(e=>e.kind==="question_answer").length')==0
        p.close()


def two_pages(b,u,w):
    for first,outcome in [(1,'Dismissed'),(2,'MergeRequested'),(3,'Closed')]:
        context,blocked=shared_context(b,u,w)
        try:
            # A page that missed the notification must re-read before send.
            context.add_init_script("Object.defineProperty(window,'BroadcastChannel',{value:undefined})")
            p,q=context.new_page(),context.new_page()
            reopen(p,u)
            request=ask(p,'ready')
            reopen(q,u)
            select(q,'ready')
            wait(q,'Open')
            assert q.evaluate('task.review.state().request')==request
            pick(q,1 if first==3 else 2)
            pick(p,first-1)
            p.locator(SEND).click()
            wait(p,outcome)
            q.locator(SEND).click()
            wait(q,outcome)
            assert q.evaluate('lab.sent.every(e=>e.kind!=="question_answer")')
            assert q.evaluate('task.review.state()')==p.evaluate('task.review.state()')
            assert q.evaluate('task.source().task.state==="done"')==(first==3)
            assert not blocked,blocked
        finally:
            context.close()


def delayed_commit(b,u,w):
    for phase in ['Open','Closed']:
        context,blocked=shared_context(b,u,w)
        try:
            p,q=context.new_page(),context.new_page()
            reopen(p,u)
            select(p,'ready')
            facts=p.evaluate('task.source().task')
            pause_notification(p,phase)
            p.locator(OFFER).click()
            if phase=='Open':
                p.wait_for_function('!!window.resumeCommit')
            else:
                wait(p,'Open')
            reopen(q,u)
            select(q,'ready')
            wait(q,'Open')
            if phase=='Open':
                send(q,3)
                wait(q,'Closed')
                p.evaluate('resumeCommit()')
                wait(p,'Closed')
            else:
                pick(q,0)
                q.evaluate("window.oldSend=document.querySelector('.ask-wrap .ask-send')")
                send(p,3)
                p.wait_for_function('!!window.resumeCommit')
                # No focus change, click, reload, or release of P's notification.
                wait(q,'Closed')
                q.evaluate('oldSend.click()')
                p.evaluate('resumeCommit()')
                wait(p,'Closed')
            winner=q if phase=='Open' else p
            for tab in [p,q]:
                expect(tab.locator(OPTION)).to_have_count(0)
                expect(tab.locator(RESULT)).to_contain_text('Задача закрыта')
                issued=tab.evaluate('lab.sent.filter(e=>e.kind==="question_answer").length')
                assert issued==int(tab is winner)
                snapshot=tab.evaluate('task.source()')
                # A contradictory snapshot can keep the revision, turn and
                # state identical while the reviewed artifact has changed.
                for field in ['artifact','fingerprint','repository']:
                    tab.evaluate("k=>task.update({task:{...task.source().task,[k]:'changed'}},false)",field)
                    tab.evaluate("()=>task.review.reconcile()")
                    expect(tab.locator(RESULT)).to_contain_text('другой версии')
                    assert tab.evaluate('task.source().revision')==snapshot['revision']
                    tab.evaluate("t=>task.update({task:t},false)",snapshot['task'])
                    expect(tab.locator(RESULT)).to_contain_text('Задача закрыта')
                assert tab.evaluate('lab.sent.filter(e=>e.kind==="question_answer").length')==issued
                tab.evaluate("t=>task.update({task:{...t,branch:'fresh',fingerprint:'new'}})",facts)
                expect(tab.locator(RESULT)).to_contain_text('другой версии')
                expect(tab.locator('.task-report')).not_to_contain_text('Задача закрыта')
            assert not blocked,blocked
        finally:
            context.close()


def rollback(b,u,w):
    # Abort the actual transaction after put succeeds. A failed write cannot
    # establish that an open question has expired or that a task is done.
    for phase,remaining in [('Open',None),('Recorded','Open'),('Closed','Recorded')]:
        p=opened(b,u,w)
        select(p,'ready')
        p.evaluate("""phase=>{
          const proto=IDBObjectStore.prototype,put=proto.put
          window.writes=[]
          proto.put=function(record,key){
            const req=put.call(this,record,key),state=record.value?.review?.state
            if(state) writes.push(state)
            if(state===phase) req.addEventListener('success',()=>this.transaction.abort())
            return req
          }
        }""",phase)
        p.locator(OFFER).click()
        if phase!='Open':
            wait(p,'Open')
            send(p,3)
        p.wait_for_function('task.errors.length===1')
        assert 'abort' in p.evaluate('task.errors[0]').lower()
        expect(p.locator(RESULT)).to_contain_text('Результат не получен')
        expect(p.locator(CHECK)).to_have_text('Проверить состояние')
        before=p.evaluate('[writes,lab.sent]')
        assert before[0]==['Open','Recorded','Closed'][:1+['Open','Recorded','Closed'].index(phase)]
        p.locator(CHECK).click()
        expect(p.locator(RESULT).filter(has_text='Результат не получен')).to_have_count(0)
        if remaining=='Open':
            expect(p.locator(OPTION)).to_have_count(3)
            expect(p.locator(CHECK)).to_have_count(0)
        elif remaining=='Recorded':
            expect(p.locator(OPTION)).to_have_count(0)
            expect(p.locator(RESULT)).to_contain_text('не подтверждён')
            expect(p.locator(OFFER)).to_be_disabled()
        else:
            expect(p.locator(OFFER)).to_be_enabled()
        assert p.evaluate('task.review.state()?.state??null')==remaining
        assert p.evaluate('[writes,lab.sent]')==before
        assert p.evaluate('task.source().task.state')=='ready'
        assert len(p.evaluate('task.errors'))==1
        reopen(p,u)
        select(p,'ready')
        if remaining:
            wait(p,remaining)
        else:
            expect(p.locator(OFFER)).to_be_enabled()
        assert not p.evaluate('lab.sent.some(e=>e.kind==="question_answer")')
        p.close()


def exported(b,u,w):
    p=page(b,u,w,False,True)
    p.goto(u+'?task=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    choose_thread(p,'ready')
    p.locator(OFFER).click()
    expect(p.locator(OPTION)).to_have_count(3)
    p.reload()
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    assert p.evaluate('typeof window.lab')=='undefined'
    choose_thread(p,'ready')
    expect(p.locator(OPTION)).to_have_count(3)
    pick(p,2)
    p.locator(SEND).click()
    expect(p.locator(RESULT)).to_contain_text('Задача закрыта')
    p.reload()
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    choose_thread(p,'ready')
    expect(p.locator(RESULT)).to_contain_text('Задача закрыта')
    expect(p.locator(OFFER)).to_have_count(0)
    p.close()


def run(b,u):
    steps=groups=0
    for w in [1280,1024,390]:
        for trace in ['ready','early']:
            steps+=parity(b,u,w,trace)
        for check in [effects,changed,authority,interrupted,two_pages,delayed_commit,rollback,exported]:
            check(b,u,w)
            assert not ERRORS,ERRORS
            groups+=1
            print(w,check.__name__,'OK')
    assert (steps,groups)==(30,24)
    print('PASS',steps,'finish comparisons and',groups,'guarded scenarios')


if __name__=='__main__':
    run_browser(build,run)
