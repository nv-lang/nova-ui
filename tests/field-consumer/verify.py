"""Acceptance of an independent consumer of the SSR FolderPicker fragment in real Chromium.

The page is the served fragment plus host.mjs; the handlers come from the installed npm packages
nova-ui-client (bind, bindCombobox) and alula (loadDecision, assertContract). Every check is named:
a failed check raises AssertionError with its name, anything else is an error. Negative controls
must fail by their own check on a copy of the fragment or tree, never by an import or program error.

usage: python -B verify.py --client DIR --fragment FILE
"""
import argparse
import json
import queue
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TREE = ROOT/'examples/threads/workspace/policy/read.json'
PACKAGES = ('nova-ui-client', 'alula')
WIDTHS = (1280, 390)
START, STOP = 30, 15  # seconds: waiting for the first line of the server, and for its exit
# The markup of examples/field/fragment.html as its README and docs/field.ru.md describe it.
FRAGMENT = ('<div class="ui-column" data-nova="FolderPicker">'
            '<input class="ui-field mono" id="picker-path" data-ref="path" type="text" value="/Проекты/Демо" '
            'autocomplete="off" spellcheck="false" aria-label="Путь">'
            '<input class="ui-search picker-search" data-ref="filter" type="search" value="" autocomplete="off" '
            'aria-label="Поиск по папкам">'
            '<button class="ui-button" data-ref="go" data-action="open">Открыть</button>'
            '<div class="ui-column" data-ref="rows">'
            '<button class="ui-button" data-key="archive" data-action="choose">Архив</button>'
            '<button class="ui-button" data-key="docs" data-action="choose">Документы</button>'
            '<button class="ui-button" data-key="photos" data-action="choose">Снимки</button>'
            '</div></div>')
ALL = ['archive', 'docs', 'photos']
LOADED = {'attach': 1, 'start': 0, 'reply': 0, 'reads': 0, 'choose': 0, 'actions': []}


def node(tag, **attrs):
    return {'tag': tag, 'class': None, 'id': None, 'ref': None, 'key': None, 'action': None, 'type': None,
            'autocomplete': None, 'spellcheck': None, 'label': None, 'value': None, 'text': None, **attrs}


# The root, its four children in order and the three folder buttons in order.
SHAPE = [node('DIV', **{'class': 'ui-column'}),
         node('INPUT', **{'class': 'ui-field mono', 'id': 'picker-path', 'ref': 'path', 'type': 'text',
                          'autocomplete': 'off', 'spellcheck': 'false', 'label': 'Путь', 'value': '/Проекты/Демо'}),
         node('INPUT', **{'class': 'ui-search picker-search', 'ref': 'filter', 'type': 'search',
                          'autocomplete': 'off', 'label': 'Поиск по папкам', 'value': ''}),
         node('BUTTON', **{'class': 'ui-button', 'ref': 'go', 'action': 'open', 'text': 'Открыть'}),
         node('DIV', **{'class': 'ui-column', 'ref': 'rows'}),
         node('BUTTON', **{'class': 'ui-button', 'key': 'archive', 'action': 'choose', 'text': 'Архив'}),
         node('BUTTON', **{'class': 'ui-button', 'key': 'docs', 'action': 'choose', 'text': 'Документы'}),
         node('BUTTON', **{'class': 'ui-button', 'key': 'photos', 'action': 'choose', 'text': 'Снимки'})]
BRIEF = [[s['tag'], s['class'], s['ref'], s['key'], s['action'], s['value'], s['text']] for s in SHAPE[1:]]

DESCRIBE = """n => {
  const a = name => n.getAttribute(name)
  return {tag:n.tagName, class:a('class'), id:a('id'), ref:n.dataset.ref ?? null, key:n.dataset.key ?? null,
    action:n.dataset.action ?? null, type:a('type'), autocomplete:a('autocomplete'), spellcheck:a('spellcheck'),
    label:a('aria-label'), value:n.tagName === 'INPUT' ? n.value : null, text:n.tagName === 'BUTTON' ? n.textContent : null}
}"""
SHAPE_JS = """() => {
  const root = document.querySelector('#mount [data-nova="FolderPicker"]')
  if (!root || root.tagName !== 'DIV' || root.children.length !== 4 || root.children[3].dataset.ref !== 'rows' ||
      root.querySelectorAll('[data-nova]').length !== 0) return null
  return [root, ...root.children, ...root.children[3].children].map(%s)
}""" % DESCRIBE
BRIEF_JS = """selector => [...document.querySelector(selector + ' [data-nova="FolderPicker"]').querySelectorAll('*')]
  .map(n => [n.tagName, n.className, n.dataset.ref ?? null, n.dataset.key ?? null, n.dataset.action ?? null,
    n.tagName === 'INPUT' ? n.value : null, n.tagName === 'BUTTON' ? n.textContent : null])"""
# Runs before the page module: the fragment nodes as the browser parsed them, before any binding.
SNAPSHOT = """(() => {
  window.__ssr = {picker: 'not reached', nodes: []}
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return
    window.__ssr.picker = typeof window.picker
    window.__ssr.nodes = [...document.querySelectorAll('#mount [data-nova="FolderPicker"], #mount [data-nova="FolderPicker"] *')]
  })
})()"""
# Which of the captured nodes the four refs of the mounted picker are.
REF_INDEXES = """() => Object.fromEntries(Object.entries(window.picker.rebind().nodes)
  .map(([name, n]) => [name, window.__ssr.nodes.indexOf(n)]))"""
CHILD_INDEXES = "() => [...document.querySelector('#mount [data-ref=\"rows\"]').children].map(n => window.__ssr.nodes.indexOf(n))"
SHOWN = "() => [...document.querySelector('#mount [data-ref=\"rows\"]').children].map(n => [n.hidden, n.getAttribute('aria-selected')])"
FOCUS = """() => { const n = document.querySelector('#mount [data-ref="path"]')
  return [document.activeElement === n, n.selectionStart, n.selectionEnd, n.selectionDirection] }"""
