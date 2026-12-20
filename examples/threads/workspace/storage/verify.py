#!/usr/bin/env python3
"""Приёмка journal.mjs в настоящем IndexedDB Chromium (Playwright).

Запуск: python -B examples/threads/workspace/storage/verify.py
Без внешних запросов: одноразовый HTTP на случайном порту 127.0.0.1, всё прочее отсекается.
"""

import asyncio
import http.server
import os
import re
import sys
import tempfile
import threading
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
SOURCE = (HERE / "journal.mjs").read_bytes()
TEXT = SOURCE.decode("utf-8")
PAGE = b"<!doctype html><meta charset=utf-8><title>journal</title>"

# --- статические свойства исходника -------------------------------------

STATIC = {
    "no imports": not re.search(r"(?m)^\s*import\b|\bimport\s*\(|\brequire\(", TEXT),
    "no export besides openIntentJournal": len(re.findall(r"(?m)^export\s", TEXT)) == 1,
    "no network": not re.search(r"\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource", TEXT),
    "no deletion": not re.search(r"deleteDatabase|\.clear\s*\(|\.delete\s*\(", TEXT),
    "success on tx.oncomplete": "tx.oncomplete = () => resolve(true);" in TEXT,
    "store prefix": "'nova-ui-intents:'" in TEXT,
}

# --- JavaScript испытателя ----------------------------------------------

MOUNT = """async ({url, name}) => {
  window.m = await import(url);
  window.j = await m.openIntentJournal(name);
  window.journalName = name;
  window.results = [];
  window.eq = (label, actual, expected) => results.push({
    label, actual, expected, ok: JSON.stringify(actual) === JSON.stringify(expected)});
  window.rejects = async (label, promise) => {
    try { const v = await promise; results.push({label, ok: false, actual: 'resolved ' + v}); }
    catch (e) { results.push({label, ok: true, actual: e.name + ': ' + e.message}); }
  };
}"""

CONTRACT = """async () => {
  eq('API keys', Object.keys(j).sort(), ['close', 'commit', 'read']);
  eq('API frozen', Object.isFrozen(j), true);
  eq('API is a plain object', Object.getPrototypeOf(j), Object.prototype);
  eq('read of missing key', await j.read('missing'), null);
  eq('db name uses prefix', (await indexedDB.databases()).some(d => d.name === 'nova-ui-intents:contract'), true);
  eq('no db without prefix', (await indexedDB.databases()).every(d => d.name.startsWith('nova-ui-intents:')), true);
  const raw = await new Promise((res, rej) => {
    const r = indexedDB.open('nova-ui-intents:contract');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  eq('exactly one store', [...raw.objectStoreNames], ['journal']);
  eq('store has no key generator', raw.transaction('journal').objectStore('journal').autoIncrement, false);
  raw.close();
  for (const bad of ['', null, undefined, 7, {}]) await rejects('name ' + JSON.stringify(bad), m.openIntentJournal(bad));
  const other = await m.openIntentJournal('contract');
  eq('second connection reads the first', await other.read('missing'), null);
  other.close();
  return results;
}"""

