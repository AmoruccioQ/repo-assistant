#!/usr/bin/env python3
"""Read-only repository maintenance audit with optional local AI advice."""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

from maintenance import inventory_checks, readiness, improvement_plan, remote_result
from github_public import public_inventory, NoRedirect

from source_review import local_file, public_file, review, MAX_FILES
from review_ai import advise
from lockfiles import attach_lock
from security_audit import scan as scan_osv, markdown_osv, verify_candidate
from intelligence import audit_dependencies, local_manifest, public_manifest, pull_review, markdown_insights

VERSION = "0.8.0"
SKIP = {".git", ".venv", "venv", "node_modules", "dist", "build", "__pycache__", ".cache"}
DOC_LINK = re.compile(r"(?<!!)\[[^\]\n]+\]\(([^)\s]+)\)")
MAX_DOC_BYTES = 256 * 1024
MAX_DOCS = 100


def audit(root: Path, include_paths=False) -> dict:
    root = root.resolve()
    if not root.is_dir():
        raise ValueError("Repository directory does not exist.")
    findings = []
    files = []
    truncated = False
    for directory, dirs, names in os.walk(root, followlinks=False):
        base = Path(directory)
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not (base / d).is_symlink())
        for name in sorted(names):
            path = base / name
            if not path.is_symlink() and path.is_file():
                files.append(path.relative_to(root).as_posix())
            if len(files) >= 20000:
                truncated = True
                break
        if truncated:
            break

    def add(code, priority, title, detail, path=None):
        findings.append(dict(code=code, priority=priority, title=title, detail=detail, path=path))

    checks = inventory_checks(files, truncated)
    for check in improvement_plan(checks):
        add(check["code"], check["priority"], check["action"], check["detail"])

    docs = [f for f in files if f.lower().endswith((".md", ".markdown"))]
    scanned = 0
    skipped = 0
    for rel in docs[:MAX_DOCS]:
        path = root / rel
        try:
            with path.open("rb") as fh:
                data = fh.read(MAX_DOC_BYTES + 1)
            if len(data) > MAX_DOC_BYTES:
                skipped += 1
                continue
            body = data.decode("utf-8")
        except (OSError, UnicodeError):
            skipped += 1
            continue
        scanned += 1
        for target in sorted(set(DOC_LINK.findall(body))):
            target = target.split("#", 1)[0].split("?", 1)[0]
            if not target or re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:", target) or target.startswith(("//", "/")):
                continue
            from urllib.parse import unquote
            resolved = (path.parent / unquote(target)).resolve()
            if not resolved.is_relative_to(root):
                continue
            if not resolved.exists():
                add("LINK-001", "medium", "Possible broken local documentation link", "Check the relative destination; fenced examples may cause false positives.", rel)
                break
    if truncated or len(docs) > MAX_DOCS or skipped:
        add("SCOPE-001", "low", "Audit coverage is limited", f"File cap reached: {truncated}; markdown files not scanned: {max(0, len(docs)-MAX_DOCS)+skipped}.")
    order = {"high": 0, "medium": 1, "low": 2}
    findings.sort(key=lambda x: (order[x["priority"]], x["code"], x["path"] or ""))
    return {"version": VERSION, "repository": root.name, "source": "local", "files_count": len(files), "markdown_scanned": scanned, "findings": findings, "checks": checks, "readiness": readiness(checks), "plan": improvement_plan(checks), **({"_paths":files,"_truncated":truncated} if include_paths else {})}


def local_ai(result: dict, model: str) -> str:
    # Only fixed finding codes, priorities and counts leave the audit process.
    payload = {"files_count": result["files_count"], "findings": [{"code": f["code"], "priority": f["priority"], "title": f["title"]} for f in result["findings"][:50]]}
    prompt = "You are a repository maintenance advisor. Based only on the audit findings, suggest up to five practical improvements, prioritizing high issues. Do not invent findings or claim to have read source code. Return concise plain Markdown. Audit: " + json.dumps(payload)
    req = urllib.request.Request("http://127.0.0.1:11434/api/generate", data=json.dumps({"model": model, "prompt": prompt, "stream": False}).encode(), headers={"Content-Type": "application/json"})
    # Explicitly disable proxy use: local model only.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(req, timeout=120) as response:
        raw = json.loads(response.read(1024 * 1024))
    answer = raw.get("response") if isinstance(raw, dict) else None
    if not isinstance(answer, str) or not answer.strip():
        raise ValueError("Local model returned no advice.")
    return answer.strip()


