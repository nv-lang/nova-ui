"""Verify that changing only Task adds a control to the D531 form."""
from pathlib import Path
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / 'examples/kanban/reactive'))
from build import HERE, compile_board


def main():
    model = (HERE / 'form_fields.nv').read_text('utf8')
    anchor = '    revision int'
    assert model.count(anchor) == 1
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / 'extra.nv'
        source.write_text(model.replace(
            anchor, '    #ui(label: "Важная")\n    priority bool\n' + anchor), encoding='utf8')
        html = compile_board(source).decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.set_content(html)
        expect(page.get_by_role('checkbox', name='Важная')).to_have_count(1)
        names = page.locator('input').evaluate_all('xs => xs.map(x => x.name)')
        assert names == ['task_title', 'done', 'priority'], names
        browser.close()
    print('PASS three controls from changed Task alone')


if __name__ == '__main__':
    main()
