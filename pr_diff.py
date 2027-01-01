"""Bounded added-line heuristic review; no patch contents are serialized."""
import re

RULES=(
 ("PR-006",re.compile(r"^\s*(?:(?:[\w.]+\s*=\s*|return\s+))?(?:eval|exec)\s*\(")),
 ("PR-007",re.compile(r"^\s*(?:[\w.]+\s*=\s*)?pickle\.loads?\s*\(")),
 ("PR-008",re.compile(r"^\s*[\w$.]+\.innerHTML\s*=")),
)
HUNK=re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")
def review_diff(rows):
    findings=[];reviewed=0;skipped=0;eligible=0
    for row in rows:
        path=row.get("filename","");patch=row.get("patch")
        if row.get("status")=="removed" or not path.lower().endswith((".py",".js",".mjs",".ts",".jsx",".tsx")):continue
        eligible+=1
        if eligible>20 or not isinstance(patch,str) or len(patch)>32768 or not HUNK.match(patch):
            skipped+=1;continue
        line=None;remain=0;valid=True;hits=[]
        for raw in patch.split("\n"):
            h=HUNK.match(raw)
            if h:
                if remain:valid=False;break
                line=int(h[1]);remain=int(h[2]) if h[2] is not None else 1;continue
            if line is None:valid=False;break
            if raw.startswith("+") or raw.startswith(" "):
                remain-=1
                if remain<0:valid=False;break
                if raw.startswith("+"):
                    for code,pattern in RULES:
                        if (code=="PR-007" and not path.lower().endswith(".py")) or (code=="PR-008" and path.lower().endswith(".py")):continue
                        if pattern.search(raw[1:]) and len(hits)<20:hits.append({"code":code,"path":path,"line":line})
                line+=1
            elif raw.startswith("-") or raw=="\\ No newline at end of file" or raw=="":continue
            else:valid=False;break
        if not valid or remain:skipped+=1;continue
        reviewed+=1;findings.extend(hits)
    return {"eligible":eligible,"reviewed":reviewed,"skipped":skipped,"findings":findings[:30],"omitted":max(0,len(findings)-30)}
