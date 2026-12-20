"""Chromium scenario of the external consumer: one real send with a picture, a
break before the acknowledgement, a reload, a reconciliation, a second break,
a stale page from an old tab. Every answer and break of the fake recipient is
commanded through the control endpoint. The last line of stdout is a JSON report.

usage: python -B browser_check.py --origin URL --token TOKEN --png NEW_FILE --report DIR
"""
import argparse
import traceback
import base64
import hashlib
import json
import struct
import sys
import time
import urllib.error
import urllib.request
import zlib

from playwright.sync_api import sync_playwright

LIVE = []
ERRORS = []
REQUESTS = []
TEXT = 'Синтетический кадр 🌄 — реплика внешнего клиента'
DRAFT = 'Черновик после обрыва'
# The application stores the Blob, the session checkpoint and the row snapshot in IndexedDB.
# The scenario reads them through the database itself, never through the application.
STORAGE = """async () => {
  const db = await new Promise((ok, no) => {
    const request = indexedDB.open('history-consumer:' + new URLSearchParams(location.search).get('run'))
    request.onsuccess = () => ok(request.result)
    request.onerror = () => no(request.error)})
  const read = (store, key, all = false) => new Promise((ok, no) => {
    const request = db.transaction(store).objectStore(store)[all ? 'getAll' : 'get'](key)
    request.onsuccess = () => ok(request.result)
    request.onerror = () => no(request.error)})
  const pack = async record => {
    if (!record) return null
    const {blob, ...rest} = record
    if (!blob) return {...rest, bytes: null}
    const raw = String.fromCharCode(...new Uint8Array(await blob.arrayBuffer()))
    return {...rest, bytes: btoa(raw)}}
  const history = await read('history', 'collection')
  return {
    outbox: await Promise.all((await read('outbox', undefined, true)).map(pack)),
    receipts: await Promise.all((await read('receipts', undefined, true)).map(pack)),
    session: await read('session', 'delivery'),
    history: history ? {cursor: history.cursor, snapshot: history.snapshot} : null}}"""
VIEW = """() => {
  const port = document.querySelector('#port')
  const top = port.getBoundingClientRect().top + port.clientTop
  const box = [...port.children[0].children].map(node => ({id: node.dataset.id, top: node.getBoundingClientRect().top,
    bottom: node.getBoundingClientRect().bottom})).find(row => row.bottom > top + 1)
  const field = document.querySelector('#text')
  return {anchor: box ? {id: box.id, offset: box.top - top} : null,
    atEnd: port.scrollHeight - port.scrollTop - port.clientHeight <= 1,
    draft: {value: field.value, start: field.selectionStart, end: field.selectionEnd,
      direction: field.selectionDirection},
    focus: document.activeElement.id}}"""
IDB = "async () => { const s = await (" + STORAGE + ")(); return s }"
STATE = "document.querySelector('#status').dataset.state"


def frame():
    """A small real PNG with known bytes."""
    width, height = 48, 32
    raw = b''.join(b'\x00' + b''.join(bytes((x * 5 % 256, y * 8 % 256, (x + y) * 3 % 256))
                                    for x in range(width)) for y in range(height))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


