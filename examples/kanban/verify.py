"""Run against an isolated fresh board, then again with --restarted."""
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

experimental = "--plan300" in sys.argv
url = "http://127.0.0.1:18974/" if experimental else "http://127.0.0.1:18972/"
if "BOARD_PORT" in os.environ:
    url = f"http://127.0.0.1:{int(os.environ['BOARD_PORT'])}/"
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    a, b = browser.new_page(), browser.new_page(viewport={"width":390,"height":844})
    errors, posts = [], []
    for page in (a,b):
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url, timeout=9000)
        assert not errors, errors
        expect(page.locator("button[draggable=true]")).to_have_count(8)
    if experimental:
        client = Path(__file__).with_name("app.mjs").read_text(encoding="utf-8")
        expected = "".join("    " + line for line in client.splitlines(True))
        assert a.request.get(url+"app.mjs").body() == expected.encode()
        # Fetch raw HTML as well, before a browser can repair or move nodes.
        html = a.request.get(url).text()
        assert html.count('data-action="open"') == 8
        assert html.count('class="ui-column"') == 3
        assert html.count('data-nova="board"') == 1
        for key in range(8):
            assert html.count(f'data-key="{key}"') == 1
    def at(page, phase, i):
        return page.locator(f'[data-ref="{phase}"] button[data-key="{i}"]')
    def post(path):
        return a.request.post(url+"drop/"+path, headers={"X-NovaUI":"board"})
    if "--restarted" in sys.argv:
        assert a.request.get(url+"state").text().startswith("2 InProgress InProgress Todo ")
        expect(at(a,"InProgress",1)).to_be_visible()
        print("Persistent state OK")
        sys.exit()
    assert a.request.get(url+"state").text().startswith("0 Todo Todo Todo ")
    assert post("0/0/Complete").status == 409
    assert a.request.post(url+"drop/0/0/Start").status == 404
    a.on("request", lambda r: posts.append(r.url) if r.method == "POST" else None)
    search = b.locator("input")
    search.focus()
    b.evaluate("window.saved = document.querySelector('button[data-key=\"0\"]')")
    at(a,"Todo",0).drag_to(a.locator('[data-ref=Done]'))
    assert not posts
    at(a,"Todo",0).drag_to(a.locator('[data-ref=InProgress]'))
    expect(at(b,"InProgress",0)).to_be_visible()
    assert posts == [url+"drop/0/0/Start"], posts
    expect(search).to_be_focused()
    assert b.evaluate("window.saved === document.querySelector('button[data-key=\"0\"]')")
    assert post("0/2/Start").status == 409
    b.route("**/state",lambda r:r.abort())
    b.route("**/drop/**",lambda r:r.abort())
    at(b,"Todo",2).click()
    b.locator("dialog div button").click()
    expect(at(b,"Todo",2)).to_be_visible()
    b.unroute("**/drop/**")
    at(a,"Todo",1).press("Enter")
    with a.expect_response("**/drop/**") as response:
        a.locator("dialog div button").press("Enter")
    assert response.value.ok
    with b.expect_response("**/drop/**") as response:
        at(b,"Todo",2).click()
        b.locator("dialog div button").click()
    assert response.value.status == 409
    expect(at(b,"Todo",2)).to_be_visible()
    expect(at(b,"InProgress",1)).to_be_visible()
    a.reload()
    expect(at(a,"InProgress",1)).to_be_visible()
    assert not errors, errors
    print("Two contexts, drag, keyboard, focus, rollback, conflict, reload OK")
    browser.close()
