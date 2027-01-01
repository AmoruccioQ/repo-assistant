"""Opt-in live read-only audit of ten public repositories; never runs their code."""
import concurrent.futures
import json
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from agent import collect

REPOS=("expressjs/express","prettier/prettier","pallets/flask","psf/requests","pallets/click","encode/httpx","pytest-dev/pytest","typicode/lowdb","lodash/lodash","axios/axios")

def run(repo):
    try:
        p=collect(github=repo)
        return {"repository":repo,"readiness":p["readiness"],"tasks":len(p["tasks"]),"omitted":p["omitted_tasks"],"inventory":p["stages"]["inventory"],"dependencies":p["stages"]["dependencies"],"project_tests_run":False}
    except Exception as exc:
        return {"repository":repo,"error":str(exc)}

if __name__=="__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results=list(pool.map(run,REPOS))
    print(json.dumps(results,indent=2))
    raise SystemExit(any("error" in x for x in results))