VERSIONS = """async () => {
  eq('create missing with 0', await j.commit('k', 0, {n: 1}), true);
  eq('read after create', await j.read('k'), {version: 1, value: {n: 1}});
  eq('create existing with 0', await j.commit('k', 0, {n: 9}), false);
  eq('update with exact version', await j.commit('k', 1, {n: 2}), true);
  eq('stale update', await j.commit('k', 1, {n: 3}), false);
  eq('version ahead of record', await j.commit('k', 5, {n: 3}), false);
  eq('value untouched by refused writes', await j.read('k'), {version: 2, value: {n: 2}});
  eq('missing record with expected 1', await j.commit('absent', 1, {}), false);
  eq('still missing', await j.read('absent'), null);
  eq('update to version 3', await j.commit('k', 2, {n: 3}), true);
  eq('read version 3', await j.read('k'), {version: 3, value: {n: 3}});
  eq('second key', await j.commit('other', 0, {s: 'second'}), true);
  eq('first key independent', await j.read('k'), {version: 3, value: {n: 3}});
  eq('read second key', await j.read('other'), {version: 1, value: {s: 'second'}});
  await rejects('array value', j.commit('arr', 0, [1]));
  eq('array value not stored', await j.read('arr'), null);
  eq('special keys accepted', [await j.commit('__proto__', 0, [1].length === 1 ? {a: 1} : 0), await j.commit('ключ/🔑/ a', 0, {ü: 'β'}), await j.commit(' ', 0, {sp: 1})], [true, true, true]);
  eq('read __proto__', await j.read('__proto__'), {version: 1, value: {a: 1}});
  eq('read unicode key', await j.read('ключ/🔑/ a'), {version: 1, value: {ü: 'β'}});
  eq('key is not normalized', await j.read('ключ/🔑/A'), null);
  await rejects('read empty key', j.read(''));
  await rejects('read non-string key', j.read(1));
  await rejects('read missing key argument', j.read());
  await rejects('commit empty key', j.commit('', 0, {}));
  await rejects('commit null key', j.commit(null, 0, {}));
  for (const bad of [-1, 1.5, '1', NaN, null, undefined, Infinity, true])
    await rejects('commit expected ' + String(bad), j.commit('k', bad, 1));
  await rejects('current is not a function', j.commit('k', 3, {}, null));
  for (const bad of [Number.MAX_SAFE_INTEGER, 2 ** 53, -(2 ** 53)])
    await rejects('commit expected ' + bad, j.commit('k', bad, {}));
  for (const bad of [undefined, null, 1, 'text', true, [1], () => 1, Symbol('s')])
    await rejects('commit value ' + String(bad), j.commit('k', 3, bad));
  eq('empty object is a valid value', await j.commit('shape', 0, {}), true);
  eq('read empty object value', await j.read('shape'), {version: 1, value: {}});
  eq('record intact after invalid arguments', await j.read('k'), {version: 3, value: {n: 3}});
  return results;
}"""

PERMIT = """async () => {
  await j.commit('k', 0, {v: 'v0'});
  let calls = 0;
  eq('current true allows', await j.commit('k', 1, {v: 'v1'}, () => { calls++; return true; }), true);
  eq('current called once', calls, 1);
  let staleCalls = 0;
  eq('stale commit is false', await j.commit('k', 1, {v: 'x'}, () => { staleCalls++; return true; }), false);
  eq('current is not consulted on stale', staleCalls, 0);
  let allowed = false;
  eq('rights revoked before current', await j.commit('k', 2, {v: 'x'}, () => allowed), false);
  eq('record unchanged after revoked', await j.read('k'), {version: 2, value: {v: 'v1'}});
  eq('truthy non-true is refused', await j.commit('k', 2, {v: 'x'}, () => 1), false);
  let permit = false;
  const pending = j.commit('k', 2, {v: 'v2'}, () => permit);
  permit = true;
  eq('current runs after the call returned', await pending, true);
  await rejects('current throws', j.commit('k', 3, {}, () => { throw new RangeError('denied'); }));
  eq('record unchanged after throw', await j.read('k'), {version: 3, value: {v: 'v2'}});
  eq('journal still usable', await j.commit('k', 3, {v: 'v3'}), true);
  return results;
}"""

CLONE = """async () => {
  await rejects('function value', j.commit('fn', 0, {f: () => 1}));
  await rejects('symbol value', j.commit('sym', 0, Symbol('s')));
  eq('nothing stored from failed clones', [await j.read('fn'), await j.read('sym')], [null, null]);
  let getterCalls = 0;
  await rejects('throwing getter', j.commit('getter', 0, {get a() { getterCalls++; throw new Error('boom'); }}));
  eq('throwing getter read exactly once', getterCalls, 1);
  eq('nothing stored after throwing getter', await j.read('getter'), null);
  let plainCalls = 0;
  eq('enumerable getter is read and stored', await j.commit('getter', 0, {get a() { plainCalls++; return 7; }}), true);
  eq('getter read once per commit', plainCalls, 1);
  eq('getter result stored as data', await j.read('getter'), {version: 1, value: {a: 7}});
  const v = {a: {b: 1}, list: [{c: 2}]};
  const pending = j.commit('mut', 0, v);
  v.a.b = 2; v.list.push(3); v.extra = true;
  eq('commit survives caller mutation', await pending, true);
  eq('stored pre-mutation copy', await j.read('mut'), {version: 1, value: {a: {b: 1}, list: [{c: 2}]}});
  const r = await j.read('mut');
  r.value.a.b = 99; r.value.list.length = 0; r.version = 42; r.value = 1;
  eq('read result mutation is isolated', await j.read('mut'), {version: 1, value: {a: {b: 1}, list: [{c: 2}]}});
  const w = {x: 1};
  eq('commit with mutation inside current', await j.commit('mut', 1, w, () => { w.x = 5; return true; }), true);
  eq('copy taken before current', await j.read('mut'), {version: 2, value: {x: 1}});
  const shared = {n: 0};
  await j.commit('a', 0, shared); await j.commit('b', 0, shared);
  (await j.read('a')).value.n = 7;
  eq('records do not alias', (await j.read('b')).value.n, 0);
  eq('round trip of rich value', await j.commit('rich', 0, {map: new Map([['k', 1]]), set: new Set([2]), date: new Date(0), buf: new Uint8Array([3]), big: 4n}), true);
  const rich = (await j.read('rich')).value;
  eq('rich value types', [rich.map.get('k'), rich.set.has(2), rich.date.getTime(), rich.buf[0], String(rich.big)], [1, true, 0, 3, '4']);
  return results;
}"""

