"""Run against a fresh isolated review board. This test changes two cards."""
import os
from playwright.sync_api import sync_playwright, expect

url = f"http://127.0.0.1:{int(os.environ['BOARD_PORT'])}/"
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    a = browser.new_page()
    b = browser.new_page(viewport={"width":390,"height":844})
    errors, writes = [], []
    for page in (a,b):
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.goto(url)
        expect(page.locator("#review")).to_be_enabled()
    assert a.request.get(url+"state").text().startswith("0 Todo Todo Todo ")
    a.on("request", lambda r: writes.append(r.url) if r.method == "POST" else None)
    a.locator("#review").click()
    board = a.locator('[data-nova="board"]')
    dialog = a.locator("dialog")
    card = a.locator('button[data-key="0"]')
    def select():
        card.click()
        dialog.locator("div button").first.click()
        expect(board).to_have_attribute("data-review","Waiting")
        expect(dialog.locator(".primary")).to_be_visible()

    select()
    a.evaluate("window.old = document.querySelector('dialog .primary')")
    a.keyboard.press("Escape")
    expect(board).to_have_attribute("data-review","Ready")
    select()
    a.evaluate("window.old.click()")
    expect(dialog).to_be_visible()
    dialog.get_by_text("Отменить",exact=True).click()
    expect(board).to_have_attribute("data-review","Ready")
    assert not writes
    select()
    dialog.locator("form button").click()
    expect(board).to_have_attribute("data-review","Ready")
    select()
    a.evaluate("window.old = document.querySelector('dialog .primary')")
    b.locator('button[data-key="1"]').click()
    b.locator("dialog div button").first.click()
    expect(a.locator("#version")).to_have_text("Версия 1")
    expect(dialog).not_to_be_visible()
    a.evaluate("window.old.click()")
    assert not writes
    card.drag_to(a.locator('[data-ref="InProgress"]'))
    expect(board).to_have_attribute("data-review","Waiting")
    expect(dialog).to_be_visible()
    assert not writes
    with a.expect_response("**/drop/**") as response:
        dialog.locator(".primary").evaluate("button => { button.click(); button.click() }")
    assert response.value.ok
    expect(b.locator('[data-ref="InProgress"] button[data-key="0"]')).to_be_visible()
    assert writes == [url+"drop/1/0/Start"], writes
    expect(board).to_have_attribute("data-phase","Ready")

    # Change only the AST. Confirm now returns to Ready without an answer.
    tree = a.request.get(url+"move.json").json()
    waiting = next(s for s in tree["states"] if s["name"]=="Waiting")
    confirm, cancel = waiting["rows"]
    confirm["to"], cancel["to"] = cancel["to"], confirm["to"]
    a.route("**/move.json", lambda route: route.fulfill(json=tree))
    a.reload()
    a.locator("#review").click()
    select()
    dialog.locator(".primary").click()
    expect(board).to_have_attribute("data-review","Ready")
    expect(dialog).not_to_be_visible()
    assert writes == [url+"drop/1/0/Start"] and not errors, (writes,errors)
    print("Move: cancel, stale approval, concurrent change, drag, double confirm and AST mutation OK")
    browser.close()
