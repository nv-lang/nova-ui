"""Check typed bindings at compile time, in SSR and after hydration."""
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from counter import build, mount

NEGATIVES = [
    ('Field(title)', 'Field(editing)', 'E_NO_MATCHING_OVERLOAD'),
    ('Text(other)', 'Text(saving)', 'E_NO_MATCHING_OVERLOAD'),
    ('disabled: saving', 'disabled: title', 'E_NO_MATCHING_OVERLOAD'),
    ('Visible(editing)', 'Visible(title)', 'E7301'),
]


def exercise(page, output):
    markup = output.decode().split('\n', 1)[0]
    assert markup.count('value="A &amp; B"') == 4 and markup.count('<button') == 6
    errors = mount(page, output)
    first, second = page.locator('section').all()
    left, right = first.locator('input').all()
    expect(first.locator('span')).to_have_text(['A & B', 'A & B'])
    text = 'Задача <b> & "тест"'
    left.fill(text)
    expect(right).to_have_value(text)
    expect(first.locator('span')).to_have_text([text, 'A & B'])
    expect(first.locator('b')).to_have_count(0)
    expect(second.locator('input').first).to_have_value('A & B')
    right.fill('')
    expect(left).to_have_value('')
    cdp = page.context.new_cdp_session(page)
    cdp.send('Input.imeSetComposition', {'text': '試作', 'selectionStart': 2, 'selectionEnd': 2})
    expect(left).to_have_value('')
    cdp.send('Input.insertText', {'text': '試作'})
    expect(left).to_have_value('試作')
    expect(right).to_be_focused()
    save, delete, toggle = first.locator('button').all()
    expect(save).to_be_enabled()
    expect(delete).to_be_visible()
    toggle.click()
    expect(save).to_be_disabled()
    expect(delete).to_be_hidden()
    expect(second.locator('button').first).to_be_enabled()
    expect(second.get_by_text('Delete')).to_be_visible()
    assert page.evaluate("""() => {
        try { latest.saving = 'false' } catch (e) { return e instanceof TypeError }
        return false
    }""")
    page.evaluate('() => { rebind(); rebind() }')
    expect(left).to_have_value('試作')
    expect(save).to_be_disabled()
    toggle.click()
    expect(delete).to_be_visible()
    expect(save).to_be_enabled()
    assert page.evaluate('calls') == 2
    assert not errors, errors


if __name__ == '__main__':
    data = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else build('editor', NEGATIVES)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 390):
            exercise(browser.new_page(viewport={'width': width, 'height': 840}), data)
            print('editor', width, 'PASS')
        browser.close()
