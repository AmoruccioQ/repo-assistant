# Repo Assistant

A small, read-only maintenance assistant for public software repositories. Identify common project hygiene gaps and generate a prioritized, actionable report without requiring a cloud account.

**Status:** experimental v0.2.0. Contributions and feedback are welcome.

## Browser dashboard

A static, responsive dashboard is included in [docs/](docs/). It accepts a public GitHub repository URL, displays seven weighted maintenance checks and exports a Markdown improvement plan. The sample audit is clearly labeled and works without network requests.

Run locally:

```bash
python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open http://127.0.0.1:8000 in your browser. Live checks make direct, unauthenticated requests to the GitHub REST API. GitHub Pages can serve the same directory without a backend. No private repositories, tokens or source content are requested.

## Quick start

Requires Python 3.10+; no Python packages to install.

```bash
python repo_assistant.py .
python repo_assistant.py /path/to/repository --output report.md
python repo_assistant.py /path/to/repository --format json
python repo_assistant.py --github AmoruccioQ/repo-assistant
python repo_assistant.py --github https://github.com/OWNER/REPO --format json
```

On Windows, use `py -3` instead of `python` if necessary. Run from the directory containing the script, or provide its full path.

## Features

- Audits a local folder or public GitHub default-branch inventory.
- Calculates a transparent, weighted readiness score and prioritizes improvements.
- Checks for basic maintenance documents, conventional tests, GitHub Actions and .gitignore.
- Flags possible broken relative links in local Markdown documentation only.
- Produces Markdown or JSON with priorities and stable finding codes.
- Never executes project code, changes repository files, or creates GitHub issues.
- Writes reports only when requested and refuses to overwrite existing files.

## Optional local AI

If Ollama is already installed and running, with a model downloaded, use:

```bash
ollama list
python repo_assistant.py . --ollama-model YOUR_INSTALLED_MODEL
```

Only issue codes, generic finding labels, priorities and a file count are sent to the local Ollama server. Source code, filenames and repository name are not sent. If the model is offline the normal report is still returned. Model recommendations are untrusted suggestions; review them yourself.

## Readiness scoring

| Practice | Points |
|---|---:|
| Root README | 20 |
| Root license file | 20 |
| Contribution guide | 10 |
| Security policy | 10 |
| GitHub Actions workflow | 15 |
| Conventional test files | 20 |
| Root .gitignore | 5 |

This measures file presence only, not code quality, security, license validity, test coverage, ecosystem importance, or desirability. If a limited inventory leaves checks unknown, no numeric score is shown. Remote audits do not read Markdown contents; local audits additionally inspect relative links. Public API requests can be rate-limited; retry later.

## Limitations

This is a heuristic audit, not a vulnerability scanner. It does not inspect test quality, verify licenses, parse all Markdown syntax or verify external URLs. Repositories with unusual layouts may trigger false positives. The audit caps traversal at 20,000 files and reads up to 100 Markdown files of at most 256 KiB each. Symlinks are skipped. Do not run against directories that untrusted processes can modify concurrently.

## Testing

```bash
python -m unittest discover -s tests -v
node --test tests/web.test.mjs
```

For the optional browser smoke test, install Playwright and Chromium, then run `python tests/browser_smoke.py`. GitHub Actions is configured to run it.

See [CHANGELOG.md](CHANGELOG.md) for changes and [README.ru.md](README.ru.md) for Russian instructions. See [CONTRIBUTING.md](CONTRIBUTING.md) for development and [SECURITY.md](SECURITY.md) for security reporting. Licensed under [MIT](LICENSE).
