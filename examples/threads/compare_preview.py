"""Chromium comparisons against the unchanged Canopus application modules."""
from functools import partial
from io import BytesIO
from pathlib import Path
import tempfile
import threading

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
from verify_canopus import AssetServer, Assets
from verify_create import page, build as build_reference, ERRORS
from verify_source import compare


class Pair:
    def __init__(self, browser, url, width):
        self.width = width
        self.pages = [page(browser, url, width, mode) for mode in ('original', 'candidate')]
        self.count = 0

    def step(self, name, run, check=None):
        snapshots, screens = [], []
        for p in self.pages:
            p.bring_to_front()
            if isinstance(run, str):
                p.evaluate(run)
            else:
                run(p)
            p.mouse.move(1, 1)
            p.evaluate("""async()=>{
              await document.fonts.ready
              await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
            }""")
            snapshots.append(p.evaluate('lab.state()'))
            screens.append(p.screenshot(animations='disabled', caret='hide'))
        assert not ERRORS, ERRORS
        compare((self.width, name), *snapshots)
        if screens[0] != screens[1]:
            delta = ImageChops.difference(*(Image.open(BytesIO(s)).convert('RGBA').convert('RGB')
                                            for s in screens))
            assert not delta.getbbox(), (self.width, name, delta.getbbox(), delta.getextrema())
        if check:
            assert check(snapshots[0]), (self.width, name, {k:v for k,v in snapshots[0].items()
                                                          if k not in ('side', 'content')})
        self.count += 1

    def finish(self):
        for p in self.pages:
            p.close()
        print(self.width, self.count, 'matching steps, DOM, pixels, focus, scroll and calls')
        return self.count


def run_browser(build, run):
    with tempfile.TemporaryDirectory() as path:
        root = Path(path)
        build_reference(root)
        build(root/'preview'/'novaui')
        with AssetServer(('127.0.0.1', 0), partial(Assets, directory=root)) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                url = f'http://127.0.0.1:{server.server_port}/preview/novaui/'
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(args=['--disable-gpu', '--disable-threaded-scrolling',
                                                       '--disable-partial-raster'])
                    try:
                        run(browser, url)
                    finally:
                        browser.close()
                assert not ERRORS, ERRORS
            finally:
                server.shutdown()
