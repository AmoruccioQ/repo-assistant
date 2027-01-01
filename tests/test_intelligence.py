import base64
import json
import tempfile
import unittest
from pathlib import Path
from intelligence import parse_manifest,audit_dependencies,local_manifest,public_manifest,pull_review,classify_changes,markdown_insights
from source_review import review

class IntelligenceTests(unittest.TestCase):
    def test_npm_redacts_source_and_reports_lockfile(self):
        data=json.dumps({"dependencies":{"a":"1.2.3","b":"^1.0.0","c":"https://user:secret@example.invalid/project"}})
        r=audit_dependencies(["package.json"],lambda p:data)
        self.assertTrue(r["complete"])
        self.assertEqual([x["code"] for x in r["findings"]],["DEP-002","DEP-001","DEP-003"])
        self.assertNotIn("secret",json.dumps(r))
        self.assertNotIn("DEP-003",[x["code"] for x in audit_dependencies(["package.json","package-lock.json"],lambda p:data)["findings"]])
    def test_requirements_partial(self):
        entries,unsupported=parse_manifest("requirements.txt","a==1.2.3\nb>=2\nc @ https://example.invalid/a\n-r nested.txt\nd==2; python_version > '3'\n")
        self.assertEqual([e["kind"] for e in entries],["exact","range","direct"])
        self.assertEqual(unsupported,2)
    def test_manifest_invalid_and_caps(self):
        r=audit_dependencies(["package.json"],lambda p:"{")
        self.assertFalse(r["complete"]);self.assertEqual(r["findings"][0]["code"],"DEP-005")
        entries,unsupported=parse_manifest("package.json",json.dumps({"dependencies":{f"a{i}":"*" for i in range(510)}}))
        self.assertEqual((len(entries),unsupported),(500,10))
        r=audit_dependencies(["package.json"],lambda p:'{"dependencies":{"a":"*"}}',True)
        self.assertNotIn("DEP-003",[x["code"] for x in r["findings"]])
    def test_local_symlink_and_size(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/"other").write_text("{}");(root/"package.json").symlink_to(root/"other")
            with self.assertRaises(ValueError):local_manifest(root,"package.json")
            (root/"package.json").unlink();(root/"package.json").write_bytes(b"a"*131073)
            with self.assertRaises(ValueError):local_manifest(root,"package.json")
    def test_public_manifest_immutable_blob(self):
        text=b'{"dependencies":{}}'
        inv={"name":"a/b","blobs":{"package.json":{"sha":"a"*40,"size":len(text)}}}
        def fetch(path):
            self.assertEqual(path,"/repos/a/b/git/blobs/"+"a"*40)
            return {"encoding":"base64","content":base64.b64encode(text).decode()}
        self.assertEqual(public_manifest(inv,"package.json",fetch),text.decode())
    def test_pr_metadata_bound_and_no_patch(self):
        def fetch(path,expected=dict):
            if expected==list:return [{"filename":".github/workflows/ci.yml","status":"modified","patch":"do-not-report"},{"filename":"src/a.py","status":"modified"}]
            return {"changed_files":3}
        r=pull_review("a/b",7,fetch)
        self.assertFalse(r["complete"]);self.assertEqual(r["visible_files"],2)
        self.assertEqual([f["code"] for f in r["findings"]],["PR-001"])
        self.assertNotIn("do-not-report",json.dumps(r))
        self.assertIn("Incomplete", "\n".join(markdown_insights(None,r)))
        with self.assertRaises(ValueError):pull_review("a/b",0,fetch)
    def test_pr_priority(self):
        r=classify_changes([("src/a.py","modified"),("requirements.txt","modified"),("old.md","removed")])
        self.assertEqual([f["code"] for f in r["findings"]],["PR-002","PR-003","PR-004"])
    def test_source_observations(self):
        r=review("src/a.py","eval(user)\nsubprocess.run(args, shell=True)\nrequests.get(url, verify=False)\n")
        self.assertEqual([f["code"] for f in r["findings"]],["SEC-001","SEC-002","SEC-003"])
        self.assertNotIn("user",json.dumps(r))
