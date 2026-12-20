"""Browser acceptance of an independent consumer: Nova SSR fragment + nova-ui-client + alula.

Every install gets its own server, confined by the Node permission model to that install, the
inputs and the harness copy. Each install is exercised in a fresh browser; three negative
controls must fail by assertion, not by an import error. The composer page of every install is
checked by composer_check.py: typed before attach, composition, attachments, Alula attempts.
"""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import tarfile
import urllib.parse

from playwright.sync_api import sync_playwright

from types import SimpleNamespace

import composer_check

ROWS = ['local', 'build-1', 'edge']
# Key, refs name/status/details and the toggle label of every SSR row before any script runs.
SSR_TEXTS = [
    ['local', 'Локальный демон', 'В сети', 'ID local', 'Подробнее'],
    ['build-1', 'Сборка', 'Не в сети', 'ID build-1', 'Подробнее'],
    ['edge', 'edge', 'Проверка', 'ID edge', 'Подробнее'],
]
VENDORS = ('/vendor/alula/', '/vendor/nova-ui-client/')
OWN = ('/', '/favicon.ico', '/app/app.mjs', '/vendor/nova-ui-client/message-blocks.css')

# Runs before the page scripts: at "interactive" deferred modules have not executed yet.
SNAPSHOT = """(() => {
  window.__ssr = {consumer: 'not reached', nodes: [], texts: [], expanded: [], hidden: []}
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return
    const s = window.__ssr
    s.consumer = typeof window.__consumer
    for (const n of document.querySelectorAll('[data-nova=Daemon]')) {
      const ref = name => n.querySelector(`[data-ref=${name}]`).textContent
      s.nodes.push(n)
      s.texts.push([n.dataset.key, ref('name'), ref('status'), ref('details'), ref('toggle')])
      s.expanded.push(n.querySelector('[data-ref=toggle]').getAttribute('aria-expanded'))
      s.hidden.push(n.querySelector('[data-ref=details]').hidden)
    }
  })
})()"""
TEXTS_NOW = """[...document.querySelectorAll('[data-nova=Daemon]')].map(n => {
  const ref = name => n.querySelector(`[data-ref=${name}]`).textContent
  return [n.dataset.key, ref('name'), ref('status'), ref('details'), ref('toggle')]
})"""
COUNT_TRANSITIONS = """button => {
  window.__transitions = 0
  new MutationObserver(entries => { window.__transitions += entries.length })
    .observe(button, {attributes: true, attributeFilter: ['aria-expanded']})
}"""
CSS_PROBE = """() => {
  const link = [...document.styleSheets].some(sheet => sheet.href?.endsWith('/vendor/nova-ui-client/message-blocks.css'))
  const node = document.createElement('div')
  node.className = 'nova-message-block'
  const button = document.createElement('button')
  const content = document.createElement('div')
  content.hidden = true
  node.append(button, content)
  document.body.append(node)
  const cursor = getComputedStyle(button).cursor
  const display = getComputedStyle(content).display
  node.remove()
  return {link, cursor, display}
}"""


def check(ident, condition, detail=''):
    if not condition:
        raise AssertionError(f'{ident}: {detail}')


class App:
    """One page of the consumer with collected requests and errors."""

    def __init__(self, browser, url):
        self.url = url
        self.requests, self.errors, self.console = [], [], []
        self.page = browser.new_page(viewport={'width': 375, 'height': 650})
        self.page.on('request', lambda request: self.requests.append(request.url))
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.on('console', lambda message: self.console.append(message.text) if message.type == 'error' else None)
        self.page.on('response', lambda response: self.console.append(f'HTTP {response.status} {response.url}') if response.status >= 400 else None)
        self.page.add_init_script(SNAPSHOT)

    def stats(self):
        return self.page.evaluate('window.__consumer.stats')

    def open(self):
        self.page.goto(self.url)
        try:
            self.page.wait_for_function('typeof window.__consumer === "object"', timeout=10000)
        except Exception:
            raise AssertionError(f'A-BOOT: the consumer did not start: {self.errors} {self.console}') from None

    @staticmethod
    def toggle(page, key):
        return page.locator(f'[data-key="{key}"] [data-ref="toggle"]')

    def expanded(self, key):
        return self.toggle(self.page, key).get_attribute('aria-expanded')


