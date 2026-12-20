"""Browser acceptance of the public controls of nova-ui-client without Canopus: bindCombobox, bindDialog,
choiceForm and bindDraftForm from the installed package, with the installed alula, alula/contract and
alula/session. Each of two clean installs gets its own loopback server and a fresh Chromium. Every browser
request outside the random prefix of that server is aborted before it is sent. Four mutated copies of the
page must fail by assertion after the page has booted; an import or syntax error is never accepted.
"""
import argparse
import hashlib
import json
import os
import posixpath
import re
import secrets
import tarfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

SPECS = ['nova-ui-client', 'alula', 'alula/contract', 'alula/session']
ANY_URL = re.compile(r'^[a-z]+:')  # every URL, unlike the glob '*/*' that cannot cross a second slash
VIEW = 'window.__controls.view()'
FOCUS = 'document.activeElement?.id'
ACTIVE = 'document.getElementById("picker-input").getAttribute("aria-activedescendant")'
KEYS = 'window.__controls.view().keys'
PICKER = 'document.getElementById("picker")?.isConnected === true'
ROLES = """['picker', 'picker-input', 'picker-list'].map(id => [id, ...['role', 'aria-modal', 'aria-labelledby',
  'aria-expanded', 'aria-controls', 'aria-autocomplete'].map(name => document.getElementById(id).getAttribute(name))])"""
OPENER = 'document.getElementById("opener").isConnected'
CHECKED = '[...document.querySelectorAll("#q-options input")].map(control => control.checked)'
# On the draft button, synthetic keydowns: Enter and Space, repeated and single; whether each was consumed.
BUTTON_KEYS = """['Enter', ' '].flatMap(key => [true, false].map(repeat => {
  const event = new KeyboardEvent('keydown', {key, repeat, bubbles: true, cancelable: true})
  document.getElementById('draft-send').dispatchEvent(event)
  return event.defaultPrevented
}))"""
def check(ident, condition, detail=''):
    """One named assertion; what was observed is printed and carried by the error. The scenario stops here."""
    if not condition:
        print(f'FAILED {ident}: {str(detail)[:2000]}', flush=True)
        raise AssertionError(f'{ident}: {str(detail)[:2000]}')


class Checks:
    """What the scenario functions receive: the one assertion that names the failed check."""
    check = staticmethod(check)


def refuse(ident, detail):
    """A failed check raised from an exception of the driver, named the same way."""
    print(f'FAILED {ident}: {str(detail)[:2000]}', flush=True)
    raise AssertionError(f'{ident}: {str(detail)[:2000]}')


def aria(page):
    return page.locator('body').aria_snapshot()


def exported(install, name):
    """Exports of the installed package root and every file they reach by a static relative import."""
    package = Path(install, 'node_modules', name)
    manifest = json.loads((package / 'package.json').read_text(encoding='utf-8'))
    seen, todo = set(), [target.removeprefix('./') for target in manifest['exports'].values()]
    while todo:
        file = todo.pop()
        if file in seen:
            continue
        seen.add(file)
        todo += [posixpath.normpath(posixpath.join(posixpath.dirname(file), spec)) for spec in
                 re.findall(r"""(?:from\s*|import\s*\(?)\s*['"](\.{1,2}/[^'"]+)['"]""", (package / file).read_text(encoding='utf-8'))]
    return manifest['exports'], seen


class Serving:
    """One loopback server for one install, under a random prefix. It answers the page, the fixture module
    and the files inside the npm exports of the two installed packages, nothing else."""

    def __init__(self, install, harness, inputs):
        self.install = Path(os.path.realpath(install))
        self.prefix = '/page-' + secrets.token_hex(8)
        self.exports = {name: exported(self.install, name) for name in ('nova-ui-client', 'alula')}
        self.refused = []
        self.types = {'': 'text/html', 'app.mjs': 'text/javascript'}
        self.bodies = {'': self.page(harness, inputs), 'app.mjs': (Path(harness) / 'app.mjs').read_text(encoding='utf-8')}
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                path = unquote(urlsplit(self.path).path)
                file = path[len(owner.prefix):].lstrip('/') if path.startswith(owner.prefix) else None
                if file in owner.bodies:
                    return self.reply(owner.types[file], owner.bodies[file].encode('utf-8'))
                if file is not None and file.startswith('vendor/'):
                    name, _, rest = file[len('vendor/'):].partition('/')
                    if name in owner.exports and rest in owner.exports[name][1]:
                        return self.reply('text/javascript', (owner.install / 'node_modules' / name / rest).read_bytes())
                owner.refused.append(path)
                self.reply('text/plain', b'not served', 404)

            def reply(self, type_, body, status=200):
                self.send_response(status)
                self.send_header('Content-Type', type_ + '; charset=utf-8')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.url = f'http://127.0.0.1:{self.server.server_port}{self.prefix}/'
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def vendor(self, spec):
        """The browser URL of one bare specifier: the exports target of the installed package root."""
        name, _, sub = spec.partition('/')
        target = self.exports[name][0]['./' + sub if sub else '.']
        return f'{self.prefix}/vendor/{name}/{target.removeprefix("./")}'

    def page(self, harness, inputs):
        page = (Path(harness) / 'page.html').read_text(encoding='utf-8')
        trees = {tree: json.loads((Path(inputs) / f'{tree}.json').read_text(encoding='utf-8')) for tree in ('route', 'attempt')}
        for name, value in [('importmap', {'imports': {spec: self.vendor(spec) for spec in SPECS}}), ('route', trees['route']), ('attempt', trees['attempt'])]:
            page = page.replace(f'<!--{name}-->', json.dumps(value, ensure_ascii=False).replace('<', '\\u003c'))
        return page

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class Elsewhere:
    """A loopback listener that answers nothing and only records what reaches it."""

    def __init__(self):
        owner = self
        self.hits = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                owner.hits.append(self.path)
                self.send_response(200)
                self.end_headers()

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.url = f'http://127.0.0.1:{self.server.server_port}/'
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class App:
    """One page of the consumer. Requests outside the prefix of its own server are aborted before they
    leave the browser; page errors, console errors and failed responses are collected."""

    def __init__(self, browser, base):
        self.base, self.blocked, self.errors, self.console = base, [], [], []
        self.context = browser.new_context(viewport={'width': 480, 'height': 800})
        self.context.route(ANY_URL, self.guard)
        self.page = self.context.new_page()
        self.page.on('request', lambda request: self.requests.append(request.url))
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.on('console', lambda message: self.console.append(message.text) if message.type == 'error' else None)
        self.page.on('response', lambda response: self.console.append(f'HTTP {response.status} {response.url}') if response.status >= 400 else None)
        self.requests = []

    def guard(self, route):
        if route.request.url.startswith(self.base):
            return route.continue_()
        self.blocked.append(route.request.url)
        route.abort()

    def boot(self):
        self.page.goto(self.base)
        try:
            self.page.wait_for_function('typeof window.__controls === "object"', timeout=10000)
        except Exception:
            raise AssertionError(f'X-BOOT: the page did not start: {self.errors} {self.console}') from None

    def close(self):
        self.context.close()


