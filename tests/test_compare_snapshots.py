import json
import tempfile
import unittest
from pathlib import Path

from compare_snapshots import compare, read_snapshot, MAX_BYTES

def snapshot(a="fail", b="pass", **kw):
    result = {"repository":"owner/project","source":"github-public","branch":"main",
              "checks":[{"code":"A","weight":40,"status":a},{"code":"B","weight":60,"status":b}],
              "readiness":None if "unknown" in (a,b) else (40 if a=="pass" else 0)+(60 if b=="pass" else 0)}
    return dict(result, **kw)

class SnapshotTests(unittest.TestCase):
    def test_improvement(self):
        r=compare(snapshot(),snapshot("pass"))
        self.assertEqual(r["delta"],40)
        self.assertEqual(r["changes"][0]["kind"], "improved")

    def test_regression(self):
        r=compare(snapshot("pass"),snapshot())
        self.assertEqual(r["delta"],-40)
        self.assertEqual(r["changes"][0]["kind"], "regressed")

    def test_unchanged(self):
        self.assertEqual(compare(snapshot(),snapshot())["changes"],[])

    def test_unknown(self):
        r=compare(snapshot("unknown"),snapshot("pass"))
        self.assertIsNone(r["delta"])
        self.assertEqual(r["changes"][0]["kind"],"coverage_changed")

    def test_branch_mismatch(self):
        with self.assertRaises(ValueError):
            compare(snapshot(),snapshot(branch="dev"))

    def test_repo_mismatch(self):
        with self.assertRaises(ValueError):
            compare(snapshot(),snapshot(repository="other/project"))

    def test_local(self):
        a=snapshot(source="local",branch=None,repository="my-project")
        self.assertEqual(compare(a,a)["delta"],0)

    def test_weight_mismatch(self):
        a=snapshot()
        b=snapshot()
        b["checks"][0]["weight"]=50
        b["checks"][1]["weight"]=50
        b["readiness"]=50
        with self.assertRaises(ValueError): compare(a,b)

    def test_duplicate(self):
        a=snapshot()
        a["checks"][1]["code"]="A"
        with self.assertRaises(ValueError): compare(a,a)

    def test_invalid_status(self):
        a=snapshot()
        a["checks"][0]["status"]=[]
        with self.assertRaises(ValueError): compare(a,a)

    def test_boolean_score(self):
        a=snapshot("fail","fail",readiness=False)
        with self.assertRaises(ValueError): compare(a,a)

    def test_missing_readiness(self):
        a=snapshot("unknown")
        del a["readiness"]
        with self.assertRaises(ValueError): compare(a,a)

    def test_bad_score(self):
        with self.assertRaises(ValueError): compare(snapshot(readiness=100),snapshot())

    def test_json_duplicate(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"a.json";p.write_text('{"a":1,"a":2}')
            with self.assertRaises(ValueError): read_snapshot(p)

    def test_size_limit(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"a.json";p.write_bytes(b" "*(MAX_BYTES+1))
            with self.assertRaises(ValueError): read_snapshot(p)

if __name__ == "__main__":
    unittest.main()
