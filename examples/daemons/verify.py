"""Browser acceptance for the isolated SSR preview. Requires ALULA_JS and Playwright."""
import os
from pathlib import Path
import subprocess

from playwright.sync_api import expect, sync_playwright


def verify(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        static = browser.new_page(java_script_enabled=False)
        static.goto(url)
        expect(static.locator('[data-nova=Daemon]')).to_have_count(3)
        expect(static.locator('[data-key=build-1]')).to_contain_text('Сборка')
        expect(static.locator('[data-key=edge]')).to_contain_text('Проверка')
        expect(static.locator('[data-key=local]')).to_contain_text('Локальный демон')
        page = browser.new_page(viewport={'width': 375, 'height': 650})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.add_init_script("""document.addEventListener('readystatechange', () => {
          if (document.readyState === 'interactive') {
            window.original = [...document.querySelectorAll('[data-nova=Daemon]')]
            window.names = original.map(n => n.querySelector('[data-ref=name]').textContent)
          }
        })""")
        page.goto(url)
        expect(page.locator('#refresh')).to_be_enabled()
        row = page.locator('[data-key=build-1]')
        toggle = row.locator('button')
        assert page.evaluate("""original.length === 3 && original.every((n,i) =>
            n.isConnected && n.querySelector('[data-ref=name]').textContent === names[i])""")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        toggle.evaluate("""button => {
          window.transitions = 0
          new MutationObserver(entries => window.transitions += entries.length)
            .observe(button, {attributes:true, attributeFilter:['aria-expanded']})
        }""")
        toggle.focus()
        toggle.press('Enter')
        expect(toggle).to_have_attribute('aria-expanded','true')
        expect(row.locator('[data-ref=details]')).to_be_visible()
        assert page.evaluate('window.transitions') == 1
        page.evaluate("""async () => {
          const {publish:send} = await import('/screen.mjs')
          const generation = JSON.parse(document.querySelector('#initial').textContent).generation
          const publish = data => send({generation,...data})
          const list = document.querySelector('#daemons')
          list.style.height = '140px'
          list.scrollTop = 35
          const scrolled = list.scrollTop
          const [local,build,edge] = JSON.parse(document.querySelector('#initial').textContent).daemons
          const newer = {revision:3, daemons:[{...build,status:'online'},local,edge]}
          if (publish({...newer,generation:'stale',revision:99}) || !publish(newer) || publish({revision:2,daemons:[local,build,edge]}) || publish(newer))
            throw Error('revision guard')
          if (!scrolled || list.scrollTop !== scrolled || list.firstElementChild !== original[1] ||
              list.lastElementChild !== original[2] || list.children[1] !== original[0])
            throw Error('scroll or identity changed')
          let rejected = false
          try { publish({revision:4,daemons:[local,local]}) } catch { rejected = true }
          if (!rejected || list.children.length !== 3) throw Error('duplicate ID')
        }""")
        expect(toggle).to_be_focused()
        expect(toggle).to_have_attribute('aria-expanded','true')
        expect(row.locator('[data-ref=status]')).to_have_text('В сети')
        toggle.press('Space')
        expect(toggle).to_have_attribute('aria-expanded','false')
        toggle.press('Enter')
        toggle.press('Escape')
        expect(toggle).to_have_attribute('aria-expanded','false')
        page.evaluate("""async () => {
          const {publish:send} = await import('/screen.mjs')
          const generation = JSON.parse(document.querySelector('#initial').textContent).generation
          const publish = data => send({generation,...data})
          const record = {id:'new',name:'<b>remote</b>',status:'offline'}
          publish({revision:4,daemons:[record]})
          if (original.some(n => n.isConnected)) throw Error('removed row')
          const old = original[1].querySelector('button')
          old.click()
          if (old.getAttribute('aria-expanded') !== 'false') throw Error('leaked handler')
          const {keyedList} = await import('/ui/keyed-list.js')
          const root = document.createElement('section')
          let clicks = 0
          const other = keyedList(root,{key:r => r.code,create:() => {
            const el = document.createElement('div')
            el.dataset.nova = 'Project'
            el.innerHTML = '<button data-action="pick"></button>'
            return el
          },mount:inst => inst.subscribe('pick',()=>clicks++),
          patch:({el},r)=>{el.firstChild.textContent = r.label}})
          for (let rev=1;rev<=3;rev++) other.update(rev,[{code:'p',label:String(rev)}])
          root.querySelector('button').click()
          if (clicks !== 1) throw Error('duplicate event')
        }""")
        expect(page.locator('[data-key=new] [data-ref=name]')).to_have_text('<b>remote</b>')
        expect(page.locator('[data-key=new] b')).to_have_count(0)
        expect(page.locator('#refresh')).to_be_focused()
        page.goto(url + '?empty')
        expect(page.locator('#empty')).to_be_visible()
        page.evaluate("""async () => {
          const {publish} = await import('/screen.mjs')
          const {generation} = JSON.parse(document.querySelector('#initial').textContent)
          const states = ['pending','expired','revoked','refused','new-status']
          const labels = ['Ожидание','Истёк срок','Отозван','Отказано','Неизвестно']
          for (const [i,status] of states.entries()) {
            publish({generation,revision:2+i,daemons:[{id:'test',status}]})
            if (document.querySelector('[data-ref=status]').textContent !== labels[i])
              throw Error('status ' + status)
          }
          publish({generation,revision:7,daemons:[]})
        }""")
        expect(page.locator('#daemons > div')).to_have_count(0)
        expect(page.locator('#empty')).to_be_visible()
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    app = subprocess.Popen(['node',str(Path(__file__).with_name('preview.mjs'))],
                           env={**os.environ, 'PORT':'0'}, stdout=subprocess.PIPE, text=True)
    try:
        url = app.stdout.readline().strip()
        assert url.startswith('http://127.0.0.1:')
        verify(url)
        print('SSR, hydration, revision 3 before 2, reorder, focus, scroll and disposal passed')
    finally:
        app.kill()
        app.wait(timeout=10)
