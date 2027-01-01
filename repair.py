"""Generate review-only, single-edit Git patches. Never changes repositories."""
from __future__ import annotations
import argparse
import ast
import difflib
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path
from source_review import local_file
from intelligence import local_manifest,public_manifest,parse_manifest,LOCKS
from security_audit import normalize_name,version_valid

SAFE_PATH=re.compile(r"[A-Za-z0-9_.@/-]{1,300}\Z")

def validate_text(path,text):
    if not SAFE_PATH.fullmatch(path) or any(p in ("",".","..") for p in path.split("/")):
        raise ValueError("Unsupported patch path.")
    if not text.endswith("\n") or "\r" in text or "\0" in text:
        raise ValueError("Patch requires UTF-8 LF text with a final newline.")

def create_patch(path,old,new,reason,checks,lock_refresh=False):
    validate_text(path,old);validate_text(path,new)
    if old==new:raise ValueError("No change.")
    patch="".join(difflib.unified_diff(old.splitlines(keepends=True),new.splitlines(keepends=True),fromfile="a/"+path,tofile="b/"+path,n=3))
    # Check actual Git application against isolated copy of the exact preimage.
    with tempfile.TemporaryDirectory(prefix="repo-assistant-check-") as tmp:
        root=Path(tmp);target=root/path;target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(old.encode("utf-8"))
        proc=subprocess.run(["git","-C",tmp,"apply","--check","-"],input=patch.encode("utf-8"),stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=10)
        if proc.returncode:raise ValueError("Git rejected generated patch against the original bytes.")
    return {"path":path,"preimage_sha256":hashlib.sha256(old.encode("utf-8")).hexdigest(),"postimage_sha256":hashlib.sha256(new.encode("utf-8")).hexdigest(),"patch":patch,"reason":reason,"checks":[*checks,"git_apply_check_preimage"],"lock_refresh_required":lock_refresh,"project_tests_run":False}

def unique_json(text):
    def pairs(items):
        obj={}
        for k,v in items:
            if k in obj:raise ValueError("Duplicate JSON keys are unsupported.")
            obj[k]=v
        return obj
    return json.loads(text,object_pairs_hook=pairs)

def dependency_edit(path,text,report,lock_refresh=False):
    verified=report.get("candidate_verification",{})
    eco,name,new=verified.get("ecosystem"),verified.get("name"),verified.get("version")
    if verified.get("status")!="checked" or verified.get("advisories") or eco not in ("npm","PyPI") or not isinstance(name,str) or not version_valid(eco,new):
        raise ValueError("Select a candidate with a completed OSV re-check and zero returned matches.")
    if path!=("package.json" if eco=="npm" else "requirements.txt"):raise ValueError("Candidate does not match manifest.")
    validate_text(path,text)
    entries,_=parse_manifest(path,text)
    matches=[e for e in entries if e.get("ecosystem")==eco and normalize_name(eco,e["name"])==name and e.get("version")!=new and e.get("version")]
    if len(matches)!=1:raise ValueError("Exactly one matching exact direct declaration is required.")
    e=matches[0];old=e["version"]
    if not any(p["ecosystem"]==eco and p["name"]==name and p["version"]==old and p["status"]=="checked" and any(new in a["fixed_candidates"] for a in p["advisories"]) for p in report["packages"]):
        raise ValueError("Candidate was not reported for this exact declared version.")
    if eco=="npm":
        original=unique_json(text)
        key=re.escape(json.dumps(e["name"]));value=re.escape(json.dumps(old))
        pattern=re.compile(r"("+key+r"[ \t]*:[ \t]*)"+value)
        if len(list(pattern.finditer(text)))!=1:raise ValueError("Ambiguous JSON replacement.")
        updated=pattern.sub(lambda m:m[1]+json.dumps(new),text,count=1)
        original[e["scope"]][e["name"]]=new
        if unique_json(updated)!=original:raise ValueError("Unexpected manifest change.")
    else:
        pattern=re.compile(r"(?m)^(\s*"+re.escape(e["name"])+r"(?:\[[^\]\n]+\])?\s*==\s*)"+re.escape(old)+r"(?=[ \t]*(?:#.*)?$)")
        # restrict whitespace not to span lines
        pattern=re.compile(pattern.pattern.replace(r"\s*",r"[ \t]*"))
        if len(list(pattern.finditer(text)))!=1:raise ValueError("Ambiguous requirements replacement.")
        updated=pattern.sub(lambda m:m[1]+new,text,count=1)
        after,unsupported=parse_manifest(path,updated)
        expected=[{**x,"version":new} if x is e else x for x in entries]
        if after!=expected:raise ValueError("Unexpected requirements change.")
    return create_patch(path,text,updated,"OSV reported a fixed candidate; fresh lookup returned no records. Review compatibility and lockfile.",["manifest_structure","osv_candidate_recheck"],lock_refresh)

