"""Run with Python Playwright, Chromium and an adjacent alula-js checkout."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ui = Path(__file__).resolve().parents[2]
alula = ui.parent / "alula-js"
assets = {"/browser.js": ui / "client/browser.js",
          "/task.json": alula / "fixtures/kanban/task.json"}
assets.update({"/" + p.name: p for p in (alula / "src").glob("*.mjs")})


def serve(route):
    path = route.request.url.removeprefix("http://kanban.test")
    if path == "/":
        route.fulfill(content_type="text/html", body="""
          <section data-nova="board" data-key="a">
            <input data-ref="title">
            <div data-action="parent">
              <section data-nova="card" data-key="b" data-phase="Todo">
                <input data-ref="title" data-action="edit" data-event="input">
                <button data-action="Start">Start</button>
              </section>
            </div>
          </section>""")
    elif path in assets:
        mime = "application/json" if path.endswith(".json") else "text/javascript"
        route.fulfill(path=assets[path], content_type=mime)
    else:
        route.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    page.route("**/*", serve)
    page.goto("http://kanban.test/")
    failures = page.evaluate("""async () => {
      const {bind} = await import('/browser.js');
      const {load, start} = await import('/index.mjs');
      const decide = load(await (await fetch('/task.json')).json());
      const failures = [];
      const check = (ok, msg) => { if (!ok) failures.push(msg) };
      const root = document.body;
      let mounts = 0, cleanups = 0, edits = 0, leaks = 0, decisions = 0;
      function mount(inst) {
        mounts++;
        check(inst.refs.title, 'refs at mount: ' + inst.name);
        inst.subscribe('parent', () => leaks++);
        inst.subscribe('edit', () => edits++);
        inst.subscribe('Start', () => {
          decisions++;
          const out = decide(start(inst.el.dataset.phase, 'Start'));
          inst.el.dataset.phase = out.name;
        });
        return () => cleanups++;
      }
      const [board, card] = bind(root, mount).values();
      const input = board.refs.title, button = card.el.querySelector('button');
      check(input !== card.refs.title && input.parentNode === board.el, 'nested refs');
      card.refs.title.click();
      check(edits === 0, 'click dispatched as input');
      card.refs.title.dispatchEvent(new Event('input', {bubbles:true}));
      check(edits === 1, 'input delivery');
      input.focus();
      input.value = 'draft';
      input.setSelectionRange(1, 3);
      button.click();
      bind(root, mount);
      check(card.el.dataset.phase === 'InProgress' && decisions === 1, 'machine');
      check(mounts === 2 && !leaks, 'nested events or duplicate mount');
      card.el.remove();
      bind(root, mount);
      button.click();
      check(cleanups === 1 && decisions === 1, 'cleanup');
      check(document.activeElement === input && input.value === 'draft' &&
            input.selectionStart === 1 && input.selectionEnd === 3, 'focus and selection');
      return failures;
    }""")
    browser.close()
    assert not failures, failures
    print("Chromium + Alula.js: OK")
