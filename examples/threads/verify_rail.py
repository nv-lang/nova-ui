"""Right-rail parity and isolated stale-reply controls on the pinned view."""
import subprocess
from playwright.sync_api import expect
from compare_preview import run_browser, Pair
from native_preview import HERE
from verify_create import page, ERRORS
from composer_preview import replace

RAIL='.topbar > button:last-child'
TASK='.rail-tab[data-tab=task]'
INFO='.rail-tab[data-tab=info]'
MACHINE='.rail-tab[data-tab=machines]'
REQUEST='.rail-tab[data-tab=request]'
FIELD='#composer-input'
MORE='.usage-card > button'


def build(root):
    out=root/'rail-reference'
    out.mkdir()
    subprocess.run(['node','--input-type=module','-e',
                    "import {createRailReference} from './native.mjs'; createRailReference(process.env.CANOPUS,process.argv[1])",
                    str(out)],check=True,cwd=HERE/'rail/reference',timeout=60)
    # Only the HTTP port is a double. The native request panel and response handling stay intact.
    for name in ['original','native']:
        path=root/name/'view.js'
        source=path.read_text('utf-8')
        anchor=next(line for line in source.splitlines() if 'fetchTrace: (id, from, to) =>' in line)
        assert '/api/session-trace/' in anchor
        path.write_text(replace(source,anchor,'    fetchTrace: deps.fetchTrace,'),encoding='utf-8',newline='\n')
    (root/'fixture.mjs').write_text("""import {railExample} from './rail-example.mjs'
import {railHost} from './rail-reference/rail-reference.mjs'
export async function launch(mode) {
  const {createView}=await import(mode==='original'?'./original/view.js':'./native/view.js')
  window.lab=await railExample({createView,reference:railHost,guarded:mode==='guarded'})
}""",encoding='utf-8',newline='\n')


def click(selector):
    return lambda p:p.locator(selector).click()


def panel(browser,url,width,mode='guarded'):
    p=page(browser,url,width,mode)
    if width<1101:
        click(RAIL)(p)
    expect(p.locator(INFO)).to_be_visible()
    p.evaluate('lab.view.tick()')
    return p

RAW='.req-raw-btn'
COPY='.req-rawcard .req-copy'
CHIP='.req-chip[data-turn="1"]'


def parity(browser,url,width):
    pair=Pair(browser,url,width)
    step=pair.step
    step('loaded','undefined',lambda s:s['selected']=='s' and s['calls'][0][0]=='thread_budget_get')
    step('editor',lambda p:p.locator(FIELD).fill('Отложить до проверки'))
    step('backward selection',"""{
      const field=document.querySelector('#composer-input')
      field.focus();field.setSelectionRange(3,10,'backward')
    }""",lambda s:s['focus'][-3:]==[3,10,'backward'])
    if width<1101:
        step('open rail',click(RAIL))
    step('thread usage request','lab.view.tick()',lambda s:s['calls'][-1]==['usage_report_get','s',0,{'scope':'thread'}])
    step('budget status','lab.push(lab.budget())',lambda s:'Сохранить бюджет' in s['content'])
    step('thread usage','lab.push(lab.usage(8,111))',lambda s:'111' in s['content'])
    step('full report',click(MORE),lambda s:s['modal'] and '111' in s['dialog'])
    step('close report',click('.usage-dialog header button'),lambda s:not s['modal'])
    step('task',click(TASK),lambda s:s['calls'][-1]==['task_details_get','s',4,{}])
    step('task usage request','lab.view.tick()',lambda s:s['calls'][-1]==['usage_report_get','s',0,{'scope':'task'}])
    step('task usage',"lab.push(lab.usage(9,222,'task'))",lambda s:'222' in s['content'])
    step('details',"lab.push(lab.details(10,'Описание задачи'))",lambda s:'Описание задачи' in s['content'])
    step('review',lambda p:p.locator('#rail details summary').first.click(),lambda s:'<details open' in s['content'])
    step('log',lambda p:p.locator('#rail details summary').last.click())
    step('machines',click(MACHINE),lambda s:s['calls'][-1]==['machine_state_get','s',4,{}])
    step('machine state','lab.push(lab.machine(11))',lambda s:'Waiting' in s['content'])
    step('show machine',click('.mach-debug-head'),lambda s:'mach-copy' in s['content'])
    step('copy machine',click('.mach-copy'),lambda s:s['calls'][-1][0]=='copy' and 'Waiting' in s['calls'][-1][1])
    step('request',click(REQUEST),lambda s:s['calls'][-1]==['request_get','s',4,{'turn':0}])
    step('turn one','lab.push(lab.turn(1))',lambda s:'Запрос 1' in s['content'])
    step('bound turn one','lab.push(lab.turn(1,{to:16}))',lambda s:'16' in s['content'])
    step('turn two','lab.push(lab.turn(2,{to:23}))',lambda s:'Запрос 2' in s['content'])
    step('previous turn',click(CHIP),lambda s:'Запрос 1' in s['content'])
    step('open prompt',click('.req-part .req-head'),lambda s:'Ход 1' in s['content'])
    step('copy prompt',click('.req-part .req-copy'),lambda s:s['calls'][-1]==['copy','Ход 1'])
    step('trace',click(RAW),lambda s:s['calls'][-1]==['raw','s',10,16])
    step('trace reply',"""lab.reads[0].resolve({lines:[{n:16,dir:'in',line:'Локальная строка'}]})""",
         lambda s:'Локальная строка' in s['content'])
    step('copy trace',click(COPY),lambda s:s['calls'][-1]==['copy','16 in: Локальная строка'])
    step('hide trace',click(RAW),lambda s:'Локальная строка' not in s['content'])
    step('information',click(INFO),lambda s:s['text']=='Отложить до проверки')
    step('other thread',"lab.select('b')",lambda s:s['selected']=='b' and not s['text'])
    step('return',"lab.select('s')",lambda s:s['text']=='Отложить до проверки')
    return pair.finish()

