"""Explicit live network verification against public repository metadata and OSV."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from github_public import public_inventory
from intelligence import audit_dependencies,public_manifest
from security_audit import scan,query_osv,summarize

def main():
    for name in ("expressjs/express","prettier/prettier"):
        inv=public_inventory(name)
        deps=audit_dependencies(inv["paths"],lambda p:public_manifest(inv,p),inv["truncated"])
        result=scan(deps)
        print(name,"files",len(inv["paths"]),"exact",result["total_exact"],"attempted",result["attempted"],"checked",result["checked"],"versions with matches",sum(bool(p["advisories"]) for p in result["packages"]),flush=True)
        if not result["attempted"] or result["checked"]!=result["attempted"]:
            raise SystemExit("Live lookup incomplete: check network/API availability and current repository manifests.")
    p={"ecosystem":"PyPI","name":"jinja2","version":"2.4.1"}
    r=summarize(p,query_osv(p))
    print("OSV control",r["status"],len(r["advisories"]),flush=True)
    if r["status"]!="checked" or not r["advisories"]:raise SystemExit("Control query did not return expected advisory records.")
if __name__=="__main__":main()
