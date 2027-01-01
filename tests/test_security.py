import json
import unittest
from unittest.mock import patch
from intelligence import audit_dependencies
from security_audit import candidates,scan,summarize,verify_candidate,markdown_osv
from source_review import review

def deps(text):
    return audit_dependencies(["package.json"],lambda p:text)
def record(name="demo",id="OSV-TEST-1",fixed="1.2.3"):
    return {"id":id,"affected":[{"package":{"ecosystem":"npm","name":name},"ranges":[{"type":"SEMVER","events":[{"introduced":"0"},{"fixed":fixed}]}]}]}
class SecurityTests(unittest.TestCase):
    def test_exact_dedupe_and_redaction(self):
        d=deps('{"dependencies":{"demo":"1.0.0","range":"^1.2.3","url":"https://user:secret@example.invalid/a"},"devDependencies":{"demo":"1.0.0"}}')
        selected,skipped,total=candidates(d)
        self.assertEqual((len(selected),skipped,total),(1,2,1))
        self.assertEqual(selected[0],{"ecosystem":"npm","name":"demo","version":"1.0.0"})
        self.assertNotIn("secret",json.dumps(d))
    def test_matching_fixed_candidates_only(self):
        p={"ecosystem":"npm","name":"demo","version":"1.0.0"}
        raw={"vulns":[record(),record("other","OSV-OTHER","9.9.9"),{**record(id="WITHDRAWN"),"withdrawn":"2026-01-01"}]}
        r=summarize(p,raw)
        self.assertEqual(r["advisories"],[{"id":"OSV-TEST-1","fixed_candidates":["1.2.3"]},{"id":"OSV-OTHER","fixed_candidates":[]}])
        self.assertEqual(r["status"],"checked")
    def test_partial_and_malformed(self):
        p={"ecosystem":"npm","name":"demo","version":"1.0.0"}
        self.assertEqual(summarize(p,{"vulns":[record()],"next_page_token":"abc"})["status"],"partial")
        self.assertEqual(summarize(p,{"vulns":[{"id":"<script>"}]})["status"],"partial")
        with self.assertRaises(ValueError):summarize(p,{"error":"rate limited"})
    def test_cap_and_unavailable(self):
        d=deps(json.dumps({"dependencies":{f"a{i}":"1.0.0" for i in range(30)}}))
        def query(p):
            if p["name"]=="a0":raise OSError("offline")
            return {}
        r=scan(d,query)
        self.assertEqual((r["attempted"],r["checked"],r["omitted_exact"]),(24,23,6))
        self.assertFalse(r["complete"])
        self.assertIn("Coverage incomplete","\n".join(markdown_osv(r)))
    def test_candidate_must_come_from_advisory_and_rechecked(self):
        r=scan(deps('{"dependencies":{"demo":"1.0.0"}}'),lambda p:{"vulns":[record()]})
        self.assertEqual(verify_candidate(r,"npm","demo","1.2.3",lambda p:{} )["advisories"],[])
        with self.assertRaises(ValueError):verify_candidate(r,"npm","demo","99.9.9",lambda p:{})
    def test_pypi_normalization(self):
        d=audit_dependencies(["requirements.txt"],lambda p:"My_Package==1.0\nmy-package==1.0\n")
        packages,skipped,total=candidates(d)
        self.assertEqual(packages,[{"ecosystem":"PyPI","name":"my-package","version":"1.0"}])
    def test_empty_no_network(self):
        r=scan(deps('{"dependencies":{"demo":"^1"}}'),lambda p:self.fail("unexpected lookup"))
        self.assertFalse(r["complete"]);self.assertEqual(r["attempted"],0)
    def test_deep_ast_import_aliases(self):
        src="import pickle as p\nfrom tempfile import mktemp as tmp\nimport yaml as y\nimport ssl\np.loads(data)\ntmp()\ny.load(data)\ny.load(data,Loader=y.SafeLoader)\nssl._create_unverified_context()"
        self.assertEqual([f["code"] for f in review("a.py",src)["findings"]],["SEC-004","SEC-006","SEC-005","SEC-007"])