def delta(after, before):
    """How much every counter grew; a list counts its items."""
    return {key: len(value) - len(before[key]) if isinstance(value, list) else value - before[key] for key, value in after.items()}


def grew(h, page, ident, before, announce=True, **expected):
    """Every counter is compared on its own: the listed ones grew by exactly the listed amounts, each
    other one is still. A change of +1 and -1 on two unlisted counters is refused like any other."""
    after = page.evaluate(VIEW)
    change = delta(after, before)
    wanted = {key: expected.get(key, 0) for key in after}
    wrong = {key: [change[key], wanted[key]] for key in after if change[key] != wanted[key]} if set(change) == set(wanted) else change
    if announce:
        h.check(ident, not wrong and set(change) == set(wanted), f'counters grew and were expected [grew, expected]: {wrong}')
    elif wrong or set(change) != set(wanted):
        raise AssertionError(f'{ident}: counters grew and were expected [grew, expected]: {wrong}')
    return after


def grew_control(h, page):
    """The comparison itself is under test: a baseline forged by -1 and +1 on two unlisted counters
    keeps the total and must still be refused, for numbers and for lists."""
    before = page.evaluate(VIEW)
    refused = []
    for plus, minus in [('moves', 'closes'), ('keys', 'filters'), ('picks', 'decides'), ('submitLog', 'edits')]:
        forged = dict(before)
        forged[plus] = forged[plus] - 1 if isinstance(forged[plus], int) else forged[plus] + ['x']  # a longer list grew less
        forged[minus] = forged[minus] + 1 if isinstance(forged[minus], int) else forged[minus] + ['x']
        try:
            grew(h, page, 'C-GREW-FOREIGN', forged, announce=False)
            refused.append(False)
        except AssertionError as error:
            refused.append(str(error).startswith('C-GREW-FOREIGN:') and plus in str(error) and minus in str(error))
    h.check('C-GREW-FOREIGN', all(refused), f'refused per pair [moves-,closes+], [keys-,filters+], [picks-,decides+], [submitLog-,edits+]: {refused}')
    print('[grew] refused as expected: +1 and -1 on unlisted counters, four pairs, numbers and lists')


SCROLLABLE = """(() => { const list = document.getElementById('picker-list')
  return list.scrollHeight > list.clientHeight && list.tabIndex === -1 && !list.hasAttribute('tabindex') })()"""


def scrollable(page):
    """The list really overflows, so Chromium puts it in the Tab order by itself; its tabIndex stays -1."""
    return page.evaluate(SCROLLABLE)


def synthetic(page, key, **flags):
    """A keydown on the combobox input; tells whether the page consumed it."""
    return page.evaluate("""([key, flags]) => {
      const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...flags})
      document.getElementById('picker-input').dispatchEvent(event)
      return event.defaultPrevented
    }""", [key, flags])


