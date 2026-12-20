"""bindCombobox.destroy on a real Chromium: the aria-activedescendant attribute
is returned to the state its owner had. Needs Playwright with Chromium; no network.
Run: python -B tests/refs/verify.py"""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

client = Path(__file__).resolve().parents[2] / "client"
assets = {"/": "<!doctype html><title>verify</title>", "/combobox.js": client / "combobox.js"}

# Each binding gets its own callbacks, so a stale one is told apart by its counter.
SETUP = """async initial => {
  const {bindCombobox} = await import('/combobox.js')
  const input = document.createElement('input')
  document.body.append(input)
  if (initial !== null) input.setAttribute('aria-activedescendant', initial)
  const make = () => {
    let dismissals = 0
    return {options: {rows: () => ['a'], index: () => 0, move: () => {}, choose: () => {},
      dismiss: () => { dismissals++ }}, count: () => dismissals}
  }
  const {options, count} = make()
  const attrs = () => input.getAttributeNames().map(n => n + '=' + input.getAttribute(n)).sort()
  const has = () => input.hasAttribute('aria-activedescendant')
  const key = k => input.dispatchEvent(new KeyboardEvent('keydown', {key: k, cancelable: true}))
  const run = async () => {
"""

# (name, initial attribute or None, body returning a serialisable result)
REBIND = """
      const first = bindCombobox(input, options)
      first.sync(FIRST_ID)
      const before = {attrs: attrs(), has: has()}
      const other = make()
      if (bindCombobox(input, other.options) !== first) throw Error('implicit owner replacement')
      const next = bindCombobox(input, {...other.options, replace:true})
      const distinct = next !== first
      next.sync('second')
      const afterNext = attrs()
      first.sync('stale')
      const afterStaleSync = attrs()
      first.destroy()
      const afterStaleDestroy = {attrs: attrs(), has: has()}
      key('Escape')
      const afterEscape = [count(), other.count()]
      next.destroy()
      const afterNextDestroy = {attrs: attrs(), has: has()}
      key('Escape')
      return {before, distinct, afterNext, afterStaleSync, afterStaleDestroy,
              afterEscape, afterNextDestroy, afterFinalEscape: [count(), other.count()]}
"""

CHECKS = [
    ("destroy restores the value the attribute had before the binding", "before", """
      const first = bindCombobox(input, options)
      first.sync('option-1')
      const during = attrs()
      first.destroy()
      return {during, after: attrs()}
    """),
    ("destroy removes the attribute when there was none", None, """
      const first = bindCombobox(input, options)
      first.sync('')
      first.destroy()
      return {after: attrs(), has: has()}
    """),
    ("the later write of another owner survives destroy", None, """
      const first = bindCombobox(input, options)
      first.sync('option-1')
      input.setAttribute('aria-activedescendant', 'theirs')
      first.destroy()
      return {after: attrs()}
    """),
    ("a stale destroy leaves the re-bound combobox and its attribute alone", "old", """
      const first = bindCombobox(input, options)
      first.destroy()
      const stale = attrs()
      const next = bindCombobox(input, options)
      next.sync('option-2')
      first.destroy()
      key('Escape')
      return {stale, has: has(), after: attrs(), dismissals: count()}
    """),
    ("the re-bound destroy restores what the first binding left", "old", """
      const first = bindCombobox(input, options)
      first.destroy()
      const next = bindCombobox(input, options)
      next.sync('option-2')
      next.destroy()
      key('Escape')
      return {after: attrs(), dismissals: count()}
    """),
    ("rebinding over an active binding retires the first and restores the value before it", "before",
     REBIND.replace("FIRST_ID", "'first'")),
    ("rebinding over an active binding removes the attribute when there was none", None,
     REBIND.replace("FIRST_ID", "'option-1'")),
    ("rebinding over an active binding restores an initially empty value", "",
     REBIND.replace("FIRST_ID", "'...'")),
]

REBOUND = {"distinct": True, "afterNext": ["aria-activedescendant=second"],
           "afterStaleSync": ["aria-activedescendant=second"],
           "afterStaleDestroy": {"attrs": ["aria-activedescendant=second"], "has": True},
           "afterEscape": [0, 1],
           "afterFinalEscape": [0, 1]}

EXPECTED = [
    {"during": ["aria-activedescendant=option-1"], "after": ["aria-activedescendant=before"]},
    {"after": [], "has": False},
    {"after": ["aria-activedescendant=theirs"]},
    {"stale": ["aria-activedescendant=old"], "has": True,
     "after": ["aria-activedescendant=option-2"], "dismissals": 1},
    {"after": ["aria-activedescendant=old"], "dismissals": 0},
    {**REBOUND, "before": {"attrs": ["aria-activedescendant=first"], "has": True},
     "afterNextDestroy": {"attrs": ["aria-activedescendant=before"], "has": True}},
    {**REBOUND, "before": {"attrs": ["aria-activedescendant=option-1"], "has": True},
     "afterNextDestroy": {"attrs": [], "has": False}},
    {**REBOUND, "before": {"attrs": ["aria-activedescendant=..."], "has": True},
     "afterNextDestroy": {"attrs": ["aria-activedescendant="], "has": True}},
]


def serve(route):
    path = assets.get(route.request.url.removeprefix("http://ui.test"))
    if path is None:
        route.abort()
    elif isinstance(path, str):
        route.fulfill(body=path, content_type="text/html")
    else:
        route.fulfill(path=path, content_type="text/javascript")


def main():
    if len(CHECKS) != len(EXPECTED):
        print(f"FAIL self-check: {len(CHECKS)} checks but {len(EXPECTED)} expectations")
        return 2
    failed = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.set_default_timeout(4000)
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.route("**/*", serve)
        for (name, initial, body), expected in zip(CHECKS, EXPECTED, strict=True):
            page.goto("http://ui.test/")
            try:
                actual = page.evaluate(SETUP + body + "}; return await run() }", initial)
            except Exception as err:  # a raised page error is a failure of this check
                actual = {"raised": str(err).splitlines()[0]}
            if errors or actual != expected:
                failed.append(name)
                print(f"FAIL {name}\n  expected {expected}\n  actual   {actual}\n  errors   {errors}")
            else:
                print(f"ok   {name}")
            errors.clear()
        browser.close()
    print(f"{len(CHECKS) - len(failed)}/{len(CHECKS)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
