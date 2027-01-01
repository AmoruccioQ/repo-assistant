import json
import threading
import unittest
import urllib.request
import urllib.error
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import collect,prepare
from pr_diff import review_diff
from repair import yaml_edit
from web_server import make_server,clean_tasks

class V1Tests(unittest.TestCase):
    def test_yaml_patch_and_plan(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp);path=root/"a.py";original="import yaml\ndata = yaml.load(raw, Loader=yaml.UnsafeLoader)\n";path.write_text(original)
            plan=collect(root,files=["a.py"]);task=next(t for t in plan["tasks"] if t.get("repair")=="source_yaml")
            patch,receipt=prepare(plan,task["id"],approved=True)
            self.assertIn("yaml.SafeLoader",patch["patch"]);self.assertEqual(path.read_text(),original);self.assertFalse(receipt["project_tests_run"])
    def test_yaml_rejects_ambiguous_and_safe(self):
        for text in ("import yaml\nyaml=other\nyaml.load(raw, Loader=yaml.Loader)\n","import yaml\nyaml.load(raw, Loader=yaml.SafeLoader)\n"):
            with self.assertRaises(ValueError):yaml_edit("a.py",text,len(text.splitlines()))
    def test_added_line_hunks(self):
        rows=[{"filename":"a.py","status":"modified","patch":"@@ -1,2 +6,2 @@\n-eval(old)\n+eval(value)\n unchanged"},
              {"filename":"b.js","status":"modified","patch":"@@ -1 +15 @@\n-old\n+node.innerHTML = input"},
              {"filename":"c.py","status":"modified","patch":"@@ -1 +1,2 @@\n+eval(x)"}]
        r=review_diff(rows);self.assertEqual((r["reviewed"],r["skipped"]),(2,1));self.assertEqual([x["line"] for x in r["findings"]],[6,15]);self.assertNotIn("eval(value)",json.dumps(r))
    def test_model_metadata_whitelist(self):
        task={"id":"RA-001","category":"pull","code":"PR-006","priority":"high"}
        self.assertEqual(clean_tasks({"tasks":[task],"consent":True})["tasks"][0]["title"],"Review added dynamic evaluation")
        for bad in ({**task,"code":"secret"},{**task,"path":"private.py"},{**task,"id":"secret"}):
            with self.assertRaises(ValueError):clean_tasks({"tasks":[bad],"consent":True})
        with self.assertRaises(ValueError):clean_tasks({"tasks":[task],"consent":False})
    def test_gateway_http_boundaries(self):
        calls=[]
        def adviser(plan,model,provider,cloud):
            calls.append(plan);return [{"id":"RA-001","recommendation":"Inspect context","verification":"Test the behavior"}]
        server=make_server(0,"test","ollama",adviser);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start();self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        base=f"http://127.0.0.1:{server.server_port}"
        with urllib.request.urlopen(base+"/api/config") as response:config=json.load(response)
        self.assertTrue(config["enabled"])
        task={"id":"RA-001","category":"pull","code":"PR-006","priority":"high"};data=json.dumps({"tasks":[task],"consent":True}).encode()
        for origin,token in (("https://evil.example",config["token"]),(base,"wrong")):
            req=urllib.request.Request(base+"/api/advice",data=data,headers={"Content-Type":"application/json","Origin":origin,"X-Repo-Session":token})
            with self.assertRaises(urllib.error.HTTPError) as e:urllib.request.urlopen(req)
            self.assertEqual(e.exception.code,403)
        req=urllib.request.Request(base+"/api/advice",data=data,headers={"Content-Type":"application/json","Origin":base,"X-Repo-Session":config["token"]})
        with urllib.request.urlopen(req) as response:self.assertEqual(json.load(response)["suggestions"][0]["id"],"RA-001")
        self.assertEqual(len(calls),1)
        with self.assertRaises(urllib.error.HTTPError):urllib.request.urlopen(base+"/../agent.py")