def markdown(result: dict) -> str:
    lines = ["# Repository maintenance report", "", f"Files inspected: {result['files_count']} | Markdown files scanned: {result['markdown_scanned']}", "", "This is a heuristic audit, not a security scan or a guarantee of quality.", ""]
    score = result.get("readiness")
    if result.get("source") == "github-public":
        lines += ["Public GitHub inventory; only explicitly selected text files receive additional inspection. Local link checks are not run remotely.", ""]
    lines += [f"**Maintenance readiness: {score}/100**" if score is not None else "**Maintenance readiness: unavailable (incomplete inventory)**", "", "This weighted checklist measures file presence, not code quality, security or project popularity.", ""]
    for level in ("high", "medium", "low"):
        subset = [f for f in result["findings"] if f["priority"] == level]
        lines += [f"## {level.title()} priority ({len(subset)})", ""]
        for f in subset:
            lines.append(f"- **{f['code']}: {f['title']}** — {f['detail']}")
            if f["path"]:
                safe_path = f["path"].replace("`", "'").replace("\r", "").replace("\n", " ")
                lines.append(f"  - Path: `{safe_path}`")
        if not subset:
            lines.append("- No findings in this category.")
        lines.append("")
    lines += ["## Prioritized improvement plan", ""]
    for i, check in enumerate(result.get("plan", []), 1):
        lines.append(f"{i}. {check['action']} (+{check['weight']} readiness points if satisfied) — {check['detail']}")
    if not result.get("plan"):
        lines.append("No confirmed missing checklist items.")
    lines.append("")
    if result.get("source_reviews"):
        lines += ["## Selected-file review (heuristics; not a security scan)", ""]
        for reviewed in result["source_reviews"]:
            safe_path=reviewed["path"].replace("\n"," ").replace("`","'")
            lines.append(f"### `{safe_path}` ({reviewed['lines']} lines)")
            for f in reviewed["findings"]:
                lines.append(f"- Line {f['line']}: {f['title']} — {f['detail']}")
            if not reviewed["findings"]:
                lines.append("- No findings from these limited rules.")
            if reviewed["limit_reached"]:
                lines.append("- Finding limit reached.")
            lines.append("")
    if "dependencies" in result or "pull_request" in result:
        lines += markdown_insights(result.get("dependencies"),result.get("pull_request"))
    if "security" in result:lines+=markdown_osv(result["security"])
    if "repair" in result:lines.extend(["","## Proposed patch (not applied)","",result["repair"]["draft"]])
    if "ai_advice" in result:
        lines += ["## AI suggestions (unverified; review before acting)", "", result["ai_advice"], ""]
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repository", nargs="?", default=".", help="Local repository directory")
    parser.add_argument("--github", metavar="OWNER/REPO", help="Audit a public GitHub repository by name or HTTPS URL")
    parser.add_argument("--format", choices=["markdown", "json"], default="markdown")
    parser.add_argument("--output", type=Path, help="Write report to a new file (never overwrites)")
    models=parser.add_mutually_exclusive_group()
    models.add_argument("--ollama-model", help="Optional installed local Ollama model name")
    models.add_argument("--openai-model", help="Optional OpenAI model name; public source review only")
    parser.add_argument("--review-file", action="append", default=[], metavar="PATH", help="Review an explicit repository-relative text file (up to three)")
    parser.add_argument("--allow-cloud-review", action="store_true", help="Explicitly allow selected public source to be sent to OpenAI; API charges may apply")
    parser.add_argument("--dependency-audit", action="store_true", help="Read root package.json and requirements.txt; inspect declared dependency hygiene")
    parser.add_argument("--osv", action="store_true", help="Opt in: send up to 24 exact direct package names and versions to OSV.dev; may include private package names")
    parser.add_argument("--lockfile-audit", action="store_true", help="Inspect root npm lockfile v2/v3 (no installation)")
    parser.add_argument("--osv-page",type=int,default=1,help="Batch of 24 distinct versions; default 1")
    parser.add_argument("--osv-verify", nargs=3, metavar=("ECOSYSTEM","NAME","VERSION"), help="With --osv, re-query a fixed candidate returned for the same package")
    parser.add_argument("--patch-output", type=Path, help="With --osv-verify, write a reviewed manifest-only patch to a new file")
    parser.add_argument("--pull-request", type=int, metavar="NUMBER", help="Review changed-file metadata for a public GitHub pull request")
    parser.add_argument("--version", action="version", version=VERSION)
    args = parser.parse_args(argv)
    try:
        if args.patch_output and not args.osv_verify:raise ValueError("--patch-output requires --osv-verify.")
        if args.osv_verify and not args.osv:raise ValueError("--osv-verify requires --osv.")
        if args.osv or args.lockfile_audit:args.dependency_audit=True
        if len(set(args.review_file))!=len(args.review_file) or len(args.review_file)>MAX_FILES:
            raise ValueError("Select up to three distinct files.")
        if args.openai_model and (not args.github or not args.review_file or not args.allow_cloud_review):
            raise ValueError("OpenAI review requires --github, --review-file and --allow-cloud-review.")
        if args.pull_request is not None and not args.github:raise ValueError("--pull-request requires --github.")
        inventory=public_inventory(args.github) if args.github else None
        result = remote_result(inventory, VERSION) if inventory else audit(Path(args.repository),include_paths=args.dependency_audit)
        if args.dependency_audit:
            result["dependencies"]=audit_dependencies(inventory["paths"] if inventory else result["_paths"],lambda path:public_manifest(inventory,path) if inventory else local_manifest(args.repository,path),inventory["truncated"] if inventory else result["_truncated"])
        if args.osv or args.lockfile_audit:
            attach_lock(result["dependencies"],inventory["paths"] if inventory else result["_paths"],lambda p:public_manifest(inventory,p) if inventory else local_manifest(args.repository,p))
        if args.osv:result["security"]=scan_osv(result["dependencies"],page=args.osv_page)
        if args.osv_verify:result["security"]["candidate_verification"]=verify_candidate(result["security"],*args.osv_verify)
        if args.patch_output:
            from repair import dependency_edit,draft_text
            from intelligence import LOCKS
            path="package.json" if args.osv_verify[0]=="npm" else "requirements.txt"
            paths=inventory["paths"] if inventory else result["_paths"]
            text=public_manifest(inventory,path) if inventory else local_manifest(args.repository,path)
            plan=dependency_edit(path,text,result["security"],bool(set(paths).intersection(LOCKS)) if path=="package.json" else False)
            with args.patch_output.open("x",encoding="utf-8",newline="\n") as fh:fh.write(plan["patch"])
            result["repair"]={k:v for k,v in plan.items() if k!="patch"}
            result["repair"]["draft"]=draft_text(plan)
        result.pop("_paths",None);result.pop("_truncated",None)
        if args.pull_request is not None:
            result["pull_request"]=pull_review(inventory["name"],args.pull_request)
        if args.review_file:
            files=[(path,public_file(inventory,path) if inventory else local_file(args.repository,path)) for path in args.review_file]
            result["source_reviews"]=[review(path,source) for path,source in files]
            if args.ollama_model or args.openai_model:
                try:
                    result["ai_advice"]=advise(files,result["source_reviews"],args.ollama_model or args.openai_model,"ollama" if args.ollama_model else "openai",allow_cloud=args.allow_cloud_review,public=bool(inventory))
                except (OSError,ValueError) as exc:
                    print(f"AI review unavailable; static report retained: {exc}",file=sys.stderr)
        elif args.ollama_model:
            try:
                result["ai_advice"] = local_ai(result, args.ollama_model)
            except (OSError, ValueError) as exc:
                print(f"Local AI unavailable; deterministic report retained: {exc}", file=sys.stderr)
        content = json.dumps(result, indent=2, ensure_ascii=False) if args.format == "json" else markdown(result)
        if args.output:
            with args.output.open("x", encoding="utf-8") as fh:
                fh.write(content + "\n")
            print(f"Report saved: {args.output}")
        else:
            print(content)
        return 0
    except (ValueError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
