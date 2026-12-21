"""Run both reactive adapters in Chromium with a local, read-only fixture."""
import gzip
import html
from pathlib import Path
import re
import sys

from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
BOARD = HERE.parents[1] / 'examples/kanban'
ALULA = Path(sys.argv[1]).resolve()
ENGINES = {
    'alpine': '@alpinejs/csp/dist/module.esm.min.js',
    'signals': '@preact/signals-core/dist/signals-core.mjs',
}


def screen():
    source = (BOARD / 'board.nv').read_text('utf8')
    titles = re.findall(r'"([^"]+)"', source.split('fn titles()', 1)[1].split('=> [', 1)[1].split(']', 1)[0])
    phases = re.findall(r'"(\w+)"', source.split('mut items []str = [', 1)[1].split(']', 1)[0])
    assert len(phases) == len(titles) == 8
    lanes = ''
    for phase, heading in [('Todo', 'К работе'), ('InProgress', 'В работе'), ('Done', 'Готово')]:
        cards = ''.join(
            f'<button class="ui-button" data-key="{i}" data-id="#{i+1}" data-action="open" '
            f'data-text="title{i}" data-visible="show{i}">{html.escape(title)}</button>'
            for i, title in enumerate(titles) if phases[i] == phase)
        lanes += f'<div class="ui-column" data-ref="{phase}"><span class="heading">{heading}</span>{cards}</div>'
    page = (BOARD / 'index.html').read_text('utf8')
    page = re.sub('<aside>.*?</aside>', '<p>Нажмите на карточку для правки или переноса.</p>', page)
    moves = ''.join(f'<button data-move="{action}" data-visible="allow{action}">{label}</button>'
                    for action, label in [('Start', 'Начать'), ('Complete', 'Завершить'),
                                          ('Return', 'Вернуть'), ('Reopen', 'Открыть снова')])
    return (page.replace('@BOARD@', f'<div class="ui-row" data-nova="board" data-key="main">{lanes}</div>').replace('@REV@', '0')
            .replace('<output>', '<output data-text="status">')
            .replace('<input type="search"', '<input data-model="query" type="search"')
            .replace('<h2></h2>', '<h2 data-text="heading"></h2><input aria-label="Название" data-model="draft">'
                     '<button id="save" data-disabled="invalid">Сохранить</button>')
            .replace('<div></div>', f'<div>{moves}</div>'))


def exercise(browser, engine, width):
    page = browser.new_page(viewport={'width': width, 'height': 840})
    page.set_default_timeout(3000)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    files = {'/app.mjs': HERE / 'board.mjs', '/adapter.mjs': HERE / (engine + '.mjs'),
             '/browser.js': HERE.parents[1] / 'client/browser.js',
             '/field.js': HERE.parents[1] / 'client/field.js',
             '/engine.js': HERE / 'node_modules' / ENGINES[engine],
             '/task.json': ALULA / 'fixtures/kanban/task.json', '/board.css': BOARD / 'board.css'}
    files.update({'/alula/' + p.name: p for p in (ALULA / 'src').glob('*.mjs')})
    base = 'http://127.0.0.1/'

    def serve(route):
        url = route.request.url
        if url == base:
            route.fulfill(body=screen(), content_type='text/html; charset=utf-8',
                          headers={'Content-Security-Policy': "default-src 'self'; object-src 'none'"})
        elif url.startswith(base) and (path := files.get(url[len(base)-1:])):
            mime = {'.css': 'text/css', '.json': 'application/json'}.get(path.suffix, 'text/javascript')
            route.fulfill(body=path.read_bytes(), content_type=mime + '; charset=utf-8')
        else:
            errors.append(url)
            route.abort()

    page.route('**/*', serve)
    try:
        page.goto(base)
        page.wait_for_selector('body[data-ready=yes]')
        card = page.locator('[data-key="0"]')
        search = page.locator('[type=search]')
        draft = page.locator('[data-model=draft]')
        save = page.locator('#save')
        search.fill('API')
        visible = page.locator('[data-action=open]:visible')
        expect(visible).to_have_count(1)
        expect(card).to_be_hidden()
        search.fill('')
        expect(visible).to_have_count(8)
        original = card.inner_text()
        card.click()
        draft.fill('   ')
        expect(save).to_be_disabled()
        page.keyboard.press('Escape')
        expect(card).to_have_text(original)
        card.click()
        expect(draft).to_have_value(original)
        title = 'Тест <b> & "Nova"'
        draft.fill(title)
        save.click()
        expect(card).to_have_text(title)
        expect(card.locator('b')).to_have_count(0)
        for action, phase in [('Start', 'InProgress'), ('Return', 'Todo'),
                              ('Start', 'InProgress'), ('Complete', 'Done'), ('Reopen', 'InProgress')]:
            card.click()
            expect(page.locator('dialog h2')).to_have_text(title)
            if action == 'Start':
                reject = page.locator('[data-move=Complete]')
                expect(reject).to_be_hidden()
                reject.evaluate('el => el.click()')
                expect(page.locator('dialog')).to_be_visible()
                expect(page.locator('[data-ref=Todo] [data-key="0"]')).to_have_count(1)
            page.locator(f'[data-move={action}]').click()
            expect(page.locator(f'[data-ref={phase}] [data-key="0"]')).to_have_text(title)
        search.fill('тест <b>')
        expect(visible).to_have_count(1)
        expect(card).to_be_visible()
        search.fill('')
        expect(visible).to_have_count(8)
        cdp = page.context.new_cdp_session(page)
        search.focus()
        cdp.send('Input.imeSetComposition', {'text': '試作', 'selectionStart': 2, 'selectionEnd': 2})
        page.evaluate('() => new Promise(resolve => requestAnimationFrame(resolve))')
        assert visible.count() == 8 and search.input_value() == '試作'
        cdp.send('Input.insertText', {'text': '試作'})
        expect(visible).to_have_count(0)
        expect(search).to_be_focused()
        assert not errors, errors
        print(engine, width, 'PASS')
    finally:
        if errors:
            print(errors)
        page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        chrome = pw.chromium.launch()
        print('Chromium', chrome.version)
        for name, module in ENGINES.items():
            data = (HERE / 'node_modules' / module).read_bytes()
            adapter = (HERE / (name + '.mjs')).read_bytes()
            print(name, 'ESM bytes', len(data), 'gzip -9', len(gzip.compress(data, mtime=0)),
                  'adapter gzip -9', len(gzip.compress(adapter, mtime=0)))
            for size in [1280, 800, 390]:
                exercise(chrome, name, size)
        chrome.close()
