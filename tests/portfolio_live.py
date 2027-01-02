"""One authorized live inventory check; no API token or writes."""
import os
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect

docs = Path(__file__).resolve().parents[1] / "docs"
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(docs)))
Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        options = {"executable_path": os.environ["CHROMIUM_PATH"]} if "CHROMIUM_PATH" in os.environ else {}
        browser = p.chromium.launch(**options)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.goto(f"http://127.0.0.1:{server.server_port}/portfolio.html")
        page.locator("#repo").fill("AmoruccioQ/repo-assistant")
        page.get_by_role("button", name="Add repository").click()
        page.locator("#run").click()
        expect(page.locator(".status")).to_have_text(re.compile(r"^(complete|partial|unavailable)$"), timeout=50000)
        status = page.locator(".status").inner_text()
        score = page.locator(".score").inner_text()
        print(f"Live own-repo inventory: status={status}, score={score}")
        page.screenshot(path="portfolio-live.png", full_page=True)
        assert status == "complete", f"Live API did not return a complete result: {status}"
        assert score == "100/100", f"Expected current own-repository checklist 100, got {score}"
        browser.close()
finally:
    server.shutdown()
    server.server_close()
