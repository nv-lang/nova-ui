"""Compile the two cards and exercise Task + Move in Chromium."""
import json
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright
from counter import build, mount, HERE


def exercise(page, output, alula):
    assert output.decode().strip().splitlines()[1:] == ['export default [', ']']
    modules = {'alula/' + p.name: p.read_text('utf8') for p in (alula / 'src').glob('*.mjs')}
    imports = {}
    exports = json.loads((alula / 'package.json').read_text('utf8'))['exports']
    for sub in ['.', './session', './contract']:
        imports['alula' + sub[1:]] = '/alula/' + Path(exports[sub]).name
    modules['move.mjs'] = (HERE / 'move.mjs').read_text('utf8')
    modules['trees.js'] = 'export const task = ' + (alula / 'fixtures/kanban/task.json').read_text('utf8')
    modules['trees.js'] += '\nexport const move = ' + (alula / 'fixtures/move/move.json').read_text('utf8')
    modules['boot.js'] = """
        import {bindReactive} from './reactive.js'
        import * as signals from './signals.js'
        import handlers from './actions.js'
        import {cardController} from './move.mjs'
        import {task, move} from './trees.js'
        const card = cardController(task, move)
        window.rebind = () => bindReactive(document.body, handlers, signals, {card})
        window.live = rebind()
        window.rejected = 0
        for (const pair of [[{...task, revision: 2}, move], [task, {...move, revision: 2}]]) {
            try {cardController(...pair)} catch (error) {
                if (!(error instanceof TypeError) || !error.message.includes('$.revision')) throw error
                window.rejected++
            }
        }
    """
    errors = mount(page, output, modules, json.dumps({'imports': imports}))
    assert page.evaluate('rejected') == 2
    first = page.locator('[data-key="1"]')
    second = page.locator('[data-key="2"]')

    def action(card, name):
        return card.locator(f'[data-action="{name}"]')

    def lane(card, name):
        expect(card.locator('..')).to_have_attribute('data-lane', name)
        expect(card.locator(':scope > span')).to_have_text(name)

    lane(first, 'Todo')
    expect(action(first, 'Complete')).to_be_hidden()
    action(first, 'Complete').evaluate('el => el.click()')
    expect(action(first, 'confirm')).to_be_hidden()
    action(first, 'Start').click()
    action(second, 'Start').click()
    page.evaluate('() => { rebind(); rebind() }')
    expect(first.locator('div span')).to_have_text('InProgress')
    lane(first, 'Todo')
    action(second, 'cancel').click()
    expect(action(second, 'confirm')).to_be_hidden()
    action(first, 'confirm').click()
    lane(first, 'InProgress')
    lane(second, 'Todo')
    action(first, 'confirm').evaluate('el => el.click()')
    lane(first, 'InProgress')
    for event, target in [('Complete', 'Done'), ('Reopen', 'InProgress'), ('Return', 'Todo')]:
        action(first, event).click()
        expect(first.locator('div span')).to_have_text(target)
        action(first, 'confirm').click()
        lane(first, target)
    action(first, 'Start').click()
    first.evaluate("""el => {
        const copy = el.cloneNode(true)
        el.replaceWith(copy)
        rebind()
        el.querySelector('[data-action=confirm]').click()
    }""")
    expect(action(first, 'confirm')).to_be_hidden()
    lane(first, 'Todo')
    action(first, 'Start').click()
    first.evaluate("""el => document.querySelector('[data-lane=Done]').append(el)""")
    action(first, 'confirm').click()
    lane(first, 'Done')
    expect(action(first, 'confirm')).to_be_hidden()
    expect(action(first, 'Reopen')).to_be_visible()
    lane(second, 'Todo')
    assert not errors, errors


if __name__ == '__main__':
    data = Path(sys.argv[2]).read_bytes() if len(sys.argv) > 2 else build('move')
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 390):
            exercise(browser.new_page(viewport={'width': width, 'height': 840}), data, Path(sys.argv[1]))
            print('move', width, 'PASS')
        browser.close()