ACTIVE = "({name, index}) => document.activeElement === window.__ssr.nodes[index] && document.querySelector('#mount [data-ref=\"' + name + '\"]') === window.__ssr.nodes[index]"
KEYDOWN = {'key': 'Enter', 'bubbles': True}
OWN_NODES = """() => [...document.querySelectorAll('[data-nova="FolderPicker"]')].map(root => {
  const filter = root.querySelector('[data-ref="filter"]')
  const list = document.getElementById(filter.getAttribute('aria-controls'))
  const option = document.getElementById(filter.getAttribute('aria-activedescendant'))
  return [root.contains(list), list === root.querySelector('[data-ref="rows"]'), root.contains(option), option.dataset.key]
})"""
COPY = """async ({tree, fixture = {}} = {}) => {
  const copy = document.getElementById('mount').cloneNode(true)
  copy.id = 'copy'
  const out = document.createElement('output')
  out.id = 'copy-result'
  document.body.append(copy, out)
  const {attach} = await import('/host.mjs')
  const bound = {read: () => new Promise(() => {}), access: () => 'Allowed', ...fixture}
  try {
    window.__copyPicker = attach(copy, out, tree ?? JSON.parse(document.getElementById('tree').textContent), bound)
  } catch (error) {
    return error.name + ': ' + error.message
  }
  window.__copyNodes = {...window.__copyPicker.rebind().nodes}
  return null
}"""
# Appends a clone of the path field to the rows of the copy: the same ref name in one instance.
CLONE_FIELD = """() => {
  const copy = document.getElementById('copy')
  copy.querySelector('[data-ref="rows"]').append(copy.querySelector('[data-ref="path"]').cloneNode(true))
  return copy.querySelectorAll('[data-ref="path"]').length
}"""
# The refused bind of the copy, as "name: message", or null when it was accepted.
CLONE_REBIND = """() => { try { window.__copyPicker.rebind(); return null } catch (error) { return error.name + ': ' + error.message } }"""
FOREIGN = """async tree => {
  const {loadDecision} = await import(JSON.parse(document.querySelector('script[type=importmap]').textContent).imports.alula)
  return loadDecision(tree)({stage:'Start', address:'Current', access:'Allowed', version:'Same', outcome:'Missing'}).name
}"""


# The complete refusal of assertContract for one requirement, for each Alula.js that emits it.
# ea03be09 ends with the reason; fb5afee appends the scope of a named member. The revision has no
# scope in either. Anything else, including a tail, is not one of them.
def alula_of(refused, path, reason, scope):
    head = 'TypeError: Alula contract at ' + path + ': ' + reason
    exact = {'ea03be09': head, 'fb5afee': head + (f' [scope "{scope}"]' if scope else '')}
    return '|'.join(version for version, message in exact.items() if refused == message) or None


class Report:
    """A failed check stops its page with the name of that check."""

    def __init__(self):
        self.passed = []

    def check(self, ident, condition, detail=''):
        if not condition:
            raise AssertionError(f'{ident}: {detail}')
        self.passed.append(ident)


def oracle(**fields):
    """The result of WorkspaceRead from its documented rules; the first matching row wins."""
    rules = [('address', ('Replaced', 'Closed'), 'Drop'), ('access', ('Denied',), 'Purge'), ('access', ('Unknown',), 'Block'),
             ('version', ('Changed',), 'Refresh'), ('stage', ('Start',), 'Fetch'),
             ('outcome', ('Missing',), 'Fetch'), ('outcome', ('Complete',), 'Show'), ('outcome', ('Empty',), 'Blank'),
             ('outcome', ('Truncated',), 'Partial')]
    for name, values, action in rules:
        if fields[name] in values and not (name == 'outcome' and action == 'Fetch' and fields['stage'] != 'Reuse'):
            return action
    return 'Failure'


REPLY = dict(stage='Reply', address='Current', access='Allowed', version='Same', outcome='Complete')


class Server:
    """The loopback server for one install, confined by the Node permission model. It announces its
    closed set on its first line and reports every served path on the next ones. A reader thread
    keeps the pipe empty and every wait has a timeout, so a stuck child never hangs the driver."""

    def __init__(self, report, node, install, fragment, tree):
        self.lines, self.requests, self.err = queue.Queue(), [], tempfile.TemporaryFile()
        args = [node, '--permission', f'--allow-fs-read={install}', f'--allow-fs-read={HERE}',
                f'--allow-fs-read={fragment}', f'--allow-fs-read={tree}', str(HERE/'server.mjs'),
                str(install), str(fragment), str(tree), str(HERE)]
        self.process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                        stderr=self.err, text=True, encoding='utf-8')
        self.reader = threading.Thread(target=self.follow, daemon=True)
        self.reader.start()
        try:
            first = self.lines.get(timeout=START)
            if '"url"' not in first:
                report.check('I-SERVER', False, self.stop()[-700:] or first)
            announced = json.loads(first)
        except queue.Empty:
            report.check('I-SERVER', False, self.stop()[-700:] or 'the server announced nothing')
        self.url, self.allowed = announced['url'].rstrip('/'), set(announced['allowed'])
        self.install_path = announced['install']

    def follow(self):
        for line in self.process.stdout:
            self.lines.put(line)
            if '"served"' in line:
                self.requests.append(json.loads(line)['served'])

    def stop(self):
        """Kills the server, waits a bounded time and returns what it wrote to stderr."""
        self.process.kill()
        try:
            self.process.wait(timeout=STOP)
            self.reader.join(timeout=STOP)
        except subprocess.TimeoutExpired:
            return 'the server did not stop'
        self.err.seek(0)
        return self.err.read()


