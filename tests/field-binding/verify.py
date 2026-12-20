"""Verify client/field.js (bindField) in real Chromium.

Usage: python -B tests/field-binding/verify.py [path/to/field.js]

The page is isolated: the document and the module are served from memory, any
other request is aborted and reported as a failure. Real keyboard and CDP IME
events drive the browser; events a browser cannot be asked for here (the
duplicate `input` after compositionend, a missing compositionstart, keyCode 229)
are synthetic and marked so in the check names. After the real module passes,
mutated copies are run to prove that the checks reject duplicate publication
and skipped IME signals.

Needs playwright with its Chromium browser and nothing else.
"""
import json
from pathlib import Path
import os
import re
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT = ROOT / 'client' / 'field.js'
ORIGIN = 'http://field.test'
TYPES = ('compositionstart', 'compositionend', 'input', 'keydown', 'blur', 'focus', 'pointerdown')

HELPERS = r"""
window.__log=[]
window.h={
  fire(el,type,init={},prevent=false){
    const w=el.ownerDocument.defaultView
    const Ctor=type.startsWith('composition')?w.CompositionEvent:type==='keydown'?w.KeyboardEvent:w.InputEvent
    const e=new Ctor(type,{bubbles:true,cancelable:true,composed:true,...init})
    if(prevent) el.addEventListener(type,ev=>ev.preventDefault(),{capture:true,once:true})
    el.dispatchEvent(e)
    return {prevented:e.defaultPrevented}
  },
  // Counts writes that go through the value setter of the node's own realm.
  track(el){
    let p=el
    while(p&&!Object.prototype.hasOwnProperty.call(p,'value')) p=Object.getPrototypeOf(p)
    const d=Object.getOwnPropertyDescriptor(p,'value'), o={n:0}
    Object.defineProperty(el,'value',{configurable:true,get(){return d.get.call(this)},set(v){o.n++;d.set.call(this,v)}})
    return o
  },
  attrs(el){return el.getAttributeNames().map(a=>a+'='+el.getAttribute(a)).join('|')},
  watch(el){
    for(const t of ['compositionstart','compositionend','input','keydown','keyup','blur'])
      el.addEventListener(t,e=>__log.push(['ev',t,e.data??null]))
  },
}
"""


class Field:
    """One isolated page with the module and a few inputs."""

    def __init__(self, browser, source):
        self.source = source
        self.foreign = []
        self.page = browser.new_page()
        self.errors = []
        self.page.set_default_timeout(5000)
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.route('**/*', self.route)
        self.page.add_init_script(HELPERS)
        self.page.goto(ORIGIN + '/')
        self.cdp = self.page.context.new_cdp_session(self.page)

    def route(self, r):
        url = r.request.url
        if url == ORIGIN + '/':
            r.fulfill(status=200, content_type='text/html',
                      body='<meta charset=utf-8><input id=a><input id=b><input id=c type=search>'
                           '<input id=d placeholder="keep me" data-x="1">')
        elif url == ORIGIN + '/field.js':
            r.fulfill(status=200, content_type='application/javascript', body=self.source)
        else:
            self.foreign.append(url)
            r.abort()

    # Handles stay in the page; Python gets their index in window.__h.
    def bind(self, node='a', change=True, commit=False):
        return self.js("""([node,change,commit])=>{
          const el=document.getElementById(node)
          const log=(kind)=>(v,e)=>__log.push([kind,v,e.type,e instanceof e.target.ownerDocument.defaultView.KeyboardEvent])
          window.__h=window.__h||[];window.__h.push(bindField(el,{change:change?log('change'):undefined,commit:commit?log('commit'):undefined}))
          return window.__h.length-1}""", [node, change, commit])

    def destroy(self, handle):
        self.js('i=>__h[i].destroy()', handle)

    def js(self, body, arg=None):
        return self.page.evaluate(body, arg)

    def log(self):
        return Rec(Rec(x) for x in self.js('__log'))

    def clear(self):
        self.js('__log.length=0')

    def listeners(self, js):
        found = self.cdp.send('Runtime.evaluate', {
            'expression': '(()=>{const l=getEventListeners(' + js + ');return Object.values(l).reduce((n,v)=>n+v.length,0)})()',
            'includeCommandLineAPI': True, 'returnByValue': True})['result']
        assert 'value' in found, found.get('description')
        return found['value']

    def compose(self, text, start=None, end=None):
        self.cdp.send('Input.imeSetComposition', {'text': text, 'selectionStart': start if start is not None else len(text),
                                                  'selectionEnd': end if end is not None else len(text)})

    def no_foreign(self):
        assert not self.foreign, 'external requests were attempted: %r' % self.foreign[:3]

    def close(self):
        self.page.close()


