"""Local-only dashboard with optional server-side model access. No public hosting."""
from __future__ import annotations
import argparse
import json
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from agent import advise_plan

ROOT=Path(__file__).resolve().parent/"docs"
MAX_BODY=16*1024
from intelligence import MESSAGES
TITLES={
 "DOC-001":"Review README","DOC-002":"Review license","DOC-003":"Review contribution guide","DOC-004":"Review security policy",
 "CI-001":"Review continuous integration","TEST-001":"Review conventional tests","META-001":"Review gitignore",
 "SRC-001":"Review empty file","SRC-002":"Review maintenance marker","SRC-003":"Review long line","SRC-004":"Review bare except",
 "SRC-005":"Review conflict marker","SRC-006":"Review debugger stop","SRC-007":"Review empty exception handler",
 "SEC-001":"Review dynamic evaluation","SEC-002":"Review shell invocation","SEC-003":"Review disabled TLS verification",
 "SEC-004":"Review unsafe deserialization","SEC-005":"Review YAML loader","SEC-006":"Review temporary file creation",
 "SEC-007":"Review TLS context","SEC-008":"Review potentially unsafe JavaScript HTML insertion","OSV-MATCH":"Review known advisory matches",
 "PR-006":"Review added dynamic evaluation","PR-007":"Review added pickle deserialization","PR-008":"Review added HTML insertion",
 **{code:item[1] for code,item in MESSAGES.items()}
}
CODES={"maintenance":r"(?:DOC-00[1-4]|CI-001|TEST-001|META-001)","change":r"(?:DOC-00[1-4]|CI-001|TEST-001|META-001)","source":r"(?:SEC-00[1-8]|SRC-00[1-7])","pull":r"PR-00[1-8]","dependency":r"DEP-00[1-5]","osv":r"OSV-MATCH"}

def clean_tasks(body):
    if not isinstance(body,dict) or set(body)!={"tasks","consent"} or body["consent"] is not True:
        raise ValueError("Explicit consent is required.")
    rows=body["tasks"]
    if not isinstance(rows,list) or not 1<=len(rows)<=20:raise ValueError("Select 1–20 tasks.")
    out=[];seen=set()
    for row in rows:
        if not isinstance(row,dict) or set(row)!={"id","category","code","priority"} or not all(isinstance(v,str) for v in row.values()):raise ValueError("Invalid task.")
        ident,category,code,priority=(row[k] for k in ("id","category","code","priority"))
        if not re.fullmatch(r"RA-[0-9]{3}",ident) or ident in seen or category not in CODES or not re.fullmatch(CODES[category],code) or priority not in ("high","medium","low"):
            raise ValueError("Unsupported task metadata.")
        seen.add(ident);out.append({**row,"title":TITLES[code]})
    return {"tasks":out}

def make_server(port=8765,model=None,provider=None,adviser=advise_plan):
    token=secrets.token_urlsafe(32)
    gate=threading.Lock();last=[0.]
    files={p.name:p for p in ROOT.iterdir() if p.is_file() and not p.is_symlink() and p.suffix in (".html",".mjs",".css")}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def allowed(self):
            return self.headers.get("Host")==f"127.0.0.1:{self.server.server_port}"
        def respond(self,status,body,kind="application/json"):
            self.send_response(status);self.send_header("Content-Type",kind)
            self.send_header("Content-Length",str(len(body)));self.send_header("Cache-Control","no-store");self.send_header("X-Content-Type-Options","nosniff")
            self.send_header("Content-Security-Policy","frame-ancestors 'none'");self.send_header("Referrer-Policy","no-referrer")
            self.end_headers();self.wfile.write(body)
        def out(self,status,obj):self.respond(status,json.dumps(obj).encode())
        def do_GET(self):
            if not self.allowed():return self.out(403,{"error":"Forbidden"})
            if self.path=="/api/config":
                return self.out(200,{"enabled":bool(model),"provider":provider,"token":token if model else None})
            name="index.html" if self.path=="/" else self.path.removeprefix("/")
            if name not in files:return self.out(404,{"error":"Not found"})
            p=files[name];self.respond(200,p.read_bytes(),{".html":"text/html; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8"}[p.suffix])
        def do_POST(self):
            origin=f"http://127.0.0.1:{self.server.server_port}"
            if not self.allowed() or self.headers.get("Origin")!=origin or not secrets.compare_digest(self.headers.get("X-Repo-Session",""),token):
                return self.out(403,{"error":"Forbidden"})
            if self.path!="/api/advice" or not model:return self.out(404,{"error":"Model unavailable"})
            if self.headers.get("Content-Type")!="application/json":return self.out(415,{"error":"JSON required"})
            try:
                n=int(self.headers.get("Content-Length","0"))
                if not 0<n<=MAX_BODY:raise ValueError()
                self.connection.settimeout(10)
                plan=clean_tasks(json.loads(self.rfile.read(n)))
            except (ValueError,TypeError,OSError,RecursionError):
                return self.out(400,{"error":"Invalid request"})
            if not gate.acquire(False):return self.out(429,{"error":"Model busy"})
            try:
                if time.monotonic()-last[0]<10:return self.out(429,{"error":"Wait before retrying"})
                last[0]=time.monotonic()
                suggestions=adviser(plan,model,provider,provider=="openai")
                self.out(200,{"suggestions":suggestions})
            except (OSError,ValueError,TypeError,RecursionError):
                self.out(502,{"error":"Model unavailable; deterministic plan retained"})
            finally:gate.release()
    return ThreadingHTTPServer(("127.0.0.1",port),Handler)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--port",type=int,default=8765)
    m=p.add_mutually_exclusive_group();m.add_argument("--ollama-model");m.add_argument("--openai-model")
    p.add_argument("--allow-cloud",action="store_true");args=p.parse_args()
    if args.openai_model and (not args.allow_cloud or not os.environ.get("OPENAI_API_KEY")):
        p.error("OpenAI requires --allow-cloud and OPENAI_API_KEY in the server environment.")
    server=make_server(args.port,args.ollama_model or args.openai_model,"openai" if args.openai_model else "ollama" if args.ollama_model else None)
    print(f"Local dashboard: http://127.0.0.1:{server.server_port} (not a public server)",flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
if __name__=="__main__":main()
