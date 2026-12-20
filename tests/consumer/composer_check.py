"""Composer page of the consumer, called by browser_check.run with its helpers as `h`: the Nova
textarea fragment hydrated in place by the two installed packages. The module answer is held back so the field is read and typed into before any attach.
Nothing here talks to a network: a send opens one SendAttempt session of the compiled Alula tree.
"""
import html
import json
import posixpath
from pathlib import Path
import re
import urllib.parse

OWN = ('/composer/', '/favicon.ico', '/app/composer.mjs')
AREA = '[data-nova="Composer"] [data-ref="input"]'
BUTTON = '[data-nova="Composer"] [data-ref="submit"]'

SSR = """() => {
  const root = document.querySelector('[data-nova="Composer"]')
  const [input, button] = root.children
  const attrs = node => Object.fromEntries([...node.attributes].map(a => [a.name, a.value]))
  window.__ssrComposer = {root, input, button}
  return {consumer: typeof window.__composer, elements: root.querySelectorAll('*').length, root: attrs(root),
    input: attrs(input), button: attrs(button), caption: button.textContent, value: input.value,
    text: input.childNodes.length === 1 && input.firstChild.nodeType === 3 ? input.firstChild.data : null,
    pickers: document.querySelectorAll('input[type=file]').length, height: input.style.height}
}"""
FOCUS_RANGE = """() => {
  const {input} = window.__ssrComposer
  return [document.activeElement === input, input.selectionStart, input.selectionEnd, input.selectionDirection]
}"""
# Reference equality: the page still shows the very root, textarea and button it was served with.
NODES_KEPT = """() => {
  const {root, input, button} = window.__ssrComposer
  return root === document.querySelector('[data-nova="Composer"]') && root.children.length === 2 &&
    root.children[0] === input && root.children[1] === button && input.isConnected && button.isConnected
}"""
COUNTS = '(() => {const {edits, syncs, shortcuts, attempts} = window.__composer.view(); return [edits, syncs, shortcuts, attempts.length]})()'
VIEW = 'window.__composer.view()'
# A synthetic keydown on the textarea; tells whether the page consumed it.
def key(extra):
    return """key => {
  const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...%s})
  window.__ssrComposer.input.dispatchEvent(event)
  return event.defaultPrevented
}""" % json.dumps(extra)
PICKERS = 'document.querySelectorAll("input[type=file]").length'


def units(text):
    """Length as the browser counts selection offsets: UTF-16 code units."""
    return len(text.encode('utf-16-le')) // 2


def composer_fragment(h, fragment):
    """The textarea attributes and value the fragment must show before any script."""
    tag, text = re.search(r'<textarea([^>]*)>\n?(.*)</textarea>', fragment, re.S).groups()
    value = html.unescape(text)
    h.check('CA-FRAGMENT', value.startswith('\n') and '\N{WAVING HAND SIGN}' in value and '</textarea>' in value, repr(value))
    return {name: html.unescape(item) for name, item in re.findall(r'([\w-]+)="([^"]*)"', tag)}, value


def exported(install, name):
    """Entry targets of the package exports and every file they reach by a relative import."""
    package = Path(install, 'node_modules', name)
    seen, todo = set(), [target for target in json.loads((package / 'package.json').read_text(encoding='utf-8'))['exports'].values()]
    while todo:
        file = todo.pop().removeprefix('./')
        if file not in seen:
            seen.add(file)
            todo += [posixpath.normpath(posixpath.join(posixpath.dirname(file), spec)) for spec in
                     re.findall(r"""(?:from\s*|import\s*)['"](\.{1,2}/[^'"]+)['"]""", (package / file).read_text(encoding='utf-8'))]
    return seen


def requests_ok(h, app, exports):
    """The page, its module and installed package files only, each once, without errors. Every package
    file is an exports target or statically imported by one: nothing outside npm exports."""
    paths = [urllib.parse.urlsplit(url).path for url in app.requests]
    origin = app.url[:app.url.index('/', len('http://'))]  # no request leaves the server, none repeats
    h.check('A-SAME-ORIGIN', all(url.startswith(origin) for url in app.requests), [url for url in app.requests if not url.startswith(origin)])
    h.check('A-NO-JS-ERRORS', not app.errors and not app.console, {'pageerror': app.errors, 'console': app.console})
    h.check('A-ALLOWED-PATHS', all(path in OWN or path.startswith(h.VENDORS) for path in paths), sorted(set(paths)))
    h.check('A-EACH-ONCE', len(set(paths)) == len(paths), 'a resource was requested twice')
    for path in paths:
        if path.startswith(h.VENDORS):
            name, _, file = path.removeprefix('/vendor/').partition('/')
            h.check('A-EXPORTS-ONLY', file in exports[name], path)
    h.check('A-COMPOSER-IMPORTS', {'/vendor/nova-ui-client/composer.js', '/vendor/nova-ui-client/attachments.js'} <= set(paths) and
          any(path.startswith('/vendor/alula/') and path.endswith('session.mjs') for path in paths), paths)