def run(browser, source, selected=None):
    """Returns {check name: failure message or None}."""
    done = {}
    for check in CHECKS:
        if selected and check.__name__ not in selected:
            continue
        f = Field(browser, source)
        try:
            f.js("async()=>{window.bindField=(await import('/field.js')).bindField}")
            check(f)
            f.no_foreign()
            done[check.__name__] = None
        except AssertionError as e:
            done[check.__name__] = 'line %d: ' % e.__traceback__.tb_next.tb_lineno + re.sub(r'\s+', ' ', str(e)).strip()[:400]
        finally:
            f.close()
    return done


# --- static contract of the file itself -------------------------------------------------------------

def t(x):
    return tuple(t(i) for i in x) if isinstance(x, list) else x


class Rec(list):
    """Page log that compares equal to the plain lists written in the checks."""
    __hash__ = None

    def __eq__(self, other):
        return t(self) == t(other)


def source_contract(source):
    assert 'export function bindField(input,options={})' in source, 'signature changed'
    assert not re.search(r'^\s*import\b|\bimport\s*\(', source, re.M), 'field.js must not depend on other modules'
    code = re.sub(r'//[^\n]*', '', source)  # comments may name the globals, code may not
    for name in ('window', 'document', 'HTMLInputElement', 'globalThis', 'navigator'):
        assert not re.search(r'\b%s\b' % name, code), 'field.js refers to the global ' + name


# --- checks -----------------------------------------------------------------------------------------

def contract(f):
    assert f.js("typeof bindField") == 'function' and f.js('bindField.length') == 1, 'arity'
    h = f.bind()
    assert f.js('i=>Object.keys(__h[i])', h) == ['destroy'] and f.js('i=>Object.isFrozen(__h[i])', h)
    assert f.js('i=>typeof __h[i].destroy', h) == 'function'
    for bad in ('null', 'undefined', '1', '{}', 'document.createElement("div")', 'document.createElement("textarea")',
                'Object.assign(document.createElement("input"), {type:"number"})',
                'Object.assign(document.createElement("input"), {type:"email"})',
                'Object.assign(document.createElement("input"), {type:"checkbox"})',
                'document.createTextNode("t")'):
        assert f.js('(()=>{try{bindField(%s);return false}catch(e){return e instanceof TypeError}})()' % bad), \
            'accepted ' + bad
    # Wrong callbacks must not touch the binding that already works.
    for bad in ('null', '[]', '{change:1}', '{commit:"enter"}', '{change:null}', '5', '"abc"'):
        assert f.js('(()=>{try{bindField(document.getElementById("a"),%s);return false}catch(e){return e instanceof TypeError}})()' % bad), bad
    # An element-like object without removeEventListener is not accepted either.
    for bad in ('{nodeType:1,tagName:"INPUT",type:"text",addEventListener(){}}',
                'Object.assign(document.createElement("input"),{removeEventListener:null})'):
        assert f.js('(()=>{try{bindField(%s);return false}catch(e){return e instanceof TypeError}})()' % bad), bad
    f.clear()
    f.page.click('#a')
    f.page.keyboard.type('ok')
    f.page.keyboard.press('Enter')
    assert f.log() == [['change', 'o', 'input', False], ['change', 'ok', 'input', False]], f.log()
    f.destroy(h)
    # Either callback may be the only one; the missing one is never called.
    # Any call of a missing callback throws inside a listener and lands here.
    f.js("()=>{window.onerror=(m)=>{__log.push(['error',m]);return true}}")
    f.page.fill('#a','')
    f.clear()
    f.bind('a', change=False, commit=True)
    f.page.keyboard.type('n')
    f.compose('ni')
    f.cdp.send('Input.insertText', {'text': '你'})
    f.page.keyboard.press('Enter')
    f.page.keyboard.press('Tab')
    assert f.log() == [['commit', 'n你', 'keydown', True]], f.log()
    assert f.errors == [], f.errors
    f.bind('b')
    f.page.keyboard.type('q')
    f.page.keyboard.press('Enter')
    assert f.log()[1:] == [['change', 'q', 'input', False]], f.log()
    assert f.errors == [], f.errors


