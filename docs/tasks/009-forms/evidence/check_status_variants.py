"""D532 acceptance on the real Kanban record form. Requires a D531+D532 compiler."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / 'examples/kanban/reactive'))
from build import HERE, UI, compile_board

ARCHIVED = '    | #menu(wire: "archived", label: "В архиве") Archived\n'


def hide_statuses(source):
    for wire in ('planned', 'active', 'archived', 'done'):
        start = source.index(f'    | #menu(wire: "{wire}",')
        end = source.index(') ', start)
        source = source[:end] + ', hidden: true' + source[end:]
    return source


def verify_empty_choices(page, select):
    message = page.get_by_text('Нет доступных вариантов', exact=True)

    def expect_empty_control():
        expect(select).to_have_count(1)
        expect(select).to_be_disabled()
        expect(select).to_have_attribute('name', 'state')
        expect(select).to_have_attribute('data-empty-choices', 'true')
        expect(select.locator('option')).to_have_count(0)
        expect(message).to_be_visible()
        if message.evaluate("node => node.closest('select') !== null"):
            raise AssertionError('Empty choices message is inside the select')

    expect_empty_control()
    page.evaluate("""async () => {
      const {bindForm} = await import('/form.mjs')
      window.initial = {status:'active', estimate:null, address:{city:'Омск', street:'Мира'}}
      window.initialSnapshot = JSON.stringify(initial)
      window.calls = []
      window.stopForm = bindForm(document.querySelector('form'), initial,
        async patch => { calls.push(patch); return {ok:true} })
    }""")
    expect_empty_control()
    expect(select).to_have_accessible_description('Нет доступных вариантов')
    city = page.get_by_role('textbox', name='Город')
    expect(city).to_have_value('Омск')
    city.fill('Томск')
    prevented = page.evaluate("""() => {
      const form = document.querySelector('form')
      let prevented = false
      form.addEventListener('submit', event => { prevented = event.defaultPrevented }, {once:true})
      // requestSubmit exercises the handler even if the submit button is disabled.
      form.requestSubmit()
      return prevented
    }""")
    if not prevented:
        raise AssertionError('Expected requestSubmit to reach the form handler and be canceled')
    result = page.evaluate("""() => ({
      calls, initialUnchanged: JSON.stringify(initial) === initialSnapshot
    })""")
    if result != {'calls': [], 'initialUnchanged': True}:
        raise AssertionError(result)
    expect_empty_control()
    page.evaluate('stopForm()')
    expect_empty_control()
    page.evaluate("""async () => {
      const {bindForm} = await import('/form.mjs')
      window.stopForm = bindForm(document.querySelector('form'), initial, async () => { calls.push(1) })
    }""")
    expect_empty_control()
    expect(select).to_have_accessible_description('Нет доступных вариантов')
    page.evaluate('stopForm()')


def verify(markup, choices, selected):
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
        select = page.get_by_role('combobox', name='Статус', exact=True)
        if selected is None:
            verify_empty_choices(page, select)
            browser.close()
            return
        expect(select).to_have_count(1)
        actual = select.locator('option').evaluate_all(
            'options => options.map(o => [o.value, o.textContent])')
        if actual != choices:
            raise AssertionError((actual, choices))
        page.evaluate("""async () => {
          const {bindForm} = await import('/form.mjs')
          const form = document.querySelector('form')
          const initial = {status:'active', estimate:null, address:{city:'Омск', street:'Мира'}}
          const choices = form.elements.namedItem('state')
          const original = Array.from(choices.options)
          window.calls = []
          const save = async patch => { calls.push(patch); return {ok:true} }
          for (const invalid of ['duplicate', 'empty', 'hidden']) {
            choices.replaceChildren(...original.map(option => option.cloneNode(true)))
            if (invalid === 'duplicate') choices.options[0].value = 'active'
            if (invalid === 'empty') choices.replaceChildren()
            const data = invalid === 'hidden' ? {...initial, status:'internal'} : initial
            let rejected = false
            try { bindForm(form, data, save) }
            catch (e) { if (!(e instanceof TypeError)) throw e; rejected = true }
            if (!rejected || calls.length || form.querySelector('[role=alert]'))
              throw Error('Invalid choice configuration was bound: ' + invalid)
          }
          choices.replaceChildren(...original)
          window.stopForm = bindForm(form, initial, save)
        }""")
        expect(select).to_have_value('active')
        select.select_option(label=dict(choices)[selected])
        page.get_by_role('button', name='Сохранить').click()
        calls = page.evaluate('calls')
        if calls != [{'state': selected}]:
            raise AssertionError(calls)
        page.evaluate('stopForm()')
        browser.close()


def reject_invalid_choices(root, source):
    subprocess.run(['git', 'init', '-q', root], check=True, timeout=20)
    package = root / 'examples/kanban_min'
    (package / 'src').mkdir(parents=True)
    shutil.copy(UI / 'nova.toml', root)
    shutil.copytree(UI / 'src', root / 'src')
    shutil.copy(UI / 'examples/kanban_min/nova.toml', package)
    for variants, old, first, second in [
        (source, 'wire: "archived"', 'Active', 'Archived'),
        (source, 'wire: "internal"', 'Internal', 'Active'),
        (source, 'wire: "done"', 'Internal', 'Done'),
        (hide_statuses(source), 'wire: "archived"', 'Active', 'Archived'),
    ]:
        if variants.count(old) != 1:
            raise AssertionError(old)
        new = 'wire: "internal"' if second == 'Done' else 'wire: "active"'
        bad = variants.replace(old, new)
        (package / 'src/kanban_min.nv').write_text(bad, encoding='utf8')
        result = subprocess.run(['nova', 'check', 'src/kanban_min.nv'], cwd=package, timeout=180,
                                capture_output=True, encoding='utf8', errors='replace')
        output = result.stdout + result.stderr
        def position(name):
            [line] = [i for i, text in enumerate(bad.splitlines(), 1) if text.endswith(' ' + name)]
            return f'kanban_min.nv:{line}:'
        errors = [line for line in output.splitlines() if '[E_PACK_KEY_DUPLICATE]' in line]
        if (result.returncode != 1 or len(errors) != 1 or position(second) not in errors[0]
                or not any('note:' in line and position(first) in line for line in output.splitlines())):
            raise AssertionError(output)
        print('PASS static collision', first, second, 'all hidden' if variants != source else 'mixed')

    # A dynamic mapping can still collapse otherwise distinct static keys.
    old, new = 'wire: v.menu.wire', 'wire: "active"'
    diagnostic = 'duplicate choice wire for state: active'
    if source.count(old) != 1:
        raise AssertionError(old)
    (package / 'src/kanban_min.nv').write_text(source.replace(old, new), encoding='utf8')
    subprocess.run(['nova', 'build', '--toolchain', 'clang', 'src/kanban_min.nv',
                    '-o', 'duplicate'], cwd=package, check=True, timeout=240)
    result = subprocess.run([package / 'duplicate'], cwd=package, timeout=10,
                            capture_output=True, encoding='utf8', errors='replace')
    if not result.returncode or result.stdout or diagnostic not in result.stderr:
        raise AssertionError((result.returncode, result.stdout, result.stderr))
    print('PASS', diagnostic)
    for old, new, code in [
        (' Archived\n', ' Archived(str)\n', 'E_VARIANT_VALUE_PAYLOAD'),
        (' Internal\n', ' Internal(str)\n', 'E_VARIANT_VALUE_PAYLOAD'),
        ('items.push(v.value)', 'items.push(v)', 'E_VARIANT_DESCRIPTOR_SCOPE'),
    ]:
        if source.count(old) != 1:
            raise AssertionError(old)
        bad = source.replace(old, new)
        (package / 'src/kanban_min.nv').write_text(bad, encoding='utf8')
        line = bad[:bad.index('items.push(')].count('\n') + 1
        result = subprocess.run(['nova', 'check', 'src/kanban_min.nv'], cwd=package, timeout=180,
                                capture_output=True, encoding='utf8', errors='replace')
        output = result.stdout + result.stderr
        if result.returncode != 1 or not any(
                f'kanban_min.nv:{line}:' in s and f'[{code}]' in s for s in output.splitlines()):
            raise AssertionError(output)
        print('PASS', new.strip(), code, 'line', line)


def main():
    source = (HERE / 'form_record.nv').read_text('utf8')
    if 'for v in Status.variants' not in source or '[Planned, Active, Done]' in source:
        raise AssertionError('Expected automatic status choices')
    pos = source.index('    | #menu(wire: "done"')
    extended = source[:pos] + ARCHIVED + source[pos:]
    choices = [['planned', 'Запланировано'], ['active', 'В работе'], ['done', 'Готово']]
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        path = root / 'form.nv'
        for program, expected, selected in [
            (source, choices, 'done'),
            (extended, choices[:2] + [['archived', 'В архиве']] + choices[2:], 'archived'),
            (hide_statuses(extended), [], None),
        ]:
            path.write_text(program, encoding='utf8')
            verify(compile_board(path).decode(), expected, selected)
            print('PASS', [key for key, _ in expected] if expected else 'all statuses hidden')
        reject_invalid_choices(root, extended)


if __name__ == '__main__':
    main()
