"""D532 acceptance on the real Kanban record form. Requires a D531+D532 compiler."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / 'examples/kanban/reactive'))
from build import HERE, UI, compile_board

STATUS = '''#attr(variant)
type Menu {
    wire str
    label str
    hidden bool = false
}

#impl(Equal)
type Status enum
    | #menu(wire: "planned", label: "Запланировано") Planned
    | #menu(wire: "internal", label: "Служебный", hidden: true) Internal
    | #menu(wire: "active", label: "В работе") Active
    | #menu(wire: "done", label: "Готово") Done

fn visibleStatuses() -> []Status {
    mut items = []Status.new()
    for v in Status.variants {
        if !v.menu.hidden { items.push(v.value) }
    }
    return items
}

fn describe(status Status) -> Choice {
    for v in Status.variants {
        if status == v.value {
            return Choice { wire: v.menu.wire, label: v.menu.label }
        }
    }
    panic("invalid status")
}

'''
ARCHIVED = '    | #menu(wire: "archived", label: "В архиве") Archived\n'


def verify(markup, choices):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        def serve(route):
            name = route.request.url.split('/')[-1]
            if name in ('form.mjs', 'model.mjs'):
                return route.fulfill(path=UI / 'client' / name, content_type='text/javascript')
            route.fulfill(body=markup, content_type='text/html; charset=utf-8')
        page.route('**/*', serve)
        page.goto('http://127.0.0.1/')
        select = page.get_by_role('combobox', name='Статус')
        expect(select).to_have_count(1)
        assert select.locator('option').evaluate_all(
            'options => options.map(o => [o.value, o.textContent])') == choices
        page.evaluate("""async () => {
          const {bindForm} = await import('/form.mjs')
          window.calls = []
          window.stopForm = bindForm(document.querySelector('form'),
            {status:'active', estimate:null, address:{city:'Омск', street:'Мира'}},
            async patch => { calls.push(patch); return {ok:true} })
        }""")
        expect(select).to_have_value('active')
        value, label = choices[-2] if len(choices) == 4 else choices[-1]
        select.select_option(label=label)
        page.get_by_role('button', name='Сохранить').click()
        assert page.evaluate('calls') == [{'state': value}]
        page.evaluate('stopForm()')
        browser.close()


def reject_payload(root, source):
    subprocess.run(['git', 'init', '-q', root], check=True, timeout=20)
    package = root / 'examples/kanban_min'
    (package / 'src').mkdir(parents=True)
    shutil.copy(UI / 'nova.toml', root)
    shutil.copytree(UI / 'src', root / 'src')
    shutil.copy(UI / 'examples/kanban_min/nova.toml', package)
    bad = source.replace(' Archived\n', ' Archived(str)\n')
    assert bad != source
    (package / 'src/kanban_min.nv').write_text(bad, encoding='utf8')
    line = bad[:bad.index('items.push(v.value)')].count('\n') + 1
    result = subprocess.run(['nova', 'check', 'src/kanban_min.nv'], cwd=package, timeout=180,
                            capture_output=True, encoding='utf8', errors='replace')
    output = result.stdout + result.stderr
    assert result.returncode == 1 and any(
        f':{line}:' in s and '[E_VARIANT_VALUE_PAYLOAD]' in s for s in output.splitlines()), output
    print('PASS payload rejected at v.value')


def main():
    source = (HERE / 'form_record.nv').read_text('utf8')
    start, end = source.index('type Status enum'), source.index('type Address {')
    source = source[:start] + STATUS + source[end:]
    assert source.count('[Planned, Active, Done]') == 1
    source = source.replace('[Planned, Active, Done]', 'visibleStatuses()')
    pos = source.index('    | #menu(wire: "done"')
    extended = source[:pos] + ARCHIVED + source[pos:]
    choices = [['planned', 'Запланировано'], ['active', 'В работе'], ['done', 'Готово']]
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        path = root / 'form.nv'
        for program, expected in [(source, choices),
                                  (extended, choices[:2] + [['archived', 'В архиве']] + choices[2:])]:
            path.write_text(program, encoding='utf8')
            verify(compile_board(path).decode(), expected)
            print('PASS', [key for key, _ in expected])
        reject_payload(root, extended)


if __name__ == '__main__':
    main()
