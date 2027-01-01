import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from repo_assistant import audit, main, markdown


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, path, content="test"):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target

    def codes(self):
        return {x["code"] for x in audit(self.root)["findings"]}

    def test_empty(self):
        self.assertIn("DOC-001", self.codes())
        self.assertIn("DOC-002", self.codes())

    def test_complete(self):
        for f in ("README.md", "LICENSE", "CONTRIBUTING.md", ".github/SECURITY.md", ".github/workflows/test.yml", "tests/test_main.py", ".gitignore"):
            self.write(f)
        self.assertEqual(self.codes(), set())

    def test_broken_link(self):
        self.write("README.md", "[Missing](docs/missing.md)")
        self.assertIn("LINK-001", self.codes())
        self.write("docs/missing.md")
        self.assertNotIn("LINK-001", self.codes())

    def test_external_links_and_ignored_dirs(self):
        self.write("README.md", "[External](https://example.com) [Anchor](#anchor)")
        self.write("node_modules/a.md", "[Bad](missing.md)")
        self.assertNotIn("LINK-001", self.codes())

    def test_no_overwrite(self):
        p = self.write("report.md", "original")
        self.assertEqual(main([str(self.root), "--output", str(p)]), 1)
        self.assertEqual(p.read_text(), "original")

    def test_ai_failure_fallback(self):
        with patch("repo_assistant.local_ai", side_effect=OSError("offline")):
            self.assertEqual(main([str(self.root), "--ollama-model", "demo", "--output", str(self.root / "report.md")]), 0)
            self.assertIn("Repository maintenance report", (self.root / "report.md").read_text())

    def test_markdown(self):
        self.assertIn("High priority", markdown(audit(self.root)))


if __name__ == "__main__":
    unittest.main()
