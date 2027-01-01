import json
import tempfile
import unittest
from pathlib import Path
from repair import dependency_edit,source_edit,draft_text,main
from lockfiles import parse_lock,attach_lock
from security_audit import candidates,scan
from intelligence import audit_dependencies

def report(eco="npm",name="demo",old="1.0.0",new="2.0.0"):
    return {"candidate_verification":{"ecosystem":eco,"name":name,"version":new,"status":"checked","advisories":[]},"packages":[{"ecosystem":eco,"name":name,"version":old,"status":"checked","advisories":[{"fixed_candidates":[new]}]}]}
def entry(name,version):
    return {"version":version,"resolved":"https://registry.npmjs.org/"+name+"/-/test.tgz"}
class RepairTests(unittest.TestCase):
    def test_dependency_patch_checks_git_and_draft(self):
        text='{"dependencies":{"demo":"1.0.0"}}\n'
        p=dependency_edit("package.json",text,report(),True)
        self.assertIn('-{"dependencies":{"demo":"1.0.0"}}',p["patch"])
        self.assertIn('+{"dependencies":{"demo":"2.0.0"}}',p["patch"])
        self.assertTrue(p["lock_refresh_required"])
        self.assertIn("git_apply_check_preimage",p["checks"])
        self.assertIn("Project tests: not run",draft_text(p))
    def test_reject_stale_unverified_and_duplicate(self):
        r=report();r["candidate_verification"]["advisories"]=[{}]
        with self.assertRaises(ValueError):dependency_edit("package.json",'{"dependencies":{"demo":"1.0.0"}}\n',r)
        with self.assertRaises(ValueError):dependency_edit("package.json",'{"dependencies":{"demo":"3.0.0"}}\n',report())
        with self.assertRaises(ValueError):dependency_edit("package.json",'{"dependencies":{"demo":"1.0.0","demo":"1.0.0"}}\n',report())
    def test_requirements_patch_preserves_comment(self):
        p=dependency_edit("requirements.txt","Demo==1.0.0 # keep\n",report("PyPI"))
        self.assertIn("+Demo==2.0.0 # keep",p["patch"])
    def test_python_tls_fix(self):
        p=source_edit("src/test.py","import requests\nrequests.get(url, verify=False)\n",2)
        self.assertIn("+requests.get(url, verify=True)",p["patch"])
        self.assertIn("python_ast_parse",p["checks"])
        for s in ("import requests\nrequests=other\nrequests.get(url,verify=False)\n","import requests\nfrom other import requests\nrequests.get(url,verify=False)\n"):
            with self.assertRaises(ValueError):source_edit("src/test.py",s,3)
        with self.assertRaises(ValueError):source_edit("../x.py","import requests\nrequests.get(url,verify=False)\n",2)
    def test_cli_no_target_changes_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);target=root/"example.py";original="import requests\nrequests.get(url,verify=False)\n";target.write_text(original);patch=root/"fix.patch"
            args=["example.py","--repository",tmp,"--line","2","--output",str(patch)]
            self.assertEqual(main(args),0);self.assertEqual(target.read_text(),original)
            self.assertEqual(main(args),1)
    def test_lockfile_transitive_and_skips(self):
        lock={"lockfileVersion":3,"packages":{"":{},"node_modules/demo":entry("demo","1.0.0"),"node_modules/demo/node_modules/child":entry("child","2.0.0"),"node_modules/@scope/pkg":entry("@scope/pkg","3.0.0"),"node_modules/local":{"version":"1.0.0","resolved":"file:../local"},"workspace/a":{"version":"1.0.0"}}}
        e,skip=parse_lock(json.dumps(lock));self.assertEqual([x["name"] for x in e],["demo","child","@scope/pkg"]);self.assertEqual(skip,2)
        with self.assertRaises(ValueError):parse_lock('{"lockfileVersion":1}')
    def test_lock_dedup_direct_priority_and_pages(self):
        d=audit_dependencies(["package.json"],lambda p:'{"dependencies":{"zz-direct":"1.0.0"}}')
        lock={"lockfileVersion":2,"packages":{f"node_modules/a{i}":entry(f"a{i}","1.0.0") for i in range(25)}}
        lock["packages"]["node_modules/zz-direct"]=entry("zz-direct","1.0.0")
        attach_lock(d,["package-lock.json"],lambda p:json.dumps(lock))
        selected,_,total=candidates(d);self.assertEqual(total,26);self.assertEqual(selected[0]["name"],"zz-direct")
        r=scan(d,lambda p:{},page=2);self.assertEqual(r["attempted"],2);self.assertFalse(r["complete"])
    def test_unsupported_lockfile(self):
        r=attach_lock({"manifests":[],"complete":True},["yarn.lock"],lambda p:self.fail("must not read"))
        self.assertEqual(r["lockfile"]["status"],"unsupported");self.assertFalse(r["complete"])
