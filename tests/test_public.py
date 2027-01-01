import unittest
from github_public import repository_name, public_inventory
from maintenance import inventory_checks, readiness, remote_result
from repo_assistant import VERSION

class PublicTests(unittest.TestCase):
    def test_normalize(self):
        self.assertEqual(repository_name("https://github.com/Owner/repo.git"),"Owner/repo")
        self.assertEqual(repository_name("Owner/repo"),"Owner/repo")
        for value in ["http://github.com/a/b","https://github.com.evil/a/b","https://github.com/a/b/issues","https://u@github.com/a/b","a/..","a/b?x=1"]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                repository_name(value)

    def test_public_inventory(self):
        calls=[]
        def fake(path):
            calls.append(path)
            if len(calls)==1:return {"private":False,"default_branch":"main"}
            return {"tree":[{"type":"blob","path":"README.md"},{"type":"blob","mode":"120000","path":"LICENSE"},{"type":"tree","path":"src"}],"truncated":False}
        result=public_inventory("a/b",fake)
        self.assertEqual(result["paths"],["README.md"])
        self.assertEqual(calls,["/repos/a/b","/repos/a/b/git/trees/main?recursive=1"])
        self.assertEqual(remote_result(result,VERSION)["readiness"],20)

    def test_private_rejected(self):
        with self.assertRaises(ValueError):
            public_inventory("a/b",lambda p:{"private":True})

    def test_truncated_unknown(self):
        checks=inventory_checks(["README.md"],True)
        self.assertIsNone(readiness(checks))
        self.assertEqual(checks[1]["status"],"unknown")

    def test_complete(self):
        paths=["README.md","LICENSE","CONTRIBUTING.md","docs/SECURITY.md","tests/test_start.py",".github/workflows/test.yml",".gitignore"]
        self.assertEqual(readiness(inventory_checks(paths)),100)

if __name__ == "__main__":
    unittest.main()
