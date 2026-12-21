"""Compare hiding, unmounting and keyed reconciliation in Chromium."""
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright
from counter import build, mount


def exercise(page, output):
    errors = mount(page, output)
    toggle = page.get_by_text('Toggle', exact=True)
    hidden = page.locator('[data-bind-visible] input')
    mounted = page.locator('[data-mount=editing] input')
    extra = page.locator('[data-mount=extra] input')
    expect(extra).to_have_count(0)
    hidden.fill('kept')
    mounted.fill('discarded')
    page.evaluate("""() => {
        window.oldField = document.querySelector('[data-mount] input')
        window.oldText = oldField.nextElementSibling
    }""")
    toggle.click()
    expect(extra).to_have_count(1)
    extra.fill('temporary')
    expect(extra.locator('..').locator('span')).to_have_text('temporary')
    expect(hidden).to_be_hidden()
    expect(mounted).to_have_count(0)
    page.evaluate("""() => {
        oldField.value = 'late'
        oldField.dispatchEvent(new Event('input'))
    }""")
    assert page.evaluate('oldText.textContent') == 'discarded'
    toggle.click()
    expect(extra).to_have_count(0)
    expect(hidden).to_have_value('kept')
    expect(mounted).to_have_value('')
    assert mounted.evaluate('el => el !== oldField')
    page.get_by_text('Load', exact=True).click()
    page.evaluate('() => { window.board = latest }')
    rows = page.locator('article')
    expect(rows).to_have_count(2)
    first = page.locator('article[data-key=a]')
    field = first.locator('input')
    field.fill('draft')
    field.evaluate("""el => {
        window.original = el
        el.setSelectionRange(1, 4)
        board.tasks = [{key:'b', title:'Second'}, {key:'a', title:'<strong> &'}]
    }""")
    expect(rows.last).to_have_attribute('data-key', 'a')
    expect(field).to_be_focused()
    assert field.evaluate('el => el === original && el.selectionStart === 1 && el.selectionEnd === 4')
    expect(field).to_have_value('draft')
    expect(first.locator('[data-item-text]')).to_have_text('<strong> &')
    expect(first.locator('strong')).to_have_count(0)
    assert page.evaluate("""() => {
        const before = board.tasks
        for (const invalid of [[{key:'a'},{key:'a'}], [{key:''}], [{key:2}], [{key:'a',title:{}}]]) {
            try { board.tasks = invalid; return false } catch (e) {
                if (!(e instanceof TypeError) || board.tasks !== before) return false
            }
        }
        return Object.isFrozen(before) && Object.isFrozen(before[0])
    }""")
    page.evaluate('() => { rebind(); rebind() }')
    expect(field).to_have_value('draft')
    count = page.evaluate('calls')
    first.locator('button').click()
    expect(first).to_have_attribute('data-selected', 'a')
    assert page.evaluate('calls') == count + 1
    page.evaluate("""() => {
        const old = original.closest('article')
        board.tasks = []
        old.querySelector('button').click()
        board.tasks = [{key:'a',title:'Again'}]
    }""")
    assert page.evaluate('calls') == count + 1
    expect(rows).to_have_count(1)
    expect(field).to_have_value('')
    assert field.evaluate('el => el !== original')
    assert page.evaluate("""() => {
        const main = document.querySelector('main')
        const before = calls
        const button = main.querySelector('article button')
        main.remove()
        rebind()
        board.tasks = [{key:'z',title:'late'}]
        board.editing = false
        board.editing = true
        button.click()
        return calls === before && !main.querySelector('article,[data-mount] input')
    }""")
    assert not errors, errors


if __name__ == '__main__':
    data = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else build('list', [
        ('Text(task.title)', 'Text(task.missing)', 'E7320'),
    ])
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 390):
            exercise(browser.new_page(viewport={'width': width, 'height': 840}), data)
            print('list', width, 'PASS')
        browser.close()
