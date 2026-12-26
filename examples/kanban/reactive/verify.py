"""Exercise the generated static site in Chromium, without network access."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright, expect

out = Path(sys.argv[1]).resolve()
origin = 'http://127.0.0.1/'
storage = 'novaui.kanban.v1'


def serve(route):
    url = route.request.url
    if not url.startswith(origin):
        return route.abort()
    path = (out / (url[len(origin):] or 'index.html')).resolve()
    if out not in path.parents or not path.is_file():
        print("Missing", url)
        return route.fulfill(status=404)
    mime = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json',
            '.html': 'text/html', '.css': 'text/css'}[path.suffix]
    route.fulfill(body=path.read_bytes(), content_type=mime + '; charset=utf-8')


def check_controllers(page):
    observed = page.evaluate("""async () => {
        const {default: handlers, controllers} = await import('./handlers.js')
        const {bindReactive} = await import('./reactive.js')
        const signals = await import('./signals.js')
        const events = []
        const root = document.createElement('div')
        root.hidden = true
        document.body.append(root)
        const html = await (await fetch('./index.html')).text()
        const board = new DOMParser().parseFromString(html, 'text/html').querySelector('main')
        root.append(board)
        const sources = [...board.attributes].filter(a => a.name.startsWith('data-state-'))
        if (sources.length !== 1 || sources[0].name !== 'data-state-tasks' ||
            board.querySelectorAll('[data-each="tasks"]').length !== 3)
            throw Error('Expected three projections of one source')
        const subset = board.querySelector('[data-each]').cloneNode(true)
        subset.setAttribute('data-filter-field-1', 'title')
        subset.setAttribute('data-filter-value-1', 'Independent')
        board.append(subset)
        const otherKind = document.createElement('section')
        Object.assign(otherKind.dataset, {dropKind: 'file', dropTarget: 'Files', dropAction: 'move'})
        board.append(otherKind)
        let notify
        let title = 'Independent'
        let override
        const factories = controllers({
            propose: (key, phase) => events.push([key, phase]),
            subscribe(refresh) {
                events.push('subscribe')
                notify = refresh
                return () => events.push('cleanup')
            },
            edit: id => events.push(id),
            tasks: () => override ?? [{key: 'own', phase: 'Todo', title, nextLabel: 'Next', canReturn: false}]
        })
        const bind = () => bindReactive(root, handlers, signals, factories)
        bind()
        bind()
        if (subset.querySelectorAll('article').length !== 1) throw Error('Missing filtered card')
        const edit = board.querySelector('article button')
        const order = () => [...board.querySelectorAll('section article')].map(el =>
            el.closest('section').dataset.dropTarget + '/' + el.dataset.key).join(',')
        override = [
            {key: 'a', phase: 'Done', title}, {key: 'b', phase: 'Todo', title: 'independent'},
            {key: 'own', phase: 'Todo', title}, {key: 'c', phase: 'InProgress', title}
        ]
        notify()
        if (subset.querySelectorAll('article').length !== 1 ||
            subset.querySelector('article').dataset.key !== 'own') throw Error('Wrong filter intersection')
        if (order() !== 'Todo/b,Todo/own,InProgress/c,Done/a') throw Error('Wrong source order')
        for (const bad of [
            [{key: 'a', phase: 'Done', title}, {key: 'a', phase: 'Todo', title}],
            [{key: 'missing', title}], [{key: 'wrong', phase: 1, title}]
        ]) {
            override = bad
            let rejected = false
            try { notify() } catch (e) { if (!(e instanceof TypeError)) throw e; rejected = true }
            if (!rejected || order() !== 'Todo/b,Todo/own,InProgress/c,Done/a')
                throw Error('Invalid snapshot changed a projection')
        }
        override = undefined
        notify()
        if (order() !== 'Todo/own' || board.querySelector('article button') !== edit)
            throw Error('Unchanged card lost identity')
        edit.click()
        title = 'Updated'
        notify()
        if (subset.querySelector('article')) throw Error('Stale filtered card')
        events.push(board.querySelector('h3').textContent)
        const source = board.querySelector('article')
        const zone = board.querySelector('[data-drop-target=InProgress] h2')
        const fire = (node, type, dataTransfer) =>
            node.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer}))
        const external = new DataTransfer()
        external.setData('text/plain', 'own')
        fire(zone, 'drop', external)
        const transfer = new DataTransfer()
        fire(source, 'dragstart', transfer)
        if (!transfer.types.length || transfer.getData('text/plain')) throw Error('Invalid drag source')
        if (!fire(zone, 'dragover', external)) throw Error('External drag accepted')
        fire(zone, 'drop', external)
        if (!fire(otherKind, 'dragover', transfer)) throw Error('Wrong kind accepted')
        fire(otherKind, 'drop', transfer)
        fire(document.querySelector('main h2'), 'drop', transfer)
        if (document.querySelector('#review').open) throw Error('Cross-board move')
        if (fire(zone, 'dragover', transfer)) throw Error('Missing dragover handler')
        fire(zone, 'drop', transfer)
        fire(zone, 'drop', transfer)
        if (!fire(zone, 'dragover', transfer)) throw Error('Drag survived drop')
        const cancelled = new DataTransfer()
        fire(source, 'dragstart', cancelled)
        fire(source, 'dragend', cancelled)
        fire(zone, 'drop', cancelled)
        if (!fire(zone, 'dragover', cancelled)) throw Error('Drag survived dragend')
        const stale = new DataTransfer()
        fire(source, 'dragstart', stale)
        const lane = zone.closest('section')
        lane.dataset.dropTarget = 'Done'
        fire(zone, 'drop', stale)
        lane.dataset.dropTarget = 'InProgress'
        source.dataset.key = 'different'
        fire(zone, 'drop', stale)
        source.dataset.key = 'own'
        source.dataset.dragKind = 'other'
        fire(zone, 'drop', stale)
        source.dataset.dragKind = 'task'
        const nested = document.createElement('div')
        nested.dataset.dropKind = 'other'
        lane.append(nested)
        if (!fire(nested, 'dragover', stale)) throw Error('Outer zone accepted nested event')
        fire(nested, 'drop', stale)
        nested.remove()
        board.remove()
        bind()
        root.append(board)
        bind()
        fire(zone, 'drop', stale)
        if (!fire(zone, 'dragover', stale)) throw Error('Drag survived cleanup')
        board.remove()
        bind()
        edit.click()
        notify()
        root.remove()
        return events
    }""")
    assert observed == ['subscribe', 'own', 'Updated', ['own', 'InProgress'], 'cleanup', 'subscribe', 'cleanup'], observed


def title_baseline(browser, width):
    """Measure the existing form and storage separately, without clipping test input."""
    context = browser.new_context(viewport={'width': width, 'height': 860})
    context.route('**/*', serve)
    page = context.new_page()
    page.set_default_timeout(4000)
    page.goto(origin)
    expect(page.locator('article')).to_have_count(3)
    editor = page.get_by_role('dialog', name='Новая задача')
    field = editor.get_by_label('Название задачи')
    for raw, saved in [('я' * 160, 'я' * 160), ('😀' * 80, '😀' * 80),
                       ('😀' * 81, None), ('a' * 160 + ' ', 'a' * 160),
                       ('\u00a0', None), ('e\u0301' * 80, 'e\u0301' * 80),
                       ('\ufeff', None), ('\u0085', '\u0085')]:
        page.locator('header button').click()
        expect(field).to_be_focused()
        before = page.evaluate('key => localStorage.getItem(key)', storage)
        field.evaluate("""(el, value) => {
            el.value = value
            el.dispatchEvent(new Event('input', {bubbles: true}))
        }""", raw)
        expect(field).to_have_value(raw)
        field.press('Enter')
        if saved is None:
            expect(editor).to_be_visible()
            assert page.evaluate('key => localStorage.getItem(key)', storage) == before
            page.keyboard.press('Escape')
        else:
            expect(editor).to_be_hidden()
            actual = page.evaluate('key => JSON.parse(localStorage.getItem(key)).cards.at(-1).title', storage)
            assert actual == saved, (raw, actual)
            page.reload()
            expect(page.locator('article h3').filter(has_text=saved)).to_have_count(1)
    for invalid in ('😀' * 81, 'a' * 160 + ' ', '\u00a0'):
        stored = page.evaluate("""([key, title]) => {
            const board = JSON.parse(localStorage.getItem(key))
            board.cards[0].title = title
            const raw = JSON.stringify(board)
            localStorage.setItem(key, raw)
            return raw
        }""", [storage, invalid])
        page.reload()
        expect(page.locator('#status')).to_contain_text('недоступна')
        assert page.evaluate("document.querySelector('main').inert")
        assert page.evaluate('key => localStorage.getItem(key)', storage) == stored
    context.close()
    print(width, 'title baseline OK')


def exercise(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 860}, has_touch=width <= 800)
    context.route('**/*', serve)
    errors = []
    context.on('weberror', lambda e: errors.append(str(e.error)))
    page = context.new_page()
    diagnostics = []
    page.on('console', lambda msg: diagnostics.append(msg.text) if msg.type == 'error' else None)
    page.set_default_timeout(4000)
    page.goto(origin)
    expect(page.locator('article')).to_have_count(3)
    check_controllers(page)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('header button').click()
    editor = page.get_by_role('dialog', name='Новая задача')
    title_input = editor.get_by_label('Название задачи')
    expect(title_input).to_be_focused()
    expect(title_input).to_have_attribute('maxlength', '160')
    title_input.fill('   ')
    title_input.press('Enter')
    expect(editor).to_be_visible()
    title_input.fill('Отменённый черновик')
    editor.get_by_text('Отмена').click()
    expect(page.locator('article')).to_have_count(3)
    expect(page.locator('header button')).to_be_focused()
    page.locator('header button').click()
    expect(title_input).to_have_value('')
    page.locator('input').fill('Первая версия')
    page.locator('input').press('Enter')
    card = page.locator('article').filter(has_text='Первая версия')
    card.get_by_text('Изменить').click()
    expect(page.locator('input')).to_have_value('Первая версия')
    page.locator('input').fill('Не сохранять')
    page.keyboard.press('Escape')
    expect(card.get_by_text('Изменить')).to_be_focused()
    card.get_by_text('Изменить').click()
    expect(page.locator('input')).to_have_value('Первая версия')
    title = '<b>Сверить выпуск</b>'
    page.locator('input').fill(title)
    page.get_by_text('Сохранить', exact=True).click()
    card = page.locator('article').filter(has_text=title)
    expect(card.locator('b')).to_have_count(0)
    if width > 800:
        target = page.locator('[data-drop-target=InProgress] article h3 span')
        card.evaluate("""node => {
            window.dragTrace = []
            for (const type of ['dragstart', 'dragend']) {
                node.addEventListener(type, () => window.dragTrace.push(type), {once: true})
            }
        }""")
        card.hover()
        page.mouse.down()
        target.hover()
        page.keyboard.press('Escape')
        page.mouse.up()
        page.wait_for_function("window.dragTrace.length === 2")
        assert page.evaluate("window.dragTrace") == ['dragstart', 'dragend']
        expect(page.locator('#review')).to_be_hidden()
        expect(page.locator('[data-drop-target=Todo]')).to_contain_text(title)
        card.drag_to(page.locator('[data-drop-target=Done] h2'))
        expect(page.locator('#status')).to_contain_text('недоступен')
        card.drag_to(target)
        expect(page.locator('#review p')).to_have_text(title)
        page.locator('#review button:first-child').click()
        card.drag_to(page.locator('[data-drop-target=InProgress] h2'))
    else:
        card.locator('.next').click()
    question = page.locator('#review')
    expect(question).to_be_visible()
    page.reload()
    expect(question.locator('p')).to_have_text(title)
    expect(question.locator('b')).to_have_count(0)
    page.keyboard.press('Escape')
    expect(question).to_be_hidden()
    expect(page.locator('[data-drop-target=Todo]')).to_contain_text(title)
    edit = card.get_by_role('button', name='Изменить')
    back = card.get_by_role('button', name='← В планах')
    expect(edit).to_be_focused()
    expect(back).to_have_count(0)
    for phase in ['InProgress', 'Done', 'InProgress']:
        card.locator('.next').click()
        question.locator('button:last-child').click()
        expect(edit).to_be_focused()
        page.reload()
        expect(page.locator('[data-drop-target=' + phase + ']')).to_contain_text(title)
        expect(page.locator('article')).to_have_count(4)
        expect(back).to_have_count(int(phase == 'InProgress'))
    back.press('Enter')
    expect(question.locator('h2')).to_contain_text('В планах')
    page.keyboard.press('Escape')
    expect(back).to_be_focused()
    if width <= 800:
        back.tap()
        question.locator('button:last-child').tap()
    else:
        back.press('Space')
        # The confirmation opens after the pending move acquires the Web Lock.
        expect(question).to_be_visible()
        page.keyboard.press('Tab')
        page.keyboard.press('Enter')
    expect(edit).to_be_focused()
    expect(page.locator('[data-drop-target=Todo]')).to_contain_text(title)
    page.reload()
    expect(page.locator('[data-drop-target=Todo]')).to_contain_text(title)
    card.locator('.next').click()
    question.locator('button:last-child').click()
    expect(back).to_be_visible()
    other = context.new_page()
    other.goto(origin)
    expect(other.locator('article')).to_have_count(4)
    card.locator('.next').click()
    other.locator('header button').click()
    other.locator('input').fill('Не перезаписывать')
    other.locator('input').press('Enter')
    expect(other.locator('#editor h2')).to_contain_text('Не удалось')
    expect(other.locator('input')).to_have_value('Не перезаписывать')
    page.evaluate("""key => {
      const data = JSON.parse(localStorage.getItem(key))
      data.pending.target = 'Todo'
      localStorage.setItem(key, JSON.stringify(data))
    }""", storage)
    page.reload()
    expect(page.locator('#status')).to_contain_text('недоступна')
    assert page.evaluate("document.querySelector('main').inert")
    assert not errors, errors
    assert len(diagnostics) == 1 and 'Invalid pending move' in diagnostics[0], diagnostics
    context.close()
    print(width, 'OK')


with sync_playwright() as pw:
    chromium = pw.chromium.launch()
    for size in (1280, 390):
        title_baseline(chromium, size)
        exercise(chromium, size)
    chromium.close()