def table(app, key):
    """The accepted Disclosure table through one pointer click and one key press at a time."""
    page = app.page
    toggle = app.toggle(page, key)
    row = page.locator(f'[data-key="{key}"]')
    toggle.evaluate(COUNT_TRANSITIONS)
    done = app.stats()['decides']
    changes = 0

    def one(ident, expected):
        nonlocal done, changes
        changes += 1
        check(ident + '/changes', page.evaluate('window.__transitions') == changes, 'expected exactly one aria-expanded change')
        check(ident, app.stats()['decides'] == done + 1, f"{app.stats()['decides'] - done} decide calls, expected 1")
        done += 1
        check(f'{ident}/state', app.expanded(key) == expected, f"aria-expanded {app.expanded(key)}, expected {expected}")
        check(f'{ident}/details', row.locator('[data-ref="details"]').is_visible() == (expected == 'true'), 'details visibility')
        check(f'{ident}/label', toggle.text_content() == ('Свернуть' if expected == 'true' else 'Подробнее'), toggle.text_content())

    # Closed + Toggle -> Show
    toggle.click()
    one('A-SHOW', 'true')
    check('A-ONE-CLICK', page.evaluate('window.__transitions') == 1, f"{page.evaluate('window.__transitions')} aria-expanded changes")
    # Open + Toggle -> Hide
    toggle.click()
    one('A-HIDE', 'false')
    # Closed + Collapse -> Keep: one call, nothing changes
    toggle.focus()
    toggle.press('Escape')
    check('A-KEEP-CALL', app.stats()['decides'] == done + 1, f"{app.stats()['decides'] - done} decide calls, expected 1")
    done += 1
    check('A-KEEP-UNCHANGED', page.evaluate('window.__transitions') == changes, 'Keep changed aria-expanded')
    check('A-KEEP', app.expanded(key) == 'false' and toggle.text_content() == 'Подробнее', f"aria-expanded {app.expanded(key)}")
    # Keyboard: Enter, Space and Escape are one call each
    toggle.press('Enter')
    one('A-ENTER', 'true')
    toggle.press('Space')
    one('A-SPACE', 'false')
    toggle.press('Enter')
    one('A-ENTER-OPEN', 'true')
    toggle.press('Escape')
    one('A-ESCAPE', 'false')


def exercise(app):
    page = app.page
    ssr = page.evaluate('({consumer: window.__ssr.consumer, texts: window.__ssr.texts, expanded: window.__ssr.expanded, hidden: window.__ssr.hidden})')
    check('S-PRE-JS', ssr['consumer'] == 'undefined', f"window.__consumer was {ssr['consumer']} before scripts")
    check('S-SSR-TEXTS', ssr['texts'] == SSR_TEXTS, ssr['texts'])
    check('S-SSR-STATE', ssr['expanded'] == [None] * 3 and ssr['hidden'] == [False] * 3, f"{ssr['expanded']} {ssr['hidden']}")
    check('H-NODES', page.evaluate("""window.__ssr.nodes.length === 3 &&
      [...document.querySelector('#daemons').children].every((n, i) => n === window.__ssr.nodes[i] && n.isConnected)"""),
          'SSR nodes were replaced')
    check('H-TEXTS', page.evaluate(TEXTS_NOW) == SSR_TEXTS, page.evaluate(TEXTS_NOW))
    for key in ROWS:
        row = page.locator(f'[data-key="{key}"]')
        check('H-INIT', app.expanded(key) == 'false' and row.locator('[data-ref="details"]').is_hidden() and
              app.toggle(page, key).get_attribute('aria-controls') == row.locator('[data-ref="details"]').get_attribute('id'), key)
    check('A-LOAD-ONCE', app.stats() == {'loads': 1, 'decides': 0}, app.stats())
    css = page.evaluate(CSS_PROBE)
    check('A-CSS', css == {'link': True, 'cursor': 'pointer', 'display': 'none'}, css)

    for key in ROWS:
        table(app, key)
        check('A-ISOLATION', [app.expanded(other) for other in ROWS if other != key] == ['false', 'false'], key)

    # Library guarantee: bind keeps an instance per element, name and key, so a second attach on the
    # same root does not add handlers.
    local = app.toggle(page, 'local')
    page.evaluate('window.__consumer.attach()')
    check('H-DOUBLE-ATTACH', page.evaluate("""[...document.querySelector('#daemons').children].every((n, i) => n === window.__ssr.nodes[i])"""), 'nodes replaced')
    done = app.stats()['decides']
    local.click()
    check('A-DOUBLE-ATTACH', app.stats()['decides'] == done + 1 and app.expanded('local') == 'true', f"{app.stats()['decides'] - done} decide calls")
    local.click()
    check('A-DOUBLE-ATTACH-HIDE', app.stats()['decides'] == done + 2 and app.expanded('local') == 'false', 'second click')
    # Host guarantee: detach releases every handler of every list; the page keeps the markup.
    local.press('Enter')
    check('A-BEFORE-DETACH', app.expanded('local') == 'true', 'open before detach')
    page.evaluate('window.__consumer.detach()')
    done = app.stats()['decides']
    local.click()
    check('A-DETACH-CLICK', app.stats()['decides'] == done and app.expanded('local') == 'true', 'click after detach was handled')
    local.press('Escape')
    check('A-DETACH-KEY', app.stats()['decides'] == done and app.expanded('local') == 'true', 'Escape after detach was handled')
    # Detach keeps the markup as it was, including the open label of the last row.
    kept = [list(texts) for texts in SSR_TEXTS]
    kept[0][-1] = 'Свернуть'
    check('H-DETACH-MARKUP', page.evaluate(TEXTS_NOW) == kept, page.evaluate(TEXTS_NOW))
    page.evaluate('window.__consumer.attach()')
    check('H-REATTACH', app.expanded('local') == 'false' and page.evaluate(TEXTS_NOW) == SSR_TEXTS, 'fresh attach')
    local.click()
    check('A-REATTACH', app.stats()['decides'] == done + 1 and app.expanded('local') == 'true', 'click after reattach')
    local.click()

    paths = [urllib.parse.urlsplit(url).path for url in app.requests]
    check('A-SAME-ORIGIN', all(url.startswith(app.url) for url in app.requests), [url for url in app.requests if not url.startswith(app.url)])
    check('A-ALLOWED-PATHS', all(path in OWN or path.startswith(VENDORS) for path in paths), sorted(set(paths)))
    check('A-EACH-ONCE', len(set(paths)) == len(paths), 'a resource was requested twice')
    for vendor in VENDORS:
        check('A-INSTALLED-IMPORT', any(path.startswith(vendor) and path.endswith(('.js', '.mjs')) for path in paths), paths)
    check('A-CSS-REQUESTED', '/vendor/nova-ui-client/message-blocks.css' in paths, paths)
    check('A-NO-JS-ERRORS', not app.errors and not app.console, {'pageerror': app.errors, 'console': app.console})


