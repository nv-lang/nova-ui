"""Hold a real Web Lock to make concurrent submissions deterministic."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright, expect
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

KEY = 'novaui.kanban.v1'


class Quiet(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript'}

    def log_message(self, *args):
        pass


def hold(page):
    page.evaluate("""key => new Promise(resolve => {
        navigator.locks.request(key, () => new Promise(release => {
            window.releaseBoard = release
            resolve()
        }))
    })""", KEY)


def queued(page, n):
    page.wait_for_function(
        'async ([key, n]) => (await navigator.locks.query()).pending.filter(l => l.name === key).length === n',
        arg=[KEY, n], timeout=5000)


def tamper(browser, url):
    for name in ('main.mjs', 'handlers.js'):
        page = browser.new_page()
        diagnostics = []
        page.on('console', lambda message: diagnostics.append(message.text))
        page.route(url + name, lambda route: route.fulfill(
            content_type='text/javascript', body='globalThis.changed = true'))
        page.goto(url)
        assert any('integrity' in item.lower() and name in item for item in diagnostics), diagnostics
        assert not page.evaluate('Boolean(globalThis.changed)')
        expect(page.locator('article')).to_have_count(0)
        page.close()
        print('PASS rejected modified', name)


def test(browser, url):
    context = browser.new_context()
    errors = []
    a, b = context.new_page(), context.new_page()
    for page, title in [(a, 'First'), (b, 'Second')]:
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        expect(page.locator('article')).to_have_count(3)
        page.locator('header button').click()
        page.locator('input').fill(title)
    hold(a)
    for i, page in enumerate((a, b), 1):
        page.locator('input').press('Enter')
        queued(a, i)
    a.evaluate('window.releaseBoard()')
    expect(a.locator('article')).to_have_count(4)
    expect(b.locator('#editor h2')).to_contain_text('Не удалось')
    expect(b.locator('input')).to_have_value('Second')
    stored = a.evaluate('key => JSON.parse(localStorage.getItem(key))', KEY)
    assert [c['title'] for c in stored['cards'][3:]] == ['First']
    a.locator('header button').click()
    field = a.locator('input')
    field.fill('Draft')
    observed = field.evaluate("""async el => {
        const {setFieldLabel} = await import('./model.mjs')
        el.setSelectionRange(1, 3)
        let ended = false
        el.addEventListener('compositionend', () => { ended = true }, {once: true})
        el.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true}))
        setFieldLabel(el, 'Task title')
        const state = [el === document.activeElement, el.selectionStart, el.selectionEnd,
            el.value, el.labels[0].textContent, ended]
        el.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true, data: el.value}))
        return state
    }""")
    assert observed == [True, 1, 3, 'Draft', 'Task title', False], observed
    field.fill('A')
    hold(a)
    field.press('Enter')
    queued(a, 1)
    field.fill('B')
    field.fill('A')
    a.evaluate('window.releaseBoard()')
    a.evaluate('key => navigator.locks.request(key, () => {})', KEY)
    expect(field).to_be_focused()
    expect(field).to_have_value('A')
    assert stored == a.evaluate('key => JSON.parse(localStorage.getItem(key))', KEY)
    assert not errors, errors
    context.close()
    print('PASS one write from two tabs, stale draft retained, A-B-A retained')


if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve(strict=True)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=root)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                url = 'http://127.0.0.1:%d/' % server.server_port
                test(browser, url)
                tamper(browser, url)
                browser.close()
        finally:
            server.shutdown()
