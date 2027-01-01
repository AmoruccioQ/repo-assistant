import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from automation import report, compare_trees, main

class AutomationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.git("init","-q")
        self.git("config","user.email","test@example.invalid")
        self.git("config","user.name","Test")
    def git(self,*args):
        return subprocess.check_output(["git","-C",str(self.root),*args],stderr=subprocess.DEVNULL,text=True).strip()
    def commit(self, files, removed=()):
        for name in removed:(self.root/name).unlink()
        for name,text in files.items():
            p=self.root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
        self.git("add","-A");self.git("commit","-qm","fixture")
        return self.git("rev-parse","HEAD")
    def test_first_commit(self):
        self.commit({"README.md":"x"})
        r=report(self.root)
        self.assertIsNone(r["comparison"])
        self.assertEqual(r["score"],20)
    def test_regression_and_resolution(self):
        base=self.commit({"README.md":"x","LICENSE":"x"})
        head=self.commit({"README.md":"y","tests/test_a.py":"x"},["LICENSE"])
        r=report(self.root,head,base);d=r["comparison"]
        self.assertEqual((d["added"],d["removed"],d["modified"]),(1,1,1))
        self.assertEqual(d["regressions"][0]["code"],"DOC-002")
        self.assertEqual(d["resolved"][0]["code"],"TEST-001")
        self.assertEqual(r["score"],40)
    def test_untracked_ignored_and_cli_exit(self):
        self.commit({"README.md":"x","LICENSE":"x"})
        self.commit({"README.md":"y"},["LICENSE"])
        (self.root/"LICENSE").write_text("untracked")
        target=self.root/"out"
        self.assertEqual(main(["--repository",str(self.root),"--output-dir",str(target),"--fail-on-regression"]),2)
        self.assertEqual(json.loads((target/"report.json").read_text())["score"],20)
        self.assertEqual(main(["--repository",str(self.root),"--output-dir",str(target)]),1)
    def test_invalid_ref(self):
        self.commit({"README.md":"x"})
        with self.assertRaises(ValueError):report(self.root,"--help")
    def test_incomplete_counts(self):
        d=compare_trees({"files":{"README.md":("a","b")},"truncated":False},{"files":{},"truncated":True})
        self.assertIsNone(d["removed"]);self.assertFalse(d["regressions"]);self.assertIsNone(d["new_score"])

    def test_deep_reads_tracked_not_worktree(self):
        self.commit({"package.json":'{"dependencies":{"demo":"^1.0.0"}}',"src/demo.py":"x"})
        self.commit({"package.json":'{"dependencies":{"demo":"2.0.0"}}'})
        (self.root/"package.json").write_text('{"dependencies":{"untracked":"*"}}')
        r=report(self.root,deep=True)
        self.assertEqual(r["dependencies"]["manifests"][0]["entries"][0]["name"],"demo")
        self.assertEqual(r["dependencies"]["manifests"][0]["entries"][0]["kind"],"exact")
        self.assertEqual(r["change_review"]["counts"]["dependency"],1)
