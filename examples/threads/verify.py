"""Playwright acceptance on a fresh, loopback-only host with ALULA_JS set."""
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def verify(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        static = browser.new_page(java_script_enabled=False)
        static.goto(url)
        expect(static.locator('#tree > div')).to_have_count(5)
        empty = browser.new_page()
        empty.add_init_script("""document.addEventListener('readystatechange',()=>{
          if(document.readyState==='interactive')window.count=document.querySelector('#tree').childElementCount
        })""")
        empty.goto(url+'?empty')
        expect(empty.locator('#tree')).to_have_attribute('data-ready','true')
        assert empty.evaluate('window.count===0')
        expect(empty.locator('#tree > div')).to_have_count(5)
        p = browser.new_page(viewport={'width': 375, 'height': 790})
        p.set_default_timeout(4000)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.add_init_script("""document.addEventListener('readystatechange',()=>{
          if(document.readyState==='interactive')window.original=[...document.querySelectorAll('#tree > div')]
        })""")
        p.goto(url)
        expect(p.locator('#tree')).to_have_attribute('data-ready', 'true')
        assert p.evaluate('original.length===5 && original.every(el=>el.isConnected)')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        side = p.locator('#tree [data-key=sidebar]')
        child = p.locator('#tree [data-key=keyboard]')
        expect(p.locator('[role=treeitem][tabindex="0"]')).to_have_count(1)
        side.focus()
        p.keyboard.press('Enter')
        p.keyboard.press('ArrowLeft')
        expect(child).to_be_hidden()
        expect(p.locator('#heading')).to_have_text('Панель потоков')
        other = browser.new_page()
        other.goto(url)
        expect(other.locator('#tree')).to_have_attribute('data-ready', 'true')
        more = side.locator('[data-ref=move]')
        p.keyboard.press('Shift+F10')
        p.locator('#relocate').focus()
        p.keyboard.press('Enter')
        assert 'keyboard' not in p.locator('#parent option').evaluate_all('xs=>xs.map(x=>x.value)')
        p.locator('#parent').select_option('ui')
        p.keyboard.press('Tab')
        p.keyboard.press('Tab')
        p.keyboard.press('Tab')
        p.keyboard.press('Enter')
        expect(p.locator('#note')).to_contain_text('версия 2')
        expect(side).to_be_focused()
        expect(side).to_have_attribute('aria-level','2')
        expect(side).to_have_attribute('aria-posinset','1')
        expect(side).to_have_attribute('aria-setsize','1')
        expect(child).to_be_hidden()
        assert p.evaluate('original[1]===document.querySelectorAll("#tree > div")[3]')
        other.locator('#tree [data-key=chat] [data-ref=move]').click()
        other.locator('#parent').select_option('ui')
        other.locator('#relocation .primary').click()
        expect(other.locator('#note')).to_contain_text('изменился')
        chat = p.locator('#tree [data-key=chat]')
        chat.drag_to(side, target_position={'x': 60, 'y': 3})
        expect(p.locator('#note')).to_contain_text('версия 3')
        assert p.evaluate('original.every(el=>el.isConnected)')
        assert p.locator('#tree > div').evaluate_all('xs=>xs.map(x=>x.dataset.key)') == [
            'workspace','ui','chat','sidebar','keyboard']
        expect(side.locator('[data-ref=select]')).to_have_attribute('aria-pressed','true')
        p.locator('#card button').click()
        expect(p.locator('#card span')).to_be_visible()
        expect(child).to_be_hidden()
        assert p.evaluate("""async()=>{
          const {blocks}=await import('/ui/blocks.js')
          const render=blocks({})
          const source='::move[<b>unsafe</b>]{id:ui}'
          return render({version:1,messageId:'m',blockId:'b',source}).data===source
        }""")
        label = side.locator('[data-ref=select]')
        label.focus()
        p.keyboard.press('Shift+F10')
        expect(p.locator('#actions')).to_be_visible()
        p.keyboard.press('Escape')
        expect(side).to_be_focused()
        p.locator('#project').click()
        expect(side).to_be_hidden()
        expect(p.locator('#project')).to_be_focused()
        p.locator('#project').click()
        expect(label).to_have_attribute('aria-pressed','true')
        p.locator('#source').fill('::thread[Другой поток]{id:"chat"}')
        p.locator('#compose button').click()
        expect(p.locator('#card button')).to_have_text('Другой поток')
        expect(p.locator('#card span')).to_be_hidden()
        p.locator('#source').fill('::move[<img src=x>]{id:ui}')
        p.locator('#compose button').click()
        expect(p.locator('#card img, #card button')).to_have_count(0)
        expect(p.locator('#card')).to_have_text('::move[<img src=x>]{id:ui}')
        p.locator('input[type=search]').fill('клавиатура')
        expect(child).to_be_visible()
        p.locator('input[type=search]').fill('')
        expect(child).to_be_hidden()
        assert p.evaluate("""async()=>{
          const read=async()=> (await fetch('/snapshot')).json()
          const start=await read()
          const move=async body=>{
            const response=await fetch('/move',{method:'POST',body:JSON.stringify(body),
              headers:{'x-generation':start.generation,'content-type':'application/json'}})
            return [response.status,await response.json()]
          }
          const jobs=['chat','sidebar'].map(threadId=>({threadId,parentId:'workspace',
            beforeId:null,expectedRevision:start.revision,requestId:crypto.randomUUID()}))
          const results=await Promise.all(jobs.map(move))
          const winner=results.findIndex(([code])=>code===200)
          if(winner<0||results[1-winner][0]!==409) return false
          const receipt=await (await fetch('/receipt/'+jobs[winner].requestId)).json()
          const repeat=await move(jobs[winner])
          return JSON.stringify(receipt)===JSON.stringify(results[winner][1]) &&
            JSON.stringify(repeat)===JSON.stringify(results[winner]) &&
            (await read()).revision===start.revision+1
        }""")
        p.locator('#source').fill('::thread[Проверка]{id:"ui"}')
        p.locator('#compose button').click()
        expect(p.locator('#card')).to_have_text('::thread[Проверка]{id:"ui"}')
        p.locator('#refresh').click()
        p.wait_for_function("document.querySelector('[data-key=workspace]').hasAttribute('aria-expanded')")
        sent = []
        def lose(route):
            sent.append(route.request.post_data_json)
            assert route.fetch().status == 200
            route.abort()
        p.route('**/move', lose)
        p.locator('#tree [data-key=chat] [data-ref=move]').click()
        p.locator('#parent').select_option('ui')
        p.locator('#relocation .primary').click()
        expect(p.locator('#retry')).to_be_visible()
        p.reload()
        expect(p.locator('#retry')).to_be_visible()
        p.locator('#retry').click()
        expect(p.locator('#retry')).to_be_hidden()
        expect(p.locator('#note')).to_contain_text('Перемещено')
        assert len(sent)==1
        assert p.evaluate("""async()=>{
          const {tree}=await import('/ui/tree.js')
          const root=document.body.appendChild(document.createElement('div'))
          const v=tree(root,{create:()=>document.querySelector('#sample').content.firstElementChild.cloneNode(true),render(){}})
          const a={id:'a',parentId:null,title:'A'}, b={id:'b',parentId:'a',title:'B'}
          v.update(1,[a,b])
          root.lastChild.focus()
          v.update(3,[a])
          const ok=document.activeElement===root.firstChild && !v.update(2,[a,b])
          v.update(4,[])
          v.destroy()
          root.remove()
          return ok
        }""")
        assert not errors, errors
        browser.close()
        print('SSR identity, keyboard reparent, conflict, drag reorder and read-only chat passed')


if __name__ == '__main__':
    server = subprocess.Popen(['node', str(Path(__file__).with_name('preview.mjs'))],
                              stdout=subprocess.PIPE, text=True)
    try:
        verify(server.stdout.readline().strip())
    finally:
        server.terminate()
        server.wait()
