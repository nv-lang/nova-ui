"""Native workspace parity and independent checks of guarded reads and creation."""
from playwright.sync_api import expect
from compare_preview import run_browser, Pair
from native_preview import HERE
from verify_create import page, ERRORS
from verify_composer import attach
from composer_preview import replace

RAIL='.topbar > button:last-child'
DIFF='.workspace-diff-btn'
PANEL='.workspace-diff-panel'
CHIP='.worktree-chip'
BRANCH='select[aria-label="Создать от ветки"]'
FIELD='#composer-input'


def build(root):
    (root/'journal.mjs').write_bytes((HERE/'workspace/storage/journal.mjs').read_bytes())
    source=(HERE/'workspace/browser.mjs').read_text('utf-8')
    app=(root/'original/app.js').read_text('utf-8').splitlines()
    handler='\n'.join(app[1207:1216])
    assert handler.startswith('  onWorkspace(') and handler.endswith('  },')
    (root/'fixture.mjs').write_text(replace(source,'/* HANDLER */',handler),encoding='utf-8',newline='\n')

FORM='.project-new'
SAVE='.project-new button[type=submit]'
PATH='.project-new input[name=path]'
NAME='.project-new input[name=name]'
DIALOG='.dialog'
REMOTE='refs/remotes/origin/release/v1'
LOCAL='refs/heads/topic'
MAIN='refs/heads/main'


def click(selector):
    return lambda p:p.locator(selector).click()


def fill(selector,value):
    return lambda p:p.locator(selector).fill(value)


def parity(browser,url,width):
    pair=Pair(browser,url,width)
    step=pair.step
    step('loaded','undefined',lambda s:s['selected']=='A')
    step('draft in A',fill(FIELD,'Место чтения'))
    step('selection',"""{
      const field=document.querySelector('#composer-input')
      field.focus();field.setSelectionRange(1,6,'backward')
    }""",lambda s:s['focus'][-3:]==[1,6,'backward'])
    if width<1101:
        step('open rail',click(RAIL))
    step('files pending',lambda p:(p.evaluate("lab.service.holds.add('diff');true"),click(DIFF)(p)),
         lambda s:s['calls']==[['diff','A','']])
    step('files','lab.service.release()',lambda s:'src/item.nv' in s['content'])
    step('collapse file',click('.workspace-diff-summary'))
    step('expand file',click('.workspace-diff-summary'))
    step('refresh',click('.diff-refresh'),lambda s:len(s['calls'])==2)
    step('empty',"lab.service.release(-1,{patch:''})",lambda s:'src/item.nv' not in s['content'])
    step('try again',click('.diff-refresh'))
    step('error',"lab.service.release(-1,{error:'Отказ в чтении'})",lambda s:'Отказ в чтении' in s['content'])
    step('close panel',click(DIFF))
    if width<1101:
        step('close rail',click(RAIL))
    step('local draft','lab.draft()',lambda s:s['worktree'])
    step('draft field',fill(FIELD,'Текст не исчезает'))
    step('local Git',click(CHIP),lambda s:s['calls'][-1][0]=='git' and len(s['dialogs'])==1)
    step('folder',lambda p:p.locator('#workspace-place').select_option('folder'))
    step('separate tree',lambda p:p.locator('#workspace-place').select_option('tree'))
    step('remote ref',lambda p:p.locator('#workspace-source').select_option(REMOTE))
    step('save preference',click('.dialog button.primary'),lambda s:
         s['branch']==REMOTE and s['calls'][-1]==['preference',True] and s['text']=='Текст не исчезает')
    step('reopen preference',click(CHIP))
    step('cancel',lambda p:p.keyboard.press('Escape'),lambda s:s['focus'][2].endswith('worktree-chip'))
    step('folder picker','lab.open()',lambda s:s['focus'][1]=='picker-path')
    step('filter',fill('.picker-search','архи'),lambda s:s['calls'][-1][0]=='list' and
         'Архив' in s['dialogs'][0] and 'Снимки' not in s['dialogs'][0])
    step('clear filter',fill('.picker-search',''))
    step('folder arrow',lambda p:p.locator('.picker-list .picker-item').first.press('ArrowDown'))
    step('open nested',lambda p:p.keyboard.press('Enter'),lambda s:'Документы' in s['dialogs'][0])
    step('folder back',click('.picker-back'))
    step('root list',click('.picker-roots'))
    step('manual path',fill('#picker-path','/Проекты/Пример'))
    step('go',lambda p:p.locator('#picker-path').press('Enter'),lambda s:
         s['calls'][-1][1].endswith('%D0%BC%D0%B5%D1%80'))
    step('use folder',click('.dialog button.primary'),lambda s:s['calls'][-1]==['pick','/Проекты/Пример'])
    step('remote draft',"lab.draft('lab')",lambda s:'Создать от topic' in s['content'])
    step('choose remote branch',lambda p:p.locator(BRANCH).select_option(LOCAL),lambda s:s['branch']==LOCAL)
    step('reuse an existing tree',"lab.update({environmentPath:'/reuse',worktree:false,sourceBranch:''})",
         lambda s:'reuse=' in s['calls'][-1][1])
    step('new project','lab.create()',lambda s:len(s['dialogs'])==1)
    step('browse folders',click('.browser-item[title="repo"]'))
    step('name',fill(NAME,'Обзор проекта'))
    step('create',click(SAVE),lambda s:[call[0] for call in s['calls'][-4:]]==['POST','PUT','projects','result'])
    step('return to A',"lab.select('A')",lambda s:s['text']=='Место чтения')
    return pair.finish()


