"""Verify a clean read-only distribution under the Canopus asset prefix."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import subprocess
import tempfile
import threading
from playwright.sync_api import sync_playwright


class Assets(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript'}

    def log_message(self, *args):
        pass


def check(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        requests = []
        page.on('request', lambda r: requests.append(r))
        page.goto(url)
        page.evaluate("""async () => {
          const {mountThreads}=await import('./threads-readonly.mjs')
          const root=document.querySelector('.nova-threads')
          const assert=(ok,n)=>{if(!ok)throw Error(n)}
          const snap=(revision,threads)=>({version:1,generation:'a',revision,threads})
          const a={id:'a',title:'One',parentId:null,projectId:null,status:'idle'}
          const b={...a,id:'b',title:'Secret',parentId:'a',status:'running'}
          const input={messageId:'m',blockId:'1',source:'::thread[Read]{id:"b"}'}
          let clicked=[]
          const view=mountThreads(root,snap(0,[]),{onSelect:id=>clicked.push(id)})
          assert(!root.children.length,'empty')
          assert(Object.keys(view).sort().join()==='destroy,renderThreadBlock,update','surface')
          const denied=view.renderThreadBlock(input)
          assert(!denied.querySelector('button')&&!denied.textContent.includes('Read'),'unavailable')
          view.update(snap(1,[a,b]))
          const row=root.lastElementChild
          assert(!row.draggable && row.children.length===3,'read only')
          row.focus()
          row.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
          assert(clicked.join()==='b','selection')
          const card=view.renderThreadBlock(input)
          document.body.append(card)
          card.firstChild.click()
          assert(!card.lastChild.hidden,'toggle')
          const copy=view.renderThreadBlock({...input,messageId:'n'})
          assert(copy.lastChild.hidden,'independent')
          view.update(snap(2,[{...b,parentId:null,status:'online'},a]))
          assert(root.firstElementChild===row&&document.activeElement===row,'focus and identity')
          assert(card.lastChild.textContent==='online'&&!card.lastChild.hidden,'current')
          view.update(snap(3,[a]))
          assert(!card.querySelector('button')&&!card.textContent.includes('online')&&!copy.querySelector('button'),'revoked')
          row.click()
          assert(!view.update(snap(2,[a,b]))&&!view.update({...snap(4,[a,b]),generation:'old'}),'stale')
          assert(!view.renderThreadBlock(input).querySelector('button'),'stale card')
          view.destroy()
          assert(root.childElementCount===0,'destroy')
          const ssr=document.querySelector('template').content.firstElementChild.cloneNode(true)
          ssr.dataset.key='a'
          root.append(ssr)
          const second=mountThreads(root,snap(1,[a]),{onSelect:id=>clicked.push(id)})
          assert(root.firstElementChild===ssr,'adopt')
          ssr.children[1].click()
          assert(clicked.join()==='b,a','one handler')
          second.destroy()
        }""")
        assert all(r.method == 'GET' and r.url.startswith(url.rsplit('/', 1)[0]+'/') for r in requests)
        browser.close()


with tempfile.TemporaryDirectory() as temp:
    dest = Path(temp) / 'preview/novaui/assets'
    dest.parent.mkdir(parents=True)
    subprocess.run(['node', str(Path(__file__).with_name('build-readonly.mjs')),
                    os.environ['ALULA_JS'], str(dest)], check=True)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Assets, directory=temp)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            check(f'http://127.0.0.1:{server.server_port}/preview/novaui/assets/readonly.html')
        finally:
            server.shutdown()
print('Read-only bundle, empty mount, SSR, focus, revocation and remount passed')