def static(browser, url):
    """First frame without JavaScript: the list is readable as served."""
    page = browser.new_page(java_script_enabled=False, viewport={'width': 375, 'height': 650})
    page.goto(url)
    check('S-NO-JS-ROWS', page.locator('[data-nova="Daemon"]').count() == 3, page.locator('[data-nova="Daemon"]').count())
    for key, *texts in SSR_TEXTS:
        row = page.locator(f'[data-key="{key}"]')
        actual = [row.locator(f'[data-ref="{ref}"]').inner_text() for ref in ('name', 'status', 'details')] + [row.locator('[data-ref="toggle"]').inner_text()]
        check('S-NO-JS-TEXTS', actual == texts, f'{key}: {actual}')
        check('S-NO-JS-VISIBLE', row.locator('[data-ref="details"]').is_visible() and row.locator('[data-ref="toggle"]').is_enabled(), key)
    page.close()


CONTROLS = [
    # name, URL glob, replacement in the served text, check that must fail
    ('double-handler', '**/app/app.mjs',
     "subscribe('toggle', () => apply('Toggle'))",
     "subscribe('toggle', () => apply('Toggle')); subscribe('toggle', () => apply('Toggle'))",
     'A-SHOW'),
    ('double-load', '**/app/app.mjs', 'const decide = loadPolicy()', 'const decide = loadPolicy()\nloadPolicy()', 'A-LOAD-ONCE'),
    ('wrong-policy', re.compile(r'^http://127\.0\.0\.1:\d+/$'), '"type":"Action","name":"Show"', '"type":"Action","name":"Hide"', 'A-SHOW'),
]


def control(browser, url, name, glob, anchor, replacement, expected):
    """The served code is mutated on the way to the browser; the app itself stays unchanged."""
    app = App(browser, url)
    applied = []

    def mutate(route):
        response = route.fetch()
        body = response.text()
        if anchor in body:
            applied.append(True)
            route.fulfill(response=response, body=body.replace(anchor, replacement))
        else:
            route.fulfill(response=response)

    app.page.route(glob, mutate)
    app.open()
    try:
        exercise(app)
    except AssertionError as error:
        check(f'C-{name}', str(error).startswith(expected) and applied == [True] and app.page.evaluate('typeof window.__consumer') == 'object',
              f'expected {expected} by assertion, got: {error}')
    else:
        raise AssertionError(f'C-{name}: the mutated app passed every check')
    finally:
        app.page.close()


