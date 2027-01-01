export const rules = [
  ["DOC-001",20,"high","Documentation","Add a root README","Explain purpose, setup and usage."],
  ["DOC-002",20,"high","Governance","Add an open-source license","Choose an appropriate license before accepting contributions."],
  ["DOC-003",10,"medium","Governance","Add contribution guidance","Describe how to report bugs, run tests and submit changes."],
  ["DOC-004",10,"medium","Governance","Publish a security policy","Explain how to report vulnerabilities privately."],
  ["CI-001",15,"medium","Automation","Add continuous integration","Run tests or relevant validation on changes."],
  ["TEST-001",20,"medium","Automation","Add conventional test files","Add automated tests or document where existing tests live."],
  ["META-001",5,"low","Hygiene","Add a root .gitignore","Exclude local settings, caches and generated files."]
];

export function normalizeRepo(input) {
  let value = input.trim();
  if (value.includes("://")) {
    // Validate raw path before URL normalization can collapse dot segments.
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?$/i.exec(value);
    if (!match) throw Error("Enter a public https://github.com/OWNER/REPO URL.");
    value = match[1];
  }
  value = value.replace(/\.git$/, "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) || value.split("/").some(x => x === "." || x === ".."))
    throw Error("Enter OWNER/REPO or a public GitHub URL.");
  return value;
}

export function evaluate(paths, truncated = false) {
  const files = [...new Set(paths)];
  const root = files.filter(p => !p.includes("/")).map(p => p.toUpperCase());
  const shared = [...root, ...files.filter(p => /^\.(github)\/[^/]+$|^docs\/[^/]+$/.test(p)).map(p => p.split("/").pop().toUpperCase())];
  const has = (prefix, list) => list.some(p => p === prefix || p.startsWith(prefix + "."));
  const values = [
    has("README", root), has("LICENSE", root) || root.some(p => ["COPYING","COPYING.TXT"].includes(p)),
    has("CONTRIBUTING", shared), has("SECURITY", shared),
    files.some(p => /^\.github\/workflows\/.*\.(yml|yaml)$/.test(p)),
    files.some(p => {const parts = p.split("/"), name = parts.pop(); return parts.some(x => ["test","tests","__tests__"].includes(x)) || name.startsWith("test_") || name.includes(".test.");}),
    files.includes(".gitignore")
  ];
  const checks = rules.map(([code,weight,priority,area,action,detail],i) => ({code,weight,priority,area,action,detail,status:values[i] ? "pass" : truncated ? "unknown" : "fail"}));
  return {checks,score:checks.some(c=>c.status==="unknown")?null:checks.filter(c=>c.status==="pass").reduce((sum,c)=>sum+c.weight,0),plan:checks.filter(c=>c.status==="fail").sort((a,b)=>b.weight-a.weight||a.code.localeCompare(b.code))};
}

export async function json(path, fetcher) {
  const response = await fetcher("https://api.github.com" + path, {headers:{Accept:"application/vnd.github+json"}, credentials:"omit",redirect:"error",signal:AbortSignal.timeout(20000)});
  if (!response.ok) {
    if (response.status === 404) throw Error("Repository not found or not public.");
    if ([403,429].includes(response.status)) throw Error("GitHub rate limit or access restriction. Try again later.");
    throw Error("GitHub returned HTTP " + response.status + ".");
  }
  return response.json();
}

export async function inspect(input, fetcher = fetch) {
  const name = normalizeRepo(input);
  const meta = await json("/repos/" + name, fetcher);
  if (meta.private !== false || typeof meta.default_branch !== "string" || !meta.default_branch) throw Error("Public repository with a default branch required.");
  const tree = await json("/repos/" + name + "/git/trees/" + encodeURIComponent(meta.default_branch) + "?recursive=1", fetcher);
  if (!Array.isArray(tree.tree)) throw Error("No repository tree available.");
  const paths = [...new Set(tree.tree.filter(e => e && e.type === "blob" && e.mode !== "120000" && typeof e.path === "string").map(e => e.path))].sort();
  const selected=new Set(paths.slice(0,20000));
  const candidates=tree.tree.filter(e=>e&&e.type==="blob"&&e.mode!=="120000"&&selected.has(e.path)&&eligible(e.path)&&Number.isInteger(e.size)&&e.size>=0&&e.size<=49152&&/^[a-f0-9]{40}$/.test(e.sha)).map(({path,size,sha})=>({path,size,sha})).sort((a,b)=>a.path.localeCompare(b.path)).slice(0,200);
  const manifestNames=new Set(["package.json","requirements.txt","package-lock.json","npm-shrinkwrap.json","pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb"]);
  const manifestPaths=paths.slice(0,20000).filter(p=>manifestNames.has(p));
  const manifests=tree.tree.filter(e=>e&&e.type==="blob"&&e.mode!=="120000"&&manifestPaths.includes(e.path)&&["package.json","requirements.txt","package-lock.json","npm-shrinkwrap.json"].includes(e.path)).map(({path,size,sha})=>({path,size,sha}));
  return {manifestPaths,manifests,name,branch:meta.default_branch,files:Math.min(paths.length,20000),truncated:!!tree.truncated||paths.length>20000,candidates,...evaluate(paths.slice(0,20000),!!tree.truncated||paths.length>20000)};
}

export function report(result) {
  const plain = v => String(v).replace(/[\r\n]/g," ");
  return ["# Repository readiness report", "", "**Repository:** "+plain(result.name), "**Readiness:** "+(result.score===null?"Unavailable (incomplete inventory)":result.score+"/100"), "", "Weighted file-presence checklist only; not code quality or security.", "", "## Checklist", ...result.checks.map(c=>"- "+c.status.toUpperCase()+" — "+c.action+" ("+c.weight+" points)"), "", "## Improvement plan", ...result.plan.map((c,i)=>(i+1)+". "+c.action+" — "+c.detail), "", ...(result.sourceReview?["## Selected-file review: "+plain(result.sourceReview.path),...result.sourceReview.findings.map(f=>"- Line "+f.line+": "+f.title+" — "+f.detail),result.sourceReview.findings.length?"":"No findings from these limited rules."] : []), ""].join("\n");
}

const allowedExt = /\.(py|js|mjs|ts|tsx|jsx|go|rs|java|c|cpp|h|cs|rb|php|md|markdown)$/i;
const blockedDirs=new Set([".git","node_modules","vendor","dist","build",".venv","venv","__pycache__"]);
export function eligible(path) {
  return typeof path==="string" && allowedExt.test(path) && !/[\\\x00-\x1f]/.test(path) && path.split("/").every(p=>p && !p.startsWith(".")&&!blockedDirs.has(p.toLowerCase())&&!/(^|[._-])(secret|secrets|credential|credentials|password|passwords|token|tokens|private|apikey|api_key)([._-]|$)/i.test(p));
}
export function reviewText(path,text){
  const lines=text.split(/\r?\n/);if(lines.at(-1)==="")lines.pop();
  const findings=[],security=[];
  const add=(code,line,title,detail)=>{const target=code.startsWith("SEC-")?security:findings;if(target.length<30)target.push({code,line,title,detail});};
  if(!text.trim())add("SRC-001",1,"Empty file","Verify whether the empty file is intentional.");
  lines.forEach((line,i)=>{
    const js=/\.(js|mjs|ts|jsx|tsx)$/i.test(path),py=/\.py$/i.test(path);
    if(js&&/^\s*(?:(?:const|let|var)\s+\w+\s*=\s*|return\s+)?(?:eval\s*\(|new\s+Function\s*\()/.test(line))add("SEC-001",i+1,"Review dynamic code execution","If input is untrusted, dynamic evaluation can be risky. Prefer explicit parsing or a restricted operation.");
    if(js&&/^\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.innerHTML\s*=/.test(line))add("SEC-008",i+1,"Review HTML injection sink","Check whether untrusted values can reach HTML insertion. Prefer textContent for plain text or a vetted sanitizer.");
    if(py&&/^\s*(?:(?:\w+)\s*=\s*|return\s+)?(?:eval|exec)\s*\(/.test(line))add("SEC-001",i+1,"Review dynamic code execution","If input is untrusted, dynamic evaluation can be risky. Prefer explicit parsing or a restricted operation.");
    if(py&&/^\s*(?:[\w.]+\s*=\s*)?(?:pickle\.loads?\s*\()/.test(line))add("SEC-004",i+1,"Review pickle deserialization","Never deserialize untrusted pickle data; consider a non-executing data format.");
    if(/^\s*(#|\/\/|\/\*|\*|<!--)/.test(line)&&/\b(TODO|FIXME|HACK|XXX)\b/.test(line))add("SRC-002",i+1,"Maintenance marker","Review this TODO/FIXME/HACK/XXX comment; it may be intentional.");
    if(line.length>200)add("SRC-003",i+1,"Very long line","Consider formatting for readability; generated or data-heavy lines may be intentional.");
    if(/\.py$/i.test(path)&&/^\s*except\s*:\s*(#.*)?$/.test(line))add("SRC-004",i+1,"Bare except clause","Consider catching a more specific exception; deliberate catch-all handling may be valid.");
    const isCode=!/\.(md|markdown)$/i.test(path);
    if(isCode&&/^(<{7} .+|={7}|>{7} .+)$/.test(line))add("SRC-005",i+1,"Possible merge conflict marker","Verify whether this is an unresolved merge conflict or an intentional example.");
    if((/\.py$/i.test(path)&&/^\s*(breakpoint|pdb\.set_trace)\(\s*\)\s*(#.*)?$/.test(line))||(/\.(js|mjs|ts|jsx|tsx)$/i.test(path)&&/^\s*debugger\s*;?\s*(\/\/.*)?$/.test(line)))add("SRC-006",i+1,"Debug breakpoint","Verify whether the explicit debugger stop is intentional.");
    if(/\.py$/i.test(path)&&/^\s*except(?:\s+[^:]+)?\s*:\s*(#.*)?$/.test(line)&&/^\s+pass\s*(#.*)?$/.test(lines[i+1]||"")&&(lines[i+1]||"").match(/^\s*/)[0].length>line.match(/^\s*/)[0].length)add("SRC-007",i+1,"Empty exception handler","Check whether intentionally ignoring this exception needs an explanation or handling.");

  });
  const selected=[...security,...findings].slice(0,30).sort((a,b)=>a.line-b.line||a.code.localeCompare(b.code));
  return {path,lines:lines.length,findings:selected,limit_reached:security.length+findings.length>=30};
}
export async function inspectFile(result,path,fetcher=fetch){
  const entry=result.candidates?.find(x=>x.path===path);
  if(!entry||!eligible(path)||!Number.isInteger(entry.size)||entry.size<0||entry.size>49152||!/^[a-f0-9]{40}$/.test(entry.sha))throw Error("File is not eligible for review.");
  const data=await json("/repos/"+normalizeRepo(result.name)+"/git/blobs/"+entry.sha,fetcher);
  if(data.encoding!=="base64"||typeof data.content!=="string"||data.content.length>100000)throw Error("Unsupported file encoding or size.");
  const binary=atob(data.content.replace(/\s/g,""));
  if(binary.length!==entry.size||binary.length>49152||binary.includes("\0"))throw Error("Unexpected file size or binary data.");
  const text=new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));
  return reviewText(path,text);
}
export function issueDraft(name, title, detail, path=null, line=null){
  const repo=normalizeRepo(name);
  const heading="[Repo Assistant] "+title;
  const body=["## Observation",detail,path?"File: "+path.replace(/[\r\n]/g," ")+(line?" (line "+line+")":""):"","## Suggested next step","Confirm the observation and decide whether a change is appropriate.","Generated as an unverified draft by Repo Assistant. Review before submitting."].filter(Boolean).join("\n\n");
  return "https://github.com/"+repo+"/issues/new?"+new URLSearchParams({title:heading,body}).toString();
}
