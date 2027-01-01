"""Bounded, read-only review of explicitly selected text files."""
from __future__ import annotations
import base64
import ast
import re
from pathlib import Path, PurePosixPath
from github_public import request_json

MAX_BYTES = 48 * 1024
MAX_FILES = 3
EXTENSIONS = {".py",".js",".mjs",".ts",".tsx",".jsx",".go",".rs",".java",".c",".cpp",".h",".cs",".rb",".php",".md",".markdown"}
BLOCKED_DIRS = {".git","node_modules","vendor","dist","build",".venv","venv","__pycache__"}
SENSITIVE = re.compile(r"(^|[._-])(secret|secrets|credential|credentials|password|passwords|token|tokens|private|apikey|api_key)([._-]|$)",re.I)
MARKER = re.compile(r"\b(TODO|FIXME|HACK|XXX)\b")


def eligible(path):
    if not isinstance(path,str) or "\\" in path or any(ord(c)<32 for c in path):
        return False
    parts=path.split("/")
    if any(p in ("",".","..") or p.lower() in BLOCKED_DIRS or p.startswith(".") or SENSITIVE.search(p) for p in parts):
        return False
    return PurePosixPath(path).suffix.lower() in EXTENSIONS


def decode(raw):
    if len(raw)>MAX_BYTES or b"\0" in raw:
        raise ValueError("File too large or binary; maximum is 48 KiB.")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("Only UTF-8 text files are supported.") from exc


def local_file(root, path):
    if not eligible(path):
        raise ValueError("Unsupported or sensitive file path.")
    base=Path(root).resolve()
    candidate=base
    for part in path.split("/"):
        candidate=candidate/part
        if candidate.is_symlink():
            raise ValueError("Symlinks are not supported.")
    if not candidate.resolve().is_relative_to(base) or not candidate.is_file():
        raise ValueError("File not found in repository.")
    with candidate.open("rb") as f:
        return decode(f.read(MAX_BYTES+1))


def public_file(inventory, path, fetch=request_json):
    if not eligible(path):
        raise ValueError("Unsupported or sensitive file path.")
    entry=inventory.get("blobs",{}).get(path)
    if not entry or not re.fullmatch(r"[0-9a-f]{40}",entry.get("sha","")):
        raise ValueError("File is not in the reviewed inventory.")
    if not isinstance(entry.get("size"),int) or not 0<=entry["size"]<=MAX_BYTES:
        raise ValueError("File size is unsupported.")
    data=fetch("/repos/"+inventory["name"]+"/git/blobs/"+entry["sha"])
    if data.get("encoding")!="base64" or not isinstance(data.get("content"),str):
        raise ValueError("Unsupported blob response.")
    try:
        raw=base64.b64decode("".join(data["content"].split()),validate=True)
    except ValueError as exc:
        raise ValueError("Invalid blob encoding.") from exc
    if len(raw)!=entry["size"]:
        raise ValueError("Blob size does not match inventory.")
    return decode(raw)


