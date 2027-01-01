import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from agent import collect,prepare,verify,advise_plan,validate_suggestions,model_payload,prioritize,task,main

def advisory(package):
    if package["version"]!="1.0.0":return {}
    affected={"package":{"ecosystem":package["ecosystem"],"name":package["name"]},"ranges":[{"type":"SEMVER","events":[{"fixed":"2.0.0"}]}]}
    return {"vulns":[{"id":"OSV-TEST-1","affected":[affected]}]}

class AgentTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        (self.root/"README.md").write_text("Example\n")
        (self.root/"example.py").write_text("import requests\nrequests.get(url,verify=False)\n")
        (self.root/"package.json").write_text('{"dependencies":{"demo":"1.0.0"}}\n')
    def test_plan_no_model_or_network_default(self):
        p=collect(self.root,files=["example.py"],query=lambda _:self.fail("unexpected OSV"))
        self.assertEqual(p["stages"]["osv"],"not_requested")
        self.assertEqual(p["stages"]["model"],"not_requested")
        self.assertTrue(any(t["repair"]=="source_tls" for t in p["tasks"] if "repair" in t))
        self.assertNotIn("requests.get",json.dumps(p))
    def test_full_dependency_cycle(self):
        p=collect(self.root,osv=True,query=advisory)
        t=next(t for t in p["tasks"] if t.get("repair")=="dependency")
        with self.assertRaises(ValueError):prepare(p,t["id"],"2.0.0",False,advisory)
        plan,receipt=prepare(p,t["id"],"2.0.0",True,advisory)
        self.assertIn("git_apply_check_preimage",receipt["checks"])
        self.assertEqual(verify(receipt,self.root)["status"],"different_from_prepared_postimage")
        subprocess.run(["git","-C",str(self.root),"apply","-"],input=plan["patch"].encode(),check=True)
        result=verify(receipt,self.root,True,advisory)
        self.assertEqual(result["status"],"matches_prepared_postimage")
        self.assertEqual(result["osv_recheck"]["advisories"],[])
        self.assertFalse(result["project_tests_run"])
    def test_stale_and_source_patch(self):
        p=collect(self.root,files=["example.py"]);t=next(t for t in p["tasks"] if t.get("repair")=="source_tls")
        original=(self.root/"example.py").read_text()
        result,receipt=prepare(p,t["id"],approved=True)
        self.assertEqual((self.root/"example.py").read_text(),original)
        self.assertIn("verify=True",result["patch"])
        (self.root/"example.py").write_text(original+"# changed\n")
        with self.assertRaisesRegex(ValueError,"changed since"):prepare(p,t["id"],approved=True)
        self.assertEqual(verify(receipt,self.root)["status"],"different_from_prepared_postimage")
    def test_model_cannot_add_or_approve_tasks(self):
        p=collect(self.root,files=["example.py"]);allowed=p["tasks"][0]["id"]
        good=json.dumps({"suggestions":[{"id":allowed,"recommendation":"Review this.","verification":"Run appropriate tests."}]})
        def send(url,payload,headers,local=False):
            self.assertTrue(local);self.assertNotIn("example.py",payload["prompt"]);self.assertNotIn("requests.get",payload["prompt"]);return {"response":good}
        self.assertEqual(advise_plan(p,"test","ollama",send=send)[0]["id"],allowed)
        with self.assertRaises(ValueError):validate_suggestions(good.replace(allowed,"RA-unknown"),p)
        with self.assertRaises(ValueError):validate_suggestions(json.dumps({"suggestions":[{"id":allowed,"recommendation":"x","verification":"y","approve":True}]}),p)
        self.assertTrue(all(set(t)=={"id","category","code","priority","title"} for t in model_payload(p)["tasks"]))
    def test_openai_consent_and_mock_response(self):
        p=collect(self.root);first=p["tasks"][0]["id"]
        with self.assertRaises(ValueError):advise_plan(p,"test","openai",send=lambda *a,**k:self.fail("no consent"))
        response={"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":json.dumps({"suggestions":[{"id":first,"recommendation":"Review documentation.","verification":"Check relevant files."}]})}]}]}
        def send(url,payload,headers,local=False):
            self.assertEqual(url,"https://api.openai.com/v1/responses");self.assertFalse(payload["store"]);self.assertNotIn("tools",payload);return response
        with patch.dict(os.environ,{"OPENAI_API_KEY":"fake-test-key"}):
            self.assertEqual(len(advise_plan(p,"test","openai",True,send)),1)
    def test_unavailable_model_keeps_plan(self):
        path=self.root/"plan.json"
        with patch("agent.advise_plan",side_effect=ValueError("model unavailable")):
            self.assertEqual(main(["plan","--repository",str(self.root),"--ollama-model","test","--output",str(path)]),0)
        obj=json.loads(path.read_text());self.assertEqual(obj["stages"]["model"],"unavailable");self.assertTrue(obj["tasks"])
    def test_priority_and_limit(self):
        items=[task("maintenance","DOC-001","Title","Detail","low",path=str(i)) for i in range(110)]
        high=task("osv","OSV-MATCH","Title","Detail","high")
        result=prioritize(items+[high,high]);self.assertEqual(result[0],high);self.assertEqual(len(result),100)
    def test_invalid_task_cannot_write(self):
        p=collect(self.root);out=self.root/"plan.json";out.write_text(json.dumps(p));bundle=self.root/"bundle"
        self.assertEqual(main(["prepare","--plan",str(out),"--task","unknown","--approve","--output-dir",str(bundle)]),1)
        self.assertFalse(bundle.exists())