def picker(h, app):
    """The dialog with its combobox: opened from the keyboard, keyboard navigation, an empty result, a real
    composition, Escape, Tab cycle, backdrop, the choice, and two activations that stay one binding."""
    page = app.page
    opener = page.locator('#opener')
    opener.focus()
    state = page.evaluate(VIEW)
    page.keyboard.press('Enter')
    state = grew(h, page, 'X-OPEN', state, opens=1, filters=1)
    h.check('X-OPEN-STATE', page.evaluate(FOCUS) == 'picker-input' and page.evaluate(PICKER) and
          page.evaluate(ACTIVE) == '' and page.locator('#picker-list [role=option]').count() == 12 and 'dialog' in aria(page) and
          page.evaluate(OPENER), f'focus {page.evaluate(FOCUS)}, active {page.evaluate(ACTIVE)!r}, {aria(page)}')
    roles = page.evaluate(ROLES)
    h.check('X-OPEN-ARIA', roles == [['picker', 'dialog', 'true', 'picker-title', None, None, None],
          ['picker-input', 'combobox', None, None, 'true', 'picker-list', 'list'], ['picker-list', 'listbox', None, None, None, None, None]], roles)

    def row(ident, key, option, **expected):
        nonlocal state
        page.keyboard.press(key)
        state = grew(h, page, ident, state, moves=1, keys=1, **expected)
        h.check(ident + '-ROW', page.evaluate(ACTIVE) == f'option-{option}' and page.evaluate(FOCUS) == 'picker-input' and
              page.locator(f'#option-{option}').get_attribute('aria-selected') == 'true' and
              page.locator('[role=option][aria-selected=true]').count() == 1,
              f'active {page.evaluate(ACTIVE)!r}, focus {page.evaluate(FOCUS)}, keys {state["keys"][-1]}')
        h.check(ident + '-KEY', state['keys'][-1] == key + '!', f'key read as {state["keys"][-1]!r}')

    row('X-DOWN-FIRST', 'ArrowDown', 0)  # nothing selected: the first row
    row('X-DOWN', 'ArrowDown', 1)
    row('X-END', 'End', 11)
    row('X-HOME', 'Home', 0)
    row('X-UP-WRAP', 'ArrowUp', 11)

    # The filter is the host's: one match is the current row. Typed Cyrillic reaches the page as
    # inserted text, without keydown; Latin letters and editing keys come as keys.
    page.keyboard.type('з')
    state = grew(h, page, 'X-FILTER-ONE', state, filters=1)
    h.check('X-FILTER-ONE-STATE', [page.locator('#picker-input').input_value(), page.locator('#picker-list [role=option]').all_text_contents(),
                                 page.evaluate(ACTIVE)] == ['з', ['Зина'], 'option-0'], page.evaluate(ACTIVE))
    page.keyboard.press('Backspace')
    state = grew(h, page, 'X-FILTER-ALL', state, filters=1, keys=1)
    h.check('X-FILTER-ALL-STATE', page.locator('#picker-list [role=option]').count() == 12 and page.evaluate(ACTIVE) == '', page.evaluate(ACTIVE))

    # Rows without a current one: Enter is consumed and chooses nothing.
    page.keyboard.press('Enter')
    state = grew(h, page, 'X-ENTER-WITHOUT-ROW', state, keys=1)
    h.check('X-ENTER-WITHOUT-ROW-KEY', state['keys'][-1] == 'Enter!' and page.evaluate(PICKER) and page.evaluate(ACTIVE) == '', state['keys'][-1])

    # An empty result: arrows and Enter are left to the browser, nothing moves or is chosen.
    page.keyboard.type('zz')
    state = grew(h, page, 'X-EMPTY-FILTER', state, filters=2, keys=2)
    h.check('X-EMPTY-STATE', page.locator('#picker-list [role=option]').count() == 0 and page.locator('#picker-status').inner_text() == 'Ничего не найдено' and
          page.evaluate(ACTIVE) == '', page.locator('#picker-status').inner_text())
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-EMPTY-RESULT', state, keys=2)
    h.check('X-EMPTY-KEYS', after['keys'][-2:] == ['ArrowDown', 'Enter'] and page.evaluate(PICKER) and
          page.evaluate(FOCUS) == 'picker-input', after['keys'][-2:])

    # A real composition owns the keys while it is open, with a row under them: nothing is consumed,
    # moved or chosen.
    cdp = app.context.new_cdp_session(page)
    page.keyboard.press('Control+A')
    cdp.send('Input.imeSetComposition', {'text': 'Ада', 'selectionStart': 3, 'selectionEnd': 3})
    h.check('X-IME-ROWS', page.locator('#picker-list [role=option]').all_text_contents() == ['Ада'], 'no row under the composition')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    h.check('X-IME-KEYS', page.evaluate(KEYS)[-4:] == ['Control', 'A', 'ArrowDown', 'Enter'], page.evaluate(KEYS)[-6:])
    after = grew(h, page, 'X-IME', after, filters=1, keys=4)  # Control, A, ArrowDown, Enter
    cdp.send('Input.insertText', {'text': 'Ада'})
    after = grew(h, page, 'X-IME-COMMIT', after, filters=1)
    h.check('X-IME-STATE', page.locator('#picker-input').input_value() == 'Ада' and page.evaluate(ACTIVE) == 'option-0' and
          page.locator('#picker-list [role=option]').all_text_contents() == ['Ада'], page.evaluate(ACTIVE))

    # Escape in the combobox: one dismissal, the overlay leaves, focus is back on the opener.
    page.keyboard.press('Escape')
    after = grew(h, page, 'X-ESCAPE', after, closes=1, keys=1)
    h.check('X-ESCAPE-STATE', after['keys'][-1] == 'Escape!' and not page.evaluate(PICKER) and
          page.evaluate(FOCUS) == 'opener' and 'dialog' not in aria(page) and page.locator('#chosen').inner_text() == 'не выбран',
          f'focus {page.evaluate(FOCUS)}, {aria(page)}')

    # Tab cycles inside the panel: input, the scrollable list, clear, cancel. Chromium puts a scrollable
    # list in its Tab order on its own; the binding walks through it to the next control and wraps at the ends.
    opener.focus()
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-REOPEN', after, opens=1, filters=1)
    focus = []
    for key in ['Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']:
        page.keyboard.press(key)
        focus.append(page.evaluate(FOCUS))
    h.check('X-TAB-CYCLE', focus == ['picker-cancel', 'picker-input', 'picker-list', 'picker-clear', 'picker-cancel', 'picker-input'] and
          after['closes'] == page.evaluate(f'{VIEW}.closes') and scrollable(page), focus)

    # Escape on a control outside the combobox belongs to the caller; the input sees no key.
    page.keyboard.press('Tab')  # the list
    page.keyboard.press('Tab')  # the clear button
    after = page.evaluate(VIEW)
    h.check('X-ESCAPE-OUTSIDE-FOCUS', page.evaluate(FOCUS) == 'picker-clear', page.evaluate(FOCUS))
    page.keyboard.press('Escape')
    after = grew(h, page, 'X-ESCAPE-OUTSIDE', after, closes=1)
    h.check('X-ESCAPE-OUTSIDE-STATE', page.evaluate(FOCUS) == 'opener' and not page.evaluate(PICKER), page.evaluate(FOCUS))

    # A press on the panel keeps the dialog; a press on the backdrop dismisses it and leaves the focus
    # on the opener: one focus event, no blur from the default action of that mousedown.
    opener.focus()
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-REOPEN-BACKDROP', after, opens=1, filters=1)
    page.locator('#picker-title').click()
    page.evaluate("() => { window.__focusLog = []; for (const type of ['focus', 'blur']) document.getElementById('opener').addEventListener(type, () => window.__focusLog.push(type)) }")
    page.mouse.move(2, 2)
    page.mouse.down()
    page.mouse.up()
    after = grew(h, page, 'X-BACKDROP', after, closes=1)
    h.check('X-BACKDROP-STATE', page.evaluate('window.__focusLog') == ['focus'] and page.evaluate(FOCUS) == 'opener' and
          not page.evaluate(PICKER), f'opener events {page.evaluate("window.__focusLog")}, focus {page.evaluate(FOCUS)!r}')

    # Enter chooses the current row once; a repeated keydown chooses nothing.
    opener.focus()
    page.keyboard.press('Enter')
    page.keyboard.press('ArrowDown')
    after = page.evaluate(VIEW)
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-CHOOSE-ONE', after, closes=1, keys=1, chooses=1)
    h.check('X-CHOOSE-ONE-STATE', after['chooses'] == ['Ада'] and page.locator('#chosen').inner_text() == 'Ада' and
          page.evaluate(FOCUS) == 'opener' and not page.evaluate(PICKER), after['chooses'])
    opener.focus()
    page.keyboard.press('Enter')
    page.keyboard.press('ArrowDown')
    after = page.evaluate(VIEW)
    h.check('X-ENTER-REPEAT', synthetic(page, 'Enter', repeat=True) is True and page.evaluate(PICKER), 'a repeated Enter chose a row')
    grew(h, page, 'X-ENTER-REPEAT-COUNT', after, keys=1)
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-ENTER-THEN', after, closes=1, keys=2, chooses=1)
    h.check('X-ENTER-THEN-STATE', after['chooses'] == ['Ада', 'Ада'], after['chooses'])

    # Two activations: the library hands out the first binding again, so one key is one call.
    page.evaluate('window.__controls.activate()')
    h.check('X-ACTIVATE-TWICE', page.evaluate('window.__controls.rebind()') is True and page.evaluate(f'{VIEW}.activations') == 2 and
          page.evaluate(f'{VIEW}.opens') == after['opens'], 'the second activation made a second binding')
    opener.focus()
    page.keyboard.press('Enter')
    page.keyboard.type('Гл')
    after = grew(h, page, 'X-DOUBLE-ACTIVATE-OPEN', after, activations=1, opens=1, filters=3)
    h.check('X-DOUBLE-ACTIVATE-FILTER', page.locator('#picker-list [role=option]').all_text_contents() == ['Глеб'], page.locator('#picker-list [role=option]').all_text_contents())
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-DOUBLE-ACTIVATE-CHOOSE', after, closes=1, keys=1, chooses=1)
    h.check('X-DOUBLE-ACTIVATE-STATE', after['chooses'][-1] == 'Глеб' and page.evaluate(FOCUS) == 'opener', after['chooses'])

    # destroy releases everything; the old binding is inert; a new activation is again exactly one.
    page.evaluate('window.__controls.detach()')
    h.check('X-RETIRED', page.evaluate('window.__controls.retiredOpen()') is True, 'a destroyed binding still acts')
    opener.focus()
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-DETACH', after)
    h.check('X-DETACH-STATE', not page.evaluate(PICKER) and page.evaluate(FOCUS) == 'opener', 'the detached dialog opened')
    page.evaluate('window.__controls.activate()')
    opener.focus()
    page.keyboard.press('Enter')
    page.keyboard.type('Ки')
    after = grew(h, page, 'X-REATTACH-OPEN', after, activations=1, opens=1, filters=3)
    page.keyboard.press('Enter')
    after = grew(h, page, 'X-REATTACH', after, closes=1, keys=1, chooses=1)
    h.check('X-REATTACH-STATE', after['chooses'][-1] == 'Кира' and page.locator('#chosen').inner_text() == 'Кира' and
          page.evaluate(FOCUS) == 'opener', after['chooses'])
    return after