def requests(p,kind):
    return p.evaluate('kind=>lab.calls.filter(c=>c[0]===kind).length',kind)


def active_task(browser,url,width):
    for mode in ('original','candidate','guarded'):
        p=panel(browser,url,width,mode)
        click(TASK)(p)
        p.evaluate("lab.push(lab.details(10,'Текст первой задачи'))")
        expect(p.locator('#rail')).to_contain_text('Текст первой задачи')
        p.evaluate("lab.place('B')")
        guard=mode=='guarded'
        assert ('Текст первой задачи' in p.locator('#rail').inner_text())!=guard
        assert requests(p,'task_details_get')==(2 if guard else 1)
        p.evaluate("lab.place('A')")
        if guard:
            assert requests(p,'task_details_get')==2
            p.evaluate("lab.push(lab.details(20,'Запоздалая задача B'))")
            expect(p.locator('#rail')).not_to_contain_text('Запоздалая задача B')
            assert requests(p,'task_details_get')==3
        p.evaluate("lab.push(lab.details(300,'Выполнено сейчас'))")
        expect(p.locator('#rail')).to_contain_text('Выполнено сейчас')
        if guard:
            p.evaluate("lab.reader.request('details')")
        p.evaluate("lab.push(lab.details(200,'Старое состояние','active'))")
        if guard:
            expect(p.locator('#rail')).to_contain_text('Выполнено сейчас')
            expect(p.locator('.task-close-btn')).to_have_count(0)
            p.evaluate("lab.reader.request('details');lab.push(lab.details(300,'Другое тело','active'))")
            expect(p.locator('#rail')).not_to_contain_text('Другое тело')
            assert p.evaluate("lab.reader.state('details').state")=='Check'
            expect(p.locator('#rail [role=status]')).to_have_text('Сведения о задаче требуют сверки.')
            p.evaluate("lab.reader.request('details');lab.set({access:'Denied'});lab.push(lab.details(400,'Не показывать'))")
            expect(p.locator(TASK)).to_have_count(0)
            expect(p.locator('#rail')).not_to_contain_text('Не показывать')
        else:
            expect(p.locator('#rail')).to_contain_text('Старое состояние')
            expect(p.locator('.task-close-btn')).to_have_count(1)
        p.close()
    print(width,'task details, cross-project ABA, late active and changed same serial OK')


