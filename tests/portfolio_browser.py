"""Optional browser smoke test; mocked GitHub API, no live customer data."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

docs = Path(__file__).resolve().parents[1] / "docs"
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(docs)))
Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        options = {"executable_path": os.environ["CHROMIUM_PATH"]} if "CHROMIUM_PATH" in os.environ else {}
        browser = p.chromium.launch(**options)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        state = {"truncated": False, "license": True, "rate": False, "requests": 0}
        def mock(route):
            state["requests"] += 1
            url = route.request.url
            headers = {"Access-Control-Allow-Origin": "*"}
            if state["rate"]:
                route.fulfill(status=429, headers={**headers,"Retry-After":"120","Access-Control-Expose-Headers":"Retry-After"}, json={})
            elif "/git/trees/" in url:
                paths = ["README.md"] + (["LICENSE"] if state["license"] else [])
                route.fulfill(headers=headers, json={"truncated": state["truncated"], "tree":[{"path":x,"type":"blob"} for x in paths]})
            else:
                route.fulfill(headers=headers, json={"private":False,"default_branch":"main"})
        page.route("https://api.github.com/**", mock)
        page.goto(f"http://127.0.0.1:{server.server_port}/portfolio.html")
        page.locator("#repo").fill("owner/test")
        page.get_by_role("button", name="Add repository").click()
        page.locator("#run").click()
        page.get_by_text("40/100").wait_for()
        page.screenshot(path="portfolio-desktop.png", full_page=True)
        page.set_viewport_size({"width": 390, "height": 844})
        page.screenshot(path="portfolio-mobile.png", full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.set_viewport_size({"width": 1280, "height": 900})
        state["license"] = False
        page.get_by_role("button", name="Check", exact=True).click()
        page.get_by_text("Change: -20 · 1 regressions · 0 improvements").wait_for()
        page.reload()
        page.get_by_text("20/100").wait_for()
        state["truncated"] = True
        page.locator("#run").click()
        page.get_by_text("Incomplete inventory; retry to confirm").wait_for()
        assert page.locator(".score").inner_text()=="—"
        with page.expect_download() as download:
            page.locator("#csv").click()
        assert download.value.suggested_filename == "repo-assistant-portfolio.csv"
        state["rate"] = True
        page.locator("#run").click()
        page.get_by_text("Check unavailable: rate-limit").wait_for()
        page.locator("#cooldown").wait_for(state="visible")
        assert page.locator("#run").is_disabled()
        count = state["requests"]
        page.reload()
        page.locator("#cooldown").wait_for(state="visible")
        assert page.locator("#run").is_disabled()
        assert page.get_by_role("button", name="Check", exact=True).is_disabled()
        assert state["requests"] == count
        page.set_viewport_size({"width": 390, "height":844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator("#clear").click()
        assert page.locator("#tracked").inner_text()=="0"
        assert page.locator("#cooldown").is_visible()
        assert state["requests"] == count
        assert not errors, errors
        browser.close()
        print("Portfolio browser smoke passed: mocked audit, regression, persistence, partial, rate limit, CSV, mobile and clear.")
finally:
    server.shutdown()
    server.server_close()