def typing_two_nodes(f):
    ha, hb = f.bind('a'), f.bind('b')
    f.page.click('#a')
    f.page.keyboard.type('ab')
    assert f.log() == [['change', 'a', 'input', False], ['change', 'ab', 'input', False]], f.log()
    f.page.click('#b')
    f.page.keyboard.type('z')
    assert f.log()[-1] == ['change', 'z', 'input', False] and len(f.log()) == 3, f.log()
    assert f.js("document.activeElement===document.getElementById('b')")
    f.destroy(ha);f.destroy(hb)


def node_untouched(f):
    f.bind('d')
    before = f.js("(()=>{const d=document.getElementById('d');return [h.attrs(d),h.track(d).n,d.placeholder,d.getAttribute('data-x')]})()")
    f.page.click('#d')
    f.page.keyboard.type('привет')
    f.page.keyboard.press('Home')
    f.page.keyboard.press('Shift+ArrowRight')
    after = f.js("(()=>{const d=document.getElementById('d');return [h.attrs(d),d.value,d.selectionStart,d.selectionEnd,document.activeElement===d,d.placeholder,d.__proto__===HTMLInputElement.prototype]})()")
    assert before[0] == after[0], (before, after)
    assert after[1:4] == ['привет', 0, 1] and after[4] and after[5] == 'keep me' and after[6], after
    assert f.log() == [['change', c, 'input', False] for c in ('п', 'пр', 'при', 'прив', 'приве', 'привет')], f.log()


def enter_and_modifiers(f):
    h = f.bind('a', commit=True)
    f.page.click('#a')
    f.page.keyboard.type('go')
    f.page.keyboard.press('Enter')
    assert f.log() == [['change', 'g', 'input', False], ['change', 'go', 'input', False],
                       ['commit', 'go', 'keydown', True]], f.log()
    # Synthetic plain Enter is intercepted exactly like the real one.
    assert f.js("(()=>{const e=new KeyboardEvent('keydown',{key:'Enter',cancelable:true,bubbles:true});"
                "document.getElementById('a').dispatchEvent(e);return e.defaultPrevented})()"), 'plain Enter not prevented'
    assert len(f.log()) == 4, f.log()
    for mod in ('Shift', 'Control', 'Alt', 'Meta'):
        f.page.keyboard.press(mod + '+Enter')
        assert len(f.log()) == 4, (mod, f.log())
        assert not f.js("([mod])=>{const e=new KeyboardEvent('keydown',{key:'Enter',[({Control:'ctrl'}[mod]||mod.toLowerCase())+'Key']:true,cancelable:true,bubbles:true});"
                        "document.getElementById('a').dispatchEvent(e);return e.defaultPrevented}", [mod]), mod
    # Holding Enter repeats the keydown: every repeat is prevented, only the first commits.
    f.js("""()=>{const d=document.getElementById('a');window.__held=[];d.addEventListener('keydown',e=>__held.push(e.defaultPrevented))}""")
    f.page.keyboard.down('Enter')
    f.page.keyboard.down('Enter')
    f.page.keyboard.down('Enter')
    f.page.keyboard.up('Enter')
    assert len(f.log()) == 5 and f.js('window.__held') == [True, True, True], (f.log(), f.js('window.__held'))
    # Enter without a commit callback is left entirely to the browser.
    f.destroy(h)
    f.bind('a')
    f.page.keyboard.press('Enter')
    assert len(f.log()) == 5, f.log()
    assert f.js("(()=>{const e=new KeyboardEvent('keydown',{key:'Enter',cancelable:true,bubbles:true});"
                "document.getElementById('a').dispatchEvent(e);return !e.defaultPrevented})()")


def tab_leaves_field(f):
    f.bind('a', commit=True)
    f.page.click('#a')
    f.page.keyboard.type('x')
    f.page.keyboard.press('Tab')
    assert f.log() == [['change', 'x', 'input', False]], f.log()
    assert not f.js("document.activeElement===document.getElementById('a')"), 'Tab was swallowed'


