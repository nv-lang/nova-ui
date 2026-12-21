"""Isolated route controls after an actual owner answer in the exported UI."""
from verify_finish import build,run_browser,page,choose_thread,expect,OFFER,OPTION,SEND,pick,ERRORS,shared_context


def route(b,u,w,full):
    p=page(b,u,w,False,True)
    p.goto(u+'?task=guarded')
    def select():
        expect(p.locator('html')).to_have_attribute('data-booted','1')
        choose_thread(p,'early')
    select()
    p.locator(OFFER).click()
    expect(p.locator(OPTION)).to_have_count(4)
    pick(p,3 if full else 2)
    p.locator(SEND).click()
    panel=p.locator('.stage-watch')
    rows=panel.locator('li')
    def act(name):
        panel.locator('[data-action='+name+']').click()
    expect(rows).to_have_count(5 if full else 3)
    expect(rows.first).to_contain_text('Ожидает')
    expect(panel.locator('[data-action=Skip]')).to_have_count(0)
    act('Open')
    act('Pause')
    expect(rows.first).to_contain_text('Приостановлен')
    p.reload()
    select()
    expect(rows.first).to_contain_text('Приостановлен')
    act('Resume')
    act('Complete')
    expect(rows.first).to_contain_text('Завершён')
    if full:
        act('Open')
        act('Complete')
    act('Open')
    panel.get_by_text('Есть ошибки',exact=True).click()
    tests=rows.nth(2 if full else 1)
    expect(tests).to_contain_text('Завершён · ошибки')
    if full:
        act('Skip')
        expect(rows.nth(3)).to_contain_text('Пропущен')
    act('Open')
    act('Complete')
    expect(panel).to_contain_text('Закрытие задачи не подтверждено')
    p.once('dialog',lambda d:d.dismiss())
    tests.locator('[data-action=Reset]').click()
    expect(tests).to_contain_text('ошибки')
    p.once('dialog',lambda d:d.accept())
    tests.locator('[data-action=Reset]').click()
    expect(tests).to_contain_text('Ожидает')
    expect(rows.first).to_contain_text('Завершён')
    expect(rows.last).to_contain_text('Ожидает')
    expect(panel).not_to_contain_text('ошибки')
    act('Open')
    panel.get_by_text('Тесты прошли',exact=True).click()
    expect(tests).to_contain_text('Завершён · прошли')
    assert not ERRORS,ERRORS
    assert p.evaluate("typeof window.lab==='undefined'")
    p.close()


def two_tabs(b,u,w):
    context,blocked=shared_context(b,u,w)
    try:
        p,q=context.new_page(),context.new_page()
        def show(tab):
            tab.goto(u+'?task=guarded')
            expect(tab.locator('html')).to_have_attribute('data-booted','1')
            choose_thread(tab,'early')
            return tab.locator('.stage-watch')
        a=show(p)
        p.locator(OFFER).click()
        expect(p.locator(OPTION)).to_have_count(4)
        pick(p,2)
        p.locator(SEND).click()
        expect(a).to_be_visible()
        other=show(q)
        other.locator('[data-action=Open]').evaluate('e=>{window.previous=e}')
        a.locator('[data-action=Open]').click()
        expect(other).to_contain_text('В работе')
        assert q.evaluate('!previous.isConnected')
        other.locator('[data-action=Pause]').click()
        expect(a).to_contain_text('Приостановлен')
        a.locator('[data-action=Resume]').click()
        a.locator('[data-action=Complete]').click()
        expect(other).to_contain_text('Завершён')
        p.once('dialog',lambda d:d.accept())
        a.locator('[data-action=Reset]').click()
        expect(other.locator('li').first).to_contain_text('Ожидает')
        q.evaluate('previous.click()')
        expect(other.locator('li').first).to_contain_text('Ожидает')
        fresh=show(p)
        expect(fresh.locator('li').first).to_contain_text('Ожидает')
        assert not blocked and not ERRORS,(blocked,ERRORS)
    finally:
        context.close()


def run(b,u):
    for w in (390,1024,1280):
        for full in (False,True):
            route(b,u,w,full)
            print(w,'full' if full else 'fast','OK')
        two_tabs(b,u,w)
        print(w,'two tabs OK')


if __name__=='__main__':
    run_browser(build,run)