def wait_frame(p):
    p.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    assert not ERRORS,ERRORS


def hold(p,kind):
    p.evaluate('kind=>{lab.service.holds.add(kind)}',kind)


def release(p,index=-1,value=None):
    if value is None:
        p.evaluate('i=>lab.service.release(i)',index)
    else:
        p.evaluate('([i,value])=>lab.service.release(i,value)',[index,value])
    wait_frame(p)


def count(p,kind):
    return p.evaluate("kind=>lab.calls.filter(c=>c[0]===kind).length",kind)


def patch(text,**extra):
    return dict(patch='diff --git a/src/item.nv b/src/item.nv\n--- a/src/item.nv\n+++ b/src/item.nv\n@@ -1 +1 @@\n-a\n+'+text+'\n',**extra)


def diff_ready(browser,url,width,mode):
    p=page(browser,url,width,mode)
    if width<1101:
        click(RAIL)(p)
    hold(p,'diff')
    click(DIFF)(p)
    return p


def migration(p):
    p.evaluate("""lab.feed('session_migrated',{from_daemon:'local',to_daemon:'lab',workspace_cwd:'/repo'})""")


def stale_diffs(browser,url,width):
    old=patch('Прежнее содержимое',undo='ticket-A',hunks=[{'row':3,'key':'a','token':'token-A'}])
    for mode in ('original','candidate','guarded'):
        for stored in (False,True):
            p=diff_ready(browser,url,width,mode)
            if stored:
                release(p,value=old)
                expect(p.locator(PANEL)).to_contain_text('Прежнее содержимое')
            migration(p)
            if not stored:
                release(p,value=old)
            if mode!='guarded':
                expect(p.locator(PANEL)).to_contain_text('Прежнее содержимое')
                click('.diff-undo')(p)
                assert p.evaluate("lab.calls.some(c=>c[0]==='review'&&c[1]==='A'&&c[2].token==='ticket-A')")
            else:
                expect(p.locator(PANEL)).to_be_hidden()
                assert not p.locator(PANEL).text_content()
                for action in ('.diff-undo','.diff-reject','.diff-keep'):
                    expect(p.locator(action)).to_have_count(0)
                click(DIFF)(p)
                release(p,value=patch('Новая версия'))
                expect(p.locator(PANEL)).to_contain_text('Новая версия')
                assert not count(p,'review')
            p.close()
    p=diff_ready(browser,url,width,'guarded')
    p.evaluate("lab.feed('session_workspace_prepared',{path:'/other',base:'base2'})")
    click(DIFF)(p)
    release(p,0,'error')
    assert p.evaluate('lab.service.pending.length')==1
    expect(p.locator('.diff-patch-status')).to_have_count(1)
    release(p,value={'error':'failed'})
    expect(p.locator('.diff-refresh')).to_be_visible()
    prior=p.locator(PANEL).inner_text()
    assert 'failed' not in prior
    p.evaluate("window.oldRefresh=document.querySelector('.diff-refresh');true")
    p.evaluate("lab.change({head:'head-B'})")
    click(DIFF)(p)
    p.evaluate("lab.change({head:'head-A',registration:'new'})")
    click(DIFF)(p)
    release(p,1,{'error':'new error'})
    assert p.locator(PANEL).inner_text()==prior
    release(p,0,old)
    assert p.locator(PANEL).inner_text()==prior
    p.evaluate("oldRefresh.click()")
    assert p.evaluate("lab.service.pending.length")==0
    click('.diff-refresh')(p)
    release(p,value=patch('<img src=x onerror=alert(1)>',truncated=True))
    expect(p.locator(PANEL)).to_contain_text('<img src=x onerror=alert(1)>')
    expect(p.locator(PANEL+' img')).to_have_count(0)
    click('.diff-refresh')(p)
    release(p,value={'binary':True,'patch':'SECRET'})
    expect(p.locator(PANEL)).to_contain_text('Двоичные данные')
    assert 'SECRET' not in p.locator(PANEL).text_content()
    click('.diff-refresh')(p)
    p.evaluate("lab.change({access:'Denied'})")
    expect(p.locator(DIFF)).to_be_hidden()
    release(p,value=old)
    assert not p.locator(PANEL).text_content()
    p.evaluate("lab.change({access:'Allowed',grant:2})")
    expect(p.locator(DIFF)).to_be_visible()
    assert not p.locator(PANEL).text_content()
    assert not count(p,'review')
    p.close()
    print(width,'old undo on the native path reproduced, protected cache, revocation, errors and binary OK')