def prevented_disabled_readonly(f):
    f.bind('a', commit=True)
    js = """([how])=>{const d=document.getElementById('a');if(how)d[how]=true
      const r=[h.fire(d,'keydown',{key:'Enter'},true),h.fire(d,'input',{data:'q'},true)]
      if(how)d[how]=false
      __log.push(['w',d.value]);return r}"""
    for how in (None, 'disabled', 'readOnly'):
        f.clear()
        f.js(js, [how])
        assert f.log() == [['w', '']], how
    # The same with the real keyboard, then the field must work again.
    f.clear()
    f.js("document.getElementById('a').disabled=true")
    f.page.evaluate("document.getElementById('a').focus()")
    f.page.keyboard.type('n')
    f.js("document.getElementById('a').disabled=false;document.getElementById('a').readOnly=true")
    f.page.click('#a')
    f.page.keyboard.type('m')
    f.js("document.getElementById('a').readOnly=false")
    f.page.keyboard.type('k')
    f.page.keyboard.press('Enter')
    assert f.log() == [['change', 'k', 'input', False], ['commit', 'k', 'keydown', True]], f.log()


def real_ime(f):
    f.bind('a', commit=True)
    f.js("h.watch(document.getElementById('a'))")
    f.page.click('#a')
    f.compose('ni')
    f.compose('你')
    f.page.keyboard.press('Enter')  # inside the composition
    f.cdp.send('Input.insertText', {'text': '你好'})
    f.page.keyboard.type('!')
    assert f.log() == [['ev', 'compositionstart', ''], ['ev', 'input', 'ni'], ['ev', 'input', '你'],
                      ['ev', 'keydown', None], ['ev', 'keyup', None], ['ev', 'input', '你好'],
                      ['change', '你好', 'compositionend', False], ['ev', 'compositionend', '你好'], ['ev', 'keydown', None],
                      ['change', '你好!', 'input', False], ['ev', 'input', '!'], ['ev', 'keyup', None]], f.log()


def ime_trailing_duplicate(f):
    # Synthetic: browsers that report one extra `input` after compositionend.
    f.bind('a', commit=True)
    r = f.js("""()=>{const d=document.getElementById('a'),o=h.track(d),fire=h.fire
      const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
      fire(d,'compositionstart',{data:''});set('n');fire(d,'input',{data:'n',isComposing:true})
      set('ni');fire(d,'input',{data:'i',isComposing:true});fire(d,'keydown',{key:'Enter',isComposing:true})
      set('你好');fire(d,'compositionend',{data:'你好'})
      const dup=fire(d,'input',{data:'你好'})
      fire(d,'keydown',{key:'!'});set('你好!');const next=fire(d,'input',{data:'!'})
      return {dup:dup.prevented,next:next.prevented,writes:o.n,value:d.value}}""")
    assert f.log() == [['change', '你好', 'compositionend', False], ['change', '你好!', 'input', False]], f.log()
    assert r == {'dup': False, 'next': False, 'writes': 0, 'value': '你好!'}, r


def ime_single_signals(f):
    # Synthetic: each IME signal alone must hold publication and Enter. keyCode 229
    # exists on KeyboardEvent only, so the `input` case carries isComposing alone.
    f.bind('a', commit=True)
    run = """([signal])=>{const d=document.getElementById('a'),fire=h.fire
      const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
      const enter=()=>fire(d,'keydown',{key:'Enter',...(signal==='key'?{keyCode:229}:signal==='event'?{isComposing:true}:signal==='both'?{keyCode:229,isComposing:true}:{})})
      const input=()=>{set((d.value||'')+'x');return fire(d,'input',{data:'x',isComposing:true})}
      if(['key','event','both'].includes(signal)){const e=enter();__log.push(['enter',e.prevented])}
      if(['input'].includes(signal)){const i=input();__log.push(['input',i.prevented])}
      if(signal==='both'){input()}
      set('字');fire(d,'compositionend',{data:'字'});const t=fire(d,'input',{data:'字'})
      __log.push(['trailing',t.prevented]);return d.value}"""
    for signal in ('key', 'event', 'both', 'input'):
        f.clear()
        assert f.js(run, [signal]) == '字'
        kinds = [x[0] for x in f.log()]
        assert kinds.count('change') == 1 and f.log()[kinds.index('change')][1:] == ['字', 'compositionend', False], (signal, f.log())
        assert all(x[1] is False for x in f.log() if x[0] != 'change'), (signal, f.log())


def ime_trailing_must_match(f):
    # Synthetic: only the matching duplicate is swallowed; a different value is a new change.
    f.bind('a')
    f.js("""()=>{const d=document.getElementById('a'),fire=h.fire
      const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
      fire(d,'compositionstart');set('ab');fire(d,'compositionend',{data:'ab'})
      fire(d,'input',{data:'ab'});set('abc');fire(d,'input',{data:'c'})}""")
    assert f.log() == [['change', 'ab', 'compositionend', False], ['change', 'abc', 'input', False]], f.log()


