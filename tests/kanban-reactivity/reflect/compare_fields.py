"""Compare two built boards offline. No Nova sources are generated here."""
import argparse
import json
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ORIGIN = "http://127.0.0.1/"
SNAPSHOT = """html => Array.from(new DOMParser().parseFromString(html, 'text/html')
    .querySelectorAll('main section'), lane => {
    const list = lane.querySelector('[data-each]')
    const live = document.querySelector('[data-drop-target="' + lane.dataset.dropTarget + '"]')
    const template = list.querySelector('template').content
    const texts = template.querySelectorAll('[data-item-text]')
    const flags = template.querySelectorAll('[data-item-visible]')
    return {
        phase: lane.dataset.dropTarget,
        key: list.dataset.eachKey,
        filter: [list.getAttribute('data-filter-field-0'),
                 list.getAttribute('data-filter-value-0')],
        title: template.querySelector('h3 [data-item-text]').dataset.itemText,
        next: template.querySelector('.next [data-item-text]').dataset.itemText,
        visible: flags[0].dataset.itemVisible,
        counts: [texts.length, flags.length],
        cards: Array.from(live.querySelectorAll('article'), card => ({
            title: card.querySelector('h3').innerText,
            next: card.querySelector('.next').innerText,
            visible: card.querySelector('[data-item-visible] button').getClientRects().length > 0,
            text: card.innerText
        }))
    }
})"""


def observe(browser, directory, width, swap=False):
    root = directory.resolve(strict=True)

    def serve(route):
        url = route.request.url
        if not url.startswith(ORIGIN):
            return route.abort()
        path = (root / (urlsplit(url).path.lstrip('/') or 'index.html')).resolve()
        if root not in path.parents or not path.is_file():
            return route.abort()
        body = path.read_bytes()
        if swap and path == root / 'index.html':
            title = b'data-item-text="title"'
            label = b'data-item-text="nextLabel"'
            if body.count(title) != 3 or body.count(label) != 3:
                raise ValueError('Expected both string bindings in each lane')
            marker = b'data-item-text="__swap__"'
            if marker in body:
                raise ValueError('Swap marker already present')
            body = body.replace(title, marker).replace(label, title).replace(marker, label)
        mime = 'text/javascript' if path.suffix in ('.js', '.mjs') else mimetypes.guess_type(path)[0]
        route.fulfill(body=body, content_type=mime + '; charset=utf-8')

    context = browser.new_context(viewport={'width': width, 'height': 860}, has_touch=width <= 800)
    try:
        context.route('**/*', serve)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        document = page.goto(ORIGIN)
        expect(page.locator('article')).to_have_count(3)
        result = page.evaluate(SNAPSHOT, document.text())
        if errors or page.evaluate('document.documentElement.scrollWidth > innerWidth'):
            raise RuntimeError(errors or 'Horizontal overflow')
        return result
    finally:
        context.close()


def compare(reference, actual):
    if reference != actual:
        raise ValueError(json.dumps(dict(reference=reference, actual=actual), ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path)
    parser.add_argument('candidate', type=Path, nargs='?')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 390):
            reference = observe(browser, args.baseline, width)
            if [r['phase'] for r in reference] != ['Todo', 'InProgress', 'Done']:
                raise ValueError('Unexpected lanes')
            for lane in reference:
                if (lane['key'], lane['filter'], lane['title'], lane['next'], lane['visible'],
                    lane['counts']) != ('key', ['phase', lane['phase']], 'title', 'nextLabel',
                                        'canReturn', [2, 1]):
                    raise ValueError(lane)
            swapped = observe(browser, args.baseline, width, swap=True)
            if not any(a['cards'] != b['cards'] for a, b in zip(reference, swapped)):
                raise ValueError('Swap did not change rendered cards')
            try:
                compare(reference, swapped)
            except ValueError:
                print(width, 'title/nextLabel swap detected')
            else:
                raise AssertionError('Swap undetected')
            if args.candidate:
                compare(reference, observe(browser, args.candidate, width))
                print(width, 'candidate matches')
            else:
                print(width, 'baseline only')
        browser.close()


if __name__ == '__main__':
    main()