def install_digests(tarballs, node_checks):
    """Both installs are byte-identical to each other and to the packed tarballs."""
    from_tarball = {}
    for path in sorted(Path(tarballs).glob('*.tgz')):
        with tarfile.open(path) as archive:
            name = json.load(archive.extractfile('package/package.json'))['name']
            lines = []
            for member in archive.getmembers():
                if member.isfile():
                    rel = member.name.removeprefix('package/')
                    lines.append(f'node_modules/{name}/{rel}\0{hashlib.sha256(archive.extractfile(member).read()).hexdigest()}')
            from_tarball[name] = hashlib.sha256('\n'.join(sorted(lines)).encode()).hexdigest()
    for label, path in node_checks.items():
        result = json.loads(Path(path).read_text(encoding='utf-8'))
        check(f'I-{label}-FROM-TARBALL', result['digest'] == from_tarball, f"{result['digest']} != {from_tarball}")
    check('I-PACKAGES', set(from_tarball) == {'alula', 'nova-ui-client'}, 'unexpected package set')


def run(args):
    harness, inputs = Path(os.path.realpath(args.harness)), Path(os.path.realpath(args.inputs))
    node_checks = dict(value.split("=", 1) for value in args.node_check)
    installs = dict(value.split("=", 1) for value in args.install)
    check('I-PAIRS', set(installs) == set(node_checks) == {'a', 'b'}, 'expected two matching installs and checks')
    check('I-PATHS', len({Path(path).resolve() for path in installs.values()}) == 2, 'install paths must differ')
    for label, path in node_checks.items():
        actual = json.loads(Path(path).read_text(encoding='utf-8'))['install']
        check('I-ROOT', Path(actual).resolve() == Path(installs[label]).resolve(), 'wrong report for ' + label)
    report_dir = Path(args.report)
    report_dir.mkdir(parents=True, exist_ok=True)
    install_digests(args.tarballs, node_checks)
    with sync_playwright() as pw:
        for label, install in installs.items():
            install = os.path.realpath(install)
            allowed = []
            for directory in (install, inputs, harness):
                allowed += ['--allow-fs-read', str(directory)]
            probe = subprocess.run([args.node, '--permission', *allowed, '--input-type=module', '--eval',
                                    f"import {{readFileSync}} from 'node:fs'; import {{readdirSync}} from 'node:fs'; readdirSync({json.dumps(str(Path(args.tarballs)))})"],
                                   capture_output=True, text=True)
            check('A-SANDBOX', probe.returncode != 0 and 'ERR_ACCESS_DENIED' in probe.stderr, 'the server sandbox does not block foreign reads')
            server = subprocess.Popen([args.node, '--permission', *allowed, str(harness / 'server.mjs'), install, str(inputs), str(harness)],
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            try:
                first = server.stdout.readline()
                check('A-SERVER', bool(first) and json.loads(first).get('url', '').startswith('http://127.0.0.1:'), server.stderr.read() if not first else '')
                url = json.loads(first)['url']
                browser = pw.chromium.launch()
                static(browser, url)
                app = App(browser, url)
                app.open()
                exercise(app)
                app.page.screenshot(path=str(report_dir / f'{label}.png'), full_page=True)
                composer_check.run(SimpleNamespace(App=App, check=check, VENDORS=VENDORS), browser, url, install, inputs, report_dir,
                                  label, args.composer_controls)
                for spec in CONTROLS:
                    control(browser, url, *spec)
                browser.close()
                served = sorted({urllib.parse.urlsplit(url_).path for url_ in app.requests})
            finally:
                server.terminate()
                server.wait(timeout=10)
            print(f'[{label}] OK: SSR without JS, hydration, Disclosure table, one call per action, double attach, detach, {len(CONTROLS)} controls')
            print(f'[{label}] served: {served}')
    print(f'REPORT {report_dir}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install', action='append', required=True, help='NAME=DIRECTORY of a clean install')
    parser.add_argument('--node-check', action='append', required=True, help='NAME=FILE with the node-check output')
    parser.add_argument('--inputs', required=True)
    parser.add_argument('--harness', required=True)
    parser.add_argument('--tarballs', required=True)
    parser.add_argument('--report', required=True)
    parser.add_argument('--node', default='node')
    parser.add_argument('--composer-controls', action='store_true',
                        help='also run the negative controls of the composer page')
    run(parser.parse_args())