def rebind_replace_destroy(f):
    base = f.listeners("document.getElementById('a')")
    h1 = f.bind('a', commit=True)
    f.page.click('#a')
    f.page.keyboard.type('1')
    f.page.keyboard.press('Enter')
    h2 = f.bind('a', commit=True)
    f.page.keyboard.type('2')
    f.page.keyboard.press('Enter')
    f.destroy(h1)  # the old handle must not disconnect the new callbacks
    f.destroy(h1)  # and may be called again
    f.page.keyboard.type('3')
    assert f.log() == [['change', '1', 'input', False], ['commit', '1', 'keydown', True],
                       ['change', '12', 'input', False], ['commit', '12', 'keydown', True],
                       ['change', '123', 'input', False]], f.log()
    assert f.listeners("document.getElementById('a')") == base + len(TYPES), 'listeners leaked while bound'
    f.destroy(h2);f.destroy(h2)
    f.page.keyboard.type('4')
    f.page.keyboard.press('Enter')
    assert len(f.log()) == 5, f.log()
    assert f.listeners("document.getElementById('a')") == base, 'listeners leaked after destroy'
    for target in ('window', 'document', 'document.body'):
        assert f.listeners(target) == 0, 'global listener on ' + target
    h3 = f.bind('a')
    f.page.keyboard.type('5')
    assert f.log()[-1] == ['change', '12345', 'input', False] and len(f.log()) == 6, f.log()
    f.destroy(h3)


def rebind_during_composition(f):
    # Synthetic: the new callbacks inherit the composition, the old handle is powerless.
    h1 = f.bind('a', commit=True)
    f.js("""()=>{const d=document.getElementById('a'),fire=h.fire
      const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
      fire(d,'compositionstart');set('n');fire(d,'input',{data:'n',isComposing:true})}""")
    assert f.log() == [], f.log()
    h2 = f.bind('a', commit=True)
    f.js("""()=>{const d=document.getElementById('a'),fire=h.fire
      const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
      set('ni');fire(d,'input',{data:'i',isComposing:true});fire(d,'keydown',{key:'Enter',isComposing:true})
      set('你');fire(d,'compositionend',{data:'你'});fire(d,'input',{data:'你'})}""")
    assert f.log() == [['change', '你', 'compositionend', False]], f.log()
    f.destroy(h1)
    f.page.click('#a')
    f.page.keyboard.press('Enter')
    assert f.log()[-1] == ['commit', '你', 'keydown', True] and len(f.log()) == 2, f.log()


def blur_before_compositionend(f):
    # Real: Chromium ends the composition before blur, so the value is published once.
    f.bind('a')
    f.bind('b')
    f.js("h.watch(document.getElementById('a'))")
    f.page.click('#a')
    f.compose('ni')
    f.page.click('#b')
    f.page.keyboard.type('z')
    assert f.log() == [['ev', 'compositionstart', ''], ['ev', 'input', 'ni'], ['change', 'ni', 'compositionend', False],
                       ['ev', 'compositionend', 'ni'], ['ev', 'blur', None], ['change', 'z', 'input', False]], f.log()
    # Synthetic: a browser that blurs without compositionend publishes nothing,
    # and plain typing afterwards is not held by the stale composing flag.
    f.clear()
    f.js("""()=>{const d=document.getElementById('a'),fire=h.fire
      const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
      fire(d,'compositionstart');set('x');fire(d,'input',{data:'x',isComposing:true});fire(d,'blur')
      set('y');fire(d,'input',{data:'y'})}""")
    assert f.log() == [['ev', 'compositionstart', ''], ['ev', 'input', 'x'], ['ev', 'blur', None],
                       ['change', 'y', 'input', False], ['ev', 'input', 'y']], f.log()


