# Portfolio Monitor (experimental preview)

Use a static local server from the repository root:

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open http://127.0.0.1:8000/portfolio.html. Add up to five public GitHub repositories you own or are authorized to review. Run individual or sequential checks manually. The existing audit module performs two read-only public GitHub API inventory requests per successful check without credentials. This preview does not request individual source files or AI services.

Only complete inventory results get a score. The score represents seven file-presence rules, not confirmed quality or security. Compare only consecutive complete results for the same repository and scoring version. Unknown, inaccessible, and partial results are not zero. A rate-limit response stops the remaining batch. The two latest attempts and repository names are stored in a separate browser local-storage key; use Clear local data to delete them. Markdown and CSV exports include coverage and timestamp. No account, tracking, scheduling, paid plan, private repo access, or server-side storage is implemented. This is an early test of the multi-repository workflow, not a released commercial product.

## Tests

```sh
node --test tests/web.test.mjs tests/portfolio.test.mjs
# Optional browser smoke test (Playwright and Chromium installed):
python tests/portfolio_browser.py
# Or set CHROMIUM_PATH to your Chromium executable.
```

The browser smoke uses mocked API responses; it is not proof of live-GitHub availability. The single-repository dashboard is unchanged.
