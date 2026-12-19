"""Run with BOARD_PORT against a shared approval host using a new snapshot file."""
import os

from playwright.sync_api import expect, sync_playwright


def main():
    url = f"http://127.0.0.1:{int(os.environ['BOARD_PORT'])}/"
    card = 'button[data-card="0"]'
    moved_card = f'[data-phase="InProgress"] {card}'

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        context = browser.new_context()
        proposer, reviewer = context.new_page(), context.new_page()
        pages = (proposer, reviewer)
        for page in pages:
            response = page.goto(url, timeout=10000)
            assert response is not None and response.ok, f"GET {url} failed: {response}"
            expect(page.locator("#version")).to_have_text("Версия 0")
            expect(page.locator(card)).to_be_visible()
            expect(page.locator(moved_card)).to_have_count(0)

        proposer.locator(card).click(timeout=5000)
        dialog = proposer.locator("dialog")
        expect(dialog).to_be_visible()
        dialog.locator("select").select_option("Start", timeout=5000)
        dialog.get_by_role("button", name="Предложить", exact=True).click(timeout=5000)

        approval = reviewer.locator("[data-approval]")
        confirm = approval.get_by_role("button", name="Подтвердить", exact=True)
        cancel = approval.get_by_role("button", name="Отменить", exact=True)
        expect(confirm).to_be_visible()
        expect(cancel).to_be_enabled()
        for page in pages:
            expect(page.locator("#version")).to_have_text("Версия 0")
            expect(page.locator(moved_card)).to_have_count(0)

        if os.environ.get("CHECK_EXTENSION") == "1":
            duration = reviewer.request.get(url + "approvals").json()["deadlines"]["1"]
            with reviewer.expect_response("**/approvals/1/extend") as response:
                approval.get_by_role("button", name="Продлить на минуту", exact=True).click()
            assert response.value.ok
            result = response.value.json()
            assert result["timer_rev"] == duration["timer_rev"] + 1
            assert result["deadline"] > duration["deadline"]
            expect(confirm).to_be_enabled()

        confirm.click(timeout=5000)
        for page in pages:
            expect(page.locator(moved_card)).to_be_visible()
            expect(page.locator("#version")).to_have_text("Версия 1")
        browser.close()


if __name__ == "__main__":
    main()