CASE_ERROR = 'TypeError: Alula contract at $.types.variants[5].cases: missing requirement for "Send"'
SIGNAL_ERROR = 'TypeError: Alula contract at $.parties[0].signals[5].name: name is absent from this scope'
PLAIN = (CASE_ERROR, SIGNAL_ERROR)
SCOPED = (CASE_ERROR + ' [scope "AnswerAction"]', SIGNAL_ERROR + ' [scope "host" > "onceMore"]')


def contract_refused(reply):
    return reply.get('unchanged') is True and (reply.get('case'), reply.get('signal')) in (PLAIN, SCOPED)


def questions(h, app, before):
    """Three questions shown one page at a time: AnswerRoute decides progression, AnswerAttempt keeps one
    delivery per send. The session survives a JSON checkpoint; a committed answer is applied once."""
    page = app.page
    state = before
    next_button = page.locator('#q-next')
    h.check('X-FORM-START', [page.locator('#q-number').inner_text(), page.locator('#q-legend').inner_text(),
                           page.locator('#q-options input').count()] == ['1', 'Кто проверяет?', 3], 'first page')
    next_button.click()
    state = grew(h, page, 'X-ROUTE-FOCUS', state, decides=1, routed=1, actions=1, focuses=1)
    h.check('X-ROUTE-FOCUS-STATE', state['routed'] == ['Focus'] and page.evaluate(FOCUS) == 'answer-0-0' and page.locator('#q-number').inner_text() == '1', f'{state["routed"]} {page.evaluate(FOCUS)}')
    page.keyboard.press('Space')
    state = grew(h, page, 'X-PICK', state, picks=1)
    snap = aria(page)
    h.check('X-PICK-STATE', page.evaluate(CHECKED) == [True, False, False] and 'radio "Ревизор" [checked]' in snap and
          snap.count('[checked]') == 1, f'{page.evaluate(CHECKED)} {snap[snap.index("group"):snap.index("group") + 200]!r}')
    next_button.click()
    state = grew(h, page, 'X-ROUTE-NEXT', state, decides=1, routed=1, actions=1, visits=1)
    h.check('X-ROUTE-NEXT-STATE', state['routed'][-1] == 'Next' and [page.locator('#q-number').inner_text(), page.evaluate(FOCUS)] == ['2', 'answer-1-0'] and
          page.evaluate(CHECKED) == [False] * 4, f'{state["routed"]} {page.evaluate(FOCUS)}')

    # Checkbox group: arrows move the cursor only, Space toggles; the picked indices stay in option order.
    page.keyboard.press('Space')
    state = grew(h, page, 'X-CHECK-PICK', state, picks=1)
    # An edit reported for a question without a text field changes nothing: no text, no other flag.
    for index in (0, 1):
        edited = page.evaluate('([index, text]) => window.__controls.edit(index, text)', [index, 'тайный текст'])
        h.check(f'X-EDIT-CLOSED-{index}', edited == {'same': True, 'row': {'picked': [0], 'other': False, 'text': ''}} and
              page.evaluate(CHECKED) == [True, False, False, False], edited)
    grew(h, page, 'X-EDIT-CLOSED-COUNT', state)
    def arrow(ident, key, cursor, expected):
        nonlocal state
        page.keyboard.press(key)
        state = grew(h, page, ident, state, formMoves=1, cursorOnly=1)
        h.check(ident + '-STATE', page.evaluate(FOCUS) == f'answer-1-{cursor}' and page.evaluate(CHECKED) == expected and
              sorted(page.evaluate('[...document.querySelectorAll("#q-options input")].map(c => c.tabIndex)')) == [-1, -1, -1, 0],
              f'focus {page.evaluate(FOCUS)} {page.evaluate(CHECKED)}')

    arrow('X-CURSOR-DOWN', 'ArrowDown', 1, [True, False, False, False])
    page.keyboard.press('Space')
    state = grew(h, page, 'X-CURSOR-PICK', state, picks=1)
    arrow('X-CURSOR-UP', 'ArrowUp', 0, [True, True, False, False])
    # This question offers no text field (freeText: false): past either edge the cursor wraps straight
    # to the last or the first option, and the host corrects nothing.
    arrow('X-CURSOR-WRAP', 'ArrowUp', 3, [True, True, False, False])
    arrow('X-CURSOR-WRAP-DOWN', 'ArrowDown', 0, [True, True, False, False])
    arrow('X-CURSOR-LAST', 'ArrowDown', 1, [True, True, False, False])
    # Out of the group and back: the cursor, not the first option, is the one in the Tab order.
    page.keyboard.press('Tab')
    left = page.evaluate(FOCUS)
    page.keyboard.press('Shift+Tab')
    h.check('X-CURSOR-TAB', [left, page.evaluate(FOCUS)] == ['q-skip', 'answer-1-1'], [left, page.evaluate(FOCUS)])
    arrow('X-CURSOR-TO-LAST', 'ArrowDown', 2, [True, True, False, False])
    page.keyboard.press('ArrowDown')
    state = grew(h, page, 'X-CURSOR-THIRD', state, formMoves=1, cursorOnly=1)
    page.keyboard.press('Space')
    state = grew(h, page, 'X-CHECK-TWO', state, picks=1)
    h.check('X-CHECK-TWO-STATE', page.evaluate(CHECKED) == [True, True, False, True] and page.evaluate(FOCUS) == 'answer-1-3', page.evaluate(CHECKED))
    next_button.click()
    state = grew(h, page, 'X-ROUTE-NEXT-2', state, decides=1, routed=1, actions=1, visits=1)
    h.check('X-ROUTE-NEXT-2-STATE', page.locator('#q-number').inner_text() == '3' and page.locator('#q-text-label').is_hidden(), 'third page')

    # The free text outlives another option of the same question.
    page.locator('#answer-2-2').check()
    state = grew(h, page, 'X-OTHER', state, picks=1)
    h.check('X-OTHER-STATE', page.locator('#q-text-label').is_visible() and page.evaluate(CHECKED) == [False, False, True], 'the text field stayed hidden')
    page.locator('#q-text').click()
    page.keyboard.insert_text('в пятницу')
    state = grew(h, page, 'X-TEXT', state, texts=1)
    page.locator('#answer-2-0').check()
    page.locator('#answer-2-2').check()
    state = grew(h, page, 'X-TEXT-KEPT', state, picks=2)
    h.check('X-TEXT-KEPT-STATE', page.locator('#q-text').input_value() == 'в пятницу' and page.locator('#q-text-label').is_visible(), repr(page.locator('#q-text').input_value()))
    page.locator('#answer-2-0').check()
    state = grew(h, page, 'X-OTHER-LEFT', state, picks=1)
    h.check('X-OTHER-LEFT-STATE', page.locator('#q-text-label').is_hidden() and page.evaluate(CHECKED) == [True, False, False], 'the text is serialized')

    # Everything is answered: Send opens one delivery with three applied signals.
    next_button.click()
    state = grew(h, page, 'X-SEND', state, decides=1, routed=1, actions=1, sessions=1, sent=1)
    h.check('X-SEND-STATE', state['routed'][-1] == 'Send' and state['sent'] == [{'log': ['applied', 'applied', 'applied'],
          'data': {'choice': '0', 'text': 'в пятницу', 'binding': '', 'mode': 'once'}}] and page.locator('#q-outcome').inner_text() == 'ожидает', state['sent'])
    # The form is sent: the host still counts the click, the answers do not move.
    page.locator('#answer-2-1').click()
    state = grew(h, page, 'X-SENT-LOCKED', state, picks=1)
    h.check('X-SENT-LOCKED-STATE', page.evaluate(CHECKED) == [True, False, False] and page.locator('#q-outcome').inner_text() == 'ожидает', page.evaluate(CHECKED))
    next_button.click()
    state = grew(h, page, 'X-ROUTE-DISABLED', state, decides=1, routed=1, actions=1)
    h.check('X-ROUTE-DISABLED-STATE', state['routed'][-1] == 'Disabled', state['routed'])
    page.evaluate('window.__controls.deny()')
    next_button.click()
    state = grew(h, page, 'X-ROUTE-HIDE', state, decides=1, routed=1, actions=1)
    h.check('X-ROUTE-HIDE-STATE', state['routed'][-1] == 'Hide' and page.locator('#questions').is_hidden(), state['routed'])
    page.evaluate('window.__controls.undeny()')

    # One valid outcome: the host applies the committed answer once; a repeated accept changes nothing.
    accepted = page.evaluate('window.__controls.signal(0, "accept")')
    h.check('X-OUTCOME', accepted == {'status': 'applied', 'from': 'Pending', 'row': 1, 'snapshot': {'state': 'Committed',
          'data': {'choice': '0', 'text': 'в пятницу', 'binding': '', 'mode': 'once'}, 'answer': 'Committed'}}, accepted)
    again = page.evaluate('window.__controls.signal(0, "accept")')
    state = grew(h, page, 'X-OUTCOME-ONCE', before=page.evaluate(VIEW), effects=0)
    h.check('X-OUTCOME-ONCE-STATE', again['status'] == 'ignored' and state['effects'] == 1 and page.locator('#q-outcome').inner_text() == 'принято', again)

    # A second send skips, falls into doubt, is stored as JSON, restored, refused with a foreign profile
    # and led to the committed end from the restored session.
    page.evaluate('window.__controls.newForm()')
    page.locator('#q-skip').click()
    state = grew(h, page, 'X-SKIP', state, decides=1, routed=1, actions=1, sessions=1, sent=1)
    doubt = page.evaluate('window.__controls.signal(1, "doubt")')
    h.check('X-DOUBT', [doubt['status'], doubt['from'], doubt['row'], doubt['snapshot']['state']] == ['applied', 'Pending', 3, 'Checking'], doubt)
    stored = page.evaluate('window.__controls.restart(1)')
    record = stored['record']
    h.check('X-CHECKPOINT', {key: record[key] for key in ('profile', 'state', 'data')} == {'profile': 'alula/session/1', 'state': 'Checking',
          'data': {'choice': '', 'text': '', 'binding': '', 'mode': 'skip'}} and isinstance(record['tree'], int) and record['tree'] > 1000 and
          stored['snapshot'] == {'state': 'Checking', 'data': {'choice': '', 'text': '', 'binding': '', 'mode': 'skip'}, 'answer': None}, stored)
    try:
        page.evaluate('window.__controls.restart(1, stored => ({...stored, profile: "other"}))')
        foreign = 'resumed'
    except Exception as error:
        foreign = str(error)
    rejected = page.evaluate('window.__controls.signal(1, "reject")')
    h.check('X-RESUME-REFUSED', 'TypeError' in foreign and 'profile' in foreign and
          [rejected['status'], rejected['from'], rejected['row'], rejected['snapshot']['state']] == ['applied', 'Checking', 2, 'Open'], f'{foreign}; {rejected}')
    answered = page.evaluate('window.__controls.signal(1, "answer")')
    final = page.evaluate('window.__controls.signal(1, "accept")')
    h.check('X-RESUME-END-STATE', [answered['status'], answered['snapshot']['state'], final['status'], final['snapshot']['state'], final['snapshot']['answer']] ==
          ['applied', 'Pending', 'applied', 'Committed', 'Committed'], f'{answered} {final}')
    state = grew(h, page, 'X-RESUME-END', page.evaluate(VIEW), effects=0)
    h.check('X-RESUME-END-EFFECTS', state['effects'] == 2 and page.locator('#q-outcome').inner_text() == 'принято', state['effects'])

    # A requirement the trees do not meet is refused before any effect, with both deliveries intact.
    refused = page.evaluate('window.__controls.badContract()')
    h.check('X-CONTRACT-REFUSED', contract_refused(refused), refused)
    for pair in (PLAIN, SCOPED):
        expected = dict(case=pair[0], signal=pair[1], unchanged=True)
        h.check('X-CONTRACT-VALID-TEXT', contract_refused(expected), expected)
        for fault in (dict(case=pair[0]+' extra'), dict(signal=pair[1][:-1]),
                      dict(case=pair[0].replace('Send', 'SendCopy')), dict(unchanged=False),
                      dict(case=pair[0].replace('TypeError', 'Error')),
                      dict(signal=pair[1].replace('signals[5]', 'signals[6]')),
                      dict(signal=SCOPED[1].replace('onceMore', 'once')),
                      dict(case=SCOPED[0].replace('AnswerAction', 'RequestAction')),
                      dict(signal=SCOPED[1] if pair == PLAIN else PLAIN[1])):
            h.check('X-CONTRACT-INVALID-TEXT', not contract_refused({**expected, **fault}), fault)
    grew(h, page, 'X-CONTRACT-BEFORE-EFFECT', state)
    return page.evaluate(VIEW)