def one_step(h, page, ident, before, edits=0, sends=0):
    """edits, resizes and attempts grew by exactly the given amounts (the host shortcut runs on
    every keydown outside a composition). A new attempt holds one applied submit: one Enter is one attempt."""
    view = page.evaluate(VIEW)
    grown = [view['edits'] - before[0], view['syncs'] - before[1], view['shortcuts'] - before[2], len(view['attempts']) - before[3]]
    h.check(ident, [grown[i] for i in (0, 1, 3)] == [edits, edits, sends] and (sends == 0 or [s['status'] for s in view['attempts'][-1]['trace']] == ['applied']),
          f'edits, resizes, shortcuts, attempts grew by {grown}')
    return [view['edits'], view['syncs'], view['shortcuts'], len(view['attempts'])]


def no_command(h, page, ident, before):
    """A key inside a composition: no attempt, no shortcut. Chromium may report the composition
    as an input event, then it is exactly one edit with one resize."""
    after = page.evaluate(COUNTS)
    grown = [after[i] - before[i] for i in range(4)]
    h.check(ident, after[3] == before[3] and after[2] == before[2] and grown[0] == grown[1] in (0, 1), f'edits, resizes, shortcuts, attempts grew by {grown}')
    return after


def exercise(h, app, inputs, install, answer):
    """`answer(route)` finally serves, changes or drops the held module request."""
    page = app.page
    attrs, value = composer_fragment(h, Path(inputs, 'composer.html').read_text(encoding='utf-8'))
    exports = {name: exported(install, name) for name in ('alula', 'nova-ui-client')}
    held = app.held = []  # the control lets the page finish after an early failure
    page.route('**/app/composer.mjs', lambda route: held.append(route))
    page.goto(app.url, wait_until='commit')
    area = page.locator(AREA)
    area.wait_for(state='attached')
    for _ in range(100):
        if held:
            break
        page.wait_for_timeout(20)
    h.check('CA-HELD', len(held) == 1 and page.evaluate('typeof window.__composer') == 'undefined', f'{len(held)} module requests')

    # Before the attach: the SSR field only, typed into with a backward selection.
    h.check('CA-SSR', page.evaluate(SSR) == {
        'consumer': 'undefined', 'elements': 2, 'root': {'class': 'ui-column', 'data-nova': 'Composer'},
        'input': {**attrs, 'class': 'ui-textarea', 'data-ref': 'input'}, 'caption': 'Отправить',
        'button': {'class': 'ui-button', 'data-ref': 'submit', 'data-action': 'submit'},
        'value': value, 'text': value, 'pickers': 0, 'height': ''}, page.evaluate(SSR))
    area.click()
    page.keyboard.press('Control+End')
    page.keyboard.type('дописано')
    typed = value + 'дописано'
    # A selection of the last three units, made backward so that its direction is observable.
    area.evaluate('(input, [from, to]) => input.setSelectionRange(from, to, "backward")', [units(typed) - 3, units(typed)])
    before = page.evaluate(FOCUS_RANGE)
    h.check('CA-TYPED-BEFORE', before == [True, units(typed) - 3, units(typed), 'backward'] and area.input_value() == typed, f'{before} {area.input_value()!r}')

    answer(held.pop())
    try:
        page.wait_for_function('typeof window.__composer === "object"', timeout=10000)
    except Exception:
        raise AssertionError(f'CA-BOOT: the composer did not start: {app.errors} {app.console}') from None
    # Hydrated in place: the same nodes, focus and range with its direction, the typed text.
    h.check('CA-NODES', page.evaluate(NODES_KEPT), 'SSR nodes were replaced')
    h.check('CA-KEPT', page.evaluate(FOCUS_RANGE) == before and area.input_value() == typed, f'{page.evaluate(FOCUS_RANGE)} {area.input_value()!r}')
    h.check('CA-RESIZED', area.evaluate('input => !["", "auto"].includes(input.style.height)'), 'textarea was not fitted')
    h.check('CA-STATS', page.evaluate(COUNTS) == [0, 1, 0, 0], page.evaluate(COUNTS))
    # Two initializations: the library hands out the first binding again.
    page.evaluate('window.__composer.attach()')
    h.check('CA-DOUBLE-ATTACH', page.evaluate(PICKERS) == 1, 'a second hidden picker')
    state = page.evaluate(COUNTS)  # the second attach synced the first binding again
    page.keyboard.press('End')  # the selection collapses at the end: the typed text stays
    page.keyboard.type('!')
    state = one_step(h, page, 'CA-INPUT-ONE', state, edits=1)
    page.keyboard.press('Shift+Enter')
    state = one_step(h, page, 'CA-SHIFT-ENTER', state, edits=1)
    h.check('CA-SHIFT-ENTER-VALUE', area.input_value() == typed + '!\n', repr(area.input_value()))
    page.keyboard.press('Enter')
    state = one_step(h, page, 'CA-ENTER-ONE', state, sends=1)
    h.check('CA-ENTER-VALUE', area.input_value() == typed + '!\n', 'Enter inserted a newline')
    page.locator(BUTTON).click()
    state = one_step(h, page, 'CA-CLICK-ONE', state, sends=1)

    # Composition: a real IME text owns Enter; keyCode 229 is never consumed.
    area.focus()
    page.keyboard.press('Control+End')
    cdp = page.context.new_cdp_session(page)
    cdp.send('Input.imeSetComposition', {'text': 'nihao', 'selectionStart': 5, 'selectionEnd': 5})
    h.check('CA-COMPOSING', page.evaluate('window.__composer.composing()') is True, 'composer does not see the composition')
    state = one_step(h, page, 'CA-IME-INPUT', state, edits=1)  # the composed text is an ordinary edit
    # Enter inside the composition: isComposing is true, the composition stays open and Chromium
    # itself may insert a newline. The page neither consumes it nor reacts with a command.
    page.keyboard.press('Enter')
    state = no_command(h, page, 'CA-IME-ENTER', state)
    during = area.input_value()
    h.check('CA-IME-229', page.evaluate(key({'isComposing': False, 'keyCode': 229}), 'Enter') is False, 'keyCode 229 was consumed')
    h.check('CA-IME-ENTER-CONSUMED', page.evaluate(key({'isComposing': True}), 'Enter') is False, 'Enter was consumed while composing')
    # A keydown without the isComposing flag while the composition is still open, as some browsers
    # report it: only the compositionstart/compositionend bookkeeping can tell.
    h.check('CA-IME-STILL-OPEN', page.evaluate('window.__composer.composing()') is True, 'composition closed early')
    h.check('CA-IME-UNFLAGGED', page.evaluate(key({'isComposing': False, 'keyCode': 13}), 'Enter') is False, 'Enter was consumed inside the composition')
    state = no_command(h, page, 'CA-IME-KEYS', state)
    cdp.send('Input.insertText', {'text': '你好'})
    state = one_step(h, page, 'CA-IME-COMMIT', state, edits=1)
    h.check('CA-IME-DONE', page.evaluate('window.__composer.composing()') is False, 'still composing')
    # keyCode 229 outside any composition is left to the browser as well.
    h.check('CA-229-OUTSIDE', page.evaluate(key({'isComposing': False, 'keyCode': 229}), 'Enter') is False, 'keyCode 229 was consumed')
    state = no_command(h, page, 'CA-229-OUTSIDE', state)
    page.keyboard.press('Enter')
    state = one_step(h, page, 'CA-IME-THEN-ENTER', state, sends=1)
    h.check('CA-IME-VALUE', during != typed + '!\n' and area.input_value() == during.replace('nihao', '你好'), repr(area.input_value()))

    # Destroy releases the handlers; the field keeps its text and stays usable.
    page.evaluate('window.__composer.detach()')
    h.check('CA-DETACH-PICKER', page.evaluate(PICKERS) == 0, 'picker left after destroy')
    page.keyboard.press('Control+End')  # the caret was left before the newline of the composition
    page.keyboard.type('z')
    page.locator(BUTTON).click()
    h.check('CA-DETACH', page.evaluate(COUNTS) == state, f'{page.evaluate(COUNTS)} != {state}')
    h.check('CA-DETACH-VALUE', area.input_value() == during.replace('nihao', '你好') + 'z', repr(area.input_value()))
    page.evaluate('window.__composer.attach()')
    h.check('CA-REATTACH-PICKER', page.evaluate(PICKERS) == 1, 'a second hidden picker after reattach')
    state = page.evaluate(COUNTS)  # the fresh binding was synced once
    area.focus()  # the click above left the field
    page.keyboard.press('Control+End')
    page.keyboard.type('y')
    state = one_step(h, page, 'CA-REATTACH', state, edits=1)
    page.keyboard.press('Enter')
    state = one_step(h, page, 'CA-REATTACH-ENTER', state, sends=1)

    # Files: the button opens the one picker of the bound control, before and after a reattach.
    for count, name in enumerate(['notes-1.txt', 'notes-2.txt'], 1):
        with page.expect_file_chooser() as choosing:
            page.locator('#attach').click()
        choosing.value.set_files({'name': name, 'mimeType': 'text/plain', 'buffer': name.encode()})
        page.wait_for_function(f'window.__composer.view().adds.length === {count}')
    h.check('CA-ATTACH', page.evaluate(f'{VIEW}.adds') == [['notes-1.txt'], ['notes-2.txt']], 'add() calls')

    # Alula: every Enter above opened one attempt. The host leads the first to Accepted and takes
    # the second through submit -> doubt -> checkpoint -> resume -> reject.
    def signal(index, name):
        return page.evaluate('([index, name]) => window.__composer.signal(index, name)', [index, name])

    first = signal(0, 'accept')
    h.check('CA-ACCEPT', first == {'status': 'applied', 'from': 'Waiting', 'row': 1, 'snapshot': {'state': 'Accepted', 'data': {}, 'answer': 'Accepted'}}, first)
    h.check('CA-ACCEPT-END', signal(0, 'reject')['status'] == 'ignored', 'a signal left the end state')
    h.check('CA-RESUBMIT', signal(1, 'submit') == {'status': 'ignored', 'from': 'Waiting', 'row': None, 'snapshot': {'state': 'Waiting', 'data': {}, 'answer': None}}, 'repeat submit')
    doubt = signal(1, 'doubt')
    h.check('CA-DOUBT', [doubt[k] for k in ('status', 'from', 'row')] == ['applied', 'Waiting', 3] and doubt['snapshot'] == {'state': 'Unknown', 'data': {}, 'answer': None}, doubt)
    stored = page.evaluate('window.__composer.restart(1)')
    record = dict(stored['stored'])
    h.check('CA-CHECKPOINT', record.pop('tree') is not None and record == {'profile': 'alula/session/1', 'state': 'Unknown', 'data': {}}, record)
    h.check('CA-RESUME', stored['snapshot'] == {'state': 'Unknown', 'data': {}, 'answer': None}, stored['snapshot'])
    try:
        page.evaluate('window.__composer.restart(1, stored => ({...stored, profile: "other"}))')
        foreign = 'resumed'
    except Exception as error:
        foreign = str(error)
    h.check('CA-PROFILE', 'TypeError' in foreign and 'profile' in foreign, foreign)
    h.check('CA-RESUME-INTACT', signal(1, 'submit')['snapshot'] == {'state': 'Unknown', 'data': {}, 'answer': None}, 'the refused resume changed the attempt')
    reject = signal(1, 'reject')
    h.check('CA-REJECT', [reject[k] for k in ('status', 'from', 'row')] == ['applied', 'Unknown', 2] and reject['snapshot'] == {'state': 'Rejected', 'data': {}, 'answer': 'Rejected'}, reject)
    view = page.evaluate(VIEW)
    h.check('CA-ONE-ENTER-ONE-ATTEMPT', [a['text'] for a in view['attempts']] == [typed + '!\n', typed + '!\n', during.replace('nihao', '你好'), during.replace('nihao', '你好') + 'zy'], view['attempts'])
    h.check('CA-EMPTY-DATA', all(step['snapshot']['data'] == {} for attempt in view['attempts'] for step in attempt['trace']), 'snapshot data')
    requests_ok(h, app, exports)


