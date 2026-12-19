"""Run the page from verify.py in Chromium without access to a server."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_content(Path(sys.argv[1]).read_text(encoding="utf-8"))
    expect(page.locator(".ui-column > span")).to_have_text("Settings <&>")
    expect(page.locator(".ui-row span")).to_have_text(["Anna", "Bob"])
    button = page.get_by_role("button")
    expect(button).to_have_text("Save")
    button.press("Enter")
    expect(button).to_have_text("Saved: Anna")
    assert not errors, errors
    browser.close()
    print("SSR, escaping, order and JavaScript callback OK")