class Fake:
    """Commands to the fake recipient inside the test server."""

    def __init__(self, origin, token, run):
        self.origin, self.token, self.run = origin, token, run
        self.checks = 0

    def call(self, **command):
        request = urllib.request.Request(self.origin + '/control',
                                         data=json.dumps({'run': self.run, **command}).encode(),
                                         headers={'x-control-token': self.token})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            raise AssertionError(f'{self.run}: {command}: {error.code} {error.read().decode()}') from None

    def state(self):
        try:
            with urllib.request.urlopen(self.origin + '/control?run=' + self.run, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            raise AssertionError(f'{self.run}: state: {error.code} {error.read().decode()}') from None

    def wait(self, name, condition):
        """Wait for a server fact and count it as a check."""
        deadline = time.monotonic() + 20
        while True:
            state = self.state()
            if condition(state):
                break
            if time.monotonic() > deadline:
                raise AssertionError(f'{self.run}: timed out waiting for {name}: pending {state["pending"]}, broken {state["broken"]}')
            time.sleep(0.05)
        self.checks += 1
        return state

    def storage(self, page):
        value = page.evaluate(IDB)
        self.checks += 1
        return value


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def watch(page, errors, requests, label):
    LIVE.append(page)
    page.on('pageerror', lambda error: (errors.append(f'{label} pageerror: {error}'), ERRORS.append(str(error))))
    page.on('console', lambda message: errors.append(f'{label} console: {message.text} '
                                                      + str(message.location.get('url', '')))
            if message.type == 'error' else None)
    page.on('request', lambda request: (requests.append((label, request.method, request.url)),
                                          REQUESTS.append((label, request.method, request.url))))
    page.on('requestfailed', lambda request: ERRORS.append(f'{label} failed: {request.url} {request.failure}'))


def journal_count(page, prefix):
    return page.evaluate("p => [...document.querySelectorAll('#journal li')].filter(li => li.textContent.startsWith(p)).length",
                         prefix)


def diagnose(page):
    try:
        return page.evaluate("""sessionStorage.getItem('hc-tab').slice(0, 6) + ': ' + [...document.querySelectorAll('#status, #journal li, #history-note')].map(node => node.textContent).join(' | ')""")
    except Exception as error:
        return f'closed page: {error}'


def scenario(browser, origin, token, run, width, order, png, report):
    fake = Fake(origin, token, run)
    context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block')
    errors, requests = [], []
    a = context.new_page()
    watch(a, errors, requests, 'A')
    url = f'{origin}/?run={run}'
    a.goto(url)
    a.wait_for_function(f"{STATE} === 'Ready'")
    a.locator('#text').press_sequentially(TEXT, delay=5)
    a.locator('input[type=file]').set_input_files(png)
    a.locator('#file-name', has_text='frame.png').wait_for()
    if order == 'ack-first':
        a.locator('#send').click()
    else:
        a.locator('#text').press('Enter')
    sent = fake.wait('the submit', lambda s: len(s['submits']) == 1)['submits'][0]
    tab, temp_id = sent['tab'], sent['tempId']
    # Break one: the recipient has stored the replica, the acknowledgement never arrives.
    fake.call(op='break', kind='submit', tab=tab)
    a.wait_for_function(f"{STATE} === 'Uncertain'")
    replica = fake.state()['stored']['replica']
    stored = fake.wait('stored', lambda s: s['stored'] and s['stored']['replica'] == replica)['stored']
    check(journal_count(a, 'submit → применено') == 1, 'one applied submit')
    keep = fake.storage(a)
    check(len(keep['outbox']) == 1 and base64.b64decode(keep['outbox'][0]['bytes']) == PNG, 'the card keeps the Blob until the acknowledgement')
    check(keep['session']['state'] == 'Uncertain', 'the checkpoint in IndexedDB is Uncertain')
    check(journal_count(a, 'lost → применено') == 1, 'the break is one applied loss')
    # Reload before any acknowledgement: the session resumes from its checkpoint.
    a.reload()
    a.wait_for_function(f"{STATE} === 'Uncertain'")
    fake.wait('the receipt request', lambda s: tab in [p['tab'] for p in s['pending']['receipt']])
    fake.wait('the first history request', lambda s: tab in [p['tab'] for p in s['pending']['history']])
    keep = fake.storage(a)
    check(base64.b64decode(keep['outbox'][0]['bytes']) == PNG and keep['outbox'][0]['tempId'] == temp_id,
          'after the reload the card still holds the same bytes')
    if order == 'ack-first':
        fake.call(op='answer', kind='receipt', tab=tab)
        a.wait_for_function(f"{STATE} === 'Accepted'")
        check(a.locator('#outbox [data-confirmed]').count() == 1, 'the local acknowledgement confirms one card')
        check(a.locator('#history [data-confirmed]').count() == 0, 'no history row is confirmed yet')
        check(journal_count(a, 'receipt → применено') == 1, 'one applied receipt')
        a.reload()
        a.wait_for_function(f"{STATE} === 'Accepted'")
        a.wait_for_function(f"{STATE} === 'Accepted' && document.querySelector('#outbox [data-confirmed]')")
        fake.call(op='answer', kind='history', tab=tab, cursor='start')
        a.wait_for_function(f"document.querySelector('#history li[data-id=\"{replica}\"]')")
    else:
        fake.call(op='answer', kind='history', tab=tab, cursor='start')
        a.wait_for_function(f"document.querySelector('#history li[data-id=\"{replica}\"]')")
        check(a.locator('#history [data-confirmed]').count() == 0, 'a history row alone confirms nothing')
        check('ожидает подтверждения' in a.locator(f'#history li[data-id="{replica}"]').inner_text(), 'the row waits for the receipt')
        a.reload()
        a.wait_for_function(f"{STATE} === 'Uncertain'")
        fake.wait('second receipt request', lambda s: tab in [p['tab'] for p in s['pending']['receipt']])
        fake.call(op='answer', kind='receipt', tab=tab)
        a.wait_for_function(f"{STATE} === 'Accepted'")
        check(journal_count(a, 'receipt → применено') == 1, 'one applied receipt after the second reload')
    check(a.locator('[data-confirmed]').count() == 1, 'exactly one confirmation')
    check(f'доставлено · ID {replica}' in a.locator('#outbox').inner_text() or
          a.locator(f'#history li[data-id="{replica}"][data-confirmed]').count() == 1, 'the confirmation names the permanent id')
    a.wait_for_function(f"document.querySelector('#history li[data-id=\"replica-decoy\"]')")
    check(a.locator('#history li.replica').filter(has_text=TEXT).count() == 2, 'the same text under two ids')
    check(a.locator(f'#history li[data-id="{temp_id}"]').count() == 0, 'the temporary id left the DOM')
    keep = fake.storage(a)
    check([row['id'] for row in keep['history']['snapshot']['rows']] == ['seed-1', replica, 'replica-decoy']
          and [list(pair) for pair in keep['history']['snapshot']['aliases']] == [[temp_id, replica]],
          'the snapshot keeps the alias and both records')
    check(len(keep['receipts']) == 1 and base64.b64decode(keep['receipts'][0]['bytes']) == PNG,
          'the Blob moved to the receipts')
    check(keep['outbox'] == [], 'the outbox is empty after the acknowledgement')
    # Break two: the page with the edit and the tombstone is lost; the reader scrolls and types a draft.
    fake.wait('second page request', lambda s: tab in [p['tab'] for p in s['pending']['history'] if p['cursor'] == 'c1'])
    fake.call(op='break', kind='history', tab=tab, cursor='c1')
    a.wait_for_function("!document.querySelector('#retry').hidden")
    # The old tab opens now, while the first tab waits for the reader: it restores the same
    # Accepted session and the same pages and asks for the next page itself.
    b = context.new_page()
    watch(b, errors, requests, 'B')
    disconnected = order == 'history-first'
    if disconnected:
        # Missing a notification cannot make this tab overwrite the other tab's transaction.
        b.add_init_script("""window.BroadcastChannel = class extends BroadcastChannel {
          constructor(name) { super(name); this.addEventListener('message', e => e.stopImmediatePropagation()) }
        }""")
    b.goto(url)
    b.wait_for_function(f"{STATE} === 'Accepted' && document.querySelector('#history li[data-id=\"{replica}\"]')")
    tab_b = b.evaluate("sessionStorage.getItem('hc-tab')")
    check(b.locator(f'#history li[data-id="{replica}"][data-confirmed]').count() == 1, 'the old tab restores one confirmed record')
    fake.wait('the next page request of the old tab', lambda s: tab_b in [p['tab'] for p in s['pending']['history'] if p['cursor'] == 'c1'])
    # The reader scrolls so that the card is the first visible row; the rows above are out of view.
    a.evaluate(f"const port = document.querySelector('#port'); const row = document.querySelector('#history li[data-id=\"{replica}\"]');"
               "port.scrollTop += row.getBoundingClientRect().top - port.getBoundingClientRect().top - 4")
    a.locator('#text').click()
    a.locator('#text').press_sequentially(DRAFT, delay=5)
    a.locator('#text').press('Home')
    for _ in range(8):
        a.locator('#text').press('Shift+ArrowRight')
    fake.call(op='mutate')
    a.locator('#retry').click()
    a.wait_for_function("document.querySelector('#retry').hidden")
    fake.wait('repeated page request', lambda s: tab in [p['tab'] for p in s['pending']['history'] if p['cursor'] == 'c1'])
    a.locator('#text').focus()
    a.wait_for_function(f"{STATE} && document.activeElement.id === 'text'")
    before = a.evaluate(VIEW)
    check(before['anchor'] and before['anchor']['id'] == replica and not before['atEnd'],
          f'the reader is in the middle of the list: {before}')
    check(a.evaluate("(() => { const port = document.querySelector('#port');"
                     "return [...port.querySelectorAll('li')].filter(li => li.getBoundingClientRect().bottom > port.getBoundingClientRect().top + 1)[0].dataset.id })()") == replica,
          'the anchored card is the first visible row')
    check(before['draft']['value'] == DRAFT and 0 <= before['draft']['start'] < before['draft']['end'] <= len(DRAFT)
          and before['focus'] == 'text', f'the draft, the caret, the selection and the focus are recorded: {before}')
    fake.call(op='answer', kind='history', tab=tab, cursor='c1')
    a.wait_for_function(f"document.querySelector('#history li[data-id=\"{replica}\"][data-revision=\"2\"]')")
    after = a.evaluate(VIEW)
    check(after['anchor']['id'] == before['anchor']['id'] and abs(after['anchor']['offset'] - before['anchor']['offset']) <= 2,
          f'the anchored row keeps its offset: {before} -> {after}')
    check(not after['atEnd'], 'the list does not jump to the tail')
    check(after['draft'] == before['draft'] and after['focus'] == before['focus'], 'the second panel keeps its draft, caret, selection and focus')
    check(a.locator('#history li[data-id="replica-decoy"]').count() == 0, 'the tombstone removed the record from the DOM')
    check('Исправлено получателем' in a.locator(f'#history li[data-id="{replica}"]').inner_text(), 'the edit arrived')
    check(a.locator('#history li.replica').filter(has_text=TEXT).count() == 1, 'one record carries the text')
    # The old tab receives an older answer: the old cursor and the old text.
    if disconnected:
        check(b.locator('#history li[data-id="replica-decoy"]').count() == 1, 'tab B has not seen the deletion')
    if not disconnected:
        fake.call(op='answer', kind='history', tab=tab_b, cursor='c1', view='stale')
        b.locator('#retry').wait_for()
        check('Неверный порядок' in b.locator('#history-note').inner_text(), 'the repeated cursor stops the reader')
        b.locator('#retry').click()
        fake.wait('corrected page after stale cursor', lambda s: any(
            p['tab'] == tab_b and p['cursor'] == 'c1' for p in s['pending']['history']))
    fake.call(op='answer', kind='history', tab=tab_b, cursor='c1', view='late')
    a.wait_for_function("document.querySelectorAll('#journal li').length && [...document.querySelectorAll('#journal li')].filter(li => li.textContent.startsWith('страница от другой вкладки')).length >= 1")
    a.wait_for_function("!document.querySelector('#history li[data-id=\"replica-decoy\"]')")
    check(a.locator('#history li[data-id="replica-decoy"]').count() == 0, 'the stale page does not return the deleted record to the DOM')
    keep = fake.storage(a)
    rows = keep['history']['snapshot']['rows']
    check(sorted(row['id'] for row in rows if not row.get('deleted')) == sorted(['seed-0', 'seed-1', replica, 'seed-3']),
          'the stale page does not return the deleted record to the snapshot')
    check(keep['history']['cursor'] == 'c2', 'a page from another tab does not move the cursor')
    after_stale = a.evaluate(VIEW)
    check(after_stale['anchor'] == after['anchor'] and after_stale['draft'] == before['draft']
          and after_stale['focus'] == 'text', 'the stale page keeps the anchor and the second panel')
    # The late response must merge against the committed page even if no broadcast was observed.
    check(b.evaluate(STATE) == 'Accepted' and b.locator('[data-confirmed]').count() == 1
          and b.locator('#history li[data-id="replica-decoy"]').count() == 0, 'the stale answer does not revive the record in the old tab either')
    # A record from the old tab that repeats the receipt, with the real id or a foreign attempt.
    b.evaluate("message => new BroadcastChannel('history-consumer:' + new URLSearchParams(location.search).get('run')).postMessage(message)",
               {'kind': 'receipt', 'attemptId': sent['attemptId'], 'replica': replica})
    a.wait_for_function("[...document.querySelectorAll('#journal li')].some(li => li.textContent === 'receipt → проигнорировано')")
    check(a.locator('[data-confirmed]').count() == 1, 'the receipt from the old tab does not count again')
    b.evaluate("id => new BroadcastChannel('history-consumer:' + new URLSearchParams(location.search).get('run')).postMessage({kind: 'receipt', attemptId: id, replica: 'replica-999'})",
               'attempt-foreign')
    a.wait_for_function("[...document.querySelectorAll('#journal li')].some(li => li.textContent.startsWith('receipt: чужой адрес'))")
    check(a.evaluate(STATE) == 'Accepted' and a.locator('[data-confirmed]').count() == 1, 'a receipt for another attempt is dropped by its address')
    b.evaluate("([id, text]) => new BroadcastChannel('history-consumer:' + new URLSearchParams(location.search).get('run')).postMessage({kind: 'page', rows: [{id, revision: 9, position: 1, value: {kind: 'replica', attemptId: 'attempt-1', text, attachment: null}}]})",
               [temp_id, TEXT])
    a.wait_for_function("[...document.querySelectorAll('#journal li')].filter(li => li.textContent.startsWith('страница от другой вкладки')).length >= 2")
    check(a.locator(f'#history li[data-id="{temp_id}"]').count() == 0, 'a record under the temporary id does not appear')
    keep = fake.storage(a)
    check(temp_id not in [row['id'] for row in keep['history']['snapshot']['rows']], 'nor does it enter the snapshot')
    check(len(fake.state()['submits']) == 1, 'still one submit')
    # The last reload: everything comes from IndexedDB.
    a.reload()
    a.wait_for_function(f"{STATE} === 'Accepted' && document.querySelector('#history li[data-id=\"{replica}\"][data-revision=\"2\"]')")
    fake.wait('final page request', lambda s: tab in [p['tab'] for p in s['pending']['history'] if p['cursor'] == 'c2'])
    check(a.locator('[data-confirmed]').count() == 1 and a.locator(f'#history li[data-id="{replica}"][data-confirmed]').count() == 1,
          'exactly one confirmed record under the permanent id')
    card = a.locator(f'#history li[data-id="{replica}"]')
    check(TEXT in card.inner_text() and stored['attachment']['sha256'] in card.inner_text(), 'the record shows its own text and file')
    check(card.locator('img').evaluate('img => img.complete && img.naturalWidth === 48'), 'the picture comes from the stored Blob')
    check(a.locator('#history li.replica').filter(has_text=TEXT).count() == 1, 'still one record with the text')
    check(a.locator('#history li[data-id="replica-decoy"]').count() == 0 and a.locator('#history li[data-id="' + temp_id + '"]').count() == 0,
          'neither the deleted nor the temporary record is in the DOM')
    keep = fake.storage(a)
    check(len(keep['receipts']) == 1 and keep['receipts'][0]['replica'] == replica
          and base64.b64decode(keep['receipts'][0]['bytes']) == PNG, 'one receipt holds the Blob with the control bytes')
    check([row['id'] for row in keep['history']['snapshot']['rows'] if row.get('deleted')] == ['replica-decoy'], 'the tombstone is kept')
    check(keep['outbox'] == [] and keep['session']['state'] == 'Accepted', 'the session restores as Accepted')
    sends = [r for r in requests if r[1] == 'POST']
    check(sends == [('A', 'POST', origin + '/api/attempt')], 'exactly one send from the main tab')
    check(not [r for r in requests if r[0] == 'B' and r[1] == 'POST'] and not [r for r in requests if 'receipt' in r[2] and r[0] == 'B'],
          'the old tab neither sends nor asks for a receipt')
    fake.call(op='answer', kind='history', tab=tab, cursor='c2', view='temporary')
    a.locator('#history-note', has_text='загружена целиком').wait_for()
    keep = fake.storage(a)
    check(keep['history']['cursor'] == 'end' and
          all(row['id'] != temp_id for row in keep['history']['snapshot']['rows']),
          'the server cannot revive the temporary row with a late revision either')
    check(a.locator('[data-confirmed]').count() == 1, 'one durable confirmation after the final page')
    card.evaluate("row => row.scrollIntoView({block:'start', behavior:'instant'})")
    a.evaluate("window.scrollTo(0, 0)")
    a.screenshot(path=f'{report}/{order}-{width}.png')
    state = fake.state()
    # The two controlled breaks are the only expected resource errors.
    unexpected = [e for e in errors if not (e.startswith('A console: Failed to load resource')
                 and (origin + '/api/attempt' in e or origin + '/api/history' in e))]
    check(len(errors) - len(unexpected) == 2, f'two resource errors for two breaks: {errors}')
    check(unexpected == [], f'page and console errors: {unexpected}')
    # blob: URLs of the stored pictures stay inside the browser.
    outside = [r for r in requests if not r[2].startswith(origin + '/') and not r[2].startswith('blob:' + origin + '/')]
    check(outside == [], f'requests outside the origin: {outside}')
    context.close()
    return {'name': f'{order}-{width}', 'order': order, 'width': width, 'run': run, 'tab': tab, 'replica': replica,
            'checks': fake.checks, 'send': 'button' if order == 'ack-first' else 'Enter',
            'stored': {'name': stored['attachment']['name'], 'size': stored['attachment']['size'],
                       'sha256': stored['attachment']['sha256'], 'text': stored['text']},
            'server': {'submits': len(state['submits']), 'receipts': state['answered']['receipt'],
                       'broken': sorted(state['broken'])}}


def abort_after_put(page, store):
    page.evaluate("""target => {
      const put = IDBObjectStore.prototype.put
      window.abortCount = 0
      IDBObjectStore.prototype.put = function(...args) {
        const request = put.apply(this, args)
        if (this.name === target) {
          IDBObjectStore.prototype.put = put
          request.addEventListener('success', () => { window.abortCount++; this.transaction.abort() })
        }
        return request
      }
    }""", store)


def interruptions(browser, origin, token):
    """Additional real transactions and reloads, without a server-side resend."""
    results = []

    def open_tab(context, name):
        p = context.new_page()
        p.on('pageerror', lambda error: ERRORS.append(str(error)))
        p.goto(f'{origin}/?run={name}')
        p.wait_for_function(f"{STATE} === 'Ready'")
        return p, p.evaluate("sessionStorage.getItem('hc-tab')")

    def wait_for(fake, tab, kind, cursor=None):
        return fake.wait(kind, lambda s: any(
            v['tab'] == tab and v.get('cursor') == cursor for v in s['pending'][kind]))

    def answer(fake, tab, cursor, view='current'):
        wait_for(fake, tab, 'history', cursor)
        fake.call(op='answer', kind='history', tab=tab, cursor=cursor, view=view)

    context = browser.new_context(service_workers='block')
    fake = Fake(origin, token, 'cursor')
    p, tab = open_tab(context, 'cursor')
    abort_after_put(p, 'history')
    answer(fake, tab, 'start')
    retry = p.locator('#retry')
    retry.wait_for()
    check(p.evaluate('abortCount') == 1 and fake.storage(p)['history'] is None, 'aborted cursor transaction')
    check(p.locator('#history li').count() == 0, 'aborted rows not displayed')
    for bad in ('no-next', 'wrong-index'):
        retry.click()
        answer(fake, tab, 'start', bad)
        retry.wait_for()
        check(fake.storage(p)['history'] is None, 'malformed cursor was not written')
    retry.click()
    answer(fake, tab, 'start')
    answer(fake, tab, 'c1')
    answer(fake, tab, 'c2', 'loop')
    retry.wait_for()
    check(fake.storage(p)['history']['cursor'] == 'c2', 'a cycle leaves the head intact')
    p.reload()
    answer(fake, tab, 'c2')
    p.locator('#history-note', has_text='загружена целиком').wait_for()
    check(fake.storage(p)['history']['cursor'] == 'end', 'the last page commits after reload')
    p.reload()
    p.wait_for_function(f"{STATE} === 'Ready'")
    check(fake.state()['pending']['history'] == [], 'no read after the last page')
    context.close()
    results.append('abort after put, malformed pages, cursor cycle and reload')

    context = browser.new_context(service_workers='block')
    fake = Fake(origin, token, 'race')
    a, first = open_tab(context, 'race')
    b, second = open_tab(context, 'race')
    a.locator('#text').fill(TEXT)
    abort_after_put(a, 'outbox')
    a.locator('#send').click()
    a.locator('#journal', has_text='Запись не завершена').wait_for()
    before = fake.storage(a)
    check(a.evaluate("abortCount") == 1 and not before.get('session') and not before['outbox']
          and not fake.state()['submits'], 'no send before commit')
    a.locator('#send').click()
    stored = wait_for(fake, first, 'submit')['stored']
    a.locator('#text').fill(DRAFT)
    b.locator('#text').fill('Второе сообщение')
    b.locator('#send').click()
    b.wait_for_function(f"{STATE} === 'Sending'")
    check(b.locator('#text').input_value() == 'Второе сообщение', 'the losing writer keeps its draft')
    b.reload()
    wait_for(fake, second, 'receipt')
    b.wait_for_function(f"{STATE} === 'Uncertain'")
    check(fake.storage(a)['session']['state'] == 'Uncertain', 'abandoned Sending becomes Uncertain')
    b.evaluate("""id => new BroadcastChannel('history-consumer:race').postMessage(
        {kind:'receipt', attemptId:id, replica:'untrusted'})""", stored['attemptId'])
    a.wait_for_function(f"{STATE} === 'Uncertain'")
    check(fake.storage(a)['receipts'] == [], 'a broadcast alone is not evidence')
    fake.call(op='answer', kind='receipt', tab=second)
    b.wait_for_function(f"{STATE} === 'Accepted'")
    a.wait_for_function(f"{STATE} === 'Accepted'")
    fake.call(op='break', kind='submit', tab=first)
    a.locator('#journal', has_text='lost → проигнорировано').wait_for()
    check(fake.storage(a)['session']['state'] == 'Accepted' and a.locator('#text').input_value() == DRAFT,
          'late lost cannot undo delivery or clear a newer draft')
    answer(fake, first, 'start', 'decoy')
    a.locator('#history [data-confirmed]').wait_for()
    check(a.locator('#history li.replica').count() == 2 and a.locator('[data-confirmed]').count() == 1
          and a.locator('#history [data-confirmed]').get_attribute('data-id') == stored['replica'],
          'a matching attempt alone never confirms a different row')
    c, _ = open_tab(context, 'another-collection')
    check(c.locator('[data-confirmed]').count() == 0 and fake.storage(c)['history'] is None, 'collection isolation')
    context.close()
    results.append('competing writers, reload while sending, late loss, untrusted notice and decoy')

    for name in ('direct', 'incomplete', 'rollback'):
        context = browser.new_context(service_workers='block')
        fake = Fake(origin, token, name)
        p, tab = open_tab(context, name)
        p.locator('#text').fill(TEXT)
        p.locator('#text').press('Enter')
        wait_for(fake, tab, 'submit')
        if name == 'rollback':
            abort_after_put(p, 'receipts')
        fake.call(op='answer', kind='submit', tab=tab, view=name)
        if name == 'direct':
            p.wait_for_function(f"{STATE} === 'Accepted'")
            check(p.locator('#text').input_value() == '', 'only an unchanged draft clears')
        else:
            p.wait_for_function(f"{STATE} === 'Uncertain'")
            storage = fake.storage(p)
            check(len(storage['outbox']) == 1 and not storage['receipts'], 'a failed receipt keeps its card')
            if name == 'rollback':
                check(p.evaluate('abortCount') == 1, 'receipt transaction aborted after put')
            p.reload()
            wait_for(fake, tab, 'receipt')
            fake.call(op='answer', kind='receipt', tab=tab)
            p.wait_for_function(f"{STATE} === 'Accepted'")
        storage = fake.storage(p)
        check(not storage['outbox'] and len(storage['receipts']) == 1, 'one durable receipt, no duplicate')
        context.close()
        results.append(name)
    check(not ERRORS, f'unexpected errors during fault controls: {ERRORS}')
    return results


def first_screen(browser, origin, report):
    """The page is readable before any JavaScript runs."""
    context = browser.new_context(viewport={'width': 1280, 'height': 800}, java_script_enabled=False,
                                  service_workers='block')
    page = context.new_page()
    page.goto(origin + '/')
    texts = {name: page.locator(selector).inner_text() for name, selector in
             [('title', 'h1'), ('history', '#history-title'), ('reply', '#reply-title'), ('button', '#send'),
              ('notes', '#history'), ('lead', '.lead')]}
    check(page.locator('#send').is_visible() and page.locator('#text').is_visible(), 'controls are visible without JavaScript')
    check('Без JavaScript' in texts['notes'], 'the static note explains the missing script')
    check('Лента реплик' in texts['title'] and 'Ответить' in texts['reply'], 'both panels are titled')
    page.screenshot(path=f'{report}/first-screen.png')
    context.close()
    return texts


def main():
    parser = argparse.ArgumentParser()
    for name in ('origin', 'token', 'png', 'report'):
        parser.add_argument('--' + name, required=True)
    args = parser.parse_args()
    global PNG
    PNG = frame()
    with open(args.png, 'xb') as handle:
        handle.write(PNG)
    with sync_playwright() as playwright:
        # Any host except the loopback fails to resolve: a request outside the origin
        # never reaches a network. The guard itself is checked right after the launch.
        browser = playwright.chromium.launch(args=['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        guard = browser.new_context().new_page()
        guard.goto(args.origin + '/')
        reached = guard.evaluate("fetch('http://outside.invalid/').then(() => 'reached', () => 'blocked')")
        check(reached == 'blocked', 'a request to another host is refused before any contact')
        guard.context.close()
        report = {'firstScreen': first_screen(browser, args.origin, args.report), 'scenarios': []}
        report['interruptions'] = interruptions(browser, args.origin, args.token)
        for width in (1280, 390):
            for order in ('ack-first', 'history-first'):
                try:
                    item = scenario(browser, args.origin, args.token, f'{order}-{width}', width, order,
                                             args.png, args.report)
                except Exception as error:
                    line = traceback.extract_tb(error.__traceback__)[-1].lineno
                    raise AssertionError(f'line {line}: {error}\n' + '\n'.join([diagnose(page) for page in LIVE] + [str(item) for item in ERRORS] + [str(r) for r in REQUESTS if '/api/' in r[2] or r[1] == 'POST'])) from None
                for shared in (LIVE, ERRORS, REQUESTS):
                    shared.clear()
                report['scenarios'].append(item)
        browser.close()
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:  # the report goes to stderr, the exit code is non-zero
        print(f'browser_check.py: {type(error).__name__}: {error}', file=sys.stderr)
        sys.exit(1)