def draft(h, app, before):
    """The native form: Enter keeps its newline, one click is one handoff, a disabled button stops the
    keyboard too, the text is kept per key, destroy clears the binding and a new one is again single."""
    page = app.page
    area, button = page.locator('#draft-text'), page.locator('#draft-send')
    page.evaluate("window.__controls.showDraft('заметка-1')")
    area.focus()
    page.keyboard.insert_text('Заметка')
    state = grew(h, page, 'X-DRAFT-EDIT', before, edits=1)
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')
    state = grew(h, page, 'X-DRAFT-ENTER', state, edits=2)
    h.check('X-DRAFT-ENTER-VALUE', area.input_value() == 'Заметка\n\n' and page.evaluate(FOCUS) == 'draft-text', repr(area.input_value()))
    button.click()
    try:
        state = grew(h, page, 'X-DRAFT-ONE', state, submits=1, submitLog=1)
    except Exception as error:  # an unprevented submit navigates away from the page
        refuse('X-DRAFT-ONE', f'the click left the page: {type(error).__name__}: {error}')
    h.check('X-DRAFT-ONE-STATE', state['submitLog'] == [['заметка-1', 'Заметка\n\n']] and
          page.locator('#draft-outcome').inner_text() == 'передано: заметка-1', state['submitLog'])
    area.focus()
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')
    page.evaluate('document.getElementById("draft").requestSubmit()')
    button.click(force=True)
    state = grew(h, page, 'X-DRAFT-DISABLED', state, edits=2)
    h.check('X-DRAFT-DISABLED-STATE', button.is_disabled() and area.input_value() == 'Заметка\n\n\n\n' and
          page.evaluate('window.__controls.nativeSubmit()') is True, 'a disabled form handed off a draft')
    page.evaluate("window.__controls.showDraft('заметка-2')")
    area.focus()
    page.keyboard.insert_text('вторая')
    state = grew(h, page, 'X-DRAFT-SECOND', state, edits=1)
    page.evaluate("window.__controls.showDraft('заметка-1')")
    h.check('X-DRAFT-RESTORE', area.input_value() == 'Заметка\n\n\n\n' and button.is_enabled() and
          json.loads(page.evaluate('JSON.stringify(window.__controls.drafts())')) == [['заметка-1', 'Заметка\n\n\n\n'], ['заметка-2', 'вторая']], repr(area.input_value()))
    page.evaluate("window.__controls.showDraft(null)")
    area.focus()
    page.keyboard.insert_text('x')
    state = grew(h, page, 'X-DRAFT-NO-OWNER', state)
    h.check('X-DRAFT-NO-OWNER-STATE', area.input_value() == '', 'a draft without an owner was edited')
    page.evaluate('window.__controls.detachDraft()')
    area.focus()
    page.keyboard.insert_text('y')
    h.check('X-DRAFT-DESTROY', page.evaluate('window.__controls.nativeSubmit()') is False and area.input_value() == 'y', 'the destroyed form still intercepts')
    grew(h, page, 'X-DRAFT-DESTROY-COUNT', state)
    state = page.evaluate(VIEW)
    page.evaluate('window.__controls.attachDraft()')
    page.evaluate("window.__controls.showDraft('заметка-3')")
    area.focus()
    page.keyboard.insert_text('t')
    state = grew(h, page, 'X-DRAFT-REATTACH-EDIT', state, draftAttaches=1, edits=1)
    # The button from the keyboard: a repeated key is swallowed, a single one is left to the browser.
    button.focus()
    keys = page.evaluate(BUTTON_KEYS)
    h.check('X-DRAFT-BUTTON-KEYS', keys == [True, False, True, False], f'prevented for Enter repeat, Enter, Space repeat, Space: {keys}')
    grew(h, page, 'X-DRAFT-BUTTON-KEYS-COUNT', state)
    try:
        page.keyboard.press('Enter')
        state = grew(h, page, 'X-DRAFT-REATTACH', state, submits=1, submitLog=1)
    except AssertionError:
        raise
    except Exception as error:
        refuse('X-DRAFT-REATTACH', f'the key left the page: {type(error).__name__}: {error}')
    h.check('X-DRAFT-REATTACH-STATE', state['submitLog'][-1] == ['заметка-3', 't'] and state['draftAttaches'] == 2 and button.is_disabled(), state['submitLog'])
    return state


