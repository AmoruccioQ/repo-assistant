# Verification

## Deterministic tests

```bash
python -m unittest discover -s tests -v
node --test tests/web.test.mjs
```

The GitHub Actions browser job exercises bilingual UI, security lookups and candidate re-check, filters, download, and mobile layout using mocked GitHub and OSV responses.

## v0.9.0 — workflow verification (2027-01-02)

Local deterministic suite: 59 Python tests and 29 JavaScript tests passed. Fixtures cover the complete dependency and TLS workflow, explicit approval, stale input rejection, postimage mismatch, model metadata minimization and malformed output, as well as partial stages and queue priorities. Model adapters use mock responses; no live paid OpenAI call or local model inference was executed.

A live CLI plan against `expressjs/express` returned 42 prioritized tasks; inventory and declaration-review stages completed. OSV coverage was **partial**, not a security clearance. No source was executed, no patch was applied to the public repository, and no project tests were run. To reproduce with current public data, use:

```bash
python agent.py plan --github expressjs/express --osv --output express-plan.json
```

The browser smoke suite additionally covers the combined workflow, plan export and Russian labels using mocked network responses.

## Live smoke check — v0.7.0 (2027-01-02, Tashkent date)

Real unauthenticated GitHub inventory/manifest requests and live OSV POST queries succeeded. Default branches and the advisory database are mutable; this table records the observed run, not a current security claim.

| Public repository | Inventory files | Exact direct versions | Queried | Completed | Versions with advisory matches |
| --- | ---: | ---: | ---: | ---: | ---: |
| expressjs/express | 223 | 7 | 7 | 7 | 1 |
| prettier/prettier | 9,966 | 147 | 24 | 24 | 0 |

Express had 38 other declarations skipped; Prettier had 123 exact versions beyond the scan cap. Neither scan established repository-wide safety. The [official OSV quickstart](https://google.github.io/osv.dev/quickstart/) example for historical Jinja2 2.4.1 returned 18 advisory IDs with fixed candidates. This is a control query, not a recommendation to install it. No software was installed or repository source executed.

Reproduce against current public branches:

```bash
python tests/live_security.py
```

Network access is required and results may differ over time. A failure or incomplete scan is not a negative security finding. The deterministic test suite does not depend on these services.

## v0.8.0 live npm lockfile check (2027-01-02)

Real GitHub root package-lock.json reads and OSV page 2 queries succeeded for the following mutable public default branches:

| Repository | Distinct exact direct/lock versions eligible | Page 2 attempted | Completed |
| --- | ---: | ---: | ---: |
| npm/cli | 234 | 24 | 24 |
| github/docs | 965 | 24 | 24 |
| expressjs/expressjs.com | 920 | 24 | 24 |

This covers selected batches only. Unsupported lock entries and other versions remain unverified. A live Express dependency check completed seven direct-version queries but did not yield a supported verified patch candidate; no patch was generated for that repository. Deterministic fixtures validate generation, replay, actual Git apply --check against original bytes, ambiguity rejection, source non-modification, and draft export. No third-party repository was changed.