def callback_errors(f):
    base = f.listeners("document.getElementById('a')")
    f.js("""()=>{const el=document.getElementById('a')
      window.h1=bindField(el,{change(){throw new Error('boom')},commit(){throw new Error('boom')}})}""")
    f.page.click('#a')
    f.page.keyboard.type('ab')
    f.page.keyboard.press('Enter')
    f.page.keyboard.type('c')
    assert f.errors == ['boom'] * 4, f.errors
    assert f.listeners("document.getElementById('a')") == base + len(TYPES), 'listeners lost or added by exceptions'
    f.js('h1.destroy()')
    assert f.listeners("document.getElementById('a')") == base, 'listeners leaked after exceptions'
    f.bind('a', commit=True)
    f.clear()
    f.page.keyboard.press('Enter')
    assert f.log() == [['commit', 'abc', 'keydown', True]], f.log()
    # A failed rebind leaves the working binding exactly as it was.
    h = f.js('window.__h.length-1')
    before = f.listeners("document.getElementById('a')")
    for bad in ('{commit:1}', '{change:true}', '{change(){},commit:"x"}'):
        assert f.js('(()=>{try{bindField(document.getElementById("a"),%s);return false}catch(e){return e instanceof TypeError}})()' % bad), bad
    assert f.listeners("document.getElementById('a')") == before and f.js('window.__h.length-1') == h
    f.clear()
    f.page.keyboard.press('Enter')
    assert f.log() == [['commit', 'abc', 'keydown', True]], f.log()
    f.destroy(h)
    assert f.listeners("document.getElementById('a')") == base


def search_clear(f):
    f.bind('c')
    f.page.click('#c')
    f.page.keyboard.type('abc')
    assert [x[:2] for x in f.log()] == [['change', 'a'], ['change', 'ab'], ['change', 'abc']], f.log()
    box = f.js("(()=>{const r=document.getElementById('c').getBoundingClientRect();return [r.right,r.top+r.height/2]})()")
    f.clear()
    f.page.mouse.click(box[0] - 9, box[1])
    assert f.log() == [['change', '', 'input', False]], f.log()
    f.page.keyboard.type('d')
    assert f.log()[-1] == ['change', 'd', 'input', False], f.log()


def iframe_input(f):
    assert f.js("""async()=>{const frame=document.createElement('iframe');document.body.append(frame)
      const w=frame.contentWindow,d=w.document;d.write('<input id=i>');d.close()
      const el=d.getElementById('i'),log=window.__iframeLog=[]
      const handle=bindField(el,{change:v=>log.push(['change',v]),commit:v=>log.push(['commit',v])})
      el.focus();return typeof handle.destroy==='function' && el===w.document.activeElement}"""), 'bind inside iframe'
    f.page.keyboard.type('jo')
    f.page.keyboard.press('Enter')
    f.page.keyboard.press('Tab')
    f.page.keyboard.type('k')  # leaves the document: the main page stays untouched
    assert f.log() == [], f.log()
    assert f.js('window.__iframeLog') == [['change', 'j'], ['change', 'jo'], ['commit', 'jo']], f.js('window.__iframeLog')
    assert f.js("(()=>{const d=document.querySelector('iframe').contentDocument;return d.getElementById('i').value})()") == 'jo'



# Synthetic helpers shared by the checks below: set the value without an event, fire.
SYN = """(step)=>{const d=document.getElementById('a'),fire=h.fire
  const set=v=>Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(d,v)
  const r=(0,eval)('('+step+')')({d,fire,set});return [r,__log.slice()]}"""


def syn(f, step):
    return f.js(SYN, step)


def ime_enter_during_composition(f):
    # Synthetic: a plain Enter while a composition is open is the IME's, not ours.
    f.bind('a', commit=True)
    assert syn(f, "({d,fire,set})=>{fire(d,'compositionstart');set('n');fire(d,'input',{data:'n'});return fire(d,'keydown',{key:'Enter'}).prevented}") == [False, []], 'published or committed inside composition'
    assert syn(f, "({d,fire,set})=>{set('你好');fire(d,'compositionend',{data:'你好'});return fire(d,'input',{data:'你好'}).prevented}") == [False, [['change', '你好', 'compositionend', False]]]
    assert syn(f, "({d,fire})=>fire(d,'keydown',{key:'Enter'}).prevented") == [True, [['change', '你好', 'compositionend', False], ['commit', '你好', 'keydown', True]]]


def ime_lone_flag_does_not_stick(f):
    # Synthetic: one flagged event must not hold the plain events that follow.
    # The flagged keydown carries Enter too: with a flag it is the IME's.
    f.bind('a', commit=True)
    for flag in ('keyCode:229', 'isComposing:true'):
        f.clear()
        held = syn(f, "({d,fire})=>fire(d,'keydown',{key:%s}).prevented" % ("'Process'," + flag if 'keyCode' in flag else "'Enter'," + flag))
        assert syn(f, "({d,fire,set})=>{set('');const p=fire(d,'keydown',{key:'Enter'}).prevented;set('k');return [p,fire(d,'input',{data:'k'}).prevented]}") == [[True, False], [['commit', '', 'keydown', True], ['change', 'k', 'input', False]]], (flag, f.log())
        assert held[0] is False, flag
    f.clear()
    assert syn(f, "({d,fire,set})=>{set('x');const a=fire(d,'input',{data:'x',isComposing:true}).prevented;return [a,fire(d,'input',{data:'x'}).prevented]}") == [[False, False], [['change', 'x', 'input', False]]], f.log()