def boundary(h, browser, serving, app, report):
    """The exercise page asked only for its own prefix, each resource once, every package file inside npm
    exports, without an error. A separate page then tries what is forbidden: a request outside is stopped
    before it is sent, files outside the exports closure are not served under the prefix and a file that is
    only an internal import does not resolve by its specifier. A served module file stays a visible URL."""
    page = app.page
    paths = [urlsplit(url).path for url in app.requests]
    own = lambda url: url.startswith(app.base)
    h.check('X-NO-ERRORS', not app.errors and not app.console, {'pageerror': app.errors, 'console': app.console})
    loaded = app.requests + page.evaluate('[...performance.getEntriesByType("resource")].map(entry => entry.name)')
    h.check('X-OWN-PREFIX', all(own(url) for url in loaded), [url for url in loaded if not own(url)])
    h.check('X-EACH-ONCE', len(set(paths)) == len(paths), 'a resource was requested twice')
    for path in paths:
        if '/vendor/' in path:
            name, _, file = path.split('/vendor/', 1)[1].partition('/')
            h.check('X-EXPORTS-ONLY', file in serving.exports[name][1], path)
    served = {path.removeprefix(serving.prefix) for path in paths}
    h.check('X-IMPORTS', {'/vendor/nova-ui-client/index.js', '/vendor/nova-ui-client/combobox.js', '/vendor/nova-ui-client/dialog.js',
          '/vendor/nova-ui-client/choice-form.js', '/vendor/nova-ui-client/draft-form.js', '/vendor/alula/src/index.mjs',
          '/vendor/alula/src/machine.mjs', '/vendor/alula/src/contract.mjs', '/vendor/alula/src/session.mjs'} <= served, sorted(served))
    report['served'] = sorted(served)
    # A second loopback listener plays the outside world: the barrier is proven by its empty log.
    elsewhere = Elsewhere()
    probe = App(browser, serving.url)
    try:
        probe.boot()
        result = probe.page.evaluate("""async ([base, elsewhere]) => {
          const outside = await fetch(elsewhere + 'outside').then(() => 'sent', error => 'stopped: ' + error.name)
          const statuses = {}
          for (const file of ['nova-ui-client/package.json', 'nova-ui-client/threads-readonly.mjs', 'alula/package.json', 'alula/docs/browser.md'])
            statuses[file] = (await fetch(base + 'vendor/' + file)).status
          const unresolved = await import('nova-ui-client/combobox.js').then(() => 'loaded', error => String(error).slice(0, 60))
          return {outside, statuses, unresolved}
        }""", [serving.url, elsewhere.url])
        outside, private, unresolved = result['outside'], result['statuses'], result['unresolved']
        files = ['nova-ui-client/package.json', 'nova-ui-client/threads-readonly.mjs', 'alula/package.json', 'alula/docs/browser.md']
        h.check('X-BARRIER', outside == 'stopped: TypeError' and probe.blocked == [elsewhere.url + 'outside'] and elsewhere.hits == [],
              f'{outside}, blocked {probe.blocked}, reached the other listener {elsewhere.hits}')
        report['refused'] = sorted(serving.refused)
        h.check('X-PRIVATE-FILES', private == {file: 404 for file in files} and sorted(serving.refused) == sorted(serving.prefix + '/vendor/' + file for file in files), f'{private} refused {serving.refused}')
        h.check('X-PRIVATE-SPECIFIER', 'Failed to resolve module specifier' in unresolved, unresolved)
    finally:
        probe.close()
        elsewhere.close()
    report['barrier'] = {'outside': outside, 'private': private, 'specifier': unresolved}


