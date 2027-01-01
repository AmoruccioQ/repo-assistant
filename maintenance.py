"""Transparent repository readiness checks and actionable plan, shared by local and remote CLI."""
from pathlib import PurePosixPath

RULES = [
    ("DOC-001", 20, "high", "Documentation", "Add a root README", "A root README explains purpose, setup and usage."),
    ("DOC-002", 20, "high", "Governance", "Add an open-source license", "Choose an appropriate license; a file name alone does not establish license validity."),
    ("DOC-003", 10, "medium", "Governance", "Add contribution guidance", "Describe how to report bugs, run tests and submit changes."),
    ("DOC-004", 10, "medium", "Governance", "Publish a security policy", "Explain how to report vulnerabilities privately."),
    ("CI-001", 15, "medium", "Automation", "Add continuous integration", "Run tests or a relevant validation workflow on changes."),
    ("TEST-001", 20, "medium", "Automation", "Add conventional test files", "Add automated tests or document where the existing tests live."),
    ("META-001", 5, "low", "Hygiene", "Add a root .gitignore", "Exclude local settings, caches and generated files as appropriate."),
]


def inventory_checks(paths, truncated=False):
    paths = set(paths)
    root = {p.upper() for p in paths if "/" not in p}
    shared = root | {p.split("/")[-1].upper() for p in paths if p.count("/") == 1 and p.startswith((".github/", "docs/"))}
    def has(prefix, s):
        return any(p == prefix or p.startswith(prefix + ".") for p in s)
    values = [
        has("README", root),
        has("LICENSE", root) or bool(root & {"COPYING", "COPYING.TXT"}),
        has("CONTRIBUTING", shared),
        has("SECURITY", shared),
        any(p.startswith(".github/workflows/") and p.endswith((".yml", ".yaml")) for p in paths),
        any(any(part in {"test","tests","__tests__"} for part in p.split("/")[:-1]) or PurePosixPath(p).name.startswith("test_") or ".test." in PurePosixPath(p).name for p in paths),
        ".gitignore" in paths,
    ]
    checks = []
    for (code, weight, priority, area, action, detail), value in zip(RULES, values):
        checks.append(dict(code=code, weight=weight, priority=priority, area=area, action=action, detail=detail, status="pass" if value else ("unknown" if truncated else "fail")))
    return checks


def readiness(checks):
    if any(c["status"] == "unknown" for c in checks):
        return None
    return sum(c["weight"] for c in checks if c["status"] == "pass")


def improvement_plan(checks):
    return sorted((c for c in checks if c["status"] == "fail"), key=lambda c: (-c["weight"], c["code"]))


def remote_result(inventory, version):
    checks = inventory_checks(inventory["paths"], inventory["truncated"])
    findings = [dict(code=c["code"], priority=c["priority"], title=c["action"], detail=c["detail"], path=None) for c in improvement_plan(checks)]
    if inventory["truncated"]:
        findings.append(dict(code="SCOPE-001", priority="low", title="Incomplete inventory", detail="Missing files are treated as unknown.", path=None))
    return dict(version=version, repository=inventory["name"], branch=inventory["branch"], source="github-public", files_count=len(inventory["paths"]), markdown_scanned=0, checks=checks, readiness=readiness(checks), plan=improvement_plan(checks), findings=findings)
