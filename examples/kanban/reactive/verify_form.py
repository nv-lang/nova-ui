"""Compile the example, then submit it in Chromium against an isolated adapter."""
import argparse
from playwright.sync_api import sync_playwright, expect
from build import compile_board, HERE, UI


def check_ordered(page):
    expect(page.get_by_role('group', name='Трудоёмкость в баллах')).to_have_count(1)
    assert page.locator('form input').evaluate_all(
        'xs => xs.map(x => x.name)'
    ) == ['task_title', 'estimate_points', 'note', 'done']
    page.evaluate("""async () => {
      const {bindForm} = await import('/form.mjs')
      window.calls = []
      window.stopForm = bindForm(document.querySelector('form'),
        {title:'Task', points:0, note:'', done:false, revision:1}, async delta => {
          calls.push(delta)
          return {ok:true}
        })
    }""")
    title = page.get_by_role('textbox', name='Название')
    points = page.get_by_role('textbox', name='Оценка')
    note = page.get_by_role('textbox', name='Примечание')
    done = page.get_by_role('checkbox', name='Готово')
    submit = page.get_by_role('button', name='Сохранить')
    expect(points).to_have_value('0')
    for control in [title, points, note, done, submit]:
        page.keyboard.press('Tab')
        expect(control).to_be_focused()
    for invalid in ['', ' ', '1.5', '12abc', '1e3', '9007199254740992', '-9007199254740992']:
        points.fill(invalid)
        submit.click()
        expect(points).to_be_focused()
        expect(points).to_have_value(invalid)
        expect(points).to_have_accessible_description('Введите целое число от −9007199254740991 до 9007199254740991.')
        assert page.evaluate('calls.length') == 0
    for value in [-9007199254740991, 9007199254740991, 0]:
        points.fill(str(value))
        submit.click()
        expect(points).not_to_have_attribute('aria-invalid', 'true')
    submit.click()
    assert page.evaluate('calls') == [
        {'estimate_points': n} for n in [-9007199254740991, 9007199254740991, 0]]
    page.evaluate('stopForm()')
    expect(page.locator('[aria-describedby]')).to_have_count(0)
    print('PASS stable DOM and tab order, custom component, exact integers and renamed delta')


def verify(markup, ordered=False):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        def serve(route):
            path = route.request.url.split('/')[-1]
            if path in ('form.mjs', 'model.mjs'):
                return route.fulfill(path=UI / 'client' / path, content_type='text/javascript')
            route.fulfill(body=markup, content_type='text/html; charset=utf-8')
        page.route('**/*', serve)
        page.goto('http://127.0.0.1/')
        if ordered:
            check_ordered(page)
            browser.close()
            return
        expect(page.locator('input')).to_have_count(2)
        assert page.locator('form input').evaluate_all(
            'xs => xs.map(x => [x.dataset.source, x.name, x.type])'
        ) == [['title', 'task_title', 'text'], ['done', 'done', 'checkbox']]
        page.evaluate("""async () => {
          const {bindForm} = await import('/form.mjs')
          window.calls = []
          window.stopForm = bindForm(document.querySelector('form'),
            {title:'First', done:true, revision:1}, async delta => {
              calls.push(delta)
              if (calls.length === 1) throw Error()
              return {ok:true}
            }, [row => !row.title.trim() && {field:'title', message:'Введите название'}])
        }""")
        title = page.get_by_role('textbox', name='Название')
        done = page.get_by_role('checkbox', name='Готово')
        submit = page.get_by_role('button', name='Сохранить')
        expect(title).to_have_attribute('maxlength', '160')
        title.fill(' ')
        submit.click()
        expect(title).to_be_focused()
        expect(title).to_have_attribute('aria-invalid', 'true')
        expect(title).to_have_accessible_description('Введите название')
        assert page.evaluate('calls.length') == 0
        title.fill('Draft')
        done.uncheck()
        submit.click()
        expect(page.get_by_role('alert')).to_contain_text('Не удалось')
        expect(title).to_have_accessible_description('')
        expect(title).to_have_value('Draft')
        expect(done).not_to_be_checked()
        submit.click()
        submit.click()
        done.check()
        submit.click()
        delta = {'task_title':'Draft', 'done':False}
        assert page.evaluate('calls') == [delta, delta, {'done': True}]
        page.evaluate('stopForm()')
        expect(page.locator('[aria-describedby]')).to_have_count(0)
        browser.close()
        print('PASS typed controls, validation focus, retry, rename, bool, no-op, dispose')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--d531', action='store_true',
                     help='Compare the experimental field traversal with the explicit form')
    args = cli.parse_args()
    markup = compile_board(HERE / 'form.nv')
    if args.d531:
        generated = compile_board(HERE / 'form_fields.nv')
        if generated != markup:
            raise AssertionError(f'Explicit form {markup!r} differs from D531 {generated!r}')
        print('PASS identical markup from explicit controls and D531')
        markup = generated
    verify(markup.decode())
    if args.d531:
        verify(compile_board(HERE / 'form_ordered.nv').decode(), ordered=True)