# name, where, the one anchor in the served text, its replacement, the check that must fail by assertion.
CONTROLS = [
    # A second choose for every Enter the binding consumed, with a row or without.
    ('double-enter', 'app', "    ['input', input, filter], ['keydown', input, record], ['keydown', panel, escape]]\n",
     "    ['input', input, filter], ['keydown', input, record], ['keydown', panel, escape]]\n"
     "  input.addEventListener('keydown', event => { if (event.key === 'Enter' && event.defaultPrevented) choose(options[selected]) })\n",
     'X-ENTER-WITHOUT-ROW'),
    # The second application of the draft form adds a second way to hand off.
    ('reapply', 'app', 'function attachDraft() {\n  stats.draftAttaches++\n',
     'let reapplied = false\nfunction attachDraft() {\n'
     '  if (reapplied) $(\'draft\').addEventListener(\'submit\', () => { stats.submits++; stats.submitLog.push([\'again\', \'\']) })\n'
     '  reapplied = true\n  stats.draftAttaches++\n', 'X-DRAFT-REATTACH'),
    # The host stops disabling the button after a handoff.
    ('disabled', 'app', 'stats.submitLog.push([key, text]); button.disabled = true',
     'stats.submitLog.push([key, text])', 'X-DRAFT-DISABLED'),
    # The served table knows one more outcome and the page accepts it without the contract.
    ('contract', 'tree', '{"name": "Focus"}, {"name": "Send"}]', '{"name": "Focus"}, {"name": "Send"}, {"name": "SendCopy"}]', 'X-AUDIT'),
    ('contract', 'app', "const route = assertContract(loadDecision(readTree('route')), ROUTE)",
     "const route = loadDecision(readTree('route'))", 'X-AUDIT'),
]


def control(h, browser, serving, install, name):
    """The served page or module is changed on its way to the browser; the files stay as they are."""
    specs = [spec for spec in CONTROLS if spec[0] == name]
    app = App(browser, serving.url)
    applied, failure = [], []

    def make(target, anchor, replacement):
        def mutate(route):
            try:
                response = route.fetch()
                body = response.text()
                if body.count(anchor) != 1:
                    raise AssertionError(f'C-{name}-ANCHOR: {anchor!r} found {body.count(anchor)} times in the served {target}')
                applied.append(target)
                route.fulfill(response=response, body=body.replace(anchor, replacement))
            except Exception as error:  # a handler must not raise into the connection
                failure.append(error)
                route.abort()
        return mutate

    for _, target, anchor, replacement, _ in specs:
        pattern = re.compile(re.escape(serving.url) + ('app\\.mjs$' if target == 'app' else '$'))  # a string would be a glob
        app.page.route(pattern, make(target, anchor, replacement))
    expected = specs[0][4]
    try:
        exercise(h, app, serving, install)
    except AssertionError as error:
        if failure:
            refuse(f'C-{name}: the mutation did not reach the browser: {failure[0]}')
        # The page must have started and bound the controls: an import or syntax error is no proof.
        h.check(f'C-{name}', str(error).startswith(expected + ':') and applied == [spec[1] for spec in specs] and page_started(app),
                f'expected {expected} by assertion, got: {error}; applied {applied}, page started {page_started(app)}')
    except Exception as error:
        refuse(f'C-{name}: {type(error).__name__}: {error}; applied {applied}, failure {failure}')
    else:
        refuse(f'C-{name}: the mutated page passed every check')
    finally:
        app.close()
    print(f'[{name}] refused as expected: {expected}; mutated {applied}; page started and bound the controls')