def usage_order(browser,url,width):
    for mode in ('original','candidate','guarded'):
        p=panel(browser,url,width,mode)
        guard=mode=='guarded'
        p.evaluate("lab.push(lab.usage(100,111));window.same=document.querySelector('.usage-summary').firstChild")
        expect(p.locator('.usage-summary')).to_contain_text('111')
        for n,total in [(300,111),(200,222)]:
            if guard:
                p.evaluate("lab.reader.request('thread')")
            p.evaluate("([n,total])=>lab.push(lab.usage(n,total))",[n,total])
        expect(p.locator('.usage-summary')).to_contain_text('111' if guard else '222')
        if guard:
            assert p.evaluate("same===document.querySelector('.usage-summary').firstChild")
            assert p.evaluate("lab.draw();same===document.querySelector('.usage-summary').firstChild")
            assert p.evaluate("lab.reader.state('thread').serial")==300
            p.evaluate("lab.reader.request('thread')")
        p.evaluate("lab.push(lab.usage(400,333,'thread','b'))")
        if guard:
            expect(p.locator('.usage-summary')).not_to_contain_text('333')
            expect(p.locator(MORE)).to_be_disabled()
            p.evaluate("lab.reader.request('thread');lab.push(lab.usage(500,444))")
            click(MORE)(p)
            expect(p.locator('.usage-dialog')).to_contain_text('444')
            p.evaluate("lab.set({access:'Denied'})")
            expect(p.locator('.usage-dialog')).not_to_be_visible()
            expect(p.locator('.usage-dialog')).not_to_contain_text('444')
            p.evaluate("lab.set({grant:2,access:'Allowed'})")
            expect(p.locator(MORE)).to_be_disabled()
            expect(p.locator('#rail')).not_to_contain_text('444')
        else:
            expect(p.locator('.usage-summary')).to_contain_text('333')
        p.close()
    print(width,'thread root, unchanged body advancing the boundary, dialog purge on revoke OK')


def scope_proof(browser,url,width):
    p=panel(browser,url,width)
    click(TASK)(p)
    p.evaluate("""lab.view.tick()
      const mixed=lab.usage(10,121,'task')
      mixed.input.rows.push({...lab.usage(10,222,'task').input.rows[0],thread:'b'})
      lab.push(mixed)
    """)
    expect(p.locator(MORE)).to_be_disabled()
    expect(p.locator('.usage-summary')).not_to_contain_text('343')
    assert p.evaluate("lab.reader.state('task').state")=='Check'
    p.evaluate("lab.meta.trusted=false;lab.reader.request('task');lab.push(lab.usage(11,121,'task'))")
    expect(p.locator(MORE)).to_be_disabled()
    p.evaluate("lab.meta.trusted=true;lab.reader.request('task');lab.push(lab.usage(12,121,'task'))")
    expect(p.locator('.usage-summary')).to_contain_text('121')
    click(INFO)(p)
    p.evaluate("lab.push(lab.budget())")
    expect(p.locator('#rail')).not_to_contain_text('Сохранить бюджет')
    assert p.evaluate("lab.reader.state('budget').state")=='Check'
    p.evaluate("lab.push(lab.budget(),{revision:1})")
    expect(p.locator('#rail').get_by_text('Сохранить бюджет')).to_be_disabled()
    assert requests(p,'thread_budget_set')==0
    p.close()
    print(width,'unproven task aggregate refused, read-only budget, no implicit acknowledgement OK')

def trace_reply(p,index,n,text):
    p.evaluate("""([i,n,line])=>lab.reads[i].resolve({lines:[{n,dir:'in',line}]})""",[index,n,text])