class Page:
    """One browser page. A guard stops every request outside the announced set before the network."""

    def __init__(self, browser, server, width, javascript=True):
        self.server, self.width, self.blocked, self.errors, self.failed, self.mutation = server, width, [], [], [], None
        self.page = browser.new_page(viewport={'width': width, 'height': 800}, java_script_enabled=javascript,
                                     service_workers='block')
        self.page.route('**/*', self.guard)
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.on('console', lambda message: self.errors.append(message.text) if message.type == 'error' else None)
        self.page.on('requestfailed', lambda request: self.failed.append((request.url, request.failure)))
        self.page.add_init_script(SNAPSHOT)

    def guard(self, route):
        url, base = route.request.url, self.server.url
        if url == base + '/' and self.mutation:
            response = route.fetch()
            route.fulfill(response=response, body=response.text().replace(*self.mutation))
        elif url.startswith(base) and (url[len(base):] or '/') in self.server.allowed | {'/favicon.ico'}:
            route.continue_()
        else:
            self.blocked.append(url)
            route.abort()

    def open(self, report):
        self.page.goto(self.server.url)
        try:
            self.page.wait_for_function('typeof window.picker === "object"', timeout=10000)
        except Exception:
            raise AssertionError(f'BOOT: the consumer did not start: {self.errors} blocked: {self.blocked}') from None
        report.check('A-NO-ERRORS', not self.errors, {'pageerror': self.errors})
        report.check('A-NOTHING-BLOCKED', not self.blocked, self.blocked)

    def stats(self):
        return self.page.evaluate('window.picker.stats()')

    def folder(self, key):
        return self.page.locator(f'#mount [data-key="{key}"]')

    def visible(self):
        return [key for key in ALL if self.folder(key).is_visible()]

    def close(self):
        self.page.close()


def own_refs(page, report):
    """The four refs are the nodes of this fragment captured before the module ran."""
    report.check('H-REFS-OWN', page.page.evaluate(REF_INDEXES) == {'path': 1, 'filter': 2, 'go': 3, 'rows': 4},
                 page.page.evaluate(REF_INDEXES))


def static(browser, server, report, width):
    """The first frame without JavaScript: exact markup, readable at both widths."""
    page = Page(browser, server, width, javascript=False)
    page.page.goto(server.url)
    shape = page.page.evaluate(SHAPE_JS)
    report.check('S-SHAPE', shape == SHAPE, shape)
    report.check('S-ONE-PICKER', page.page.locator('[data-nova]').count() == 1 and page.page.locator('[data-nova="FolderPicker"] [data-nova]').count() == 0)
    sizes = page.page.locator('#mount *').evaluate_all(
        'nodes => nodes.map(n => [n.tagName, Math.round(n.getBoundingClientRect().width), Math.round(n.getBoundingClientRect().height)])')
    report.check('S-VISIBLE', len(sizes) == 8 and all(width > 0 and height > 0 for _, width, height in sizes), sizes)
    report.check('S-IN-VIEWPORT', page.page.evaluate("""[...document.querySelectorAll('#mount input, #mount button')]
      .every(n => n.getBoundingClientRect().right <= innerWidth)"""))
    page.close()
    report.passed.append(f'S-NO-JS-{width}')