def page_started(app):
    """The module ran to its end: the fixture object exists and both bindings were activated."""
    return app.page.evaluate('typeof window.__controls === "object" && window.__controls.view().activations >= 1 && window.__controls.view().draftAttaches >= 1')


def exercise(h, app, serving, install):
    page = app.page
    app.boot()
    state = page.evaluate(VIEW)
    h.check('X-START', {key: value for key, value in state.items() if value not in ([], 0)} == {'activations': 1, 'draftAttaches': 1}, state)
    h.check('X-AUDIT', page.evaluate('window.__controls.audit()') == {'route': 'ok', 'attempt': 'ok'}, page.evaluate('window.__controls.audit()'))
    # The import map names the exports targets of the installed roots: what Node resolved is what the page loads.
    resolved = json.loads(Path(install['check']).read_text(encoding='utf-8'))
    for spec in SPECS:
        name, _, sub = spec.partition('/')
        target = resolved['exports'][name]['./' + sub if sub else '.'].removeprefix('./')
        h.check('X-RESOLVED', os.path.realpath(resolved['resolved'][spec]) == os.path.realpath(Path(install['path'], 'node_modules', name, target)) and
              serving.vendor(spec) in page.content(), f'{spec}: {resolved["resolved"][spec]}')
    h.check('X-CONTRACT-EARLY', page.evaluate('window.__controls.badContract()')['unchanged'] is True, 'the refused contract changed the page')
    grew(h, page, 'X-CONTRACT-EARLY-COUNT', state)
    grew_control(h, page)
    state = picker(h, app)
    state = questions(h, app, state)
    state = draft(h, app, state)
    return state


def pairs(values):
    """NAME=VALUE arguments as a dict; each NAME once."""
    pairs = dict(value.split('=', 1) for value in values)
    check('I-PAIRS', len(pairs) == len(values) == 2 and set(pairs) == {'a', 'b'}, f'expected two named values, got {values}')
    return pairs


def digests(args, installs):
    """The installed files of each package are exactly the files of its tarball."""
    from_tarball = {}
    for archive in sorted(Path(args.tarballs).glob('*.tgz')):
        with tarfile.open(archive) as tar:
            name = json.load(tar.extractfile('package/package.json'))['name']
            lines = []
            for member in tar.getmembers():
                if member.isfile():
                    lines.append(f'node_modules/{name}/{member.name.removeprefix("package/")}\0{hashlib.sha256(tar.extractfile(member).read()).hexdigest()}')
            from_tarball[name] = hashlib.sha256('\n'.join(sorted(lines)).encode()).hexdigest()
    for label, where in installs.items():
        result = json.loads(Path(where['check']).read_text(encoding='utf-8'))
        check(f'I-{label}-FROM-TARBALL', result['digest'] == from_tarball, f"{result['digest']} != {from_tarball}")
        check(f'I-{label}-ROOT', Path(result['install']) == Path(os.path.realpath(where['path'])), 'wrong install report for ' + label)
    check('I-PACKAGES', set(from_tarball) == {'alula', 'nova-ui-client'}, 'unexpected package set')


def run(args):
    checked = pairs(args.check)
    installs = {label: {'path': Path(path), 'check': checked[label]} for label, path in pairs(args.install).items()}
    harness, report_dir = Path(os.path.realpath(args.harness)), Path(args.report)
    report_dir.mkdir(parents=True, exist_ok=True)
    check('I-PATHS', len({os.path.realpath(where['path']) for where in installs.values()}) == 2, 'install paths must differ')
    digests(args, installs)
    report = {}
    with sync_playwright() as pw:
        for label, where in installs.items():
            serving = Serving(where['path'], harness, args.inputs)
            try:
                browser = pw.chromium.launch()
                # Before any script: the markup alone shows the opener and the form, not the dialog.
                plain = browser.new_context(java_script_enabled=False, viewport={'width': 480, 'height': 800})
                page = plain.new_page()
                page.goto(serving.url)
                seen = [page.locator('#opener').is_visible(), page.locator('#draft-send').is_enabled(), page.locator('#picker').is_visible(),
                        page.locator('#draft-text').input_value(), 'dialog' in aria(page), page.locator('#q-legend').inner_text()]
                check('X-NO-JS', seen == [True, True, False, '', False, ''], f'server markup without JavaScript: {seen}')
                plain.close()
                app = App(browser, serving.url)
                try:
                    state = exercise(Checks, app, serving, where)
                    boundary(Checks, browser, serving, app, report.setdefault(label, {}))
                    report[label]['counters'] = state
                    app.page.screenshot(path=str(report_dir / f'{label}.png'), full_page=True)
                finally:
                    app.close()
                browser.close()
            finally:
                serving.close()
            # Nothing else was ever asked of the server outside the page, the module and the exports closure.
            check('X-SERVED-NOTHING-PRIVATE', len(serving.refused) == 4 and all(path in report[label]['refused'] for path in serving.refused),
                  serving.refused)
            print(f'[{label}] OK: {observed(state)}')
        serving = Serving(installs['a']['path'], harness, args.inputs)
        try:
            browser = pw.chromium.launch()
            for name in dict.fromkeys(spec[0] for spec in CONTROLS):
                control(Checks, browser, serving, installs['a'], name)
            browser.close()
        finally:
            serving.close()
    (report_dir / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'REPORT {report_dir}')


def observed(state):
    keys = ['opens', 'closes', 'moves', 'filters', 'chooses', 'decides', 'routed', 'visits', 'focuses', 'picks', 'texts', 'formMoves',
            'cursorOnly', 'textSlot', 'sessions', 'effects', 'edits', 'submits', 'submitLog', 'draftAttaches', 'activations']
    text = ' '.join(f'{key}={state[key]}' for key in keys)
    return text + f" sent={[item['log'] for item in state['sent']]}"


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install', action='append', required=True, help='NAME=DIRECTORY of a clean install')
    parser.add_argument('--check', action='append', required=True, help='NAME=FILE with the install-check output')
    parser.add_argument('--inputs', required=True)
    parser.add_argument('--harness', required=True)
    parser.add_argument('--tarballs', required=True)
    parser.add_argument('--report', required=True)
    run(parser.parse_args())