def repo(branch,refs,dirty=False):
    return {'body':{'path':'/repo','branch':branch,'is_repo':True,'sources':refs,'worktrees':['/reuse'],'dirty':dirty}}


def stale_git(browser,url,width):
    for mode in ('original','candidate','guarded'):
        p=page(browser,url,width,mode)
        hold(p,'git')
        p.evaluate("lab.draft('lab')")
        p.evaluate("lab.update({daemonId:'other'})")
        p.evaluate("lab.change({registration:'new',generation:3});lab.update({daemonId:'lab'})")
        fresh=p.evaluate("lab.service.pending.length")-1
        assert fresh>=2
        release(p,fresh,repo('main',[MAIN]))
        expect(p.locator(BRANCH)).to_be_visible()
        options=lambda:p.locator(BRANCH+' option').evaluate_all('rows=>rows.map(r=>r.value)')
        assert options()==['',MAIN],options()
        release(p,0,repo('topic',[MAIN,LOCAL]))
        if mode=='guarded':
            assert options()==['',MAIN],options()
            p.evaluate("""{
              const select=document.querySelector('select[aria-label="Создать от ветки"]')
              select.add(new Option('topic','refs/heads/topic'));select.value='refs/heads/topic'
              select.dispatchEvent(new Event('change'))
            }""")
            assert not count(p,'Branch') and not p.evaluate('lab.session().sourceBranch')
            p.evaluate("lab.change({registration:'newer'})")
            release(p,-1,repo('main',[MAIN,REMOTE]))
            p.locator(BRANCH).select_option(REMOTE)
            assert count(p,'Branch')==1 and p.evaluate('lab.session().sourceBranch')==REMOTE
            release(p,-1,repo('main',[MAIN]))
            assert p.evaluate('lab.session().sourceBranch')==REMOTE
            expect(p.locator(BRANCH+' option:checked')).to_be_disabled()
            p.evaluate("lab.change({opening:'again'})")
            release(p,-1,repo('main',[MAIN]))
            while p.evaluate("lab.service.pending.length"):
                release(p,0,'error')
            expect(p.locator(BRANCH)).to_be_visible()
            assert p.evaluate('lab.session().sourceBranch')==REMOTE
        else:
            assert options()==['',MAIN,LOCAL]
            p.locator(BRANCH).select_option(LOCAL)
            assert p.evaluate('lab.session().sourceBranch')==LOCAL
        p.close()

    p=page(browser,url,width,'guarded')
    hold(p,'git')
    p.evaluate("lab.draft('lab',{environmentPath:'/reuse',worktree:false})")
    was=count(p,'git')
    assert was==2
    p.evaluate("lab.change({registration:'new',generation:2})")
    assert count(p,'git')==4
    for index in [3,2]:
        release(p,index,repo('current',[MAIN]))
    expect(p.locator(CHIP)).to_contain_text('current')
    for index in [1,0]:
        release(p,index,repo('outdated',[LOCAL],True))
    expect(p.locator(CHIP)).to_contain_text('current')
    expect(p.locator('.daemon-picker-warning')).to_be_hidden()
    expect(p.locator(BRANCH)).to_be_hidden()
    expect(p.locator(CHIP)).to_be_disabled()
    p.close()
    print(width,'remote Git ABA reproduced, expired branch and reused tree protected')