# Повреждённые записи пишет испытатель через собственное соединение в отдельной базе.
CORRUPT = """async () => {
  const broken = {zero: 0, frac: 1.5, text: '1', negative: -1, missing: undefined, huge: 2 ** 60};
  const raw = await new Promise((res, rej) => {
    const r = indexedDB.open('nova-ui-intents:corrupt');
    r.onupgradeneeded = () => r.result.createObjectStore('journal');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  window.raw = raw;
  await new Promise((res, rej) => {
    const tx = raw.transaction('journal', 'readwrite');
    for (const [key, version] of Object.entries(broken)) tx.objectStore('journal').put({version, value: 'broken'}, key);
    tx.objectStore('journal').put({version: Number.MAX_SAFE_INTEGER, value: 'edge'}, 'edge');
    tx.oncomplete = res; tx.onabort = () => rej(tx.error);
  });
  window.rawGet = (key) => new Promise((res, rej) => {
    const rq = raw.transaction('journal').objectStore('journal').get(key);
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
  for (const [key, version] of Object.entries(broken)) {
    await rejects('read corrupted ' + key, j.read(key));
    await rejects('create over corrupted ' + key, j.commit(key, 0, {fixed: true}));
    await rejects('update corrupted ' + key, j.commit(key, version, {fixed: true}));
    eq('corrupted ' + key + ' left as is', await rawGet(key), {version, value: 'broken'});
  }
  eq('read version MAX_SAFE_INTEGER', await j.read('edge'), {version: Number.MAX_SAFE_INTEGER, value: 'edge'});
  await rejects('expected MAX_SAFE_INTEGER is refused', j.commit('edge', Number.MAX_SAFE_INTEGER, {fixed: true}));
  eq('edge record left as is', await rawGet('edge'), {version: Number.MAX_SAFE_INTEGER, value: 'edge'});
  eq('missing record with highest allowed expected', await j.commit('fresh', Number.MAX_SAFE_INTEGER - 1, {}), false);
  raw.close();
  return results;
}"""

# Readwrite-запрос в readonly-транзакции завершает её ошибкой; перехват только в испытателе.
READONLY = """async () => {
  await j.commit('k', 0, {v: 1});
  const proto = IDBObjectStore.prototype;
  const native = proto.get;
  let outcome;
  proto.get = function (...args) {
    const request = native.apply(this, args);
    request.addEventListener('success', () => { this.transaction.abort(); });
    return request;
  };
  try { outcome = await j.read('k').then(() => 'resolved', (e) => 'rejected ' + e.name); }
  finally { proto.get = native; }
  eq('read rejects when readonly transaction aborts', outcome.startsWith('rejected'), true);
  proto.get = function () { return native.call(this, {}); };
  try { outcome = await j.read('k').then(() => 'resolved', (e) => 'rejected ' + e.name); }
  finally { proto.get = native; }
  eq('read rejects when the get request fails', outcome, 'rejected DataError');
  eq('read works again afterwards', await j.read('k'), {version: 1, value: {v: 1}});
  return results;
}"""

CLOSE = """async () => {
  await j.commit('k', 0, {v: 'kept'});
  j.close();
  await rejects('read after close', j.read('k'));
  await rejects('commit after close', j.commit('k', 1, 'x'));
  await rejects('create after close', j.commit('new', 0, {}));
  let lateCalls = 0;
  await rejects('commit after close does not read value', j.commit('new', 0, {get a() { lateCalls++; return 1; }}));
  eq('value getter not read after close', lateCalls, 0);
  j.close();
  eq('db not deleted on close', (await indexedDB.databases()).some(d => d.name === 'nova-ui-intents:' + journalName), true);
  window.j = await m.openIntentJournal(journalName);
  eq('reopen reads kept record', await j.read('k'), {version: 1, value: {v: 'kept'}});
  eq('reopen commits', await j.commit('k', 1, {v: 'again'}), true);
  return results;
}"""

