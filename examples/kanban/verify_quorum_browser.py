"""Exercise the NovaUI component and the shared board on an isolated approval host."""
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent


def proposal(page, card):
    page.locator(f'[data-card="{card}"]').click()
    dialog = page.locator('dialog')
    dialog.locator('select').select_option('Start')
    dialog.locator('[value=quorum]').check()
    dialog.locator('[type=submit]').click()


def vote(row, role, choice):
    row.locator(f'[data-role="{role}"] [data-vote="{choice}"]').click()
    expect(row.locator(f'[data-role="{role}"] [data-state="{choice}"]')).to_be_visible()


def verify(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        desktop = browser.new_page()
        phone = browser.new_page(viewport={"width": 375, "height": 812})
        pages = (desktop, phone)
        errors = []
        for page in pages:
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(url, timeout=10000)
            expect(page.locator("#version")).to_have_text("Версия 0")
        proposal(desktop, 0)
        rows = [p.locator('[data-approval="1"]') for p in pages]
        for row in rows:
            expect(row.locator('[data-vote]')).to_have_count(6)
            expect(row.get_by_text('Подтвердить', exact=True)).to_have_count(0)
        assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")
        vote(rows[1], "design", "yes")
        expect(rows[0].locator('[data-state="yes"]')).to_have_count(1)
        vote(rows[0], "code", "yes")
        for page, row in zip(pages, rows):
            expect(row.locator('[data-role="docs"] [data-state="closed"]')).to_be_visible()
            expect(row.locator('[data-vote]')).to_have_count(0)
            expect(page.locator('[data-phase="InProgress"] [data-card="0"]')).to_be_visible()
            expect(page.locator('#version')).to_have_text("Версия 1")
        proposal(phone, 1)
        row = desktop.locator('[data-approval="2"]')
        vote(row, "docs", "no")
        vote(row, "design", "yes")
        expect(row.locator('[data-vote]')).to_have_count(2)
        phone.reload()
        vote(phone.locator('[data-approval="2"]'), "code", "no")
        expect(row.locator('[data-vote]')).to_have_count(0)
        expect(row).to_contain_text("Отклонена")
        expect(desktop.locator('[data-phase="Todo"] [data-card="1"]')).to_be_visible()
        expect(desktop.locator('#version')).to_have_text("Версия 1")
        # A second consumer with its own labels and no Kanban objects or network actions.
        result = desktop.evaluate("""async () => {
          const {votePanel} = await import('/vote-panel.js')
          const calls = []
          const panel = votePanel({roles:[{id:'qa',label:'QA'},{id:'ops',label:'Ops'}],
            votes:{ops:'yes'},closed:[],labels:{yes:'OK'},onVote:(...args)=>calls.push(args)})
          const button = panel.querySelector('[data-vote=yes]')
          button.click()
          return [calls, button.textContent, panel.querySelectorAll('button').length]
        }""")
        assert result == [[['qa', 'yes']], 'OK', 2], result
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as root:
        host = subprocess.Popen(['node', str(HERE / 'approval-host.mjs'), os.environ['ALULA_JS'],
                                 str(Path(root) / 'board.json'), '0'], stdout=subprocess.PIPE,
                                text=True, env={**os.environ, 'APPROVAL_TTL_MS': '0'})
        try:
            line = host.stdout.readline().strip()
            assert line.startswith('Approval host ready '), line
            verify('http://127.0.0.1:' + str(int(line.split()[-1])))
            print('Independent vote panel, two clients, early approval and split rejection passed')
        finally:
            host.kill()
            host.wait(timeout=10)
