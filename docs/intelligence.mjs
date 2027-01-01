import {reviewDiff} from "./pr-diff.mjs";
import {json,normalizeRepo} from "./audit.mjs";
const manifests=["package.json","requirements.txt"],locks=["package-lock.json","npm-shrinkwrap.json","pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb"];
const max=128*1024, namePattern=/^(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_.-]{1,200}$/,pyName=/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/;
const npmPin=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,pyPin=/^==\s*\d[0-9A-Za-z.!+_-]*$/;
const direct=/(?:https?:\/\/|git\+|git:|ssh:|file:|link:|workspace:|github:|gitlab:|bitbucket:|\.\.?\/|^[^\s/]+\/[^\s/]+)/i;
const levels={"DEP-001":"medium","DEP-002":"high","DEP-003":"medium","DEP-004":"low","DEP-005":"medium","PR-001":"high","PR-002":"medium","PR-003":"medium","PR-004":"medium","PR-005":"low"};
const finding=(code,name)=>({code,priority:levels[code],...(name?{package:name}:{})});
const ordered=items=>items.sort((a,b)=>({high:0,medium:1,low:2}[a.priority]-{high:0,medium:1,low:2}[b.priority]||a.code.localeCompare(b.code)||(a.package||"").localeCompare(b.package||"")));
export function parseManifest(path,text){
  const entries=[];let unsupported=0;
  const add=(name,spec,scope,pattern,pin)=>{
    if(typeof name!=="string"||!pattern.test(name)||typeof spec!=="string"||spec.length>4096||entries.length>=500){unsupported++;return;}
    const kind=direct.test(spec)?"direct":pin.test(spec.trim())?"exact":"range";
    entries.push({name,scope,kind,...(kind==="exact"?{version:spec.trim().replace(/^==\s*/,""),ecosystem:path==="package.json"?"npm":"PyPI"}:{})});
  };
  if(path==="package.json"){
    const obj=JSON.parse(text);
    if(!obj||typeof obj!=="object"||Array.isArray(obj))throw Error("Invalid manifest.");
    for(const key of ["dependencies","devDependencies","optionalDependencies","peerDependencies"]){
      const group=Object.hasOwn(obj,key)?obj[key]:{};
      if(!group||typeof group!=="object"||Array.isArray(group)){unsupported++;continue;}
      for(const [name,spec] of Object.entries(group))add(name,spec,key,namePattern,npmPin);
    }
  }else if(path==="requirements.txt"){
    for(const raw of text.split(/\r?\n/)){
      const line=raw.trim().replace(/\s+#.*$/,"").trim();
      if(!line||line.startsWith("#"))continue;
      if(line.startsWith("-")||line.includes("\\")){unsupported++;continue;}
      const m=/^([a-zA-Z0-9][a-zA-Z0-9_.-]{0,199})(?:\[[^\]\n]+\])?\s*(.*)$/.exec(line);
      if(!m||m[2].includes(";")||m[2].includes("--")||(m[2].startsWith("@")&&!direct.test(m[2]))||(m[2]&&!/^(==|!=|~=|>|<|@)/.test(m[2]))){unsupported++;continue;}
      add(m[1],m[2],"requirements",pyName,pyPin);
    }
  }else throw Error("Unsupported manifest.");
  return {entries,unsupported};
}
export async function readManifest(result,path,fetcher=fetch){
  if(!["package.json","requirements.txt","package-lock.json","npm-shrinkwrap.json"].includes(path))throw Error("Unsupported manifest.");
  const repo=normalizeRepo(result.name),limit=locks.includes(path)?2*1024*1024:max;
      const e=result.manifests?.find(x=>x.path===path);
      if(!e||!/^[a-f0-9]{40}$/.test(e.sha)||!Number.isInteger(e.size)||e.size<0||e.size>limit)throw Error("Manifest unavailable.");
      const data=await json("/repos/"+repo+"/git/blobs/"+e.sha,fetcher);
      if(data.encoding!=="base64"||typeof data.content!=="string"||data.content.length>limit*2)throw Error("Invalid blob.");
      const binary=atob(data.content.replace(/\s/g,""));
      if(binary.length!==e.size||binary.length>limit||binary.includes("\0"))throw Error("Invalid size.");
      const text=new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));
  return text;
}
export async function inspectDependencies(result,fetcher=fetch){
  const repo=normalizeRepo(result.name),paths=new Set(result.manifestPaths||[]),findings=[],reports=[];
  let complete=!result.truncated;
  for(const path of manifests){
    if(!paths.has(path))continue;
    try{
      const text=await readManifest(result,path,fetcher);
      const {entries,unsupported}=parseManifest(path,text);
      reports.push({path,status:"reviewed",entries,unsupported});
      for(const e of entries)if(e.kind!=="exact")findings.push(finding(e.kind==="direct"?"DEP-002":"DEP-001",e.name));
      if(unsupported){findings.push(finding("DEP-004"));complete=false;}
      if(path==="package.json"&&entries.length&&!result.truncated&&!locks.some(p=>paths.has(p)))findings.push(finding("DEP-003"));
    }catch{reports.push({path,status:"unavailable",entries:[],unsupported:null});findings.push(finding("DEP-005"));complete=false;}
  }
  return {manifests:reports,complete,findings:ordered(findings)};
}
export function classifyChanges(paths,complete=true){
  const counts={workflow:0,dependency:0,test:0,source:0,removed:0};
  for(const [path,status] of paths){
    const lower=path.toLowerCase(),parts=lower.split("/"),name=parts.pop();
    if(lower.startsWith(".github/workflows/")&&/\.(ya?ml)$/.test(name))counts.workflow++;
    if([...manifests,...locks,"pyproject.toml","poetry.lock","uv.lock","pipfile","pipfile.lock","cargo.toml","cargo.lock","go.mod","go.sum","pom.xml","build.gradle"].includes(name))counts.dependency++;
    const test=parts.some(p=>["tests","test","__tests__"].includes(p))||name.startsWith("test_")||name.includes(".test.")||name.includes(".spec.");
    if(test)counts.test++;else if(/\.(py|js|mjs|ts|tsx|jsx|go|rs|java|rb|php|c|cpp|cs)$/.test(name))counts.source++;
    if(status==="removed")counts.removed++;
  }
  const codes=[];
  if(counts.workflow)codes.push("PR-001");if(counts.dependency)codes.push("PR-002");if(complete&&counts.source&&!counts.test)codes.push("PR-003");if(counts.removed)codes.push("PR-004");if(paths.length>=50)codes.push("PR-005");
  return {complete,visible_files:paths.length,counts,findings:ordered(codes.map(c=>finding(c)))};
}
export async function inspectPull(result,number,fetcher=fetch){
  const repo=normalizeRepo(result.name);
  if(!Number.isInteger(number)||number<1||number>2147483647)throw Error("Invalid pull request number.");
  const url="/repos/"+repo+"/pulls/"+number,meta=await json(url,fetcher);
  if(!Number.isInteger(meta.changed_files)||meta.changed_files<0)throw Error("Invalid pull request metadata.");
  const rows=await json(url+"/files?per_page=100",fetcher);
  if(!Array.isArray(rows))throw Error("Invalid changed files.");
  const seen=new Set(),paths=[],validRows=[];let valid=rows.length<=100;
  for(const row of rows.slice(0,100)){
    if(!row||typeof row.filename!=="string"||!["added","removed","modified","renamed","copied","changed","unchanged"].includes(row.status)||seen.has(row.filename)){valid=false;continue;}
    seen.add(row.filename);paths.push([row.filename,row.status]);validRows.push(row);
  }
  return {number,total_files:meta.changed_files,...classifyChanges(paths,valid&&paths.length===meta.changed_files),added_line_review:reviewDiff(validRows)};
}