def raw_window(browser,url,width):
    for mode in ('original','candidate','guarded'):
        for early in (True,False):
            p=panel(browser,url,width,mode)
            click(REQUEST)(p)
            p.evaluate("lab.push(lab.turn(1,{from:2}))")
            click(RAW)(p)
            assert p.evaluate("lab.calls.at(-1)")==['raw','s',2,201]
            if early:
                trace_reply(p,0,8,'Чужой ход')
                if mode=='guarded':
                    expect(p.locator('.req-raw')).to_have_count(0)
                else:
                    expect(p.locator('.req-raw')).to_contain_text('Чужой ход')
            p.evaluate("lab.push(lab.turn(1,{from:2,to:7}))")
            if not early:
                trace_reply(p,0,8,'Чужой ход')
            if mode!='guarded':
                expect(p.locator('.req-raw')).to_contain_text('Чужой ход')
                click(COPY)(p)
                assert p.evaluate("lab.calls.at(-1)")==['copy','8 in: Чужой ход']
            else:
                expect(p.locator('#rail')).not_to_contain_text('Чужой ход')
                expect(p.locator(COPY)).to_have_count(0)
                click(RAW)(p)
                assert p.evaluate("lab.calls.at(-1)")==['raw','s',2,7]
                trace_reply(p,1,7,'Своя строка')
                expect(p.locator('.req-raw')).to_have_text('7 in: Своя строка')
                p.evaluate("lab.push(lab.turn(1,{from:2}))")
                click(COPY)(p)
                assert p.evaluate("lab.calls.at(-1)")==['copy','7 in: Своя строка']
                p.evaluate("""window.oldCopy=document.querySelector('.req-rawcard .req-copy')
                  lab.rotate()
                  oldCopy.click()
                """)
                assert requests(p,'copy')==1
                expect(p.locator('.req-raw')).to_have_count(0)
                expect(p.locator(RAW)).to_be_disabled()
            p.close()
    print(width,'native wide window reproduced, guarded seal, delayed open repeat and rotation OK')


def restarted_turn(browser,url,width):
    for early in (False,True):
        p=panel(browser,url,width)
        click(REQUEST)(p)
        p.evaluate("lab.push(lab.turn(1,{to:16}));lab.push(lab.turn(2,{to:25}))")
        click(CHIP)(p)
        click('.req-part .req-head')(p)
        p.evaluate("window.oldPart=document.querySelector('.req-part .req-copy')")
        click(RAW)(p)
        if early:
            trace_reply(p,0,13,'Старый запуск')
            expect(p.locator('.req-raw')).to_contain_text('Старый запуск')
        p.evaluate("""window.first=lab.frame()
          window.held=lab.stamp(lab.turn(1,{to:16}))
          lab.connect()
          lab.push(lab.turn(1,{to:16,body:'Новый запуск'}))
          first.frame(held)
          lab.frame().frame(held)
          oldPart.click()
        """)
        assert requests(p,'copy')==0
        expect(p.locator('.req-part .req-head')).to_have_attribute('aria-expanded','false')
        expect(p.locator('.req-raw')).to_have_count(0)
        click(RAW)(p)
        trace_reply(p,1,12,'Новые данные')
        if not early:
            trace_reply(p,0,13,'Старый запуск')
        expect(p.locator('.req-raw')).to_have_text('12 in: Новые данные')
        click(COPY)(p)
        assert p.evaluate("lab.calls.at(-1)")==['copy','12 in: Новые данные']
        p.evaluate("lab.push(lab.turn(2,{to:22}))")
        expect(p.locator('.req-chip[aria-pressed=true]')).to_have_attribute('data-turn','2')
        click(CHIP)(p)
        expect(p.locator('.req-raw')).to_have_text('12 in: Новые данные')
        p.evaluate("window.rawCopy=document.querySelector('.req-rawcard .req-copy');lab.set({access:'Denied'});rawCopy.click()")
        assert requests(p,'copy')==1
        expect(p.locator('#rail')).not_to_contain_text('Новые данные')
        p.evaluate("lab.set({access:'Allowed',grant:2})")
        expect(p.locator('.req-raw')).to_have_count(0)
        p.close()
    print(width,'restart resets turn selection, loaded and pending trace, stale copies refused OK')


def replaced_machine(browser,url,width):
    p=panel(browser,url,width)
    click(MACHINE)(p)
    p.evaluate("lab.push(lab.machine(70));lab.push(lab.machine(72));lab.push(lab.machine(71,'s','Too late'))")
    click('.mach-debug-head')(p)
    expect(p.locator('.mach-debug')).to_contain_text('Waiting')
    expect(p.locator('.mach-debug')).not_to_contain_text('Too late')
    p.evaluate("""window.copyMachine=document.querySelector('.mach-copy')
      window.lateMachine=lab.stamp(lab.machine(75,'s','Old generation'))
      lab.connect()
      lab.push(lab.machine(12,'s','Restored'))
      lab.frame().frame(lateMachine)
      copyMachine.click()
    """)
    assert requests(p,'copy')==0
    expect(p.locator('.mach-debug')).to_contain_text('Restored')
    click('.mach-copy')(p)
    assert 'Restored' in p.evaluate('lab.calls.at(-1)[1]')
    p.evaluate("lab.set({registration:'other'})")
    expect(p.locator('.mach-debug')).not_to_contain_text('Restored')
    p.close()
    print(width,'machine serial, restart and delayed old machine copy OK')


