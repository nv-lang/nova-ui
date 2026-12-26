"""Report observations for a local export, with no machine-specific pass threshold."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from statistics import median
import sys
from threading import Thread
from time import perf_counter

from playwright.sync_api import sync_playwright, expect
from races import Quiet


def measure(site):
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=site)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                page = browser.new_page(viewport={'width': 1280, 'height': 800})
                cdp = page.context.new_cdp_session(page)

                def heap():
                    cdp.send('HeapProfiler.collectGarbage')
                    return cdp.send('Runtime.getHeapUsage')['usedSize']

                start = perf_counter()
                page.goto(f'http://127.0.0.1:{server.server_port}/')
                cards = page.locator('article')
                expect(cards).to_have_count(3)
                loaded = (perf_counter() - start) * 1000
                initial = heap()
                times = []
                for i in range(20):
                    page.locator('header button').click()
                    field = page.locator('input')
                    field.fill(f'card {i}')
                    start = perf_counter()
                    field.press('Enter')
                    expect(cards).to_have_count(4 + i)
                    times.append(round((perf_counter() - start) * 1000, 2))
                print(json.dumps(dict(chromium=browser.version, bytes=sum(
                    f.stat().st_size for f in site.rglob('*') if f.is_file()),
                    load_ms=round(loaded, 2), js_heap_bytes=[initial, heap()],
                    enter_to_card_ms=times, median_ms=median(times)), indent=2))
                browser.close()
        finally:
            server.shutdown()


if __name__ == '__main__':
    measure(Path(sys.argv[1]).resolve())