def stale_choice(browser,url,width):
    p=page(browser,url,width,'guarded')
    p.evaluate('lab.draft()')
    hold(p,'git')
    p.locator(FIELD).fill('Сохранить ввод')
    attach(p,'имя.png','picker')
    for change in ["lab.change({revision:3})","lab.change({grant:5})","lab.change({registration:'r2'})",
                   "lab.change({instance:'T2'})","lab.change({opening:'again'})",
                   "lab.select('A');lab.select('draft1')","lab.update({draft:false})"]:
        click(CHIP)(p)
        expect(p.locator('#workspace-source')).to_be_disabled()
        p.evaluate("window.previousSave=document.querySelector('.dialog button.primary');true")
        p.evaluate(change)
        expect(p.locator(DIALOG)).to_have_count(0)
        p.locator(FIELD).focus()
        before=p.evaluate('lab.state()')
        release(p,value=repo('old',[LOCAL]))
        p.evaluate("previousSave.disabled=false;previousSave.click()")
        assert before==p.evaluate('lab.state()'),change
        assert not count(p,'Signal') and not count(p,'Preference')
    click(CHIP)(p)
    release(p,value=repo('main',[MAIN,REMOTE]))
    p.locator('#workspace-source').select_option(REMOTE)
    click('.dialog button.primary')(p)
    assert count(p,'session_workspace')==1
    assert p.evaluate("lab.calls.at(-1)[3]")=={'worktree':True,'source_branch':REMOTE}
    p.evaluate("lab.update({routeState:{useTree:true,sourceBranch:'refs/remotes/origin/release/v1'}})")
    click(CHIP)(p)
    release(p,value=repo('main',[MAIN,REMOTE]))
    click('.dialog button.primary')(p)
    assert count(p,'session_workspace')==1
    assert p.evaluate("lab.state().text")=='Сохранить ввод'
    assert p.evaluate("lab.state().files")==['Изображение имя.png']
    assert not count(p,'send-blocked')
    p.close()
    print(width,'no stale draft changes or session signals, unknown is held')


def creation(p):
    p.evaluate('lab.create()')
    p.locator(PATH).fill('/repo')
    p.locator(NAME).fill('Проверка')
    click(SAVE)(p)
    wait_frame(p)


