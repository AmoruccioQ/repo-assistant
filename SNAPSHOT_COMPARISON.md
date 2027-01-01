# Compare maintenance snapshots

Export two inventory audits using the same repository, source, and branch. For example, save JSON from the existing CLI before and after maintenance:
```sh
python repo_assistant.py --github OWNER/REPO --format json > before.json
# After maintenance, run the same audit again.
python repo_assistant.py --github OWNER/REPO --format json > after.json
python compare_snapshots.py before.json after.json
```

The comparator performs no network requests. It rejects missing/invalid readiness, duplicate checks and JSON keys, nonmatching repository/source/branch or check code/weight sets. Each input is limited to 5 MB. Changes from fail to pass are improvements; pass to fail are regressions. Transitions involving unknown are coverage changes. If either score is unknown, the delta is null. An unchanged checklist produces an empty changes array.

The snapshots are user-supplied and not authenticated. A matching local folder name does not prove it is the same repository; the user must confirm that. The tool compares checklist weights and statuses, not source files. Identical codes/weights do not guarantee identical rule definitions across versions. This is neither a security nor code-quality assessment, nor evidence of adoption.

Run tests from repository root:
```sh
python -m unittest discover -s tests -p test_compare_snapshots.py
```