AFTER_RELOAD = {
    "permit": "eq('record persists after reload', await j.read('k'), {version: 4, value: {v: 'v3'}})",
    "clone": "eq('copy persists after reload', await j.read('mut'), {version: 2, value: {x: 1}})",
    "close": "eq('record persists after close and reload', await j.read('k'), {version: 2, value: {v: 'again'}})",
}

# Вкладки стартуют одновременно: барьер освободает испытатель, когда обе вкладки на месте.
RACE = """async ({key, expected, value}) => {
  await window.arrive();
  try { return {ok: true, value: await j.commit(key, expected, value)}; }
  catch (e) { return {ok: false, error: String(e)}; }
}"""

READ_RACE = "async () => { const r = await j.read('race'); return {version: r.version, value: r.value}; }"

# Сбой ПОСЛЕ успешного ответа родного put, но до tx.oncomplete: только в испытателе, в памяти.
FAULT = """async () => {
  const proto = IDBObjectStore.prototype;
  const native = proto.put;
  let intercepted = 0;
  proto.put = function (...args) {
    const request = native.apply(this, args);
    intercepted++;
    request.addEventListener('success', () => { this.transaction.abort(); });
    return request;
  };
  let outcome;
  try { outcome = await j.commit('k', 1, {v: 'new'}); }
  catch (e) { outcome = 'rejected ' + e.name; }
  finally { proto.put = native; }
  return {outcome, intercepted, read: await j.read('k')};
}"""


def mutations():
    """Одноразовые копии журнала с устранённой защитой; в репозиторий не пишутся."""
    guard = "if (version !== expected) {"
    secret = "tx.oncomplete = () => resolve(true);"
    put = "store.put({ version: version + 1, value: copy }, key);"
    if guard not in TEXT or secret not in TEXT or put not in TEXT:
        raise SystemExit("journal source changed: mutation anchors not found")
    return {
        "/mutant/no-version-check.mjs": TEXT.replace(guard, "if (false) {"),
        "/mutant/put-success.mjs": TEXT.replace(secret, "").replace(
            put, put[:-1] + ".onsuccess = () => resolve(true);"),
    }


class Handler(http.server.BaseHTTPRequestHandler):
    files = {}

    def do_GET(self):
        body = self.files.get(self.path)
        if body is None:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript; charset=utf-8" if self.path.endswith(".mjs") else "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


class Report:
    def __init__(self):
        self.failed = []
        self.passed = 0

    def check(self, group, label, ok, detail=""):
        if ok:
            self.passed += 1
        else:
            self.failed.append(f"{group}: {label}" + (f" — {detail}" if detail else ""))
            print(f"FAIL {self.failed[-1]}")

    def results(self, group, rows):
        for row in rows:
            self.check(group, row["label"], row["ok"], f"got {row.get('actual')!r}, want {row.get('expected')!r}")

    def done(self):
        print(f"passed {self.passed}, failed {len(self.failed)}")
        return 1 if self.failed else 0


async def open_page(ctx, origin, name, module="/journal.mjs"):
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(origin + "/page.html")
    await page.evaluate(MOUNT, {"url": origin + module, "name": name})
    return page, errors


async def reload(page, name):
    await page.reload()
    await page.evaluate(MOUNT, {"url": page.url.rstrip("/").replace("/page.html", "") + "/journal.mjs", "name": name})


async def race_round(ctx, origin, name, module, key, expected):
    a, b = await open_page(ctx, origin, name, module), await open_page(ctx, origin, name, module)
    pages = [a[0], b[0]]
    values = [{"tab": "a"}, {"tab": "b"}]
    arrived, release = 0, asyncio.Event()

    async def arrive():
        nonlocal arrived
        arrived += 1
        if arrived == 2:
            release.set()
        await release.wait()

    for page in pages:
        await page.expose_function("arrive", arrive)
    commits = await asyncio.wait_for(asyncio.gather(*(p.evaluate(RACE, {"key": key, "expected": expected, "value": v})
                                                         for p, v in zip(pages, values))), 15)
    reads = await asyncio.gather(*(p.evaluate(READ_RACE) for p in pages))
    errors = a[1] + b[1]
    for p in pages:
        await p.close()
    return commits, reads, values, errors