def serve(route):
    response = route.fetch()
    route.fulfill(response=response, body=response.text())


def run(h, browser, url, install, inputs, report_dir, label, controls=False):
    page = browser.new_page(java_script_enabled=False, viewport={'width': 375, 'height': 650})
    page.goto(url + 'composer/')
    attrs, value = composer_fragment(h, Path(inputs, 'composer.html').read_text(encoding='utf-8'))
    area = page.locator(AREA)
    h.check('CA-NO-JS-VALUE', area.input_value() == value, repr(area.input_value()))
    h.check('CA-NO-JS-ATTRS', area.get_attribute('aria-label') == attrs['aria-label'] and area.get_attribute('placeholder') == attrs['placeholder'], 'label or placeholder')
    h.check('CA-NO-JS-VISIBLE', area.is_visible() and page.locator(BUTTON).is_enabled(), 'field or button hidden')
    page.close()
    app = h.App(browser, url + 'composer/')
    exercise(h, app, inputs, install, serve)
    app.page.screenshot(path=str(Path(report_dir) / f'{label}-composer.png'), full_page=True)
    app.page.close()
    names = []
    for spec in CONTROLS if controls else []:
        composer_control(h, browser, url, install, inputs, *spec)
        names.append(spec[0])
    print(f'[{label}] OK: composer without JS, typed before attach, focus and range, one reaction after two inits, '
          f'IME, detach and reattach, one picker, one attempt per Enter, {len(names)} composer controls')