def guarded_creation(browser,url,width):
    for mode in ('original','candidate','guarded'):
        p=page(browser,url,width,mode)
        p.evaluate("lab.service.put='lost';lab.draft('lab')")
        p.locator(FIELD).fill('Беречь черновик')
        creation(p)
        expect(p.locator('.field-error:visible')).to_have_count(1)
        assert count(p,'POST')==count(p,'PUT')==1
        assert p.evaluate('lab.service.checkouts.size')==1
        if mode=='guarded':
            assert not count(p,'DELETE')
            expect(p.locator('.field-error:visible')).to_have_text('Проект создан, привязка не подтверждена')
            expect(p.locator(PATH)).to_have_value('/repo')
            expect(p.locator(NAME)).to_have_value('Проверка')
            expect(p.locator(PATH)).to_be_disabled()
            click(SAVE)(p)
            expect(p.locator(FORM)).to_have_count(0)
            assert count(p,'checkouts')==2
            assert count(p,'POST')==count(p,'PUT')==1
            assert p.evaluate("lab.calls.at(-1)")==['result',{'id':'fedcba000001','daemonId':'lab','path':'/repo'}]
        else:
            assert count(p,'DELETE')==1
            expect(p.locator('.field-error:visible')).to_contain_text('Проект не создан')
        expect(p.locator(FIELD)).to_have_value('Беречь черновик')
        p.close()
    for kind,plan in [('post','empty'),('post','broken'),('post','lost'),('put','unlock'),
                      ('put','broken'),('put','refused')]:
        p=page(browser,url,width,'guarded')
        p.evaluate('([kind,status])=>{lab.service[kind]=status}',[kind,plan])
        creation(p)
        expect(p.locator('.field-error:visible')).to_have_count(1)
        assert not count(p,'DELETE')
        if plan=='refused':
            expect(p.locator('.field-error:visible')).to_have_text('Проект создан, папка не привязана')
        click(SAVE)(p)
        wait_frame(p)
        if kind=='put' and plan!='refused':
            expect(p.locator(FORM)).to_have_count(0)
            assert count(p,'projects')==1
        else:
            expect(p.locator(FORM)).to_be_visible()
            assert not count(p,'projects')
        assert count(p,'POST')==1 and count(p,'PUT')==int(kind=='put')
        assert not count(p,'DELETE')
        p.close()
    for when in ['checkout','POST','PUT']:
        p=page(browser,url,width,'guarded')
        hold(p,when)
        creation(p)
        expect(p.locator(SAVE)).to_be_disabled()
        p.evaluate("document.querySelector('.project-new').requestSubmit()")
        if when=='POST':
            p.evaluate("document.querySelector('.overlay.layer').dispatchEvent(new MouseEvent('mousedown'))")
        else:
            p.evaluate("lab.change({access:'Denied'})")
        expect(p.locator(FORM)).to_have_count(0)
        p.locator(FIELD).fill('Новый текст')
        release(p)
        assert count(p,'POST')==int(when!='checkout') and count(p,'PUT')==int(when=='PUT')
        assert not count(p,'DELETE') and not count(p,'projects')
        expect(p.locator(FIELD)).to_have_value('Новый текст')
        expect(p.locator(FIELD)).to_be_focused()
        p.close()
    print(width,'native DELETE reproduced, unknown POST/PUT, refusal, cancellation, expiry and reconciliation OK')


