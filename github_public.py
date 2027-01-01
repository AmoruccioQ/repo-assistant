"""Read-only, unauthenticated GitHub metadata client (no cloned or executed code)."""
from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from urllib.parse import urlsplit, quote

REPO = re.compile(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\Z")
API = "https://api.github.com"


def repository_name(value: str) -> str:
    value = value.strip()
    if "://" in value:
        url = urlsplit(value)
        if url.scheme != "https" or url.netloc.lower() != "github.com" or url.query or url.fragment:
            raise ValueError("Enter a public https://github.com/OWNER/REPO URL.")
        value = url.path.strip("/")
    if value.endswith(".git"):
        value = value[:-4]
    if not REPO.fullmatch(value) or any(p in (".", "..") for p in value.split("/")):
        raise ValueError("Enter OWNER/REPO or a public GitHub repository URL.")
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request_json(path: str, expected=dict):
    request = urllib.request.Request(API + path, headers={"Accept": "application/vnd.github+json", "User-Agent": "Repo-Assistant/0.9.0"})
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=20) as response:
            data = response.read(16 * 1024 * 1024 + 1)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            raise ValueError("Repository not found or not public.") from exc
        if exc.code in (403, 429):
            raise ValueError("GitHub denied the request or rate limited it. Try again later.") from exc
        raise ValueError(f"GitHub returned HTTP {exc.code}.") from exc
    if len(data) > 16 * 1024 * 1024:
        raise ValueError("GitHub response exceeds the size limit.")
    result = json.loads(data)
    if not isinstance(result, expected):
        raise ValueError("Unexpected GitHub response.")
    return result


def public_inventory(value: str, fetch=request_json) -> dict:
    name = repository_name(value)
    meta = fetch("/repos/" + name)
    if meta.get("private") is not False:
        raise ValueError("Only public repositories are supported.")
    branch = meta.get("default_branch")
    if not isinstance(branch, str) or not branch:
        raise ValueError("No default branch available.")
    tree = fetch("/repos/" + name + "/git/trees/" + quote(branch, safe="") + "?recursive=1")
    entries = tree.get("tree")
    if not isinstance(entries, list):
        raise ValueError("No repository tree available.")
    paths = sorted({e["path"] for e in entries if isinstance(e, dict) and e.get("type") == "blob" and e.get("mode") != "120000" and isinstance(e.get("path"), str)})
    selected=set(paths[:20000])
    blobs={e["path"]:{"sha":e.get("sha"),"size":e.get("size")} for e in entries if isinstance(e,dict) and e.get("type")=="blob" and e.get("mode")!="120000" and isinstance(e.get("path"),str) and e["path"] in selected}
    return {"name": name, "branch": branch, "paths": paths[:20000], "truncated": bool(tree.get("truncated")) or len(paths) > 20000, "blobs":blobs}
