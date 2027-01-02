"""Optional browser smoke test: python -m pip install playwright; python -m playwright install chromium."""
import json
import base64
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
                manifest=b'{"dependencies":{"demo":"^1.0.0","pinned":"1.0.0"}}\n'
                if "/pulls/42/files?" in url:
                    data=[{"filename":".github/workflows/demo.yml","status":"modified"},{"filename":"src/a.py","status":"modified","patch":"@@ -1 +4 @@\n-old\n+eval(value)"}]
                elif "/pulls/42" in url:
                    data={"changed_files":2}
                elif "/git/blobs/" in url:
                    data={"encoding":"base64","content":base64.b64encode(manifest).decode() if url.endswith("e"*40) else base64.b64encode(b"const x = 1;\n").decode() if url.endswith("f"*40) else "IyBUT0RPCg=="}
                elif "/git/ref/heads/" in url:
                    data={"object":{"type":"commit","sha":"a"*40}}
                elif "/git/commits/" in url:
                    head=url.endswith("a"*40)
                    data={"parents":[{"sha":"b"*40}] if head else [],"tree":{"sha":("c" if head else "d")*40}}
                elif "/git/trees/" in url:
                    data={"tree":[{"type":"blob","mode":"100644","path":"README.md","size":7,"sha":"a"*40}],"truncated":False}
                    if "/git/trees/main?" in url and "/other/repo/" not in url:
                        data["tree"].append({"type":"blob","mode":"100644","path":"package.json","size":len(manifest),"sha":"e"*40})
                        data["tree"].append({"type":"blob","mode":"100644","path":"src/clean.js","size":13,"sha":"f"*40})
                    if "/other/repo/" in url or "d"*40 in url:
                        data["tree"].append({"type":"blob","mode":"100644","path":"LICENSE","size":3,"sha":"b"*40})
                else:
                    data={"private":False,"default_branch":"main"}
                route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(data))

            def osv(route):
                body=route.request.post_data_json
                assert body["package"]=={"name":"pinned","ecosystem":"npm"}
                data={"vulns":[{"id":"OSV-TEST-1","affected":[{"package":{"name":"pinned","ecosystem":"npm"},"ranges":[{"type":"SEMVER","events":[{"fixed":"1.2.3"}]}]}]}]} if body["version"]=="1.0.0" else {}
                route.fulfill(status=200,content_type="application/json",headers={"Access-Control-Allow-Origin":"*"},body=json.dumps(data))
            page.route("https://api.github.com/**", api)
            page.route("https://api.osv.dev/**",osv)
            page.route("**/api/config",lambda route:route.fulfill(status=200,content_type="application/json",body=json.dumps({"enabled":True,"provider":"ollama","token":"fixture"})))
            def advice(route):
                body=route.request.post_data_json
                assert body["consent"] is True and set(body["tasks"][0])=={"id","category","code","priority"}
                route.fulfill(status=200,content_type="application/json",body=json.dumps({"suggestions":[{"id":body["tasks"][0]["id"],"recommendation":"Mock model advice","verification":"Review the result"}]}))
            page.route("**/api/advice",advice)
            page.goto(f"http://127.0.0.1:{server.server_port}")
            expect(page.locator('#score')).to_have_text('65')
            expect(page.locator('#usage-summary')).to_have_text('Off')
            page.locator('#usage-enable').click()
            expect(page.locator('#usage-summary')).to_contain_text('Audits returned: 0')
            page.locator("#filter").select_option("fail")
            assert page.locator("#checks li").count() == 3
            with page.expect_download() as download:
                page.locator("#download").click()
            assert download.value.suggested_filename == "repo-assistant-report.md"
            page.locator("#repo").fill("AmoruccioQ/repo-assistant")
            page.locator("#submit").click()
            expect(page.locator('#score')).to_have_text('20', timeout=15000)
            assert page.locator("#result-title").inner_text() == "AmoruccioQ/repo-assistant"
            expect(page.locator("#usage-summary")).to_contain_text("Audits returned: 1")
            with page.expect_download() as usage_download:
                page.locator("#usage-export").click()
            usage_payload=json.loads(usage_download.value.path().read_text())
            assert usage_payload["counts"]["auditsReturned"]==1 and usage_payload["counts"]["reportDownloads"]==0
            assert "AmoruccioQ" not in json.dumps(usage_payload)
            page.locator("#usage-reset").click()
            expect(page.locator("#usage-summary")).to_have_text("Off")
            page.locator("#review-file").click()
            expect(page.locator("#source-findings")).to_contain_text("Maintenance marker")
            draft=page.locator("#source-findings a").get_attribute("href")
            assert "/issues/new?" in draft
            expect(page.locator("#pilot-feedback")).to_have_attribute("href","https://github.com/AmoruccioQ/repo-assistant/issues/new?template=feedback.yml")
            page.locator("#source-file").select_option("src/clean.js")
            page.locator("#review-file").click()
            expect(page.locator("#source-findings .source-empty")).to_be_visible()
            assert page.locator("#source-findings .source-empty").evaluate("(el) => getComputedStyle(el).display === 'block'")
            page.locator("#source-file").select_option("README.md")
            page.locator("#review-deps").click()
            expect(page.locator("#dep-result")).to_contain_text("Review unpinned version")
            expect(page.locator("#dep-result")).to_contain_text("demo")
            page.locator("#workflow-osv").check()
            page.locator("#workflow-source").check()
            page.locator("#run-workflow").click()
            expect(page.locator("#workflow-tasks")).to_contain_text("Review known advisory matches")
            expect(page.locator("#workflow-status")).to_contain_text("Prioritized tasks")
            page.locator("#workflow-filter").select_option("high")
            assert page.locator("#workflow-tasks li").count()>=1
            page.locator("#workflow-filter").select_option("all")
            expect(page.locator("#ai-run")).to_be_disabled()
            page.locator("#ai-consent").check()
            page.locator("#ai-run").click()
            expect(page.locator("#workflow-tasks")).to_contain_text("Mock model advice")
            with page.expect_download() as workflow_download:
                page.locator("#download-workflow").click()
            assert workflow_download.value.suggested_filename=="repo-assistant-plan.json"
            page.locator("#scan-security").click()
            expect(page.locator("#security-result")).to_contain_text("OSV-TEST-1")
            expect(page.locator("#security-result")).to_contain_text("1.2.3")
            page.locator("#verify-candidate").click()
            expect(page.locator("#candidate-status")).to_contain_text("No returned matches")
            page.locator("#prepare-patch").click()
            expect(page.locator("#patch-preview")).to_contain_text('"pinned":"1.2.3"')
            with page.expect_download() as patch_download:
                page.locator("#download-patch").click()
            assert patch_download.value.suggested_filename=="repo-assistant-fix.patch"
            with page.expect_download() as pr_download:
                page.locator("#download-pr-draft").click()
            assert pr_download.value.suggested_filename=="repo-assistant-pr.md"
            with page.expect_download() as security_download:
                page.locator("#download-security").click()
            assert security_download.value.suggested_filename=="repo-assistant-security.json"
            page.locator("#security-filter").select_option("unknown")
            expect(page.locator("#security-result")).to_contain_text("No results for this filter")
            page.locator("#security-filter").select_option("all")
            page.locator("#pr-number").fill("42")
            page.locator("#review-pr").click()
            expect(page.locator("#pr-result")).to_contain_text("Review workflow changes")
            expect(page.locator("#pr-result")).to_contain_text("Review test coverage")
            expect(page.locator("#pr-result")).to_contain_text("Review added dynamic evaluation")
            page.locator("#check-changes").click()
            expect(page.locator("#changes-result")).to_contain_text("Add an open-source license")
            expect(page.locator("#changes-result")).to_contain_text("40/100 → 20/100")
            page.set_viewport_size({"width":390,"height":844})
            assert page.locator("html").evaluate("(el) => el.scrollWidth <= window.innerWidth")
            page.locator("#language").select_option("ru")
            expect(page.locator("#changes-result")).to_contain_text("Удалено")
            expect(page.locator("#dep-result")).to_contain_text("Проверить диапазон версий")
            expect(page.locator("#workflow-status")).to_contain_text("Приоритетные задачи")
            expect(page.locator("#security-result")).to_contain_text("Версии с исправлениями")
            expect(page.locator("#pr-result")).to_contain_text("Проверить изменения workflow")
            page.locator("#language").select_option("en")
            page.set_viewport_size({"width":1280,"height":960})
            with page.expect_download() as download:
                page.locator("#download-html").click()
            assert download.value.suggested_filename == "repo-assistant-report.html"
            assert page.locator("#history-list .history-entry").count()==1
            page.locator("#repo").fill("other/repo")
            page.locator("#submit").click()
            expect(page.locator("#score")).to_have_text("40")
            expect(page.locator("#comparison")).to_contain_text("+20")
            assert page.locator("#history-list .history-entry").count()==2
            page.locator("#language").select_option("ru")
            expect(page.locator("h1")).to_contain_text("Готов ли")
            expect(page.locator("#comparison")).to_contain_text("баллов")
            page.locator("#theme").select_option("dark")
            expect(page.locator("html")).to_have_attribute("data-theme","dark")
            page.reload()
            expect(page.locator("html")).to_have_attribute("lang","ru")
            expect(page.locator("html")).to_have_attribute("data-theme","dark")
            assert page.locator("#history-list .history-entry").count()==2
            page.locator("#history-list .history-entry").first.click()
            expect(page.locator("#score")).to_have_text("40")
            expect(page.locator("#result-kind")).to_have_text("Сохранённый аудит")
            page.locator("#clear-history").click()
            assert page.locator("#history-list .history-entry").count()==0
            page.locator("#example").click()
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.locator("html").evaluate("(el) => el.scrollWidth <= window.innerWidth")
            page.screenshot(path="mobile-preview.png",full_page=True)
            page.set_viewport_size({"width":1280,"height":960})
            page.locator("#theme").select_option("light")
            page.screenshot(path="desktop-preview.png",full_page=True)
            assert not errors, errors
            browser.close()
        print("Browser smoke checks passed.")
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
