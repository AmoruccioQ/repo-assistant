import base64
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from source_review import eligible, local_file, public_file, review
from review_ai import advise, response_text, build_context

class SourceTests(unittest.TestCase):
    def test_paths(self):
        for p in ["../x.py","/x.py","a/../../b.py",".env","a/token.py","secret.py","vendor/x.py","a/credentials/x.py","a\\x.py","x.png"]:
            self.assertFalse(eligible(p),p)
        self.assertTrue(eligible("src/app.py"))

    def test_local_read_and_symlink(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            (root/"a.py").write_text("# TODO: fix\n")
            self.assertEqual(local_file(root,"a.py"),"# TODO: fix\n")
            (root/"b.py").symlink_to(root/"a.py")
            with self.assertRaises(ValueError):local_file(root,"b.py")

    def test_public_read(self):
        raw=b"# TODO\n"
        inventory={"name":"a/b","blobs":{"a.py":{"sha":"a"*40,"size":len(raw)}}}
        def fake(path):
            self.assertEqual(path,"/repos/a/b/git/blobs/"+"a"*40)
            return {"encoding":"base64","content":base64.b64encode(raw).decode()}
        self.assertEqual(public_file(inventory,"a.py",fake),"# TODO\n")
        with self.assertRaises(ValueError):public_file(inventory,"b.py",fake)

    def test_findings(self):
        result=review("a.py","# TODO\ntry:\n    pass\nexcept:\n    "+"a"*201)
        self.assertEqual([x["code"] for x in result["findings"]], ["SRC-002","SRC-004","SRC-003"])
        self.assertEqual([x["line"] for x in result["findings"]],[1,4,5])
        self.assertEqual(review("a.py","print('TODO')")["findings"],[])

    def test_cloud_opt_in(self):
        def never(*a,**kw):self.fail("Unexpected network call")
        with self.assertRaises(ValueError):advise([("a.py","x")],[],"model","openai",public=True,send=never)
        with self.assertRaises(ValueError):advise([("a.py","x")],[],"model","openai",allow_cloud=True,send=never)

    def test_cloud_payload(self):
        def fake(url,data,headers):
            self.assertEqual(url,"https://api.openai.com/v1/responses")
            self.assertFalse(data["store"])
            self.assertIn("untrusted",data["instructions"])
            self.assertIn("a.py",data["input"])
            self.assertEqual(headers["Authorization"],"Bearer test-only")
            return {"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Review this."}]}]}
        with patch.dict(os.environ,{"OPENAI_API_KEY":"test-only"}):
            self.assertEqual(advise([("a.py","x")],[],"model","openai",True,True,send=fake),"Review this.")

    def test_context_bound(self):
        self.assertIn('"truncated": true',build_context([("a.py","x"*30000)],[]))
        with self.assertRaises(ValueError):response_text({"status":"incomplete"})

class ExtendedSourceTests(unittest.TestCase):
    def test_markers_breakpoint_handler(self):
        result=review("a.py","try:\n    pass\nexcept ValueError:\n    pass\nbreakpoint()")
        self.assertEqual([f["code"] for f in result["findings"]],["SRC-007","SRC-006"])
        self.assertIn("SRC-005",[f["code"] for f in review("x.js","<<<<<<< HEAD\n")["findings"]])
    def test_python_parse(self):
        self.assertIn("SRC-008",[f["code"] for f in review("a.py","def invalid(")["findings"]])