def overlapping_traces(browser,url,width):
    for ready in (True,False):
        p=panel(browser,url,width)
        click(REQUEST)(p)
        p.evaluate("lab.push(lab.turn(1,{from:2,to:11}))")
        click(RAW)(p)
        if ready:
            trace_reply(p,0,9,'Неоднозначная строка')
            expect(p.locator('.req-raw')).to_contain_text('Неоднозначная строка')
            p.evaluate("window.staleCopy=document.querySelector('.req-rawcard .req-copy')")
        p.evaluate("lab.push(lab.turn(2,{from:8,to:15}))")
        if ready:
            p.evaluate('staleCopy.click()')
        else:
            trace_reply(p,0,9,'Неоднозначная строка')
        expect(p.locator(RAW)).to_be_disabled()
        click(CHIP)(p)
        expect(p.locator(RAW)).to_be_disabled()
        expect(p.locator('.req-raw')).to_have_count(0)
        assert requests(p,'copy')==0 and p.evaluate('lab.reads.length')==1
        p.close()
    print(width,'overlapping closed traces quarantine both reads and prior copies OK')


def competing_seals(browser,url,width):
    p=panel(browser,url,width)
    click(REQUEST)(p)
    for order in ('settled','loading','seal-first'):
        p.evaluate("""mode=>{
          lab.set({opening:lab.meta.opening+1})
          lab.push(lab.turn(1,{from:2,to:7}))
          if (mode==='seal-first') lab.push(lab.turn(1,{from:2,to:11}))
          lab.push(lab.turn(2,{from:8,to:15}))
        }""",order)
        if order!='seal-first':
            pos=p.evaluate("lab.reads.length")
            click(RAW)(p)
            if order=='settled':
                trace_reply(p,pos,9,'Спорная строка')
                expect(p.locator('.req-raw')).to_contain_text('Спорная строка')
                p.evaluate("window.beforeSeal=document.querySelector('.req-rawcard .req-copy')")
            p.evaluate('lab.push(lab.turn(1,{from:2,to:11}))')
            if order=='settled':
                p.evaluate('beforeSeal.click()')
            else:
                trace_reply(p,pos,9,'Спорная строка')
        expect(p.locator(RAW)).to_be_disabled()
        expect(p.locator('.req-raw')).to_have_count(0)
        assert requests(p,'copy')==0
        p.evaluate('lab.connect();lab.push(lab.turn(2,{from:8,to:15}))')
        expect(p.locator(RAW)).to_be_disabled()
        assert p.evaluate("lab.reader.turns.page(2)") is None
    p.evaluate('lab.set({opening:lab.meta.opening+1});lab.push(lab.turn(2,{from:8,to:15}))')
    expect(p.locator(RAW)).to_be_enabled()
    p.close()
    print(width,'incompatible seals invalidate neighbours in both orders and survive reconnect OK')


def in_capture(p,selector,code,event='click'):
    p.evaluate("""([selector,event,change])=>{
      window.captured=false
      const node=document.querySelector(selector)
      node.addEventListener(event,e=>{
        window.captured=e.isTrusted
        lab.set({instance:'reopened',registration:'new',grant:lab.meta.grant+1})
        if(change==='turns') {
          lab.push(lab.turn(1,{to:16}))
          lab.push(lab.turn(2,{to:25}))
        } else if(change==='report') {
          lab.view.tick()
          lab.push(lab.usage(12,222))
          document.querySelector('.usage-card > button').click()
        } else if(change==='revoke') lab.set({access:'Denied'})
      },{capture:true,once:true})
    }""",[selector,event,code])


