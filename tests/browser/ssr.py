"""Pass the HTML emitted by kanban_min as argv[1]. Requires adjacent alula-js."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

ui = Path(__file__).resolve().parents[2]
alula = ui.parent / "alula-js"
assets = {"/": Path(sys.argv[1]), "/browser.js": ui / "client/browser.js"}
for folder in ("examples/kanban", "fixtures/kanban", "src"):
    for path in (alula / folder).iterdir():
        if path.suffix in {".mjs", ".css", ".html", ".json"}:
            assets["/" + path.relative_to(alula).as_posix()] = path


def serve(route):
    path = assets.get(route.request.url.removeprefix("http://ui.test"))
    if path:
        mime = {".mjs": "text/javascript", ".js": "text/javascript",
                ".html": "text/html", ".css": "text/css", ".json": "application/json"}
        route.fulfill(path=path, content_type=mime[path.suffix])
    else:
        route.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.route("**/*", serve)
    page.goto("http://ui.test/")
    page.evaluate("""async () => {
      const {bind} = await import('/browser.js');
      const {load, start} = await import('/src/index.mjs');
      const decide = load(await (await fetch('/fixtures/kanban/task.json')).json());
      bind(document.body, ({refs, subscribe}) => {
        subscribe('advance', ({el}) => {
          const phase = el.parentElement.dataset.ref;
          const event = phase === 'Todo' ? 'Start' : 'Complete';
          const next = decide(start(phase, event)).name;
          if (next !== 'Deny') refs[next].append(el);
        });
      });
    }""")
    review = page.locator('[data-key="t2"]')
    assert review.text_content() == "<Review>"
    for phase in ("InProgress", "Done", "Done"):
        review.click()
        assert review.evaluate("el => el.parentElement.dataset.ref") == phase
    assert not errors, errors
    print("Nova SSR + bind + Alula.js: OK")
    page.goto("http://ui.test/examples/kanban/board.html")
    first = page.locator('[data-task="clicks"]')
    first.press("s")
    assert first.evaluate("el => Array.from(document.querySelectorAll('.column')).indexOf(el.closest('.column'))") == 1
    first.press("Alt+z")
    assert first.evaluate("el => Array.from(document.querySelectorAll('.column')).indexOf(el.closest('.column'))") == 0
    assert not errors, errors
    print("Alula.js browser example + undo: OK")
    browser.close()