# name, anchor and replacement in the served composer.mjs (empty for the three whose text is
# fixed in composer_control), check that must fail by assertion.
CONTROLS = [
    ('double-handler', '  editor.sync()\n', '  editor.sync()\n  input.addEventListener("input", () => { stats.edits++ })\n', 'CA-INPUT-ONE'),
    ('double-send', '  stats.attempts.push(attempt)\n', '  stats.attempts.push(attempt, {text, session: factory.create(), trace: []})\n', 'CA-ENTER-ONE'),
    ('extra-request', 'attach()\nwindow.__composer', 'fetch("/app/composer.mjs")\nattach()\nwindow.__composer', 'A-EACH-ONCE'),
    ('outside-exports', 'attach()\nwindow.__composer', 'fetch("/vendor/nova-ui-client/package.json")\nattach()\nwindow.__composer', 'A-EXPORTS-ONLY'),
    ('js-error', 'composing: () => editor.composing}', 'composing: () => editor.composing}\nnull.boom', 'A-NO-JS-ERRORS'),
    ('ssr-mismatch', '', '', 'CA-SSR'),
    ('cloned-node', '', '', 'CA-NODES'),
    ('load-error', '', '', 'CA-BOOT'),
]


def composer_control(h, browser, url, install, inputs, name, anchor, replacement, expected):
    """The served page or module is mutated on the way to the browser; the files stay as they are."""
    app = h.App(browser, url + 'composer/')
    page, applied = app.page, []

    def mutate(route):
        response = route.fetch()
        body = response.text()
        h.check(f'C-composer-{name}-ANCHOR', body.count(anchor) == 1, f'{anchor!r} in the served text')
        applied.append(True)
        route.fulfill(response=response, body=body.replace(anchor, replacement))

    def answer(route):
        if name == 'load-error':
            applied.append(True)
            route.abort()
        elif name == 'ssr-mismatch':
            serve(route)
        else:
            mutate(route)

    if name == 'ssr-mismatch':
        # The served field differs from the fragment the checks are derived from.
        anchor, replacement = 'Первая строка', 'Другая строка'
        page.route(re.compile(r'^http://127\.0\.0\.1:\d+/composer/$'), mutate)
    elif name == 'cloned-node':
        # The module shows a copy of the textarea and keeps the original attached outside the root.
        anchor = "const input = root.querySelector('[data-ref=\"input\"]')"
        replacement = ("const input = ((original, copy) => (original.replaceWith(copy), document.body.append(original), copy))"
                       "(root.querySelector('[data-ref=\"input\"]'), root.querySelector('[data-ref=\"input\"]').cloneNode(true))")
    try:
        exercise(h, app, inputs, install, answer)
    except AssertionError as error:
        if app.held:
            # The page failed before the module was answered: it must still be able to start.
            serve(app.held.pop())
            page.wait_for_function('typeof window.__composer === "object"', timeout=10000)
        if name == 'cloned-node':
            # The defect is real: a new textarea sits first in a two-element root while the served
            # one is still connected elsewhere. Only the reference comparison can tell them apart.
            shape = page.evaluate("""() => {
              const {root, input} = window.__ssrComposer, [first, second] = root.children
              return first.tagName === 'TEXTAREA' && first !== input && second.tagName === 'BUTTON' &&
                root.children.length === 2 && input.isConnected && !root.contains(input)
            }""")
            h.check('C-composer-cloned-node-SHAPE', shape, 'the clone did not take the textarea place inside the root')
        h.check(f'C-composer-{name}', str(error).startswith(expected) and applied == [True] and
              (page.evaluate('typeof window.__composer') == 'object') == (name != 'load-error'),
              f'expected {expected} by assertion, got: {error}; applied {applied}, composer {page.evaluate("typeof window.__composer")}')
    else:
        raise AssertionError(f'C-composer-{name}: the mutated composer passed every check')
    finally:
        page.close()
