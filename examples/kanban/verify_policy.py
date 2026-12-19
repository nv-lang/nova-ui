"""Exercise BoardInteraction with real browser events, without changing board data."""
import json
import os
from playwright.sync_api import sync_playwright, expect

url = f"http://127.0.0.1:{int(os.environ['BOARD_PORT'])}/"
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    errors, posts = [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("request", lambda r: posts.append(r.url) if r.method == "POST" else None)
    page.goto(url)
    root = page.locator('[data-nova="board"]')
    card = page.locator('button[data-key="0"]')
    expect(root).to_have_attribute('data-phase', 'Ready')
    card.dispatch_event("dragstart", {"dataTransfer": page.evaluate_handle("new DataTransfer()")})
    expect(root).to_have_attribute('data-phase', 'Dragging')
    expect(page.locator('.allowed')).to_have_count(1)
    card.evaluate("el => el.click()")
    expect(page.locator("dialog")).not_to_be_visible()
    card.dispatch_event("dragend")
    expect(root).to_have_attribute('data-phase', 'Ready')
    expect(page.locator('.allowed')).to_have_count(0)
    card.click()
    expect(page.locator("dialog")).to_be_visible()
    page.keyboard.press("Escape")

    # Simulate a write error without letting the request reach the board.
    def reject(route):
        assert root.get_attribute("data-phase") == "Pending"
        card.evaluate("el => el.click()")
        assert not page.locator("dialog").is_visible()
        route.fulfill(status=503, body="write failed")

    page.route("**/drop/**", reject)
    original = card.evaluate("el => el.parentElement.dataset.ref")
    card.click()
    page.locator("dialog div button").first.click()
    expect(page.locator("output")).to_have_text("Ошибка записи")
    expect(root).to_have_attribute('data-phase', 'Ready')
    assert original == card.evaluate("el => el.parentElement.dataset.ref")
    assert len(posts) == 1
    posts.clear()
    page.unroute("**/drop/**", reject)
    page.route("**/drop/**", lambda route: route.abort())

    # Keep exactly the same JS. Deny only Submit in the downloaded tree.
    tree = page.request.get(url + "interaction.json").json()
    fork = next(s for s in tree["states"] if s["name"] == tree["initial"])
    rule = next(r for r in fork["rows"] if '"Submit"' in json.dumps(r))
    rule["to"] = fork["rows"][-1]["to"]
    page.route("**/interaction.json", lambda r: r.fulfill(json=tree))
    page.reload()
    expect(root).to_have_attribute('data-phase', 'Ready')
    card.click()
    page.locator("dialog div button").first.click()
    expect(page.locator("dialog")).not_to_be_visible()
    expect(root).to_have_attribute('data-phase', 'Ready')
    assert not posts and not errors, (posts, errors)
    print("Drag cancellation, blocked dialog and mutated Submit OK")
    browser.close()