def review(path, text):
    findings=[];security=[]
    def add(code, line, title, detail):
        target=security if code.startswith("SEC-") else findings
        if len(target)<30:
            target.append({"code":code,"line":line,"title":title,"detail":detail})
    if not text.strip():
        add("SRC-001",1,"Empty file","Verify whether the empty file is intentional.")
    lines=text.splitlines()
    for i,line in enumerate(lines,1):
        if MARKER.search(line) and re.match(r"^\s*(#|//|/\*|\*|<!--)",line):
            add("SRC-002",i,"Maintenance marker","Review this TODO/FIXME/HACK/XXX comment; it may be intentional.")
        if len(line)>200:
            add("SRC-003",i,"Very long line","Consider formatting for readability; generated or data-heavy lines may be intentional.")
        if path.lower().endswith(".py") and re.fullmatch(r"\s*except\s*:\s*(#.*)?",line):
            add("SRC-004",i,"Bare except clause","Consider catching a more specific exception; deliberate catch-all handling may be valid.")
        if not path.lower().endswith((".md",".markdown")) and re.fullmatch(r"(<{7} .+|={7}|>{7} .+)",line):
            add("SRC-005",i,"Possible merge conflict marker","Verify whether this is an unresolved merge conflict or an intentional example.")
        if (path.lower().endswith(".py") and re.fullmatch(r"\s*(breakpoint|pdb\.set_trace)\(\s*\)\s*(#.*)?",line)) or (path.lower().endswith((".js",".mjs",".ts",".jsx",".tsx")) and re.fullmatch(r"\s*debugger\s*;?\s*(//.*)?",line)):
            add("SRC-006",i,"Debug breakpoint","Verify whether the explicit debugger stop is intentional.")
        following=lines[i] if i<len(lines) else ""
        if path.lower().endswith(".py") and re.fullmatch(r"\s*except(?:\s+[^:]+)?\s*:\s*(#.*)?",line) and re.fullmatch(r"\s+pass\s*(#.*)?",following) and len(following)-len(following.lstrip())>len(line)-len(line.lstrip()):
            add("SRC-007",i,"Empty exception handler","Check whether intentionally ignoring this exception needs an explanation or handling.")
    if path.lower().endswith(".py"):
        try:
            tree=ast.parse(text, filename="<selected-file>")
            aliases={}
            for node in ast.walk(tree):
                if isinstance(node,ast.Import):
                    for a in node.names:
                        if a.name in ("pickle","yaml","tempfile","ssl"):aliases[a.asname or a.name]=a.name
                elif isinstance(node,ast.ImportFrom) and node.level==0 and node.module in ("pickle","yaml","tempfile","ssl"):
                    for a in node.names:
                        if a.name!="*":aliases[a.asname or a.name]=node.module+"."+a.name
            def qualified(node):
                if isinstance(node,ast.Name):return aliases.get(node.id,node.id)
                if isinstance(node,ast.Attribute):return qualified(node.value)+"."+node.attr
                return ""
            for node in ast.walk(tree):
                if not isinstance(node,ast.Call):continue
                qual=qualified(node.func)
                if qual in ("pickle.load","pickle.loads"):
                    add("SEC-004",node.lineno,"Review pickle deserialization","Never deserialize untrusted pickle data; consider a non-executing data format.")
                if qual=="yaml.load":
                    loader=next((qualified(k.value) for k in node.keywords if k.arg=="Loader"),qualified(node.args[1]) if len(node.args)>1 else "")
                    if loader not in ("yaml.SafeLoader","yaml.CSafeLoader"):
                        add("SEC-005",node.lineno,"Review YAML loader","Verify loader safety for untrusted documents; prefer safe_load where appropriate.")
                if qual=="tempfile.mktemp":
                    add("SEC-006",node.lineno,"Review temporary-file creation","Prefer an atomic temporary-file API; name-only creation can introduce a race.")
                if qual=="ssl._create_unverified_context":
                    add("SEC-007",node.lineno,"Review unverified TLS context","Use certificate verification unless an explicitly justified, isolated test requires otherwise.")
                name=node.func.id if isinstance(node.func,ast.Name) else node.func.attr if isinstance(node.func,ast.Attribute) else ""
                if isinstance(node.func,ast.Name) and name in ("eval","exec"):
                    add("SEC-001",node.lineno,"Review dynamic code execution","If input is untrusted, dynamic evaluation can be risky. Prefer explicit parsing or a restricted operation.")
                for kw in node.keywords:
                    if not isinstance(kw.value,ast.Constant):continue
                    if kw.arg=="shell" and kw.value.value is True and name in ("run","Popen","call","check_call","check_output"):
                        add("SEC-002",node.lineno,"Review shell invocation","Prefer an argument list without shell=True when possible; verify how input is constructed.")
                    if kw.arg=="verify" and kw.value.value is False and name in ("get","post","put","patch","delete","request"):
                        add("SEC-003",node.lineno,"Review certificate verification setting","Check whether this disables TLS verification; use trusted certificates where appropriate.")
            findings.sort(key=lambda f:(f["line"],f["code"]))
        except SyntaxError as exc:
            add("SRC-008",exc.lineno or 1,"Python parser rejected this file","The current Python parser could not parse this text. Check syntax, completeness and target Python version.")
        except (RecursionError,ValueError,MemoryError):
            pass

    selected=sorted((security+findings)[:30],key=lambda f:(f["line"],f["code"]))
    return {"path":path,"lines":len(text.splitlines()),"findings":selected,"limit_reached":len(security)+len(findings)>=30}