def source_edit(path,text,line):
    """Conservative opt-in repair of a requests TLS verification literal."""
    validate_text(path,text)
    if not path.endswith(".py") or type(line)!=int or line<1:raise ValueError("Select a Python file and positive line.")
    tree=ast.parse(text)
    # Refuse aliases or shadowing; require explicit top-level import requests.
    imports=[n for n in tree.body if isinstance(n,ast.Import) and any(a.name=="requests" and a.asname is None for a in n.names)]
    if not imports:raise ValueError("Only explicit import requests is supported.")
    if any((isinstance(n,ast.Name) and n.id=="requests" and isinstance(n.ctx,(ast.Store,ast.Del))) or (isinstance(n,ast.arg) and n.arg=="requests") or (isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef)) and n.name=="requests") for n in ast.walk(tree)):
        raise ValueError("Ambiguous requests binding.")
    for n in ast.walk(tree):
        if isinstance(n,ast.Import):
            for a in n.names:
                if (a.asname or a.name.split(".")[0])=="requests" and not (a.name=="requests" and a.asname is None):
                    raise ValueError("Ambiguous requests import.")
        if isinstance(n,ast.ImportFrom) and any(a.name=="*" or (a.asname or a.name)=="requests" for a in n.names):
            raise ValueError("Ambiguous requests import.")
        if isinstance(n,ast.ExceptHandler) and n.name=="requests":raise ValueError("Ambiguous requests binding.")
    candidates=[]
    for n in ast.walk(tree):
        if not isinstance(n,ast.Call) or not isinstance(n.func,ast.Attribute) or not isinstance(n.func.value,ast.Name) or n.func.value.id!="requests" or n.func.attr not in ("get","post","put","patch","delete","request","head","options"):continue
        for k in n.keywords:
            if k.arg=="verify" and isinstance(k.value,ast.Constant) and k.value.value is False and k.value.lineno==line:candidates.append(k.value)
    if len(candidates)!=1:raise ValueError("Exactly one supported verify=False literal is required on the selected line.")
    node=candidates[0];lines=text.splitlines(keepends=True);raw=lines[line-1].encode()
    if raw[node.col_offset:node.end_col_offset]!=b"False":raise ValueError("Unexpected source token.")
    lines[line-1]=(raw[:node.col_offset]+b"True"+raw[node.end_col_offset:]).decode()
    updated="".join(lines);ast.parse(updated)
    return create_patch(path,text,updated,"Enable requests TLS certificate verification; may require a trusted CA configuration.",["python_ast_parse","single_literal_edit"])

