# Repo Assistant

A small, read-only maintenance assistant for public software repositories. Identify common project hygiene gaps and generate a prioritized, actionable report without requiring a cloud account.

**Status:** v1.0.0 — supervised maintenance assistant. Contributions and feedback are welcome.

[**Try the live dashboard**](https://amoruccioq.github.io/repo-assistant/) · [Release v1.0.0](https://github.com/AmoruccioQ/repo-assistant/releases/tag/v1.0.0) · [Русский](README.ru.md) · [Live walkthrough](DEMO.md) · [Share feedback](https://github.com/AmoruccioQ/repo-assistant/issues/new?template=feedback.yml)

![Repo Assistant v1.0.0 on a live public Express.js repository: 80/100 maintenance readiness and workflow controls, Russian UI](docs/media/express-audit.jpg)

### Try it in one minute

1. Open the [dashboard](https://amoruccioq.github.io/repo-assistant/) (no account or API key).
2. Enter a public repository you manage or are authorized to review.
3. Run the maintenance workflow, choose the optional checks and inspect the prioritized tasks. Export the plan as JSON or the inventory report as Markdown.
4. Tell us whether the results were useful via the [feedback form](https://github.com/AmoruccioQ/repo-assistant/issues/new?template=feedback.yml).

### Why this exists

Small open-source projects often need a lightweight way to spot missing maintenance practices, organize review work, and keep changes human-supervised. Repo Assistant combines these checks into one reproducible workflow. Optional model advice is available from a loopback-only server; the public dashboard performs deterministic checks. This is a newly released project, and independent usage and feedback are still being gathered. Optional local usage counters are disabled by default. When enabled, they count page loads, returned live audits (including partial results), workflow plans and non-sample inventory report export actions in that browser. No telemetry is sent, no IDs or repository names are stored in these counters, and the user can clear them or voluntarily share the downloaded totals. These self-reported counts are not unique visitor statistics.

**Evidence:** [ten live public workflow runs and automated tests](TESTING.md), [screenshots from a live run](DEMO.md), and [GitHub Actions](https://github.com/AmoruccioQ/repo-assistant/actions). These are test results, not evidence of adoption.

For any security-oriented review, use repositories and data you own or have permission to review. Do not submit secrets or unpublished vulnerability details to public issues.

## Version 1.0.0

- Unified public dashboard with a priority filter, localized model advice and bounded PR added-line review.
- Local web AI gateway for Ollama or OpenAI; API credentials stay in the server environment. The public GitHub Pages dashboard remains free and deterministic.
- Python YAML repair for the explicitly selected `yaml.load(..., Loader=yaml.Loader/UnsafeLoader)` pattern: proposes a SafeLoader change, checks the AST and Git preimage, and requires manual approval/application. Custom YAML tags may break; run project tests.
- PR review now examines up to 20 visible eligible Python/JS/TS file patches, at most 32 KiB per patch, reporting up to 30 added-line heuristics with destination path and line. Missing, partial and unsupported patches are not cleared. This is not whole-diff or data-flow analysis; raw patch contents are never sent to the model.
- Ten real public repositories audited; see [verification results](TESTING.md).

### Local web AI

Run the checked-out project with Python 3.11+ and Git:

```bash
python web_server.py
# Or, if Ollama is installed and MODEL already available:
python web_server.py --ollama-model MODEL
# OpenAI: first set OPENAI_API_KEY in the local server environment.
python web_server.py --openai-model MODEL --allow-cloud
```

Open http://127.0.0.1:8765 on the same computer. Analyze a public repository, run the workflow, then explicitly consent and request AI advice. Select a model supported by your provider; OpenAI API usage may incur charges separately from ChatGPT. The browser submits up to 20 allowlisted task IDs, categories, codes and priorities; the server supplies fixed titles, not source, paths, package names or PR patches. The output is validated and attached only to existing tasks. No API key is sent to the browser. The server listens only on loopback, checks Host, Origin and an ephemeral session token, caps request size and serializes model calls. Do not expose this development server to the internet; it has no multi-user authentication or production hosting. A phone cannot access another computer's loopback server. Static GitHub Pages remains usable without AI. Live model availability depends on the user's configured provider; tests mock model calls.

## Previous: v0.9.0 — supervised agent workflow

One workflow combines repository readiness, dependency and npm lockfile review, explicitly selected source files, optional OSV and PR review, and first-parent regressions. The prioritized queue has up to 100 evidence-based tasks, explicit stage coverage and a downloadable plan.

The [dashboard](https://amoruccioq.github.io/repo-assistant/) provides a free, deterministic workflow without a model or API key. The CLI adds optional model advice, explicit per-task approval, verified patch preparation and post-application checks:

```bash
python agent.py plan --repository . --review-file src/example.py --changes --output plan.json
python agent.py plan --github OWNER/REPO --osv --pull-request 42 --output public-plan.json
# Choose a supported task ID from plan.json. For dependency fixes add --candidate VERSION:
python agent.py prepare --plan plan.json --task RA-TASK_ID --approve --output-dir proposed-fix
# Review PR.md and fix.patch, apply manually on a separate branch, and run project tests.
python agent.py verify --receipt proposed-fix/receipt.json --repository .
```

The prepare stage re-reads the exact file, rejects stale input and checks the original rule or re-queries OSV before proposing a supported patch. It generates a patch, PR draft and receipt, not a commit. Verification compares the current file SHA-256 with the prepared postimage; optional `--osv` re-queries the candidate. It does not execute target tests, verify the updated lockfile or guarantee safety. The browser plan is a separate report format, not an executable CLI plan; open the relevant audit panel to examine a task. Only CLI local checkout mode supports `--changes`; public commit comparison is available on the dashboard.

Optional model advice (CLI only):

```bash
python agent.py plan --repository . --ollama-model MODEL --output local-ai-plan.json
# Set OPENAI_API_KEY in your local environment; then explicitly authorize the cloud call:
python agent.py plan --repository . --openai-model MODEL --allow-cloud-plan --output cloud-ai-plan.json
```

Select an available model yourself. The cloud API may incur charges. The model receives only up to 20 task IDs, categories, codes, titles and priorities, not raw source, file paths or dependency names; its response is schema-validated advice for existing tasks only. It cannot approve, execute, write, or add findings. An unavailable model leaves the deterministic plan intact. Only the existing constrained TLS and exact dependency repair rules are supported. GitHub Actions deep audits also include a prioritized queue, with no model call by default. See [testing and limits](TESTING.md).

## Previous: v0.8.0

- **Review-only patches:** after an OSV fixed candidate is re-queried with no returned matches, generate a minimal manifest patch for a uniquely identified exact direct declaration. Browser preview, downloadable Git patch and PR draft with manual application steps. The local CLI checks the patch with Git against an isolated copy of the exact original file. The browser validates structure and replay only.
- **Selected-file source repair:** local CLI proposes enabling TLS verification for one explicitly selected requests verify=False literal in supported Python source, validates the AST and Git patch against the preimage. This changes behavior and may require trusted CA configuration; run project tests.
- **Broader npm inventory:** parse root package-lock.json or npm-shrinkwrap.json version 2/3, up to 2 MiB and 3,000 standard registry package occurrences, including transitive entries. Skip aliases, linked/local/custom registry sources and unsupported formats. Direct exact declarations take priority; duplicate package/version pairs are queried once.
- **Batched OSV browsing:** select a page of up to 24 exact versions, with page and coverage information. Pages are separate scans, not aggregated clearance.

```bash
# Examine root lockfile (no network lookup)
python repo_assistant.py . --lockfile-audit
# Query another batch
python repo_assistant.py --github OWNER/REPO --osv --osv-page 2
# After selecting an actual OSV-listed candidate shown in a scan:
python repo_assistant.py --github OWNER/REPO --osv --osv-verify npm PACKAGE VERSION --patch-output fix.patch
# Local Python source repair at the exact line containing verify=False:
python repair.py src/example.py --repository . --line 42 --output fix.patch
```

Review the patch before applying it. The CLI requires Git for patch checks. Patch generation only supports UTF-8 LF files ending in a newline and unambiguous exact declarations. npm lockfile updates are not synthesized: regenerate and review them using your normal package manager before committing. There is no installation, target-code execution, automatic Git write, model-generated patch or automatic PR submission. No-match OSV responses and successful syntax/patch checks do not imply compatibility or security. Tests of the target project remain the maintainer's responsibility. For a source fix, only the local CLI supports the targeted requests rule; the dashboard focuses on dependency patches.

## Previous: v0.7.0

- **Known-vulnerability lookup** using the [OSV API](https://google.github.io/osv.dev/post-v1-query/): explicitly opt in to querying up to 24 distinct exact direct npm/PyPI versions from root package.json and requirements.txt.
- Security dashboard with checked/omitted version counts, advisory links, filters, reported fixed-version candidates and a candidate re-check. Export a standalone JSON report; no result is a declaration of repository safety.
- CLI and reusable Action support opt-in OSV queries; existing automatic audits remain offline by default. Only package names, ecosystems and versions are sent, which may include private package identifiers when used locally. No raw manifest text, credentials or source code is sent to OSV.
- Expanded selected-file security heuristics: Python AST rules for pickle, YAML loader, temporary-file creation and TLS context; limited line-based JavaScript/Python checks in the browser.

```bash
python repo_assistant.py . --osv
python repo_assistant.py --github OWNER/REPO --osv --format json
python automation.py --repository . --output-dir ./audit-output --osv
# After choosing an actual candidate shown in the report:
python repo_assistant.py --github OWNER/REPO --osv --osv-verify npm PACKAGE VERSION
```

For the [workflow template](examples/maintenance-audit.yml), set osv: true only if you explicitly consent to external lookup. The --osv flag implicitly enables supported manifest inspection. In v0.7.0, OSV only covered submitted exact direct versions. v0.8.0 adds supported npm lockfile versions, without resolving ranges or other ecosystems. Responses exceeding the limit, timeouts, malformed records and pagination are marked unavailable or partial; no absence-based safety conclusion. A returned fixed event can refer to another release branch; select an appropriate version after reviewing the advisory and release notes, then re-check it. No installation or automatic code changes occur. Read [TESTING.md](TESTING.md) for live verification details.

## Previous: v0.6.0

- Dependency hygiene review for root `package.json` and `requirements.txt` in the [dashboard](https://amoruccioq.github.io/repo-assistant/) and CLI. Distinguishes exact pins, ranges and direct sources; checks conventional JavaScript lockfile presence. Raw specifications/URLs are not included in reports.
- Public pull request review by number: first 100 changed-file entries, priority-ranked workflow/dependency/test/removal observations; patch contents are not displayed or passed to models. Renames are classified by destination; an incomplete response suppresses absence-based findings.
- Optional deep GitHub Action audit of tracked manifests and changed-file categories, enabled for this repository.
- Python selected-file AST observations for dynamic evaluation, shell invocation and certificate verification settings. Optional AI advice focuses on remediation and verification tests; model output is not automatically applied.

```bash
python repo_assistant.py . --dependency-audit
python repo_assistant.py --github OWNER/REPO --dependency-audit --pull-request 42
python automation.py --repository . --output-dir ./audit-output --deep
```

The dependency review reads only supported root manifests, up to 128 KiB per file and 500 declarations per manifest. The v0.6.0 dependency hygiene mode does not resolve dependency graphs, lockfile contents, conditional requirements or included files, and does not query a vulnerability database (use the new opt-in OSV mode). Version pinning is a reproducibility signal, not a security guarantee. The PR review reads public GitHub API metadata (the API can include patches, which are discarded); it is not a diff-level source review. Results are session-only in the browser, not stored or included in existing snapshot exports. CLI and Action exports include the new sections. No credentials, installs, issue creation, source execution or automatic fixes are required.

## Previous: v0.5.0

- [Live dashboard](https://amoruccioq.github.io/repo-assistant/): compare the latest default-branch commit against its first parent, with added/removed/modified file counts, score changes and draft issues for confirmed regressions.
- Reusable GitHub Action and [workflow template](examples/maintenance-audit.yml): run on pushes, weekly or manually. Pin the action to a reviewed full commit SHA and install it in your own repository.
- Markdown and JSON artifacts, a GitHub Actions job summary and optional failure on confirmed checklist regressions. No source contents are read or executed by this audit.

### Automated audit

Requires Git and Python 3.10+. Run the following in a Git checkout (use a new or empty report directory):

```bash
python automation.py --repository . --output-dir ./audit-output
```

By default, compares HEAD with its first parent. Use `--base` and `--head` with full commit SHAs for another range; a shallow checkout must contain both commits. Set `--fail-on-regression` to exit 2 for a confirmed present-to-missing criterion. A weekly scheduled run checks the latest commit, not the entire week; GitHub schedules may be delayed or disabled. Incomplete inventories do not produce definitive file counts or missing-file claims. File renames count as removal and addition; executable-mode changes count as modifications. This is a checklist, not a security or full code review.

## Previous: v0.4.0

- English and Russian dashboard with persisted light, dark or system theme.
- Up to 20 live audit snapshots stored in your device's browser; no source contents, file paths or tokens are stored. Clear history at any time. Browser storage may be unavailable or removed.
- Side-by-side comparison of two saved snapshots, criterion by criterion; unknown scores are never treated as zero.
- Localized Markdown and standalone, print-friendly HTML reports.
- Expanded source checks for potential conflict markers, debug stops and empty exception handlers. Python CLI also uses the current interpreter's parser for syntax observations (no execution).
- UI smoke tests exercise language, theme, history, comparison, export and mobile viewport.

## Browser dashboard

A static, responsive dashboard is included in [docs/](docs/). It accepts a public GitHub repository URL, displays seven weighted maintenance checks and exports a Markdown improvement plan. The sample audit is clearly labeled and works without network requests.

Run locally:

```bash
python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open http://127.0.0.1:8000 in your browser. Live checks make direct, unauthenticated requests to the GitHub REST API. GitHub Pages can serve the same directory without a backend. Private repositories and tokens are not requested. A public file is downloaded only when you explicitly select it for review.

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

## Selected-file review

The browser dashboard offers line-based checks on one explicitly selected public source or documentation file. It can open a prefilled GitHub issue draft for a finding; you decide whether to submit it. The report includes the selected-file observations, separate from readiness scoring.

The CLI can inspect up to three explicitly named files locally or in a public GitHub repository:

```bash
python repo_assistant.py . --review-file repo_assistant.py
python repo_assistant.py --github AmoruccioQ/repo-assistant --review-file repo_assistant.py
```

Each file must be eligible UTF-8 text up to 48 KiB. The remote mode reads the immutable blob from the inspected tree, never executes code, and excludes symlinks and sensitive-looking paths. Filename restrictions do not guarantee absence of secrets; review files before sending them to any model.

The checks highlight comment markers, very long lines, empty files, possible bare or empty Python exception handlers, merge conflict markers and debugger stops. The CLI additionally checks Python syntax with the local interpreter parser. These are limited heuristics, not proof of bugs or vulnerabilities.

## Optional local AI

If Ollama is already installed and running, with a model downloaded, use:

```bash
ollama list
python repo_assistant.py . --ollama-model YOUR_INSTALLED_MODEL
```

Without selected files, only generic audit findings and a count are sent to the local Ollama service. For a selected-file AI review, the explicitly selected source and finding metadata are sent to the local server:

```bash
python repo_assistant.py . --review-file repo_assistant.py --ollama-model YOUR_INSTALLED_MODEL
```

Model context is capped at 24,000 source characters and clipping is labeled. Treat all output as unverified. The tool does not execute code, call model tools, or apply changes. If the model is offline the normal report is still returned. Model recommendations are untrusted suggestions; review them yourself.

## Optional OpenAI code review (CLI only)

No OpenAI API key is needed for ordinary audits. For an explicitly authorized public-source review, configure your own `OPENAI_API_KEY` environment variable using the [OpenAI API quickstart](https://developers.openai.com/api/docs/quickstart), then:

```bash
python repo_assistant.py --github AmoruccioQ/repo-assistant --review-file repo_assistant.py --openai-model YOUR_AVAILABLE_MODEL --allow-cloud-review
```

This sends selected public source and findings to the OpenAI API and may incur charges. Private/local files are not supported by this cloud mode. Never commit API keys. The request uses `store: false`, which is not a guarantee of zero retention. No key is exposed in the static dashboard. Provider calls are optional; model failures retain the deterministic report. Live paid API and Ollama responses have not been tested with a real key/model in this release.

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

This measures file presence only, not code quality, security, license validity, test coverage, ecosystem importance, or desirability. If a limited inventory leaves checks unknown, no numeric score is shown. Remote inventory audits do not read file contents unless explicitly selected for review; local audits additionally inspect relative links. Public API requests can be rate-limited; retry later.

## Limitations

This is a heuristic audit, not a vulnerability scanner. It does not inspect test quality, verify licenses, parse all Markdown syntax or verify external URLs. Repositories with unusual layouts may trigger false positives. The audit caps traversal at 20,000 files and reads up to 100 Markdown files of at most 256 KiB each. Symlinks are skipped. Do not run against directories that untrusted processes can modify concurrently.

## Testing

```bash
python -m unittest discover -s tests -v
node --test tests/web.test.mjs
```

For the optional browser smoke test, install Playwright and Chromium, then run `python tests/browser_smoke.py`. GitHub Actions is configured to run it.

See [CHANGELOG.md](CHANGELOG.md) for changes and [README.ru.md](README.ru.md) for Russian instructions. See [CONTRIBUTING.md](CONTRIBUTING.md) for development and [SECURITY.md](SECURITY.md) for security reporting. Licensed under [MIT](LICENSE).
