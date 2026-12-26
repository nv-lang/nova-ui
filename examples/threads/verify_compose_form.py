"""Compare the manual and typed forms on the isolated threads host."""
from pathlib import Path
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'kanban/reactive'))
from build import compile_board, UI


def compare(url, html):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for typed in (False, True):
            page = browser.new_page()
            for name in ['form.mjs', 'model.mjs']:
                page.route('**/' + name, lambda route: route.fulfill(
                    path=UI / 'client' / route.request.url.split('/')[-1],
                    content_type='text/javascript'))
            page.goto(url)
            expect(page.locator('#tree')).to_have_attribute('data-ready', 'true')
            if typed:
                page.evaluate("""async html => {
                  const {bindForm} = await import('/form.mjs')
                  const original = document.querySelector('#compose')
                  original.hidden = true
                  original.insertAdjacentHTML('beforebegin', html)
                  const input = original.querySelector('#source')
                  bindForm(document.querySelector('[data-ui-form]'), {source: input.value}, delta => {
                    input.value = delta.source
                    original.requestSubmit()
                    return {ok:true}
                  })
                }""", html)
            form = page.locator('[data-ui-form]' if typed else '#compose')
            field = form.get_by_role('textbox', name='Пример сообщения агента')
            expect(field).to_have_attribute('maxlength', '4096')
            field.fill('::thread[Другой поток]{id:"chat"}')
            form.locator('button').click()
            expect(page.locator('#card button')).to_have_text('Другой поток')
            literal = '::move[<img src=x>]{id:ui}'
            field.fill(literal)
            field.press('Enter')
            expect(page.locator('#card')).to_have_text(literal)
            expect(page.locator('#card img, #card button')).to_have_count(0)
            page.close()
        browser.close()
        print('PASS manual and typed forms on local threads host')


if __name__ == '__main__':
    markup = compile_board(HERE / 'compose.nv').decode()
    server = subprocess.Popen(['node', HERE / 'preview.mjs'], stdout=subprocess.PIPE, text=True)
    try:
        compare(server.stdout.readline().strip(), markup)
    finally:
        server.terminate()
        server.wait()