def compositionend_clears_state(f):
    # Synthetic: compositionend closes the composition even when it stays silent.
    f.bind('a', commit=True)
    for how in ('disabled', 'readOnly', 'prevented'):
        f.clear()
        r = syn(f, """({d,fire,set})=>{const how=HOW
          if(how!=='prevented')d[how]=true
          fire(d,'compositionstart');set('n');fire(d,'input',{data:'n',isComposing:true})
          const end=fire(d,'compositionend',{data:'n'},how==='prevented')
          if(how!=='prevented')d[how]=false
          set('m');const next=fire(d,'input',{data:'m'}).prevented
          return [end.prevented,next,fire(d,'keydown',{key:'Enter'}).prevented]}""".replace('HOW', json.dumps(how)))
        assert r == [[how == 'prevented', False, True], [['change', 'm', 'input', False], ['commit', 'm', 'keydown', True]]], (how, r)

def trailing_empty_and_stale(f):
    # Synthetic: the duplicate of an empty composition is swallowed as well, and
    # the same value arriving after another interaction is a new change.
    f.bind('a')
    assert syn(f, "({d,fire})=>{fire(d,'compositionend',{data:''});return fire(d,'input',{data:''}).prevented}") == [False, [['change', '', 'compositionend', False]]], 'empty duplicate published'
    for clears in ("fire(d,'focus')", "fire(d,'pointerdown')", "fire(d,'keydown',{key:'x'})", "fire(d,'blur')"):
        f.clear()
        assert syn(f, "({d,fire,set})=>{set('ab');fire(d,'compositionend',{data:'ab'});%s;fire(d,'input',{data:'ab'})}" % clears) == [None, [['change', 'ab', 'compositionend', False], ['change', 'ab', 'input', False]]], (clears, f.log())
    f.clear()
    assert syn(f, "({d,fire,set})=>{set('ab');fire(d,'compositionend',{data:'ab'});fire(d,'input',{data:'ab'});fire(d,'input',{data:'ab'})}") == [None, [['change', 'ab', 'compositionend', False], ['change', 'ab', 'input', False]]], 'only one duplicate is swallowed'


def enter_repeat_real_form(f):
    # Real: inside a native form the implicit submission must never happen twice.
    f.js("""()=>{const a=document.getElementById('a'),form=document.createElement('form')
      document.body.prepend(form);form.append(a);form.addEventListener('submit',e=>{e.preventDefault();__log.push(['submit'])});return 1}""")
    h = f.bind('a', commit=True)
    f.page.click('#a')
    f.page.keyboard.type('go')
    # Holding Enter: every repeat is prevented, the next press commits again, no submit.
    f.page.keyboard.down('Enter')
    f.page.keyboard.down('Enter')
    f.page.keyboard.down('Enter')
    f.page.keyboard.up('Enter')
    f.page.keyboard.press('Enter')
    assert f.log() == [['change', 'g', 'input', False], ['change', 'go', 'input', False], ['commit', 'go', 'keydown', True],
                       ['commit', 'go', 'keydown', True]], f.log()
    # Without commit the form is left to the browser: one implicit submission.
    f.destroy(h)
    f.bind('a')
    f.clear()
    f.page.keyboard.press('Enter')
    assert f.log() == [['submit']], f.log()


CHECKS = (contract, typing_two_nodes, node_untouched, enter_and_modifiers, tab_leaves_field,
          prevented_disabled_readonly, real_ime, ime_trailing_duplicate, ime_single_signals,
          ime_trailing_must_match, rebind_replace_destroy, rebind_during_composition,
          blur_before_compositionend, callback_errors, search_clear, iframe_input, ime_enter_during_composition, ime_lone_flag_does_not_stick,
          compositionend_clears_state, trailing_empty_and_stale, enter_repeat_real_form)

