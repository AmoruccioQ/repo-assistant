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

VERSION = "0.1.0"
SKIP = {".git", ".venv", "venv", "node_modules", "dist", "build", "__pycache__", ".cache"}
DOC_LINK = re.compile(r"(?<!!)\[[^\]\n]+\]\(([^)\s]+)\)")
MAX_DOC_BYTES = 256 * 1024
MAX_DOCS = 100


def audit(root: Path) -> dict:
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
    file_set = set(files)
    root_files = {f.upper() for f in files if "/" not in f}

    def add(code, priority, title, detail, path=None):
        findings.append(dict(code=code, priority=priority, title=title, detail=detail, path=path))

    checks = [
        ("README", "high", "DOC-001", "Missing root README", "Explain purpose, setup, usage and contribution steps."),
        ("LICENSE", "high", "DOC-002", "Missing root license", "Choose an appropriate license before accepting outside contributions."),
        ("CONTRIBUTING", "medium", "DOC-003", "Missing contribution guide", "Document how to report bugs, run tests and submit changes."),
        ("SECURITY", "medium", "DOC-004", "Missing security policy", "Provide a private vulnerability reporting process."),
    ]
    for prefix, priority, code, title, detail in checks:
        candidates = root_files | {f.split("/")[-1].upper() for f in files if f.count("/") == 1 and f.startswith((".github/", "docs/"))}
        applicable = root_files if prefix in {"README", "LICENSE"} else candidates
        if not any(f == prefix or f.startswith(prefix + ".") or (prefix == "LICENSE" and f in {"COPYING", "COPYING.TXT"}) for f in applicable):
            add(code, priority, title, detail)

    if not any(f.startswith(".github/workflows/") and f.endswith((".yml", ".yaml")) for f in files):
        add("CI-001", "medium", "No GitHub Actions workflow detected", "Consider an automated test or lint workflow if applicable.")
    if not any(any(part in {"test", "tests", "__tests__"} for part in f.split("/")[:-1]) or Path(f).name.startswith("test_") or ".test." in Path(f).name for f in files):
        add("TEST-001", "medium", "No conventional test files detected", "Add automated tests or document the existing test strategy.")
    if ".gitignore" not in file_set:
        add("META-001", "low", "Missing root .gitignore", "Ignore local settings, dependency caches and generated files as appropriate.")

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
        for target in set(DOC_LINK.findall(body)):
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
    return {"version": VERSION, "repository": root.name, "files_count": len(files), "markdown_scanned": scanned, "findings": findings}


def local_ai(result: dict, model: str) -> str:
    # Only fixed finding codes, priorities and counts leave the audit process.
    payload = {"files_count": result["files_count"], "findings": [{"code": f["code"], "priority": f["priority"], "title": f["title"]} for f in result["findings"][:50]]}
    prompt = "You are a repository maintenance advisor. Based only on the audit findings, suggest up to five practical improvements, prioritizing high issues. Do not invent findings or claim to have read source code. Return concise plain Markdown. Audit: " + json.dumps(payload)
    req = urllib.request.Request("http://127.0.0.1:11434/api/generate", data=json.dumps({"model": model, "prompt": prompt, "stream": False}).encode(), headers={"Content-Type": "application/json"})
    # Explicitly disable proxy use: local model only.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=120) as response:
        raw = json.loads(response.read(1024 * 1024))
    answer = raw.get("response")
    if not isinstance(answer, str) or not answer.strip():
        raise ValueError("Local model returned no advice.")
    return answer.strip()


def markdown(result: dict) -> str:
    lines = ["# Repository maintenance report", "", f"Files inspected: {result['files_count']} | Markdown files scanned: {result['markdown_scanned']}", "", "This is a heuristic audit, not a security scan or a guarantee of quality.", ""]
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
    if "ai_advice" in result:
        lines += ["## Local AI suggestions (review before acting)", "", result["ai_advice"], ""]
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repository", nargs="?", default=".", help="Local repository directory")
    parser.add_argument("--format", choices=["markdown", "json"], default="markdown")
    parser.add_argument("--output", type=Path, help="Write report to a new file (never overwrites)")
    parser.add_argument("--ollama-model", help="Optional installed local Ollama model name")
    parser.add_argument("--version", action="version", version=VERSION)
    args = parser.parse_args(argv)
    try:
        result = audit(Path(args.repository))
        if args.ollama_model:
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