def retired_buttons(browser,url,width):
    for selector in ('.req-ask','.req-part .req-head',CHIP,'.mach-debug-head'):
        p=panel(browser,url,width)
        click(MACHINE if selector=='.mach-debug-head' else REQUEST)(p)
        if selector not in ('.req-ask','.mach-debug-head'):
            p.evaluate("lab.push(lab.turn(1,{to:16}));lab.push(lab.turn(2,{to:25}))")
        before=requests(p,'request_get'),requests(p,'machine_state_get')
        in_capture(p,selector,'turns')
        click(selector)(p)
        assert p.evaluate('captured')
        assert (requests(p,'request_get'),requests(p,'machine_state_get'))==before
        if selector=='.mach-debug-head':
            expect(p.locator(selector)).to_have_attribute('aria-expanded','false')
            click(selector)(p)
            assert requests(p,'machine_state_get')==before[1]+1
        else:
            expect(p.locator('.req-part .req-head')).to_have_attribute('aria-expanded','false')
            expect(p.locator('.req-chip[aria-pressed=true]')).to_have_attribute('data-turn','2')
            click(CHIP)(p)
            expect(p.locator('.req-chip[aria-pressed=true]')).to_have_attribute('data-turn','1')
        p.close()
    print(width,'trusted request and machine clicks across a capture-phase replacement OK')


def retired_reports(browser,url,width):
    p=panel(browser,url,width)
    p.evaluate('lab.push(lab.usage(10,111))')
    click(MORE)(p)
    select='.usage-controls select'
    period=p.locator(select).first
    in_capture(p,select,'report','change')
    period.press('ArrowDown')
    assert p.evaluate('captured')
    expect(p.locator('.usage-content')).to_contain_text('222')
    expect(period).to_have_value('all')
    period.press('ArrowDown')
    expect(period).to_have_value('7')
    period.press('Home')
    expect(period).to_have_value('all')
    in_capture(p,'.usage-breakdown button','revoke')
    p.locator('.usage-breakdown button').first.click()
    assert p.evaluate('captured')
    expect(p.locator('.usage-dialog')).not_to_be_visible()
    assert not ERRORS,ERRORS
    p.close()
    p=panel(browser,url,width)
    p.evaluate('lab.push(lab.usage(13,333))')
    click(MORE)(p)
    before=p.evaluate('lab.meta.opening')
    p.evaluate('lab.meta.grant++')
    click('.usage-table button[title="u"]')(p)
    assert p.evaluate('lab.meta.opening')==before
    expect(p.locator('.usage-dialog')).not_to_be_visible()
    p.close()
    print(width,'retired report controls, revocation during click and sync before opening turn OK')


def exported(browser,url,width):
    p=page(browser,url,width,False,True)
    p.goto(url+'?rail=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    assert p.evaluate("typeof window.lab")=='undefined'
    if width<1101:
        click(RAIL)(p)
    expect(p.locator(MORE)).to_be_enabled()
    expect(p.locator('#rail').get_by_text('Сохранить бюджет')).to_be_disabled()
    click(TASK)(p)
    expect(p.locator('#rail')).to_contain_text('Проверить список файлов')
    expect(p.locator(MORE)).to_be_enabled()
    click(MORE)(p)
    expect(p.locator('.usage-dialog')).to_contain_text('Расход задачи 038')
    click('.usage-dialog header button')(p)
    click(MACHINE)(p)
    click('.mach-debug-head')(p)
    expect(p.locator('.mach-debug')).to_contain_text('Waiting')
    click(REQUEST)(p)
    expect(p.locator('.req-turn-label')).to_have_text('Запрос 2')
    click(CHIP)(p)
    click(RAW)(p)
    expect(p.locator('.req-raw')).to_contain_text('16 in:')
    click(COPY)(p)
    click(INFO)(p)
    expect(p.locator(MORE)).to_be_enabled()
    p.close()
    print(width,'exported information, usage dialog, task, machine and request trace OK')


def run(browser,url):
    total=0
    for width in (1280,1024,390):
        total+=parity(browser,url,width)
        for probe in (active_task,usage_order,scope_proof,raw_window,restarted_turn,replaced_machine,
                      overlapping_traces,competing_seals,retired_buttons,retired_reports,exported):
            probe(browser,url,width)
            assert not ERRORS,ERRORS
    assert total==98,total
    print('PASS',total,'rail comparisons and 33 guarded scenarios')


if __name__=='__main__':
    run_browser(build,run)