def yaml_edit(path,text,line):
    """Review-only narrow repair: explicit yaml.Loader/UnsafeLoader to SafeLoader."""
    validate_text(path,text)
    if not path.endswith(".py") or type(line)!=int or line<1:raise ValueError("Select a Python source line.")
    tree=ast.parse(text)
    if not any(isinstance(n,ast.Import) and any(a.name=="yaml" and a.asname is None for a in n.names) for n in tree.body):
        raise ValueError("Explicit top-level import yaml required.")
    for n in ast.walk(tree):
        if isinstance(n,ast.Name) and n.id=="yaml" and not isinstance(n.ctx,ast.Load):raise ValueError("Ambiguous yaml binding.")
        if isinstance(n,ast.Attribute) and isinstance(n.value,ast.Name) and n.value.id=="yaml" and not isinstance(n.ctx,ast.Load):raise ValueError("Mutable yaml binding.")
        if isinstance(n,(ast.arg,ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef,ast.ExceptHandler,ast.MatchAs,ast.MatchStar)) and (getattr(n,"arg",None)=="yaml" or getattr(n,"name",None)=="yaml"):raise ValueError("Ambiguous yaml binding.")
        if isinstance(n,ast.ImportFrom) and any(a.name=="*" or (a.asname or a.name)=="yaml" for a in n.names):raise ValueError("Ambiguous yaml import.")
        if isinstance(n,ast.Import) and any((a.asname or a.name.split(".")[0])=="yaml" and not(a.name=="yaml" and a.asname is None) for a in n.names):raise ValueError("Ambiguous yaml import.")
    matches=[]
    for n in ast.walk(tree):
        if not isinstance(n,ast.Call) or n.lineno!=line or not isinstance(n.func,ast.Attribute) or n.func.attr!="load" or not isinstance(n.func.value,ast.Name) or n.func.value.id!="yaml":continue
        for k in n.keywords:
            v=k.value
            if k.arg=="Loader" and isinstance(v,ast.Attribute) and isinstance(v.value,ast.Name) and v.value.id=="yaml" and v.attr in ("Loader","UnsafeLoader") and v.lineno==v.end_lineno:matches.append(v)
    if len(matches)!=1:raise ValueError("Exactly one explicit unsafe yaml loader required.")
    v=matches[0];lines=text.splitlines(keepends=True);raw=lines[v.lineno-1].encode()
    if raw[v.col_offset:v.end_col_offset] not in (b"yaml.Loader",b"yaml.UnsafeLoader"):raise ValueError("Unexpected loader token.")
    lines[v.lineno-1]=(raw[:v.col_offset]+b"yaml.SafeLoader"+raw[v.end_col_offset:]).decode()
    updated="".join(lines);ast.parse(updated)
    return create_patch(path,text,updated,"Use yaml.SafeLoader for data-only YAML. Custom object tags may no longer load; review behavior and run tests.",["python_ast_parse","single_loader_edit"])

def draft_text(plan):
    return "\n".join(["## Proposed change",plan["reason"],"",f"File: {plan['path']}","","## Validation","- "+", ".join(plan["checks"]),"- Project tests: not run; run them before opening a pull request.", "- Regenerate and review lockfile if required." if plan["lock_refresh_required"] else "- Review compatibility and behavior.", "", "No branch, commit or pull request was created automatically.","","## Apply manually after review","1. Use a clean checkout and create a new branch (git switch -c repo-assistant/fix).","2. Run git apply --check <patch-file>, then git apply <patch-file> only if the check passes.","3. Inspect git diff, regenerate any affected lockfile and run project tests.","4. Commit only reviewed files, push your branch and open a pull request on GitHub."])

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path");parser.add_argument("--line",type=int,required=True);parser.add_argument("--repository",default=".");parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args(argv)
    try:
        result=source_edit(args.path,local_file(args.repository,args.path),args.line)
        with args.output.open("x",encoding="utf-8",newline="\n") as f:f.write(result["patch"])
        print(draft_text(result));return 0
    except (ValueError,OSError,SyntaxError,subprocess.TimeoutExpired) as exc:
        print("Patch not generated: "+str(exc));return 1
if __name__=="__main__":raise SystemExit(main())
