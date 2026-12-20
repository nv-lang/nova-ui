"""Playwright checks for client/native-forest.js on a throwaway loopback-only server."""
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]

SCENARIO = r"""
async () => {
  const { nativeForest } = await import('/client/native-forest.js');
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    el.append(...kids);
    return el;
  };
  const button = label => {
    const el = h('button', { class: 'go' }, label);
    el.addEventListener('click', () => { el.dataset.hits = String(+(el.dataset.hits || 0) + 1); });
    return el;
  };
  const row = (id, attrs, ...kids) => h('li', { ...attrs, 'data-id': id }, button(id), ...kids);
  const tree = (...rows) => h('ul', { class: 'root' }, ...rows);
  const nested = (...rows) => h('ul', {}, ...rows);
  const byId = (scope, id) => scope.querySelector(`li[data-id="${id}"]`);
  const kids = li => li.querySelector(':scope > ul');
  const attrs = el => [...el.attributes].map(a => `${a.name}=${a.value}`).sort().join(' ');
  const report = [];
  let host, forest, live, saved = {};
  const check = (name, ok) => report.push([name, !!ok]);
  const apply = (version, root) => {
    const res = forest.update(version, root);
    if (res) { host.replaceChildren(res); live = res; }
    return res;
  };
  const throws = async (name, fn) => {
    const before = [host.firstChild, live && live.outerHTML];
    let error = null;
    try { await fn(); } catch (e) { error = e; }
    check(name + ': throws', error);
    check(name + ': live DOM untouched', before[0] === host.firstChild && before[1] === (live && live.outerHTML));
  };
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { report.push([name + `: raised ${e && e.message}`, false]); }
  };

  document.body.innerHTML = '<main id="host"></main>';
  host = document.querySelector('#host');
  forest = nativeForest({ key: li => li.dataset.id, children: kids });
  check('api shape', typeof forest.update === 'function' && typeof forest.destroy === 'function');

  await step('flip A>B to B>A', async () => {
    const first = tree(row('A', { title: 'a1' }, nested(row('B', { title: 'b1' }))), row('C', {}));
    const res = apply(1, first);
    check('v1 returns the same ul', res === first && host.firstChild === first);
    saved.A = byId(res, 'A'); saved.B = byId(res, 'B'); saved.C = byId(res, 'C');
    check('v1 shape', saved.A && saved.B && saved.C && kids(saved.A) === saved.B.parentElement && saved.C.parentElement === res);

    const dButton = button('D'), eButton = button('E');
    const second = tree(row('B', { title: 'b2', 'aria-expanded': 'true' }, nested(row('A', { title: 'a2' }))),
                        row('C', {}), row('D', { class: 'fresh' }, dButton, nested(row('E', {}, eButton))));
    const aButton = byId(second, 'A').querySelector(':scope > button');
    const bButton = byId(second, 'B').querySelector(':scope > button');
    const out = apply(2, second);
    check('v2 returns the same ul', out === second && host.firstChild === second);
    check('v2 li count', out.querySelectorAll('li').length === 5);
    const a = byId(out, 'A'), b = byId(out, 'B'), c = byId(out, 'C');
    check('reparent reuses li objects', a === saved.A && b === saved.B && c === saved.C);
    check('A now nested under B', kids(b) === a.parentElement && kids(a) === null);
    check('C stays a root', c.parentElement === out);
    check('li attributes come from the new ul', attrs(b) === 'aria-expanded=true data-id=B title=b2' && attrs(a) === 'data-id=A title=a2');
    check('reparented li carries the new button', a.querySelector(':scope > button') === aButton && b.querySelector(':scope > button') === bButton);
    check('fresh buttons kept', [...byId(out, 'D').children].includes(dButton) && [...byId(out, 'E').children].includes(eButton));
    aButton.click(); bButton.click(); dButton.click(); eButton.click();
    check('handlers fire after one call', aButton.dataset.hits === '1' && bButton.dataset.hits === '1' && dButton.dataset.hits === '1' && eButton.dataset.hits === '1');
    saved.D = byId(out, 'D'); saved.E = byId(out, 'E');
  });

  await step('deletion', async () => {
    const third = tree(row('B', { title: 'b3' }), row('D', { class: 'fresh' }));
    const out = apply(3, third);
    check('v3 returns the same ul', out === third && host.firstChild === third);
    check('removed A and E detached', !saved.A.isConnected && !saved.E.isConnected && !out.contains(saved.A) && !out.contains(saved.E));
    check('survivors reused', byId(out, 'B') === saved.B && byId(out, 'D') === saved.D && kids(saved.B) === null);
    const fourth = tree(row('D', { class: 'fresh' }));
    check('v4 returns the same ul', apply(4, fourth) === fourth && fourth.querySelectorAll('li').length === 1 && !saved.B.isConnected);
  });

  await step('stale version', async () => {
    const stale = tree(row('B', {}));
    check('stale returns null', apply(3, stale) === null);
    check('stale leaves live DOM', host.firstChild === live && byId(live, 'D') === saved.D && !stale.contains(saved.D) && !stale.isConnected);
  });

  await step('duplicate key on different levels', () => throws('duplicate', () =>
    apply(5, tree(row('X', {}, nested(row('Y', {}), row('X', {})))))));

  await step('invalid key', () => throws('invalid key', () =>
    apply(6, tree(row('D', {}), h('li', {}, h('button', {}, 'nope'))))));

  await step('destroy', async () => {
    forest.destroy();
    await throws('update after destroy', () => forest.update(7, tree(row('D', {}))));
  });
  return report;
}
"""


class Assets(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}

    def log_message(self, *args):
        pass


def check_loopback(ok, name):
    print(('ok   ' if ok else 'FAIL ') + name)
    if not ok:
        raise SystemExit(1)


def main():
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Assets, directory=str(ROOT)))
    check_loopback(server.server_address[0] == '127.0.0.1', 'server binds loopback only')
    url = f'http://127.0.0.1:{server.server_address[1]}'
    foreign = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.on('request', lambda r: foreign.append(r.url) if not r.url.startswith(url) else None)
            page.goto(url + '/examples/threads/')
            page.set_default_timeout(30000)
            report = page.evaluate(SCENARIO)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    check_loopback(not foreign, f'no non-loopback requests {foreign}')
    for name, ok in report:
        print(('ok   ' if ok else 'FAIL ') + name)
    failed = [name for name, ok in report if not ok]
    print(f'{len(report) - len(failed)}/{len(report)} passed')
    raise SystemExit(1 if failed else 0)


if __name__ == '__main__':
    main()
