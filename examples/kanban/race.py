"""Three independent clients submitting from a single snapshot. Isolated boards only."""
import asyncio
import os
import sys
from playwright.async_api import async_playwright, expect

BASE = "http://127.0.0.1:18974/" if "--plan300" in sys.argv else "http://127.0.0.1:18973/"
if "BOARD_PORT" in os.environ:
    BASE = f"http://127.0.0.1:{int(os.environ['BOARD_PORT'])}/"


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch()
        pages = [await browser.new_page(viewport={"width": w, "height": 720})
                 for w in (1440, 950, 390)]
        errors = []
        gate = asyncio.Event()
        requests = []
        replies = []

        async def hold(route):
            requests.append(route.request.url)
            if len(requests) == 3:
                gate.set()
            await asyncio.wait_for(gate.wait(), 4)
            await route.continue_()

        async def prepare(page):
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.on("response", lambda r: replies.append(r.status) if "/drop/" in r.url else None)
            await page.route("**/drop/**", hold)
            await page.goto(BASE, timeout=9000)
            await expect(page.locator("button[draggable=true]")).to_have_count(8)
            await expect(page.locator("#version")).to_have_text("Версия 0")
            await page.evaluate("""window.keep = document.querySelector('button[data-key="3"]')""")
            await page.locator('button[data-key="3"]').click()
            await expect(page.locator("dialog div button")).to_have_count(2)

        async def check(page, phase):
            await expect(page.locator("#version")).to_have_text("Версия 1")
            selector = f'[data-ref="{phase}"] button[data-key="3"]'
            await expect(page.locator(selector)).to_have_count(1)
            assert await page.evaluate("s => window.keep === document.querySelector(s)", selector)
            await expect(page.locator(".ui-button")).to_have_count(8)
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")

        await asyncio.gather(*(prepare(page) for page in pages))
        await asyncio.gather(*(page.locator("dialog div button").nth(i % 2).click()
                               for i, page in enumerate(pages)))
        await asyncio.wait_for(gate.wait(), 5)
        assert all(url.startswith(BASE + "drop/0/3/") for url in requests), requests
        assert {url.split("/")[-1] for url in requests} == {"Complete", "Return"}, requests
        for page in pages:
            await expect(page.locator("#version")).to_have_text("Версия 1")
        assert sorted(replies) == [200, 409, 409], replies
        state = (await (await pages[0].request.get(BASE + "state")).text()).split()
        assert state[4] in ("Todo", "Done")
        assert state == ["1", "Todo", "Todo", "Todo", state[4], "InProgress", "InProgress", "Done", "Done"]
        await asyncio.gather(*(check(page, state[4]) for page in pages))
        assert not errors, errors
        print("Three clients converged:", state[4], sorted(replies))
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
