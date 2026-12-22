"""Exercise literal markup, a CSP-pinned style and an external handler together."""
import base64
import hashlib
from playwright.sync_api import expect, sync_playwright
from counter import build, mount

output = build('blocks', [
    ('Text(count)', 'Html("plain")', 'E7301'),
    ('Text(count)', 'Style("plain")', 'E7301'),
    ('Text(count)', 'Button("bad").onClick("plain")', 'E_NO_MATCHING_OVERLOAD'),
    ('Style(css!', 'Style(html!', 'E7301'),
])
markup, module = output.decode().replace('\r\n', '\n').split('\nexport default ', 1)
style = "            h1 { color: rgb(12, 34, 56) }\n"
assert f'<style>{style}</style>' in markup
assert 'state.count++' not in markup and module.count('state.count++') == 1
digest = base64.b64encode(hashlib.sha256(style.encode()).digest()).decode()
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for width in (1280, 390):
        page = browser.new_page(viewport={'width': width, 'height': 840})
        errors = mount(page, (markup, 'export default ' + module), style_hash=digest)
        expect(page.locator('h1')).to_have_text('Kanban')
        expect(page.locator('h1')).to_have_css('color', 'rgb(12, 34, 56)')
        expect(page.locator('b')).to_have_count(0)
        expect(page.locator('main')).to_contain_text('<b>text</b>')
        page.get_by_role('button', name='Add').click()
        expect(page.locator('[data-bind-text]')).to_have_text('1')
        assert not errors, errors
        page.close()
        print('blocks', width, 'PASS')
    browser.close()
