# Live walkthrough — Repo Assistant v1.0.0

[Open the dashboard](https://amoruccioq.github.io/repo-assistant/) · [Release](https://github.com/AmoruccioQ/repo-assistant/releases/tag/v1.0.0) · [Test results](TESTING.md)

These screenshots were captured from the deployed dashboard during a read-only live verification against the public Express.js repository on 2027-01-02 (Tashkent date). The interface was set to Russian; English is also available. The captured run is an implementation check, not a claim that Express.js uses or endorses Repo Assistant.

## 1. Repository inventory and readiness

The inspected tree had 223 files and returned 80/100 for the seven file-presence maintenance criteria (five present, two absent). This is not a code-quality rating.

![Real inventory audit](docs/media/express-audit.jpg)

## 2. Supervised task queue

The combined workflow checked inventory, dependencies, a selected source file, latest changes, and PR metadata/eligible added lines, with an opt-in OSV batch. It produced 42 tasks. The screenshot filters the queue to its one high-priority observation. The model stage is explicitly not requested.

![Combined workflow and prioritized queue](docs/media/express-workflow.jpg)

## 3. Coverage and known advisory lookup

Seven exact versions were queried; one had an advisory match. Thirty-eight other declarations/versions were skipped. The system labels incomplete coverage instead of implying the entire project is safe. A match does not establish exploitability.

![OSV coverage and advisory results](docs/media/express-osv.jpg)

No source code was executed, no target code changed, and no PR or issue was published by this demonstration. Model requests were not made. Database and branch contents may change.

## Help improve the project

Try a repository you maintain or are authorized to review. Tell us whether the workflow surfaced actionable observations, whether results were clear, and which checks you need. Use the [feedback form](https://github.com/AmoruccioQ/repo-assistant/issues/new?template=feedback.yml). Do not share secrets, private code, or undisclosed security findings publicly.