def exercise(browser, server, report, width):
    """The whole consumer in one page at one width."""
    page = Page(browser, server, width)
    p = page.page
    path, search, go = (p.locator(f'#mount [data-ref="{name}"]') for name in ('path', 'filter', 'go'))
    result = p.locator('#result')
    pending = lambda: p.evaluate('window.lab.reads.length')
    reads = lambda: p.evaluate('window.lab.reads.map(r => r.path)')
    reply = lambda index, **fields: p.evaluate(
        '([index, reply]) => window.lab.reads[index].resolve({outcome: "Complete", version: "Same", text: "", ...reply})',
        [index, fields])
    rights = lambda value: p.evaluate('value => { window.lab.rights.value = value }', value)

    # 1. Readable first, then the same nodes are bound.
    page.open(report)
    report.check('S-PRE-JS', p.evaluate('window.__ssr.picker') == 'undefined' and p.evaluate('window.__ssr.nodes.length') == 8,
                 [p.evaluate('window.__ssr.picker'), p.evaluate('window.__ssr.nodes.length')])
    report.check('H-SAME-NODES', p.evaluate(BRIEF_JS, '#mount') == BRIEF and p.evaluate(
        'window.__ssr.nodes.every(n => n.isConnected)'), p.evaluate(BRIEF_JS, '#mount'))
    own_refs(page, report)
    report.check('A-LOAD-ONCE', page.stats() == LOADED, page.stats())

    # 2. Repeated bind keeps the instance: the same nodes, one handler, focus and caret.
    path.focus()
    p.keyboard.press('Tab')
    report.check(f'K-TAB-REACHES-SEARCH-{width}', p.evaluate(ACTIVE, {'name': 'filter', 'index': 2}) and search.is_visible())
    p.keyboard.press('Tab')
    report.check('K-TAB-PASSES-SEARCH', p.evaluate(ACTIVE, {'name': 'go', 'index': 3}))
    path.focus()
    path.evaluate('n => n.setSelectionRange(2, 6, "backward")')
    p.evaluate('window.picker.rebind()')
    report.check('H-REBIND-KEEPS-STATE', p.evaluate(FOCUS) == [True, 2, 6, 'backward'] and page.stats() == LOADED,
                 [p.evaluate(FOCUS), page.stats()])
    search.fill('Арх')
    page.folder('archive').click()
    p.evaluate('window.picker.rebind()')
    page.folder('archive').click()
    report.check('A-ONE-HANDLER', page.stats()['choose'] == 2 and path.input_value() == '/Проекты/archive', page.stats())
    search.fill('')
    quiet = {**LOADED, 'choose': 2}  # this picker afterwards: no read, the two choices above

    # 3. A second mounted picker with the same refs and keys: its IDs address only its own nodes.
    report.check('H-SECOND-MOUNT', p.evaluate(COPY, {}) is None and p.evaluate(
        "() => [...document.querySelectorAll('[data-ref=\"rows\"]')].map(n => n.id)") == ['picker-1-options', 'picker-2-options'],
        p.evaluate("() => [...document.querySelectorAll('[data-ref=\"rows\"]')].map(n => n.id)"))
    search.fill('Арх')
    p.keyboard.press('ArrowDown')
    p.locator('#copy [data-ref="filter"]').fill('док')
    p.locator('#copy [data-ref="filter"]').press('ArrowDown')
    # For each picker: its list and its active option are found by ID inside its own root.
    addressed = p.evaluate(OWN_NODES)
    report.check('H-IDS-OWN-NODES', addressed == [[True, True, True, 'archive'], [True, True, True, 'docs']] and
                 p.evaluate(SHOWN) == [[False, 'true'], [True, 'false'], [True, 'false']], [addressed, p.evaluate(SHOWN)])
    p.locator('#copy [data-ref="go"]').click()
    report.check('H-CONTAINERS-APART', page.visible() == ['archive'] and page.stats() == quiet, [page.visible(), page.stats()])
    p.evaluate("['copy', 'copy-result'].forEach(id => document.getElementById(id).remove())")
    search.fill('')

    # 4. A local filter over the three folders. It never starts a read.
    for text, expected in [('', ALL), ('Архив', ['archive']), ('архив', ['archive']), ('АРХИВ', ['archive']),
                           ('док', ['docs']), ('сНИм', ['photos']), ('  ', ALL), ('Арх', ['archive']), ('', ALL),
                           ('[a]', []), ('.*', []), ('"', []), ('×', []), ('Документы ', ['docs'])]:
        search.fill(text)
        report.check(f'F-FILTER[{text!r}]', page.visible() == expected, f'{text!r}: {page.visible()} != {expected}')
        report.check(f'F-NO-READ[{text!r}]', page.stats() == quiet, page.stats())
    report.check('F-NODES-KEPT', p.evaluate(CHILD_INDEXES) == [5, 6, 7] and p.evaluate(SHOWN) == [[True, 'false'], [False, 'false'], [True, 'false']],
                 [p.evaluate(CHILD_INDEXES), p.evaluate(SHOWN)])

    # 5. Combobox over the visible folders only.
    search.fill('и')
    report.check('K-TWO-OPTIONS', page.visible() == ['archive', 'photos'] and search.get_attribute('aria-activedescendant') == '',
                 [page.visible(), search.get_attribute('aria-activedescendant')])
    search.focus()
    base = p.locator('#mount [data-ref="rows"]').get_attribute('id').removesuffix('-options')
    for name, key, press in (('DOWN', 'archive', 'ArrowDown'), ('DOWN', 'photos', 'ArrowDown'), ('WRAP', 'archive', 'ArrowDown'),
                             ('UP', 'photos', 'ArrowUp'), ('HOME', 'archive', 'Home'), ('END', 'photos', 'End')):
        p.keyboard.press(press)
        report.check(f'K-{name}', search.get_attribute('aria-activedescendant') == f'{base}-{key}' and
                     p.evaluate(SHOWN) == [[False, str(key == 'archive').lower()], [True, 'false'], [False, str(key == 'photos').lower()]],
                     [search.get_attribute('aria-activedescendant'), p.evaluate(SHOWN)])
    report.check('K-FOCUS-STAYS', p.evaluate(ACTIVE, {'name': 'filter', 'index': 2}))
    chosen = page.stats()['choose']
    p.keyboard.down('Enter')
    p.keyboard.down('Enter')  # the automatic repeat of the same press
    p.keyboard.up('Enter')
    report.check('K-ENTER-ONCE', page.stats()['choose'] == chosen + 1 and path.input_value() == '/Проекты/photos', page.stats())
    p.keyboard.press('Enter')
    report.check('K-ENTER-AGAIN', page.stats()['choose'] == chosen + 2, page.stats())
    chosen = page.stats()['choose']
    search.fill('нет-такой')
    p.keyboard.press('Enter')
    search.fill('и')
    p.keyboard.press('Enter')
    report.check('K-FREE-TEXT', page.stats()['choose'] == chosen and path.input_value() == '/Проекты/photos', page.stats())
    p.keyboard.press('ArrowDown')
    chosen = page.stats()['choose']
    search.dispatch_event('compositionstart')
    p.keyboard.press('Enter')
    search.dispatch_event('keydown', {**KEYDOWN, 'isComposing': True})
    search.dispatch_event('keydown', {**KEYDOWN, 'keyCode': 229})
    report.check('K-IME', page.stats()['choose'] == chosen and p.evaluate(SHOWN)[0] == [False, 'true'], page.stats())
    search.dispatch_event('compositionend')
    p.keyboard.press('Enter')
    report.check('K-ENTER-AFTER-IME', page.stats()['choose'] == chosen + 1, page.stats())
    # An empty list: the arrows and Enter do nothing and select nothing, Escape still clears.
    search.fill('нет-такой')
    for press in ('ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'):
        p.keyboard.press(press)
    report.check('K-EMPTY-LIST', page.visible() == [] and search.get_attribute('aria-activedescendant') == '' and
                 page.stats()['choose'] == chosen + 1, [page.visible(), search.get_attribute('aria-activedescendant')])
    p.keyboard.press('Escape')
    escaped = [search.input_value(), page.visible(), search.get_attribute('aria-activedescendant'), p.evaluate(SHOWN)]
    report.check('K-ESCAPE', escaped == ['', ALL, '', [[False, 'false']] * 3], escaped)
    chosen = page.stats()['choose']
    page.folder('docs').click()  # on the caption of the folder
    report.check('K-CLICK-CHOOSES', page.stats()['choose'] == chosen + 1 and path.input_value() == '/Проекты/docs', page.stats())
    search.fill('док')
    report.check('K-CLICK-HIDDEN', page.folder('archive').is_hidden())
    search.focus()
    p.keyboard.press('Tab')
    report.check('K-TAB-LEAVES-SEARCH', p.evaluate(ACTIVE, {'name': 'go', 'index': 3}))
    search.fill('')

    # 6. One synthetic read per opening; WorkspaceRead decides on Start and again on Reply.
    report.check('R-NO-READS-YET', pending() == 0, reads())
    path.fill('/Проекты/A')
    path.press('Enter')
    report.check('R-ENTER-ONE-READ', reads() == ['/Проекты/A'], reads())
    report.check('R-START', page.stats()['actions'] == ['Fetch'], page.stats())
    path.dispatch_event('keydown', {**KEYDOWN, 'isComposing': True})
    path.dispatch_event('keydown', {**KEYDOWN, 'keyCode': 229})
    path.dispatch_event('compositionstart')
    path.press('Enter')
    path.dispatch_event('compositionend')
    path.dispatch_event('keydown', {**KEYDOWN, 'repeat': True})
    report.check('R-ENTER-IME-NO-READ', pending() == 1 and page.stats()['start'] == 1, page.stats())
    reply(0, text='<b>A & x</b>')  # the opening is still the current one
    report.check('R-SHOW-AS-TEXT', result.text_content() == '<b>A & x</b>' and result.locator('*').count() == 0 and
                 page.stats()['actions'][-1] == oracle(**REPLY), [result.text_content(), page.stats()])
    go.click()
    report.check('R-OPEN-ONE-READ', reads() == ['/Проекты/A', '/Проекты/A'], reads())
    reply(1, text='<b>A & x</b>')
    report.check('R-SAME-PATH-AGAIN', result.text_content() == '<b>A & x</b>' and page.stats()['actions'][-1] == 'Show', page.stats())
    # Every other outcome of a reply: one opening and one answer each.
    for outcome, version, shown in (('Empty', 'Same', ''), ('Truncated', 'Same', '<u>x</u>'),
                                    ('Error', 'Same', ''), ('Invalid', 'Same', ''), ('Complete', 'Changed', ''),
                                    ('Missing', 'Same', '')):
        go.click()
        reply(pending() - 1, outcome=outcome, version=version, text='<u>x</u>')
        report.check(f'R-REPLY-{outcome}-{version}', page.stats()['actions'][-2:] == ['Fetch', oracle(
            **{**REPLY, 'outcome': outcome, 'version': version})] and result.text_content() == shown and result.locator('*').count() == 0,
            [page.stats()['actions'][-2:], result.text_content()])
    # A, B, A opened in turn: only the last opening is current.
    for target in 'ABA':
        path.fill('/Проекты/' + target)
        path.press('Enter')
    first = pending() - 3
    report.check('R-THREE-READS', reads()[-3:] == ['/Проекты/A', '/Проекты/B', '/Проекты/A'], reads())
    reply(first + 2, text='A third')
    report.check('R-LATEST-SHOWS', result.text_content() == 'A third' and page.stats()['actions'][-1] == 'Show', result.text_content())
    for index in (first + 1, first):
        reply(index, text='stale')
        report.check(f'R-LATE-{index - first}-DROPPED', result.text_content() == 'A third' and page.stats()['actions'][-1] == 'Drop',
                     [result.text_content(), page.stats()['actions'][-1]])
    # Rights belong to the fixture and are read again when a reply arrives or an opening starts.
    path.fill('/Проекты/C')
    path.press('Enter')
    reply(pending() - 1, text='C shown')
    report.check('R-SHOWN-BEFORE-REVOKE', result.text_content() == 'C shown', result.text_content())
    rights('Denied')
    path.fill('/Проекты/D')
    path.press('Enter')
    count = pending()
    report.check('R-REVOKED-START', count == first + 4 and page.stats()['actions'][-1] == oracle(**{**REPLY, 'stage': 'Start', 'access': 'Denied', 'outcome': 'Missing'})
                 and result.text_content() == '', [count, page.stats()['actions'][-1]])
    rights('Allowed')
    path.fill('/Проекты/D')
    path.press('Enter')
    count = pending()
    rights('Denied')
    reply(count - 1, text='D')
    report.check('R-REVOKED-REPLY', page.stats()['actions'][-1] == oracle(**{**REPLY, 'access': 'Denied'}) and result.text_content() == '',
                 result.text_content())
    rights('Allowed')
    path.fill('/Проекты/F')
    path.press('Enter')
    count = pending()
    rights('Unknown')  # the right is not known when the answer arrives
    reply(count - 1, text='F')
    report.check('R-UNKNOWN-REPLY', page.stats()['actions'][-1] == 'Block' and result.text_content() == '', result.text_content())
    rights('Unknown')
    path.fill('/Проекты/G')
    path.press('Enter')
    count = pending()
    rights('Allowed')
    report.check('R-UNKNOWN-START', page.stats()['actions'][-1] == 'Block' and count == first + 6, page.stats()['actions'][-1])
    path.fill('/Проекты/H')
    path.press('Enter')
    p.evaluate("window.lab.reads.at(-1).reject(new Error('revoked'))")
    report.check('R-REJECTED-HIDES', page.stats()['actions'][-1] == 'Failure' and result.text_content() == '', result.text_content())
    stats = page.stats()
    # Two starts were refused without a read; every read was answered and decided once.
    report.check('R-COUNTS', stats['reads'] == stats['start'] - 2 == stats['reply'] and pending() == stats['reads'] == first + 7, stats)

    # 7. Destroyed bindings do nothing; a new bind works again.
    search.fill('и')
    p.keyboard.press('ArrowDown')
    before = {k: v for k, v in page.stats().items() if k != 'actions'}
    p.evaluate('window.picker.destroy()')
    path.press('Enter')
    go.click()
    page.folder('archive').click()
    search.focus()
    p.keyboard.press('Enter')
    p.keyboard.press('ArrowDown')
    search.evaluate("n => { n.value = 'док'; n.dispatchEvent(new Event('input', {bubbles: true})) }")
    report.check('D-SILENT', {k: v for k, v in page.stats().items() if k != 'actions'} == before and
                 page.visible() == ['archive', 'photos'] and p.evaluate(SHOWN)[0] == [False, 'true'],
                 [page.stats(), page.visible()])
    p.evaluate('window.picker.rebind()')
    own_refs(page, report)
    report.check('D-REBOUND', page.stats()['attach'] == 2 and page.visible() == ['archive', 'photos'], page.stats())
    path.press('Enter')
    report.check('D-READS-AGAIN', pending() == before['reads'] + 1 == page.stats()['reads'] and reads()[-1] == '/Проекты/H', reads())
    chosen = page.stats()['choose']
    page.folder('archive').click()
    report.check('D-CHOOSES-AGAIN', page.stats()['choose'] == chosen + 1, page.stats())
    # A reply to a destroyed instance or to a removed DOM is Closed: it changes nothing.
    reply(pending() - 1, text='last')
    path.fill('/Проекты/X')
    path.press('Enter')
    old = pending() - 1
    shown = result.text_content()
    p.evaluate('window.picker.destroy(); window.picker.destroy()')
    count = page.stats()['attach']
    reply(old, text='X after destroy')
    report.check('D-CLOSED-BY-DESTROY', result.text_content() == shown and page.stats()['actions'][-1] == oracle(
        **{**REPLY, 'address': 'Closed'}) and page.stats()['attach'] == count, [result.text_content(), page.stats()])
    p.evaluate('window.picker.rebind()')
    path.fill('/Проекты/X')
    path.press('Enter')
    old = pending() - 1
    # The same component and key, other DOM: the old instance is released by the next bind.
    p.evaluate('''() => { const picker = document.getElementById('mount').firstElementChild
      picker.replaceWith(picker.cloneNode(true)) }''')
    p.evaluate('window.picker.rebind()')
    report.check('D-OTHER-DOM', page.stats()['attach'] == count + 2 and
                 p.evaluate('window.__ssr.nodes.every(n => !n.isConnected)') and path.evaluate('n => n.isConnected') and
                 p.evaluate(REF_INDEXES) == {'path': -1, 'filter': -1, 'go': -1, 'rows': -1}, p.evaluate(REF_INDEXES))
    path.fill('/Проекты/Y')
    path.press('Enter')
    reply(pending() - 1, text='Y shown')
    reply(old, text='X to a removed DOM')
    report.check('D-CLOSED-BY-REMOVAL', result.text_content() == 'Y shown' and page.stats()['actions'][-2:] == ['Show', 'Drop'],
                 [result.text_content(), page.stats()['actions'][-2:]])
    report.check('R-COUNTS-AT-END', page.stats()['reply'] == page.stats()['reads'] == pending(), page.stats())
    page.close()
    report.passed.append(f'EXERCISE-{width}')


