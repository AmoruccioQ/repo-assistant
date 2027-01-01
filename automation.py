#!/usr/bin/env python3
"""Read-only tracked-tree maintenance report for GitHub Actions or local Git."""
from __future__ import annotations
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from intelligence import audit_dependencies, decode_manifest, classify_changes, MAX_BYTES
from maintenance import inventory_checks, readiness, improvement_plan

VERSION="0.9.0"
MAX_FILES=20000
MAX_TREE_BYTES=16*1024*1024
SHA=re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")


def git(root,*args,limit=MAX_TREE_BYTES):
    # Calls Git's read-only object commands; no shell, hooks, or target code execution.
    with subprocess.Popen(["git","-C",str(root),*args],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as proc:
        try:
            data=proc.stdout.read(limit+1)
            if len(data)>limit:
                proc.kill();proc.wait()
                raise ValueError("Git output exceeds the bounded audit size.")
            if proc.wait(timeout=15)!=0:
                raise ValueError("Git object unavailable; verify the checkout and fetch depth.")
        except BaseException:
            if proc.poll() is None:proc.kill();proc.wait()
            raise
    return data


def commit_sha(root,value="HEAD"):
    if value!="HEAD" and not SHA.fullmatch(value):
        raise ValueError("Commit must be HEAD or an exact hexadecimal SHA.")
    sha=git(root,"rev-parse","--verify",value+"^{commit}",limit=256).decode("ascii").strip()
    if not SHA.fullmatch(sha):
        raise ValueError("Invalid commit identifier.")
    return sha


def first_parent(root,head):
    # A shallow checkout may have the parent named but not present. Reject missing parent;
    # callers must fetch at least two commits when a parent exists.
    data=git(root,"cat-file","-p",head,limit=1024*1024)
    headers=data.split(b"\n\n",1)[0].splitlines()
    for line in headers:
        if line.startswith(b"parent "):
            return commit_sha(root,line[7:].decode("ascii"))
    return None


def tracked_tree(root,sha):
    if not SHA.fullmatch(sha):raise ValueError("Invalid tree commit.")
    raw=git(root,"ls-tree","-r","-z","--full-tree",sha)
    files={}
    truncated=False
    for record in raw.split(b"\0"):
        if not record:continue
        meta,sep,path=record.partition(b"\t")
        fields=meta.split()
        if not sep or len(fields)!=3:raise ValueError("Invalid tree record.")
        mode,kind,oid=fields
        if kind!=b"blob" or mode==b"120000":continue
        try:name=path.decode("utf-8")
        except UnicodeDecodeError:
            truncated=True;continue
        if len(files)>=MAX_FILES:
            truncated=True;break
        files[name]=(mode.decode("ascii"),oid.decode("ascii"))
    return {"files":files,"truncated":truncated}


def compare_trees(before,after):
    a,b=before["files"],after["files"]
    complete=not before["truncated"] and not after["truncated"]
    old=inventory_checks(a,before["truncated"])
    new=inventory_checks(b,after["truncated"])
    changes=[{"code":x["code"],"action":x["action"],"before":x["status"],"after":y["status"]} for x,y in zip(old,new) if x["status"]!=y["status"]]
    regression=[c for c in changes if c["before"]=="pass" and c["after"]=="fail"]
    resolved=[c for c in changes if c["before"]=="fail" and c["after"]=="pass"]
    return {"complete":complete,"added":len(b.keys()-a.keys()) if complete else None,"removed":len(a.keys()-b.keys()) if complete else None,"modified":sum(a[p]!=b[p] for p in a.keys()&b.keys()) if complete else None,"old_score":readiness(old),"new_score":readiness(new),"changes":changes,"regressions":regression,"resolved":resolved}


def report(root,head="HEAD",base=None,deep=False,osv=False):
    root=Path(root).resolve()
    head=commit_sha(root,head)
    base=first_parent(root,head) if base is None else commit_sha(root,base)
    after=tracked_tree(root,head)
    checks=inventory_checks(after["files"],after["truncated"])
    before=tracked_tree(root,base) if base else None
    delta=compare_trees(before,after) if before else None
    result={"version":VERSION,"head":head,"base":base,"files":len(after["files"]),"truncated":after["truncated"],"score":readiness(checks),"checks":checks,"plan":improvement_plan(checks),"comparison":delta}
    if deep or osv:
        def read_manifest(path):
            oid=after["files"][path][1]
            if not SHA.fullmatch(oid):raise ValueError("Invalid blob SHA.")
            limit=2*1024*1024 if path in ("package-lock.json","npm-shrinkwrap.json") else MAX_BYTES
            return decode_manifest(git(root,"cat-file","blob",oid,limit=limit),limit)
        result["dependencies"]=audit_dependencies(after["files"],read_manifest,after["truncated"])
        if before:
            a,b=before["files"],after["files"]
            paths=([(p,"removed") for p in a.keys()-b.keys()] if not after["truncated"] else [])+[(p,"added" if p not in a else "modified") for p in b if (p in a and a[p]!=b[p]) or (p not in a and not before["truncated"])]
            result["change_review"]=classify_changes(paths,not before["truncated"] and not after["truncated"])
    if osv:
        from security_audit import scan
        from lockfiles import attach_lock
        attach_lock(result["dependencies"],after["files"],read_manifest)
        result["security"]=scan(result["dependencies"])
    if deep or osv:
        from agent import task,prioritize
        items=[task("maintenance",c["code"],c["action"],c["detail"],c["priority"]) for c in result["plan"]]
        for f in result["dependencies"]["findings"]:items.append(task("dependency",f["code"],f["title"],f["detail"],f["priority"],package=f.get("package")))
        for f in result.get("change_review",{}).get("findings",[]):items.append(task("change",f["code"],f["title"],f["detail"],f["priority"]))
        for p in result.get("security",{}).get("packages",[]):
            if p["advisories"]:items.append(task("osv","OSV-MATCH","Review known advisory matches","Review advisory applicability and fixed candidates.","high",package=p["name"],version=p["version"]))
        result["workflow"]={"tasks":prioritize(items),"model":"not_requested","project_tests_run":False}
    return result


def markdown(r):
    score=lambda x:"Unavailable" if x is None else str(x)+"/100"
    lines=["# Repo Assistant — maintenance audit","",f"Head: `{r['head']}`","",f"Readiness: **{score(r['score'])}** · {r['files']} tracked files","",
           "Readiness checks measure file presence only, not security, test execution or code quality. No source code was executed or uploaded.","",
           "## Maintenance checklist","","| Criterion | Status | Weight |","| --- | --- | ---: |"]
    lines += [f"| {c['action']} | {c['status'].upper()} | {c['weight']} |" for c in r["checks"]]
    lines += ["","## Changes vs baseline",""]
    d=r["comparison"]
    if d is None:lines.append("No parent commit available (initial commit).")
    else:
        lines += [f"Baseline: `{r['base']}`","",f"Readiness: {score(d['old_score'])} → {score(d['new_score'])}",""]
        if d["complete"]:lines.append(f"Tracked files added: {d['added']} · removed: {d['removed']} · modified: {d['modified']}")
        else:lines.append("Incomplete tree inventory — file change counts unavailable.")
        lines += ["",f"Confirmed regressions: **{len(d['regressions'])}** · resolved criteria: **{len(d['resolved'])}**",""]
        for x in d["changes"]:lines.append(f"- {x['code']}: {x['action']} — {x['before']} → {x['after']}")
        if not d["changes"]:lines.append("No criterion status changes.")
    lines+=["","## Review tasks",""]
    lines += [f"- [ ] {c['action']} — {c['detail']}" for c in r["plan"]] or ["No confirmed missing criteria."]
    if "dependencies" in r:
        from intelligence import markdown_insights
        lines+=markdown_insights(r["dependencies"],r.get("change_review"))
    if "workflow" in r:
        lines += ["","## Prioritized workflow tasks",""]+[f"- {t['id']} [{t['priority']}] {t['title']}" for t in r["workflow"]["tasks"]]
    if "security" in r:
        from security_audit import markdown_osv
        lines+=markdown_osv(r["security"])
    lines+=["","Tasks are suggestions for human review. No issues were created automatically."]
    return "\n".join(lines)+"\n"


def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--repository",default=".")
    p.add_argument("--head",default="HEAD")
    p.add_argument("--base",help="Exact baseline commit SHA; default: first parent of head")
    p.add_argument("--output-dir",type=Path,required=True,help="New or empty directory for report.md and report.json")
    p.add_argument("--summary",type=Path,help="Optional existing GitHub Actions step summary file")
    p.add_argument("--osv",action="store_true",help="Opt in to external exact-version OSV queries")
    p.add_argument("--deep",action="store_true",help="Read supported tracked manifests and flag changed-file risks")
    p.add_argument("--fail-on-regression",action="store_true",help="Exit 2 when a confirmed pass-to-fail change is found")
    args=p.parse_args(argv)
    try:
        r=report(args.repository,args.head,args.base,args.deep,args.osv)
        args.output_dir.mkdir(parents=True,exist_ok=True)
        paths=[args.output_dir/"report.md",args.output_dir/"report.json"]
        if any(x.exists() or x.is_symlink() for x in paths):raise ValueError("Report files already exist; choose a new directory.")
        body=markdown(r)
        with paths[0].open("x",encoding="utf-8") as f:f.write(body)
        with paths[1].open("x",encoding="utf-8") as f:json.dump(r,f,indent=2)
        if args.summary:
            with args.summary.open("a",encoding="utf-8") as f:f.write(body)
        print(body)
        return 2 if args.fail_on_regression and r["comparison"] and r["comparison"]["regressions"] else 0
    except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
        print(f"Audit error: {exc}",file=sys.stderr)
        return 1


if __name__=="__main__":raise SystemExit(main())