def recovered_form(browser,url,width):
    def reopen(p):
        p.reload()
        p.evaluate("async()=>{await (await import('./fixture.mjs')).launch('durable');lab.create()}")
        expect(p.locator(PATH)).to_have_value('/repo')
        expect(p.locator(NAME)).to_have_value('Проверка')

    for kind,outcome in [('post','lost'),('put','unlock'),('put','lost')]:
        p=page(browser,url,width,'durable')
        p.evaluate("([kind,value])=>{lab.service[kind]=value}",[kind,outcome])
        creation(p)
        expect(p.locator('.field-error:visible')).to_have_count(1)
        state=p.evaluate('()=>[[...lab.service.projects],[...lab.service.checkouts]]')
        assert count(p,'POST')==1 and count(p,'PUT')==int(kind=='put')
        assert len(state[0])==1
        reopen(p)
        # This backend is local to the test. Recreate its independent state
        # while leaving the client to recover only from its own IndexedDB.
        p.evaluate("""([projects,links])=>{
          for (const [key,value] of projects) lab.service.projects.set(key,value)
          if (lab.service && links.length) {
            for(const [key,value] of links) lab.service.checkouts.set(key,value)
          }
        }""",state)
        if outcome=='lost' and kind=='put':
            p.evaluate('lab.service.checkouts.clear()')
        click(SAVE)(p)
        expect(p.locator('.field-error:visible')).to_contain_text('сохранённая операция')
        click(SAVE)(p)
        if kind=='post':
            expect(p.locator('.field-error:visible')).to_contain_text('Создание проекта не подтверждено')
            assert not count(p,'checkouts') and not count(p,'projects')
        else:
            if outcome=='lost':
                expect(p.locator('.field-error:visible')).to_contain_text('привязка не подтверждена')
                assert count(p,'checkouts')==1
                p.evaluate("lab.service.checkouts.set('fedcba000001',{lab:{path:'/else'}});true")
                click(SAVE)(p)
                expect(p.locator('.field-error:visible')).to_contain_text('другая папка')
                assert not count(p,'projects')
                p.evaluate("lab.service.checkouts.set('fedcba000001',{lab:{path:'/repo'}});true")
                click(SAVE)(p)
            expect(p.locator(FORM)).to_have_count(0)
            assert count(p,'projects')==1
            assert p.evaluate('lab.calls.at(-1)[1].id')=='fedcba000001'
        assert not any(count(p,k) for k in ('POST','PUT','DELETE'))
        p.close()

    ctx=browser.new_context(viewport={'width':width,'height':840},locale='ru-RU',service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
    ctx.set_default_timeout(5500)
    p,other=ctx.new_page(),ctx.new_page()
    for tab in (p,other):
        tab.on('pageerror',lambda err:ERRORS.append(str(err)))
        tab.goto(url+'compare.html')
        tab.evaluate("async()=>{await (await import('./fixture.mjs')).launch('durable')}")
        hold(tab,'checkout')
        creation(tab)
        expect(tab.locator(SAVE)).to_be_disabled()
    for tab in (p,other):
        tab.evaluate('lab.service.release()')
    for tab in (p,other):
        tab.wait_for_function("()=>!document.querySelector('.project-new button[type=submit]')?.disabled")
    for kind in ('POST','PUT','projects'):
        assert count(p,kind)+count(other,kind)==1,kind
    assert not count(p,'DELETE') and not count(other,'DELETE')
    ctx.close()

    for body in [None,{},dict(path=312),dict(path=' ')]:
        p=page(browser,url,width,'guarded')
        hold(p,'checkout')
        creation(p)
        release(p,value=dict(body=body))
        expect(p.locator('.field-error:visible')).to_contain_text('проверить путь')
        assert not count(p,'POST') and not count(p,'PUT')
        p.close()
    print(width,'restored project intent, late checkout, concurrent tabs and incomplete check OK')


def workspace_demo(browser,url,width):
    p=page(browser,url,width,False,True)
    p.goto(url+'?workspace=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    expect(p.locator('.log')).to_contain_text('Откройте панель „Сведения“ и нажмите „Показать изменения“')
    expect(p.locator('.usage-card .usage-summary')).to_have_text('В примере рабочей среды данные о расходе недоступны.')
    expect(p.locator('.usage-card button')).to_be_disabled()
    assert p.evaluate("typeof window.lab")=='undefined'
    if width<800:
        click('.chat-back')(p)
    click('.sidebar-new')(p)
    p.locator(FIELD).fill('Задание для нового проекта')
    click('.project-chip')(p)
    p.locator('.menu-item').filter(has_text='Новый проект').click()
    p.locator(FORM+' select[name=daemon]').select_option('lab')
    p.locator(PATH).fill('/путь с пробелом')
    p.locator(NAME).fill('Проверочный проект')
    click(SAVE)(p)
    expect(p.locator(FORM)).to_have_count(0)
    expect(p.locator('.project-chip')).to_contain_text('Проверочный проект')
    expect(p.locator('.daemon-picker')).to_contain_text('Стенд')
    expect(p.locator(FIELD)).to_have_value('Задание для нового проекта')
    p.locator(FIELD).press('Enter')
    expect(p.locator(FIELD)).to_have_value('')
    expect(p.locator('.log')).to_contain_text('Задание для нового проекта')
    wait_frame(p)
    p.close()
    print(width,'exported project selection, daemon, preserved text and first message OK')


def guarded_start(browser,url,width):
    p=page(browser,url,width,'guarded')
    p.evaluate("lab.draft('lab',{sourceBranch:'refs/heads/topic'})")
    expect(p.locator(BRANCH)).to_have_value(LOCAL)
    field=p.locator(FIELD)
    field.fill('Новая работа')
    hold(p,'git')
    for change in (None,"lab.change({registration:'again',generation:3})"):
        field.press('Enter')
        p.wait_for_function('lab.service.pending.length===1')
        if change:
            p.evaluate(change)
            release(p,-1,repo('main',[MAIN]))
        release(p,0,repo('main',[MAIN,LOCAL] if change else [MAIN]))
        assert not count(p,'register') and not count(p,'handoff')
        expect(field).to_have_value('Новая работа')
    expect(p.locator(BRANCH+' option:checked')).to_be_disabled()
    p.locator(BRANCH).select_option(MAIN)
    release(p,-1,repo('main',[MAIN]))
    field.press('Enter')
    p.wait_for_function('lab.service.pending.length===1')
    release(p,0,repo('main',[MAIN]))
    expect(field).to_have_value('')
    assert count(p,'register')==count(p,'handoff')==1
    command=p.evaluate("lab.calls.find(c=>c[0]==='register')[2]")
    assert command['source_branch']==MAIN and command['environment_mode']=='worktree'
    assert command['daemon_id']=='lab' and command['project_id']=='project'
    p.close()
    print(width,'expired Git selection rejected before the first message, current ref accepted once')

def protected_picker(browser,url,width):
    p=page(browser,url,width,'guarded')
    hold(p,'list')
    p.evaluate('lab.open()')
    release(p)
    rows=p.locator('.picker-list .picker-item')
    path=p.locator('#picker-path')
    query=p.locator('.picker-search')
    expect(rows).to_have_count(3)
    query.focus()
    cdp=p.context.new_cdp_session(p)
    cdp.send('Input.imeSetComposition',{'text':'арх','selectionStart':3,'selectionEnd':3})
    expect(rows).to_have_count(3)
    cdp.send('Input.insertText',{'text':'арх'})
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('Архив')
    query.fill('')
    expect(rows).to_have_count(3)
    assert count(p,'list')==1
    path.focus()
    path.evaluate("""el=>{
      window.detachedPath=el
      el.dispatchEvent(new CompositionEvent('compositionstart'))
      el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
      el.dispatchEvent(new CompositionEvent('compositionend'))
      el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true}))
    }""")
    assert count(p,'list')==1
    path.fill('/other')
    p.keyboard.down('Enter')
    p.keyboard.down('Enter')
    p.keyboard.up('Enter')
    assert count(p,'list')==2
    p.evaluate("lab.change({access:'Denied'})")
    expect(p.locator('#picker-path')).to_have_count(0)
    p.locator(FIELD).fill('Продолжение')
    assert p.evaluate("""()=>detachedPath.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',cancelable:true}))""")
    release(p,value={'body':{'path':'/other','entries':[{'name':'hidden','dir':True}]}})
    assert count(p,'list')==2 and 'hidden' not in p.locator('body').inner_text()
    expect(p.locator(FIELD)).to_be_focused()
    expect(p.locator(FIELD)).to_have_value('Продолжение')
    p.close()
    print(width,'IME, local filtering, single Enter, release and closed folder reply OK')


def run(browser,url):
    total=0
    for width in (1280,1024,390):
        total+=parity(browser,url,width)
        for probe in (stale_diffs,stale_choice,stale_git,guarded_start,guarded_creation,
                      recovered_form,protected_picker,workspace_demo):
            probe(browser,url,width)
            assert not ERRORS,ERRORS
    assert total==121,total
    print('PASS',total,'workspace comparisons and 24 guarded scenarios')


if __name__=='__main__':
    run_browser(build,run)
