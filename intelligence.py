"""Bounded dependency hygiene and changed-file review; never installs or executes code."""
from __future__ import annotations
import base64
import json
import re
from pathlib import Path
from github_public import request_json, repository_name
from pr_diff import review_diff

MANIFESTS=("package.json","requirements.txt")
LOCKS=("package-lock.json","npm-shrinkwrap.json","pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb")
MAX_BYTES=128*1024
MAX_DEPS=500
NAME=re.compile(r"(?:@[a-zA-Z0-9_.-]+/)?[a-zA-Z0-9_.-]{1,200}\Z")
PY_NAME=re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,199}\Z")
NPM_PIN=re.compile(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\Z")
PY_PIN=re.compile(r"==\s*\d[0-9A-Za-z.!+_-]*\Z")
DIRECT=re.compile(r"(?:https?://|git\+|git:|ssh:|file:|link:|workspace:|github:|gitlab:|bitbucket:|\.\.?/|^[^\s/]+/[^\s/]+)",re.I)
MESSAGES={
 "DEP-001":("medium","Review unpinned version","Version is not an exact pin; verify the lockfile or repeatability requirements."),
 "DEP-002":("high","Review direct dependency source","A direct, local or external source needs provenance and reproducibility review; its address is not reported."),
 "DEP-003":("medium","Review missing JavaScript lockfile","No conventional root JavaScript lockfile was found. Libraries may intentionally omit one."),
 "DEP-004":("low","Review unsupported dependency declarations","Some declarations could not be interpreted; inspect them manually."),
 "DEP-005":("medium","Manifest unavailable","The selected manifest could not be read or parsed; dependency coverage is incomplete."),
 "PR-001":("high","Review workflow changes","CI workflow changes require extra scrutiny before running untrusted code."),
 "PR-002":("medium","Review dependency changes","Check dependency provenance, lockfile updates and compatibility."),
 "PR-003":("medium","Review test coverage","Source files changed without conventional test files in the visible change set; this is not proof of missing tests."),
 "PR-004":("medium","Review removed files","Check whether removed files break callers, automation or documentation."),
 "PR-005":("low","Review large change set","Consider splitting the change or reviewing it in stages."),
}
def finding(code,package=None):
    priority,title,detail=MESSAGES[code]
    return dict(code=code,priority=priority,title=title,detail=detail,**({"package":package} if package else {}))

def ordered(items):
    return sorted(items,key=lambda x:({"high":0,"medium":1,"low":2}[x["priority"]],x["code"],x.get("package","")))

def parse_manifest(path,text):
    entries=[];unsupported=0
    def add(name,spec,scope,pattern,pin):
        nonlocal unsupported
        if not isinstance(name,str) or not pattern.fullmatch(name) or not isinstance(spec,str) or len(spec)>4096:
            unsupported+=1;return
        kind="direct" if DIRECT.search(spec) else "exact" if pin.fullmatch(spec.strip()) else "range"
        if len(entries)>=MAX_DEPS:unsupported+=1;return
        entry=dict(name=name,scope=scope,kind=kind)
        if kind=="exact":
            entry["version"]=re.sub(r"^==\s*","",spec.strip())
            entry["ecosystem"]="npm" if path=="package.json" else "PyPI"
        entries.append(entry)
    if path=="package.json":
        obj=json.loads(text)
        if not isinstance(obj,dict):raise ValueError("Manifest must be an object.")
        for key in ("dependencies","devDependencies","optionalDependencies","peerDependencies"):
            group=obj.get(key,{})
            if not isinstance(group,dict):unsupported+=1;continue
            for name,spec in group.items():add(name,spec,key,NAME,NPM_PIN)
    elif path=="requirements.txt":
        for raw in text.splitlines():
            line=raw.strip()
            if not line or line.startswith("#"):continue
            line=re.split(r"\s+#",line,maxsplit=1)[0].strip()
            if line.startswith("-") or "\\" in line:
                unsupported+=1;continue
            match=re.fullmatch(r"([A-Za-z0-9][A-Za-z0-9_.-]{0,199})(?:\[[^\]\n]+\])?\s*(.*)",line)
            if not match:unsupported+=1;continue
            name,spec=match.groups()
            # Environment markers and hashes are deliberately not resolved.
            if ";" in spec or "--" in spec:unsupported+=1;continue
            if spec.startswith("@") and not DIRECT.search(spec):unsupported+=1;continue
            if spec and not spec.startswith(("==","!=","~=",">","<","@")):unsupported+=1;continue
            add(name,spec,"requirements",PY_NAME,PY_PIN)
    else:raise ValueError("Unsupported manifest.")
    return entries,unsupported

def audit_dependencies(paths,read,incomplete=False):
    paths=set(paths);results=[];findings=[];complete=not incomplete
    for path in MANIFESTS:
        if path not in paths:continue
        try:
            entries,unsupported=parse_manifest(path,read(path))
        except (ValueError,OSError,UnicodeError,RecursionError):
            results.append({"path":path,"status":"unavailable","entries":[],"unsupported":None})
            findings.append(finding("DEP-005"));complete=False;continue
        results.append({"path":path,"status":"reviewed","entries":entries,"unsupported":unsupported})
        for entry in entries:
            if entry["kind"]!="exact":findings.append(finding("DEP-002" if entry["kind"]=="direct" else "DEP-001",entry["name"]))
        if unsupported:findings.append(finding("DEP-004"));complete=False
        if path=="package.json" and entries and not incomplete and not paths.intersection(LOCKS):findings.append(finding("DEP-003"))
    return {"manifests":results,"complete":complete,"findings":ordered(findings)}

def decode_manifest(raw,limit=MAX_BYTES):
    if len(raw)>limit or b"\0" in raw:raise ValueError("Unsupported manifest size or encoding.")
    return raw.decode("utf-8")

def local_manifest(root,path):
    if path not in (*MANIFESTS,"package-lock.json","npm-shrinkwrap.json"):raise ValueError("Unsupported manifest.")
    limit=2*1024*1024 if path in LOCKS else MAX_BYTES
    candidate=Path(root).resolve()/path
    if candidate.is_symlink() or not candidate.is_file():raise ValueError("Manifest not a regular file.")
    with candidate.open("rb") as f:return decode_manifest(f.read(limit+1),limit)

def public_manifest(inventory,path,fetch=request_json):
    if path not in (*MANIFESTS,"package-lock.json","npm-shrinkwrap.json"):raise ValueError("Unsupported manifest.")
    limit=2*1024*1024 if path in LOCKS else MAX_BYTES
    entry=inventory.get("blobs",{}).get(path,{})
    sha=entry.get("sha");size=entry.get("size")
    if not isinstance(sha,str) or not re.fullmatch(r"[a-f0-9]{40}",sha) or type(size)!=int or not 0<=size<=limit:raise ValueError("Manifest unavailable.")
    data=fetch("/repos/"+repository_name(inventory["name"])+"/git/blobs/"+sha)
    content=data.get("content")
    if data.get("encoding")!="base64" or not isinstance(content,str) or len(content)>limit*2:raise ValueError("Invalid blob encoding.")
    raw=base64.b64decode("".join(content.split()),validate=True)
    if len(raw)!=size:raise ValueError("Manifest size mismatch.")
    return decode_manifest(raw,limit)

def classify_changes(paths,complete=True):
    counts={"workflow":0,"dependency":0,"test":0,"source":0,"removed":0}
    for path,status in paths:
        lower=path.lower();parts=lower.split("/");name=parts[-1]
        if lower.startswith(".github/workflows/") and name.endswith((".yml",".yaml")):counts["workflow"]+=1
        if name in (*MANIFESTS,*LOCKS,"pyproject.toml","poetry.lock","uv.lock","pipfile","pipfile.lock","cargo.toml","cargo.lock","go.mod","go.sum","pom.xml","build.gradle"):counts["dependency"]+=1
        is_test=any(p in ("tests","test","__tests__") for p in parts[:-1]) or name.startswith("test_") or ".test." in name or ".spec." in name
        if is_test:counts["test"]+=1
        elif name.endswith((".py",".js",".mjs",".ts",".tsx",".jsx",".go",".rs",".java",".rb",".php",".c",".cpp",".cs")):counts["source"]+=1
        if status=="removed":counts["removed"]+=1
    codes=[]
    if counts["workflow"]:codes.append("PR-001")
    if counts["dependency"]:codes.append("PR-002")
    if complete and counts["source"] and not counts["test"]:codes.append("PR-003")
    if counts["removed"]:codes.append("PR-004")
    if len(paths)>=50:codes.append("PR-005")
    return {"complete":complete,"visible_files":len(paths),"counts":counts,"findings":ordered([finding(c) for c in codes])}

def pull_review(repo,number,fetch=request_json):
    repo=repository_name(repo)
    if type(number)!=int or not 1<=number<=2147483647:raise ValueError("Invalid pull request number.")
    prefix=f"/repos/{repo}/pulls/{number}"
    meta=fetch(prefix)
    total=meta.get("changed_files")
    if type(total)!=int or total<0:raise ValueError("Invalid pull request metadata.")
    rows=fetch(prefix+"/files?per_page=100",expected=list)
    visible=[];valid_rows=[];seen=set();valid=len(rows)<=100
    for row in rows[:100]:
        if not isinstance(row,dict) or not isinstance(row.get("filename"),str) or row.get("status") not in ("added","removed","modified","renamed","copied","changed","unchanged") or row["filename"] in seen:
            valid=False;continue
        name=row["filename"];seen.add(name);visible.append((name,row["status"]));valid_rows.append(row)
        # Renames are classified by their destination path only.
    result={"number":number,"total_files":total,**classify_changes(visible,valid and len(visible)==total)}
    result["added_line_review"]=review_diff(valid_rows)
    return result

def markdown_insights(deps=None,changes=None):
    lines=[]
    if deps is not None:
        lines+=["","## Dependency hygiene (direct declarations only)","", "No vulnerability database lookup, dependency installation or transitive resolution. Exact pins do not establish safety."]
        if not deps["manifests"]:lines.append("No supported root manifests found in the visible inventory.")
        for m in deps["manifests"]:
            lines.append(f"- {m['path']}: {m['status']} — {len(m['entries'])} supported declarations")
        if "lockfile" in deps:
            lock=deps["lockfile"];lines.append(f"- npm lockfile: {lock['status']} — {len(lock['entries'])} supported installed-version records")
        if not deps["complete"]:lines.append("Coverage incomplete; unsupported or unavailable declarations may remain.")
        for f in deps["findings"]:
            lines.append(f"- [{f['priority']}] {f['code']}: {f['title']}"+(f" ({f['package']})" if "package" in f else "")+" — "+f["detail"])
        if not deps["findings"]:lines.append("No observations from these limited rules.")
    if changes is not None:
        lines+=["","## Changed-file review","",f"Visible changed files: {changes['visible_files']}"+(f" / {changes['total_files']}" if "total_files" in changes else ""), "File categories only; not a source or vulnerability review."]
        lines.append(" · ".join(f"{key}: {value}" for key,value in changes["counts"].items()))
        if not changes["complete"]:lines.append("Incomplete change set; absence-based findings suppressed.")
        lines.extend(f"- [{f['priority']}] {f['code']}: {f['title']} — {f['detail']}" for f in changes["findings"])
        if not changes["findings"]:lines.append("No observations from these limited rules.")
    return lines
