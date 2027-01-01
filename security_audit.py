"""Opt-in OSV lookup for bounded exact direct dependency versions.

No dependency resolution, package installs, code uploads or automatic updates.
"""
from __future__ import annotations
import concurrent.futures
import json
import re
import urllib.request
from github_public import NoRedirect
from intelligence import NAME, PY_NAME, NPM_PIN, PY_PIN

OSV_URL="https://api.osv.dev/v1/query"
MAX_QUERIES=24
MAX_RESPONSE=2*1024*1024
MAX_MATCHES=100
ID=re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,119}\Z")

def normalize_name(ecosystem,name):
    return re.sub(r"[-_.]+","-",name).lower() if ecosystem=="PyPI" else name

def version_valid(ecosystem,version):
    return isinstance(version,str) and len(version)<=120 and bool(NPM_PIN.fullmatch(version) if ecosystem=="npm" else PY_PIN.fullmatch("=="+version))

def candidates(deps,page=1):
    if type(page)!=int or not 1<=page<=200:raise ValueError("Page must be 1–200.")
    unique={};skipped=0
    for manifest in deps["manifests"]+([deps["lockfile"]] if deps.get("lockfile") else []):
        for e in manifest["entries"]:
            eco=e.get("ecosystem");name=e.get("name");version=e.get("version")
            if e.get("kind")!="exact" or eco not in ("npm","PyPI") or not isinstance(name,str) or not (NAME if eco=="npm" else PY_NAME).fullmatch(name) or not version_valid(eco,version):
                skipped+=1;continue
            name=normalize_name(eco,name)
            key=(eco,name,version)
            if key not in unique:unique[key]=({"ecosystem":eco,"name":name,"version":version},e.get("scope")=="lockfile")
    all_packages=[p for p,_ in sorted(unique.values(),key=lambda item:(item[1],item[0]["ecosystem"],item[0]["name"],item[0]["version"]))]
    return all_packages[(page-1)*MAX_QUERIES:page*MAX_QUERIES],skipped,len(all_packages)

def query_osv(package):
    req=urllib.request.Request(OSV_URL,data=json.dumps({"package":{"name":package["name"],"ecosystem":package["ecosystem"]},"version":package["version"]}).encode(),headers={"Content-Type":"application/json","Accept":"application/json","User-Agent":"Repo-Assistant/0.8.0"},method="POST")
    with urllib.request.build_opener(NoRedirect()).open(req,timeout=12) as res:
        data=res.read(MAX_RESPONSE+1)
    if len(data)>MAX_RESPONSE:raise ValueError("OSV response too large.")
    return json.loads(data)

def summarize(package,raw):
    if not isinstance(raw,dict) or "error" in raw or "code" in raw or "message" in raw or (raw and not any(k in raw for k in ("vulns","next_page_token"))):raise ValueError("Invalid OSV response.")
    vulns=raw.get("vulns",[])
    if not isinstance(vulns,list):raise ValueError("Invalid OSV vulnerability list.")
    complete=not raw.get("next_page_token") and len(vulns)<=MAX_MATCHES
    matches=[];seen=set()
    for record in vulns[:MAX_MATCHES]:
        if not isinstance(record,dict) or not isinstance(record.get("id"),str) or not ID.fullmatch(record["id"]):
            complete=False;continue
        if record.get("withdrawn"):continue
        identifier=record["id"]
        if identifier in seen:continue
        seen.add(identifier);fixed=set()
        # All matching package fixed events are candidates, not a recommendation of
        # a particular upgrade. They can refer to different affected branches.
        affected=record.get("affected",[])
        if not isinstance(affected,list):affected=[]
        for a in affected:
            if not isinstance(a,dict) or not isinstance(a.get("package"),dict):continue
            p=a["package"]
            if p.get("ecosystem")!=package["ecosystem"] or not isinstance(p.get("name"),str) or normalize_name(package["ecosystem"],p["name"])!=package["name"]:continue
            ranges=a.get("ranges",[])
            if not isinstance(ranges,list):continue
            for r in ranges:
                if not isinstance(r,dict) or r.get("type") not in ("SEMVER","ECOSYSTEM") or not isinstance(r.get("events"),list):continue
                for event in r["events"]:
                    if isinstance(event,dict) and version_valid(package["ecosystem"],event.get("fixed")):fixed.add(event["fixed"])
        matches.append({"id":identifier,"fixed_candidates":sorted(fixed)[:20]})
    return {**package,"status":"checked" if complete else "partial","advisories":matches}

def scan(deps,query=query_osv,page=1):
    selected,skipped,total=candidates(deps,page)
    def one(p):
        try:return summarize(p,query(p))
        except (OSError,ValueError,TypeError,RecursionError):
            return {**p,"status":"unavailable","advisories":[]}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results=list(pool.map(one,selected))
    checked=sum(p["status"]=="checked" for p in results)
    return {"provider":"OSV","page":page,"lockfile_status":deps.get("lockfile",{}).get("status","not_inspected"),"total_exact":total,"attempted":len(selected),"checked":checked,"skipped_declarations":skipped,"omitted_exact":total-len(selected),"complete":bool(deps["complete"] and not skipped and checked==total),"packages":results}

def verify_candidate(report,ecosystem,name,version,query=query_osv):
    if ecosystem not in ("npm","PyPI") or not isinstance(name,str) or not version_valid(ecosystem,version):
        raise ValueError("Invalid candidate version.")
    wanted=normalize_name(ecosystem,name)
    if not any(p["ecosystem"]==ecosystem and p["name"]==wanted and version in a["fixed_candidates"] for p in report["packages"] for a in p["advisories"]):
        raise ValueError("Candidate not present in the current advisory results.")
    package={"ecosystem":ecosystem,"name":wanted,"version":version}
    try:return summarize(package,query(package))
    except (OSError,ValueError,TypeError,RecursionError):
        return {**package,"status":"unavailable","advisories":[]}

def markdown_osv(report):
    lines=["","## Known vulnerability lookup (OSV)","",f"Completed queries: {report['checked']}/{report['total_exact']} exact direct versions; skipped declarations: {report['skipped_declarations']}; omitted exact versions: {report['omitted_exact']}.", "This is a bounded lookup, not proof of security. Supported npm lockfiles may include transitive installed versions; unpinned declarations and unsupported lockfile formats are not resolved. Fixed candidates may belong to different branches; verify release notes and re-scan a chosen upgrade before applying it."]
    lines.append(f"Page: {report.get('page',1)}; lockfile: {report.get('lockfile_status','not_inspected')}.")
    if not report["complete"]:lines.append("Coverage incomplete: no repository-wide clearance is possible.")
    if not report["packages"]:lines.append("No eligible exact versions to query.")
    for p in report["packages"]:
        lines.append(f"- {p['ecosystem']} {p['name']} {p['version']}: {p['status']}, {len(p['advisories'])} returned advisory IDs")
        for a in p["advisories"]:
            lines.append(f"  - [{a['id']}](https://osv.dev/vulnerability/{a['id']}) — reported fixed-version candidates: "+(", ".join(a["fixed_candidates"]) or "not available"))
    if "candidate_verification" in report:
        p=report["candidate_verification"]
        lines.extend(["","### Candidate re-check",f"{p['ecosystem']} {p['name']} {p['version']}: {p['status']}; {len(p['advisories'])} advisory records returned. No automatic upgrade was performed."])
    return lines
