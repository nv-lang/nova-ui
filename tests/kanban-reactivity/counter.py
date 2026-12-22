"""Run a compiled Nova counter in Chromium without an HTTP server."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
UI = HERE.parents[1]


def build(example='counter', negatives=()):
    with tempfile.TemporaryDirectory(prefix='ui counter ') as tmp:
        root = Path(tmp)
        subprocess.run(['git', 'init', '-q', tmp], check=True, timeout=20)
        package = root / 'examples/kanban_min'
        (package / 'src').mkdir(parents=True)
        shutil.copy(UI / 'nova.toml', root)
        shutil.copytree(UI / 'src', root / 'src')
        shutil.copy(UI / 'examples/kanban_min/nova.toml', package)
        source = (HERE / (example + '.nv')).read_text('utf8')
        entry = package / 'src/kanban_min.nv'
        for before, after, diagnostic in negatives:
            assert before in source
            entry.write_text(source.replace(before, after, 1), encoding='utf8')
            result = subprocess.run(['nova', 'check', 'src/kanban_min.nv'], cwd=package,
                                    capture_output=True, timeout=45)
            assert result.returncode == 1 and diagnostic.encode() in result.stdout + result.stderr, result
        entry.write_text(source, encoding='utf8')
        subprocess.run(['nova', 'build', '--toolchain', 'clang', 'src/kanban_min.nv',
                        '-o', 'counter'], cwd=package, check=True, timeout=120)
        return subprocess.check_output([package / 'counter'], cwd=package, timeout=10)


def mount(page, output, modules=None, import_map='', *, style_hash=None):
    markup, module = output.decode().split('\n', 1) if isinstance(output, bytes) else output
    files = {name: (UI / 'client' / name).read_text('utf8') for name in
             ['reactive.js', 'browser.js', 'field.js', 'keyed-list.js']}
    files['signals.js'] = (HERE / 'node_modules/@preact/signals-core/dist/signals-core.mjs').read_text('utf8')
    files['actions.js'] = module
    files['boot.js'] = """
        import {bindReactive} from './reactive.js'
        import * as signals from './signals.js'
        import handlers from './actions.js'
        window.calls = 0
        window.rebind = () => bindReactive(document.body, handlers.map(fn => ctx => {
            window.calls++
            window.latest = ctx.state
            window.props = ctx.data
            fn(ctx)
        }), signals)
        window.live = rebind()
    """
    files.update(modules or {})
    policy = "default-src 'self'; object-src 'none'"
    if style_hash:
        policy += f"; style-src 'sha256-{style_hash}'"
    if import_map:
        import hashlib
        import base64
        digest = base64.b64encode(hashlib.sha256(import_map.encode()).digest()).decode()
        policy += f"; script-src 'self' 'sha256-{digest}'"
        markup += f'<script type="importmap">{import_map}</script>'
    base = 'http://127.0.0.1/'
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)

    def route(r):
        url = r.request.url
        if url == base:
            r.fulfill(body=markup + '<script type="module" src="/boot.js"></script>',
                      content_type='text/html; charset=utf-8',
                      headers={'Content-Security-Policy': policy})
        elif url.startswith(base) and url[len(base):] in files:
            r.fulfill(body=files[url[len(base):]], content_type='text/javascript')
        else:
            errors.append(url)
            r.abort()

    page.route('**/*', route)
    page.goto(base)
    assert not errors, errors
    return errors


def verify(page, output):
    markup, module = output.decode().split('\n', 1)
    assert 'state.count' not in markup and module.count('state.count++') == 2
    errors = mount(page, output)
    output = page.locator('span')
    expect(output).to_have_text(['5', '20'])
    page.locator('button').nth(1).click()
    expect(output).to_have_text(['6', '20'])
    page.evaluate('() => { rebind(); rebind() }')
    page.locator('button').nth(2).click()
    expect(output).to_have_text(['6', '19'])
    assert page.evaluate('calls') == 2
    page.evaluate("""() => {
        window.old = document.querySelectorAll('section')[1]
        old.remove()
        rebind()
        latest.count = 42
        document.body.append(old)
        old.querySelector('button').click()
    }""")
    expect(output).to_have_text(['6', '19'])
    assert page.evaluate('calls') == 2
    page.evaluate('() => { rebind() }')
    expect(output).to_have_text(['6', '20'])
    page.locator('button').nth(3).click()
    expect(output).to_have_text(['6', '21'])
    assert page.evaluate('calls') == 3
    assert not errors, errors


if __name__ == '__main__':
    data = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else build()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 390):
            verify(browser.new_page(viewport={'width': width, 'height': 840}), data)
            print('counter', width, 'PASS')
        browser.close()
