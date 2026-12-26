"""Compile the example, then submit it in Chromium against an isolated adapter."""
import argparse
from playwright.sync_api import sync_playwright, expect
from build import compile_board, HERE, UI


def verify(markup):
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
