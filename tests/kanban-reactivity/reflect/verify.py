"""Two native builds and a browser check. No generated files in the checkout."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright
from generate import generate

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from counter import UI, mount


def build(package, name):
    subprocess.run(['nova', 'build', '--toolchain', 'clang', 'src/kanban_min.nv', '-o', name],
                   cwd=package, check=True, timeout=240)
    return subprocess.check_output([package / name], cwd=package, timeout=10).decode('utf8').strip()


def compile_view(root):
    subprocess.run(['git', 'init', '-q', root], check=True, timeout=20)
    shutil.copy(UI / 'nova.toml', root)
    shutil.copytree(UI / 'src', root / 'src')
    package = root / 'examples/kanban_min'
    src = package / 'src'
    src.mkdir(parents=True)
    shutil.copy(UI / 'examples/kanban_min/nova.toml', package)
    shutil.copy(HERE / 'model.nv', src)
    entry = src / 'kanban_min.nv'
    shutil.copy(HERE / 'inspect.nv', entry)
    shape = build(package, 'describe')
    assert shape.splitlines() == [
        'record Task', 'str key', 'str title', 'enum phase Phase', 'case Todo',
        'case InProgress', 'case Done', 'str nextLabel', 'bool canReturn'
    ], shape
    generated = generate(shape)
    assert 'private_note' not in generated
    (src / 'generated.nv').write_text(generated, encoding='utf8')
    shutil.copy(HERE / 'bindings.nv', root / 'src/reflect_columns.nv')
    shutil.copy(HERE / 'view.nv', entry)
    markup = build(package, 'view')
    assert 'data-filter-value-0="Todo"' in markup
    assert 'data-item-visible="canReturn"' in markup
    assert 'data-item-text="nextLabel"' in markup
    assert 'private_note' not in markup
    print('Reflect, typed view and HTML OK', flush=True)
    check_negatives(package, entry)
    return markup


def check_negatives(package, entry):
    source = entry.read_text(encoding='utf8')
    for original, changed, diagnostic in [
        ('task.title', 'task.unknown', 'E7320'),
        ('task.title', 'task.private_note', 'E7320'),
        ('task.canReturn', 'task.title', 'E_NO_MATCHING_OVERLOAD'),
        ('task.title', 'task.canReturn', 'E_NO_MATCHING_OVERLOAD'),
        ('eq(Todo)', 'eq("Todo")', 'E_NO_MATCHING_OVERLOAD'),
    ]:
        assert source.count(original) == 1
        entry.write_text(source.replace(original, changed), encoding='utf8')
        result = subprocess.run(['nova', 'check', 'src/kanban_min.nv'], cwd=package,
                                capture_output=True, timeout=60)
        output = (result.stdout + result.stderr).decode('utf8')
        assert result.returncode == 1 and diagnostic in output, (changed, output)
        print('Rejected', changed, diagnostic)
    entry.write_text(source, encoding='utf8')


def browser_check(markup):
    boot = """
        import {bindReactive} from './reactive.js'
        import * as signals from './signals.js'
        let rows = []
        let refresh
        bindReactive(document.body, [], signals, {
            board(ctx) {
                refresh = ctx.refresh
                return {actions: {}, snapshot: () => ({tasks: rows})}
            }
        })
        window.update = next => { rows = next; refresh() }
    """
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        errors = mount(page, (markup, ''), {'boot.js': boot})
        row = dict(key='a', title='<b>Task</b>', phase='Todo', canReturn=False, nextLabel='Next')
        page.evaluate('update', [row, dict(row, key='b', phase='Done')])
        expect(page.locator('article')).to_have_count(1)
        expect(page.locator('[data-item-text=title]')).to_have_text(row['title'])
        expect(page.locator('b')).to_have_count(0)
        expect(page.locator('[data-item-visible]')).to_be_hidden()
        page.evaluate('update', [dict(row, canReturn=True)])
        expect(page.locator('[data-item-visible]')).to_be_visible()
        expect(page.locator('[data-item-visible]')).to_have_text('Next')
        page.evaluate('update', [dict(row, phase='Done')])
        expect(page.locator('article')).to_have_count(0)
        assert not errors, errors
        browser.close()
        print('Chromium OK')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='NovaUI reflected fields ') as tmp:
        browser_check(compile_view(Path(tmp)))
