# Verification

## Deterministic tests

```bash
python -m unittest discover -s tests -v
node --test tests/web.test.mjs
```

The GitHub Actions browser job exercises bilingual UI, security lookups and candidate re-check, filters, download, and mobile layout using mocked GitHub and OSV responses.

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
