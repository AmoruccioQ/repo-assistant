"""Optional browser smoke test: python -m pip install playwright; python -m playwright install chromium."""
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect


def main():
    docs = Path(__file__).resolve().parents[1] / "docs"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(docs)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 960})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))

            def api(route):
                url=route.request.url
                if "/git/blobs/" in url:
                    data={"encoding":"base64","content":"IyBUT0RPCg=="}
                elif "/git/trees/" in url:
                    data={"tree":[{"type":"blob","path":"README.md","size":7,"sha":"a"*40}],"truncated":False}
                else:
                    data={"private":False,"default_branch":"main"}
                route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(data))

            page.route("https://api.github.com/**", api)
            page.goto(f"http://127.0.0.1:{server.server_port}")
            expect(page.locator('#score')).to_have_text('65')
            page.locator("#filter").select_option("fail")
            assert page.locator("#checks li").count() == 3
            with page.expect_download() as download:
                page.locator("#download").click()
            assert download.value.suggested_filename == "repo-assistant-report.md"
            page.locator("#repo").fill("AmoruccioQ/repo-assistant")
            page.locator("#submit").click()
            expect(page.locator('#score')).to_have_text('20', timeout=15000)
            assert page.locator("#result-title").inner_text() == "AmoruccioQ/repo-assistant"
            page.locator("#review-file").click()
            expect(page.locator("#source-findings")).to_contain_text("Maintenance marker")
            draft=page.locator("#source-findings a").get_attribute("href")
            assert "/issues/new?" in draft
            page.locator("#example").click()
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.locator("html").evaluate("(el) => el.scrollWidth <= window.innerWidth")
            assert not errors, errors
            browser.close()
        print("Browser smoke checks passed.")
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