def control(report, name, expected, run):
    """A deliberate defect must fail its own check. Another check, a boot failure or no failure is an error."""
    try:
        run()
    except AssertionError as error:
        message = str(error)
        report.check(f'C-{name}', message.startswith(expected + ':'), f'expected {expected}, got: {message}')
        return message
    raise AssertionError(f'C-{name}: the defective copy passed every check')


def controls(browser, server, report):
    """Each negative probe runs on a copy of the fragment or of the tree."""
    tree = json.loads(TREE.read_text(encoding='utf-8'))
    # 1. A clone of the path field in the same container. A repeated bind must refuse the duplicate
    #    ref name exactly, before the instance, its refs or its listeners change in any way.
    page = Page(browser, server, WIDTHS[0])
    page.open(report)
    copy = page.page.locator('#copy [data-ref="go"]')
    own = page.page.locator('#mount [data-ref="go"]')
    copy_reads = lambda: page.page.evaluate('window.__copyPicker.stats().reads')
    own_reads = lambda: page.page.evaluate('window.picker.stats().reads')
    report.check('C-CLONE-COPY', page.page.evaluate(COPY, {}) is None)
    copy.click()
    report.check('C-CLONE-BEFORE', copy_reads() == 1, copy_reads())
    report.check('C-CLONE-APPLIED', page.page.evaluate(CLONE_FIELD) == 2 and copy_reads() == 1, 'the clone was not inserted')
    refusal = []
    def rebind():
        refusal.append(page.page.evaluate(CLONE_REBIND))
        report.check('C-CLONE-REBIND', refusal[0] is None, refusal[0])
    control(report, 'CLONE-FIELD', 'C-CLONE-REBIND', rebind)
    report.check('C-CLONE-EXACT', refusal[0] == 'TypeError: bind: duplicate data-ref "path"', refusal[0])
    # The instance is the same and still works on its original refs; a delegated button sends nothing.
    page.page.evaluate("""() => { const filter = document.querySelector('#copy [data-ref="filter"]')
      filter.value = 'док'; filter.dispatchEvent(new Event('input', {bubbles: true})) }""")
    kept = page.page.evaluate("""() => [...document.querySelectorAll('#copy [data-ref="rows"] > button')].map(n => n.hidden)""")
    report.check('C-CLONE-INSTANCE-KEPT', page.page.evaluate('window.__copyPicker.stats().attach') == 1 and kept == [True, False, True],
                 [page.page.evaluate('window.__copyPicker.stats()'), kept])
    copy.click()
    report.check('C-CLONE-NO-SEND', copy_reads() == 1, copy_reads())
    own.click()
    report.check('C-CLONE-OTHER-WORKS', own_reads() == 1, own_reads())
    # The duplicate removed: the next bind is valid again and one press is one read.
    page.page.evaluate("""() => document.querySelector('#copy [data-ref="rows"] [data-ref="path"]').remove()""")
    report.check('C-CLONE-REMOVED', page.page.evaluate(CLONE_REBIND) is None and page.page.evaluate(
        'window.__copyPicker.rebind().nodes.path === window.__copyNodes.path'))
    copy.click()
    report.check('C-CLONE-ONE-AFTER', copy_reads() == 2, copy_reads())
    own.click()
    report.check('C-CLONE-OTHER-STILL', own_reads() == 2, own_reads())
    page.close()
    # 2. The handler subscribed twice on a copy. bind keeps one subscription per function, so a
    #    repeated function is harmless and only a second closure doubles the reads.
    page = Page(browser, server, WIDTHS[0])
    page.open(report)
    report.check('C-SAME-HANDLER-COPY', page.page.evaluate(COPY, {'fixture': {'sameOpen': True}}) is None)
    page.page.locator('#copy [data-ref="go"]').click()
    report.check('C-SAME-HANDLER-ONCE', page.page.evaluate('window.__copyPicker.stats().reads') == 1, 'a function subscribed twice ran twice')
    page.close()
    page = Page(browser, server, WIDTHS[0])
    page.open(report)
    report.check('C-DOUBLE-COPY', page.page.evaluate(COPY, {'fixture': {'doubleOpen': True}}) is None)
    reads = lambda: page.page.evaluate('window.__copyPicker.stats().reads')
    control(report, 'DOUBLE-HANDLER', 'A-ONE-READ', lambda: (
        page.page.locator('#copy [data-ref="go"]').click(),
        report.check('A-ONE-READ', reads() == 1, f'{reads()} reads for one press')))
    report.check('C-DOUBLE-IS-TWO', reads() == 2, reads())
    page.close()
    # 3. A foreign variant or revision in the tree: it loads and decides, and only the contract
    #    refuses it. The contract compares named sets: the order of the fields is not part of it.
    where = {'EXTRA-CASE': ('$.types.variants[5].cases', 'missing requirement for "Reveal"', 'ReadAction'),
             'REVISION': ('$.revision', 'value does not match the loaded machine', None)}
    def change(tree, name):
        if name == 'EXTRA-CASE':
            tree['types']['variants'][-1]['cases'].append({'name': 'Reveal'})
        else:
            tree['revision'] = 2
    versions = set()
    for name in where:
        copy = json.loads(json.dumps(tree))
        change(copy, name)
        page = Page(browser, server, WIDTHS[0])
        page.open(report)
        report.check(f'C-{name}-DECIDES', page.page.evaluate(FOREIGN, copy) == 'Fetch', 'the foreign tree does not load')
        refused = page.page.evaluate(COPY, {'tree': copy})
        control(report, name, 'C-TREE-ATTACHED', lambda: report.check('C-TREE-ATTACHED', refused is None, refused))
        path, reason, scope = where[name]
        version = alula_of(refused, path, reason, scope)
        report.check(f'C-{name}-BY-CONTRACT', version is not None and page.page.evaluate('window.__copyPicker === undefined'),
                     f'{refused!r} is not the complete refusal of ea03be09 or fb5afee')
        versions.add(version)
        page.close()
    # A message that both versions emit names both; the rest must agree on one version.
    report.check('C-ONE-ALULA', len(versions - {'ea03be09|fb5afee'}) <= 1, versions)
    report.alula = versions
    # The comparator takes the whole message only: another scope name, a tail, another reason,
    # another path or another class never pass.
    path, reason, scope = where['EXTRA-CASE']
    head = 'TypeError: Alula contract at ' + path + ': ' + reason
    BOTH = 'ea03be09|fb5afee'
    scoped, tail = head + f' [scope "{scope}"]', f' [scope "{scope}"]'
    # ident, message, what the comparator returns for a scoped and for an unscoped requirement
    for ident, text, with_scope, without_scope in (
            ('OLD', head, 'ea03be09', BOTH), ('NEW', scoped, 'fb5afee', None),
            ('FOREIGN-SCOPE', head + ' [scope "Outcome"]', None, None), ('EMPTY-SCOPE', head + ' [scope ""]', None, None),
            ('EXTRA-TAIL', scoped + ' tail', None, None), ('TAIL-ONLY', head + tail + ' ', None, None),
            ('TAIL-REVISION', head.replace('missing requirement for "Reveal"', 'value does not match the loaded machine') + tail, None, None),
            ('FOREIGN-REASON', head.replace('missing requirement', 'value does not match') + tail, None, None),
            ('OTHER-PATH', head.replace('variants[5]', 'variants[4]') + tail, None, None),
            ('OTHER-CLASS', 'Error' + head[8:] + tail, None, None), ('PART', head + ' [scope "ReadAction"', None, None),
            ('PREFIX', 'x' + head, None, None), ('SUFFIX', head + ' ', None, None)):
        report.check(f'C-MESSAGE-{ident}', alula_of(text, path, reason, scope) == with_scope and
                     alula_of(text, path, reason, None) == without_scope, text)
    reordered = json.loads(json.dumps(tree))
    reordered['input']['fields'].reverse()
    page = Page(browser, server, WIDTHS[0])
    page.open(report)
    refused = page.page.evaluate(COPY, {'tree': reordered})
    report.check('C-REORDERED-FIELDS-ACCEPTED', refused is None and page.page.evaluate(
        'window.__copyPicker.stats().attach') == 1, refused)
    page.close()
    # 4. A wrong fragment on the way to the browser.
    def wrong_fragment():
        page = Page(browser, server, WIDTHS[0], javascript=False)
        page.mutation = ('type="search"', 'type="text"')
        page.page.goto(server.url)
        report.check('S-SHAPE', page.page.evaluate(SHAPE_JS) == SHAPE, 'the served markup differs')
        page.close()
    control(report, 'FRAGMENT', 'S-SHAPE', wrong_fragment)
    # 5. A foreign tree served as the tree of the page: no consumer starts.
    def wrong_tree():
        page = Page(browser, server, WIDTHS[0])
        page.mutation = ('{"name":"Fetch"}', '{"name":"Pull"}')
        page.open(report)
    control(report, 'SERVED-TREE', 'BOOT', wrong_tree)
    # 6. A request outside loopback: stopped by the guard before the network.
    def outside():
        page = Page(browser, server, WIDTHS[0])
        page.open(report)
        report.check('C-OUTSIDE-ATTEMPTED', page.page.evaluate("""async () => {
          try { await fetch('https://example.invalid/field-consumer') } catch { return true } return false }"""))
        outside.evidence = (page.failed, page.blocked)
        report.check('A-NOTHING-BLOCKED', not page.blocked, page.blocked)
    control(report, 'OUTSIDE-HTTP', 'A-NOTHING-BLOCKED', outside)
    failed, blocked = outside.evidence
    report.check('C-OUTSIDE-BEFORE-NETWORK', blocked == ['https://example.invalid/field-consumer'] and
                 [(url, (failure or '').split(' ')[0]) for url, failure in failed] == [('https://example.invalid/field-consumer', 'net::ERR_FAILED')],
                 [failed, blocked])


