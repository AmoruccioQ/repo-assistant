"""Compare user-supplied Repo Assistant inventory snapshots locally."""
import argparse
import json
from pathlib import Path

MAX_BYTES = 5_000_000
STATUSES = {"pass", "fail", "unknown"}

def _validate(report):
    if not isinstance(report, dict):
        raise ValueError("snapshot must be a JSON object")
    repo, source, branch = (report.get(k) for k in ("repository", "source", "branch"))
    if not isinstance(repo, str) or not repo.strip() or source not in ("local", "github-public"):
        raise ValueError("snapshot has no supported repository identity/source")
    if source == "github-public" and (not isinstance(branch, str) or not branch.strip()):
        raise ValueError("remote snapshot must identify its branch")
    if branch is not None and (not isinstance(branch, str) or not branch.strip()):
        raise ValueError("invalid branch")
    checks = report.get("checks")
    if not isinstance(checks, list) or not checks or len(checks) > 100:
        raise ValueError("snapshot must contain 1–100 checklist entries")
    indexed = {}
    for row in checks:
        if not isinstance(row, dict):
            raise ValueError("invalid checklist entry")
        code, weight, status = (row.get(k) for k in ("code", "weight", "status"))
        if not isinstance(code, str) or not code.strip() or code in indexed:
            raise ValueError("missing or duplicate check code")
        if type(weight) is not int or not 0 < weight <= 100:
            raise ValueError("invalid check weight")
        if not isinstance(status, str) or status not in STATUSES:
            raise ValueError("invalid check status")
        indexed[code] = (weight, status)
    if sum(w for w, _ in indexed.values()) != 100:
        raise ValueError("check weights must sum to 100")
    score = None if any(s == "unknown" for _, s in indexed.values()) else sum(w for w, s in indexed.values() if s == "pass")
    supplied = report.get("readiness")
    if "readiness" not in report or (supplied is not None and type(supplied) is not int) or score != supplied:
        raise ValueError("readiness does not match checklist or is missing")
    return (repo, source, branch), indexed, score

def compare(before, after):
    """Require comparable identity and weights; unknown is a coverage transition."""
    identity1, checks1, score1 = _validate(before)
    identity2, checks2, score2 = _validate(after)
    if identity1 != identity2:
        raise ValueError("repository, source or branch differs")
    if {k:w for k,(w,_) in checks1.items()} != {k:w for k,(w,_) in checks2.items()}:
        raise ValueError("check codes or weights differ; no comparable trend")
    changes = []
    for code in sorted(checks1):
        weight, old = checks1[code]
        _, new = checks2[code]
        if old == new:
            continue
        kind = {("fail","pass"):"improved", ("pass","fail"):"regressed"}.get((old,new), "coverage_changed")
        changes.append(dict(code=code,weight=weight,before=old,after=new,kind=kind))
    return {
        "repository": identity1[0], "source": identity1[1], "branch": identity1[2],
        "before": score1, "after": score2,
        "delta": None if score1 is None or score2 is None else score2-score1,
        "changes": changes,
        "limitations": "Weighted file-presence checklist only. Not a security, code-quality or adoption score. Inputs are unauthenticated; matching local names do not prove identity. Comparable codes/weights do not guarantee identical rule semantics across versions."
    }

def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result

def read_snapshot(path):
    with Path(path).open("rb") as f:
        raw = f.read(MAX_BYTES+1)
    if len(raw) > MAX_BYTES:
        raise ValueError("snapshot exceeds 5 MB")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_pairs)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(compare(read_snapshot(args.before), read_snapshot(args.after)), indent=2, ensure_ascii=False))
    except (ValueError, TypeError, OSError, RecursionError) as exc:
        parser.exit(2, f"Snapshot error: {exc}\n")
if __name__ == "__main__":
    main()