# Each mutant must be rejected by at least one of the listed checks; the anchor must be present.
MUTANTS = (
    # name, anchor, replacement, checks that must reject it
    ('call-missing-change', 'state.change?.(input.value,event)', 'state.change(input.value,event)', ('contract',)),
    ('duplicate-after-compositionend', 'if(input.value===done) return', 'if(false) return',
     ('ime_single_signals', 'ime_trailing_duplicate', 'ime_trailing_must_match', 'rebind_during_composition')),
    ('publish-ime-intermediate', 'if(event.isComposing===true || state.composing) return', 'if(!state.composing) return',
     ('real_ime', 'rebind_during_composition')),
    ('skip-input-ime-signal', 'if(event.isComposing===true || state.composing) return', 'if(state.composing) return',
     ('ime_single_signals',)),
    ('skip-keydown-ime-flags', 'const ime=event.isComposing===true || event.keyCode===229', 'const ime=false',
     ('ime_single_signals',)),
    ('commit-on-enter-in-composition', 'if(ime || state.composing) return', 'if(ime) return',
     ('ime_enter_during_composition',)),
    ('lone-input-flag-sticks', 'if(event.isComposing===true || state.composing) return',
     'if(event.isComposing===true){state.composing=true;return}\n        if(state.composing) return', ('ime_lone_flag_does_not_stick',)),
    ('lone-keydown-flag-sticks', 'if(ime || state.composing) return',
     'if(ime){state.composing=true;return}\n        if(state.composing) return', ('ime_lone_flag_does_not_stick',)),
    ('silent-compositionend-stays-open', 'state.composing=false\n        state.trailing=input.value',
     'state.composing=!active(event)\n        state.trailing=input.value', ('compositionend_clears_state',)),
    ('empty-duplicate-published', 'if(state.trailing!==null){', 'if(state.trailing){', ('trailing_empty_and_stale',)),
    ('stale-duplicate-focus', 'focus(){state.trailing=null;return}', 'focus(){return}', ('trailing_empty_and_stale',)),
    ('stale-duplicate-pointer', 'pointerdown(){state.trailing=null;return}', 'pointerdown(){return}', ('trailing_empty_and_stale',)),
    ('stale-duplicate-keydown', 'keydown(event){\n        state.trailing=null', 'keydown(event){', ('trailing_empty_and_stale',)),
    ('repeat-enter-not-prevented', 'event.preventDefault()\n        if(!event.repeat)', 'if(!event.repeat) event.preventDefault()\n        if(!event.repeat)',
     ('enter_repeat_real_form', 'enter_and_modifiers')),
    ('commit-on-repeat', 'if(!event.repeat) state.commit(input.value,event)', 'state.commit(input.value,event)',
     ('enter_and_modifiers', 'enter_repeat_real_form')),
    ('prevent-enter-without-commit', 'if(!state.commit) return', '', ('enter_repeat_real_form',)),
    ('stale-destroy-disconnects', 'if(state.owner!==self) return', '', ('rebind_replace_destroy', 'rebind_during_composition')),
    ('ignore-default-prevented', '!event.defaultPrevented && ', '', ('prevented_disabled_readonly', 'compositionend_clears_state')),
    ('keep-listeners-after-destroy', 'input.removeEventListener(type,listener)', 'void listener',
     ('rebind_replace_destroy', 'callback_errors')),
)


def mutants(browser, source, tmp):
    ok = True
    for name, old, new, expected in MUTANTS:
        if source.count(old) < 1:
            print('MUTANT %s: anchor not found' % name)
            ok = False
            continue
        target = Path(tmp) / (name + '.js')
        target.write_bytes(source.replace(old, new).encode('utf-8'))
        failed = {k for k, v in run(browser, source=target.read_text(encoding='utf-8'), selected=expected).items() if v}
        rejected = bool(failed & set(expected))
        print('mutant %-30s %s' % (name, 'rejected by ' + ', '.join(sorted(failed)) if rejected else 'NOT REJECTED'))
        if not rejected:
            ok = False
    return ok


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT
    raw = path.read_bytes()
    source = raw.decode('utf-8')
    assert b'\r' not in raw and raw.endswith(b'\n'), 'field.js must be UTF-8 with LF line ends'
    source_contract(source)
    with tempfile.TemporaryDirectory(prefix='field-binding-') as tmp:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            print('Chromium', browser.version)
            results = run(browser, source)
            for check in CHECKS:
                print('%-5s %s%s' % ('ok' if not results[check.__name__] else 'FAIL', check.__name__,
                                     '' if not results[check.__name__] else ': ' + results[check.__name__]))
            good = not any(results.values())
            if good:
                good = mutants(browser, source, tmp)
            browser.close()
    print('PASS' if good else 'FAIL')
    sys.exit(0 if good else 1)


if __name__ == '__main__':
    main()