def run(args):
    report = Report()
    install, fragment = Path(args.client).resolve(), Path(args.fragment).resolve()
    node = shutil.which('node')
    report.check('I-NODE', node is not None, 'Node.js 24 is required')
    major = subprocess.run([node, '-p', 'process.versions.node.split(".")[0]'], capture_output=True, text=True,
                           timeout=STOP).stdout.strip()
    report.check('I-NODE-24', major == '24', f'Node.js 24 is required, found {major}')
    for name in PACKAGES:
        folder = install/'node_modules'/name
        report.check(f'I-{name.upper()}', (folder/'package.json').is_file() and folder.resolve().parent == (install/'node_modules').resolve(),
                     f'{folder} is not an installed package')
    report.check('I-FRAGMENT', fragment.is_file() and fragment.read_text(encoding='utf-8').strip() == FRAGMENT,
                 f'{fragment} is not examples/field/fragment.html')
    report.check('I-TREE', TREE.is_file() and json.loads(TREE.read_text(encoding='utf-8'))['machine'] == 'WorkspaceRead', str(TREE))
    probe = subprocess.run([node, '--permission', f'--allow-fs-read={install}', '--input-type=module', '--eval',
                            f'import {{readFileSync}} from "node:fs"; readFileSync({json.dumps(str(ROOT/'README.md'))})'],
                           capture_output=True, text=True, timeout=STOP)
    report.check('I-SANDBOX', probe.returncode != 0 and 'ERR_ACCESS_DENIED' in probe.stderr, probe.stderr[-300:])
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        version = browser.version
        try:
            server = Server(report, node, install, fragment, TREE)
            report.check('I-INSTALL', Path(server.install_path) == install, server.install_path)
            report.check('I-RESOLVED', all(any(path.startswith(f'/vendor/{name}/') for path in server.allowed) for name in PACKAGES)
                         and {'/vendor/alula/src/contract.mjs', '/vendor/nova-ui-client/combobox.js',
                              '/vendor/nova-ui-client/browser.js', '/vendor/nova-ui-client/field.js', '/host.mjs'} <= server.allowed, sorted(server.allowed))
            for width in WIDTHS:
                static(browser, server, report, width)
            for width in WIDTHS:
                exercise(browser, server, report, width)
            controls(browser, server, report)
            # The server itself answers nothing outside its announced set.
            try:
                urllib.request.urlopen(server.url + '/unlisted.js', timeout=5)
            except urllib.error.HTTPError as error:
                status = error.code
            else:
                status = 200
            report.check('A-SERVER-CLOSED', status == 404, status)
        finally:  # a failed check leaves neither the browser nor the server behind
            browser.close()
            err = server.stop() if 'server' in locals() else ''
    report.check('I-SERVER-QUIET', not err, err[-600:])
    served = set(server.requests)
    report.check('A-CLOSED-SET', served >= server.allowed and served - server.allowed <= {'/favicon.ico', '/unlisted.js'},
                 sorted((server.allowed - served) | (served - server.allowed - {'/favicon.ico', '/unlisted.js'})))
    print(f'OK field consumer: {len(report.passed)} checks passed, Chromium {version}, Node {major}')
    print(f'  served from the install: {len(server.allowed)} files; requests outside the set: none')
    print(f'  Alula.js refusal text: {sorted(report.alula)}')
    for group in ('I', 'S', 'H', 'K', 'F', 'R', 'A', 'D', 'C', 'EXERCISE'):
        names = sorted({name.split('[')[0] for name in report.passed if name.split('-')[0] == group})
        print(f'  {group:<8} {len(names):>2}  ' + ', '.join(names))
    return 0


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Acceptance of the FolderPicker consumer in real Chromium')
    parser.add_argument('--client', required=True, help='directory holding node_modules/nova-ui-client and node_modules/alula')
    parser.add_argument('--fragment', required=True, help='examples/field/fragment.html')
    try:
        code = run(parser.parse_args())
    except AssertionError as failure:
        print(f'FAIL {failure}', file=sys.stderr)
        code = 1
    sys.exit(code)
