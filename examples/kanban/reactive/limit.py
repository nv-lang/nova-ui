"""One source edit must affect both the browser and the persisted-data check."""
import sys
import tempfile
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from build import HERE, compile_board, export
from races import Quiet, KEY


def check(page, url):
    page.goto(url)
    expect(page.locator('article')).to_have_count(3)
    page.locator('header button').click()
    field = page.locator('#editor input')
    expect(field).to_have_attribute('maxlength', '40')
    for count in (21, 20):
        field.evaluate("""(input, title) => {
            input.value = title
            input.dispatchEvent(new Event('input', {bubbles:true}))
        }""", '😀' * count)
        field.press('Enter')
        if count == 21:
            expect(field).to_be_visible()
            assert page.evaluate('key => localStorage.getItem(key)', KEY) is None
        else:
            expect(page.locator('article')).to_have_count(4)
    page.reload()
    expect(page.locator('article')).to_have_count(4)
    page.evaluate("""key => {
        const board = JSON.parse(localStorage.getItem(key))
        board.cards.at(-1).title += '!'
        localStorage.setItem(key, JSON.stringify(board))
    }""", KEY)
    page.reload()
    expect(page.locator('main')).to_have_attribute('inert', '')
    print('PASS 160 -> 40: form, save, reload, invalid stored value')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='ui-limit-') as tmp:
        source = Path(tmp) / 'board.nv'
        out = Path(tmp) / 'site'
        text = (HERE / 'board.nv').read_text('utf8')
        assert text.count('maxLength: 160') == 1
        source.write_text(text.replace('maxLength: 160', 'maxLength: 40'), encoding='utf8')
        export(out, Path(sys.argv[1]), compile_board(source))
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=out)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch()
                    check(browser.new_page(), 'http://127.0.0.1:%d/' % server.server_port)
                    browser.close()
            finally:
                server.shutdown()
