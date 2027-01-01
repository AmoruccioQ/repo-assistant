"""Bounded npm lockfile v2/v3 package inventory (no installation or resolution)."""
from __future__ import annotations
import json
import re
from intelligence import NAME,NPM_PIN
MAX_LOCK_BYTES=2*1024*1024
MAX_LOCK_ENTRIES=3000
NPM_LOCKS=("npm-shrinkwrap.json","package-lock.json")
# Only normal node_modules paths; workspace/link/local targets are not resolved.
NODE_PATH=re.compile(r"(?:node_modules/(?:@[A-Za-z0-9_.-]+/)?[A-Za-z0-9_.-]+/)*node_modules/((?:@[A-Za-z0-9_.-]+/)?[A-Za-z0-9_.-]+)\Z")
def parse_lock(text):
    data=json.loads(text)
    if not isinstance(data,dict) or data.get("lockfileVersion") not in (2,3) or not isinstance(data.get("packages"),dict):
        raise ValueError("Only npm lockfileVersion 2/3 packages maps are supported.")
    entries=[];skipped=0
    for path,item in data["packages"].items():
        if path=="":continue
        match=NODE_PATH.fullmatch(path) if len(path)<=1024 else None
        if not match or not isinstance(item,dict) or item.get("link") or item.get("inBundle"):
            skipped+=1;continue
        name=match[1];version=item.get("version");resolved=item.get("resolved")
        if not NAME.fullmatch(name) or item.get("name",name)!=name or not isinstance(version,str) or not NPM_PIN.fullmatch(version) or len(version)>120 or len(entries)>=MAX_LOCK_ENTRIES:
            skipped+=1;continue
        # Custom registries, local files, tarball/Git URLs are not assumed identical
        # to npm registry packages. Missing resolved is also left unknown.
        if not isinstance(resolved,str) or not resolved.startswith("https://registry.npmjs.org/"):
            skipped+=1;continue
        entries.append({"name":name,"version":version,"kind":"exact","ecosystem":"npm","scope":"lockfile"})
    return entries,skipped

def attach_lock(deps,paths,read):
    available=set(paths);path=next((p for p in NPM_LOCKS if p in available),None)
    if not path:
        if available.intersection(("pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb")):
            deps["lockfile"]={"path":None,"status":"unsupported","entries":[],"unsupported":None};deps["complete"]=False
        return deps
    try:
        entries,skipped=parse_lock(read(path))
        deps["lockfile"]={"path":path,"status":"reviewed","entries":entries,"unsupported":skipped}
        if skipped:deps["complete"]=False
    except (OSError,ValueError,RecursionError):
        deps["lockfile"]={"path":path,"status":"unavailable","entries":[],"unsupported":None};deps["complete"]=False
    return deps