def race_ok(commits, reads, expected_version):
    wins = [i for i, c in enumerate(commits) if c == {"ok": True, "value": True}]
    loses = [i for i, c in enumerate(commits) if c == {"ok": True, "value": False}]
    winner = {"tab": "a"} if wins == [0] else {"tab": "b"}
    return len(wins) == 1 and len(loses) == 1 and all(r == {"version": expected_version, "value": winner} for r in reads)


async def main(profile):
    report = Report()
    for label, ok in STATIC.items():
        report.check("source", label, ok)
    Handler.files = {"/journal.mjs": SOURCE, "/page.html": PAGE, **{k: v.encode() for k, v in mutations().items()}}
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"

    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(
            str(profile / "chromium"), headless=True,
            args=["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--disable-background-networking"])
        ctx.set_default_timeout(15000)
        external = []

        async def route(handler):
            if handler.request.url.startswith(origin + "/"):
                await handler.continue_()
            else:
                external.append(handler.request.url)
                await handler.abort()

        await ctx.route("**/*", route)

        for module in ("/journal.mjs", "/mutant/put-success.mjs"):
            page, errors = await open_page(ctx, origin, "fault" + module, module)
            await page.evaluate("async () => { await j.commit('k', 0, {v: 'old'}); }")
            fault = await page.evaluate(FAULT)
            intact = module == "/journal.mjs"
            tag = "fault" if intact else "mutant put-success"
            report.check(tag, "put was intercepted exactly once", fault["intercepted"] == 1, repr(fault))
            # The intact journal must reject; the mutant trusting put.onsuccess must be caught reporting true.
            report.check(tag, "commit rejects after abort past successful put" if intact else "mutation detected: true reported after aborted put",
                         str(fault["outcome"]).startswith("rejected") if intact else fault["outcome"] is True, repr(fault))
            await reload(page, "fault" + module)
            after = await page.evaluate("async () => (await j.read('k')).value")
            report.check(tag, "old snapshot survives reload", after == {"v": "old"}, repr(after))
            report.check(tag, "no uncaught page errors", not errors, repr(errors))
            await page.close()

        for module, label in (("/journal.mjs", "race"), ("/mutant/no-version-check.mjs", "mutant no-version-check")):
            created = await race_round(ctx, origin, label, module, "race", 0)
            updated = await race_round(ctx, origin, label, module, "race", 1) if label == "race" else None
            ok = race_ok(created[0], created[1], 1) and (updated is None or race_ok(updated[0], updated[1], 2))
            report.check(label, "one true, one false; winner and next version read back in both tabs",
                         ok if label == "race" else not ok,
                         "" if label == "race" else f"commits={created[0]} reads={created[1]} (expected to break)")
            if updated:
                report.check(label, "no uncaught page errors in race tabs", not created[3] + updated[3])

        for name, script in (("contract", CONTRACT), ("versions", VERSIONS), ("corrupt", CORRUPT), ("readonly", READONLY), ("permit", PERMIT), ("clone", CLONE)):
            page, errors = await open_page(ctx, origin, name)
            report.results(name, await page.evaluate(script))
            report.check(name, "no uncaught page errors", not errors, repr(errors))
            await page.close()

        for name, script in (("permit", PERMIT), ("clone", CLONE), ("close", CLOSE)):
            fresh = name + "-reload"
            page, errors = await open_page(ctx, origin, fresh)
            report.results(name, await page.evaluate(script))
            await reload(page, fresh)
            report.results(name + " reload", await page.evaluate("async () => { " + AFTER_RELOAD[name] + "; return results; }"))
            report.check(name, "no uncaught page errors", not errors, repr(errors))
            await page.close()

        report.check("network", "no requests outside the local server", not external, repr(external[:5]))
        await ctx.close()
    server.shutdown()
    return report.done()


if __name__ == "__main__":
    thread = os.environ.get("BB_THREAD_ID", "")
    scratch = Path.home() / ".bb-scratch" / thread
    with tempfile.TemporaryDirectory(prefix="journal-verify-", dir=scratch if thread and scratch.is_dir() else None) as tmp:
        sys.exit(asyncio.run(main(Path(tmp))))
