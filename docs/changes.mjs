import {evaluate,json,normalizeRepo} from "./audit.mjs";
const isSha=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
function inventory(raw){
  if(!Array.isArray(raw.tree))throw Error("Invalid Git tree.");
  const entries=new Map();let incomplete=raw.truncated===true;
  for(const e of raw.tree){
    if(!e||typeof e!=="object"){incomplete=true;continue;}
    if(e.type!=="blob"||e.mode==="120000")continue;
    if(typeof e.path!=="string"||!isSha(e.sha)||!["100644","100755"].includes(e.mode)){incomplete=true;continue;}
    if(entries.size>=20000&&!entries.has(e.path)){incomplete=true;continue;}
    entries.set(e.path,e.mode+":"+e.sha);
  }
  return {entries,incomplete,...evaluate([...entries.keys()],incomplete)};
}
export async function inspectChanges(result,fetcher=fetch){
  const repo=normalizeRepo(result.name),prefix="/repos/"+repo+"/git/";
  if(typeof result.branch!=="string"||!result.branch)throw Error("Missing branch.");
  const ref=await json(prefix+"ref/heads/"+encodeURIComponent(result.branch),fetcher);
  const head=ref.object?.sha;
  if(!isSha(head)||ref.object?.type!=="commit")throw Error("Invalid commit reference.");
  const commit=await json(prefix+"commits/"+head,fetcher);
  if(!Array.isArray(commit.parents)||!isSha(commit.tree?.sha))throw Error("Invalid commit metadata.");
  if(!commit.parents.length)return {head,base:null};
  const base=commit.parents[0]?.sha;
  if(!isSha(base))throw Error("Invalid parent reference.");
  const parent=await json(prefix+"commits/"+base,fetcher);
  if(!isSha(parent.tree?.sha))throw Error("Invalid parent tree.");
  const [a,b]=await Promise.all([parent.tree.sha,commit.tree.sha].map(s=>json(prefix+"trees/"+s+"?recursive=1",fetcher).then(inventory)));
  const counts=a.incomplete||b.incomplete?null:{added:0,removed:0,modified:0};
  if(counts){
    for(const [p,id] of b.entries){if(!a.entries.has(p))counts.added++;else if(a.entries.get(p)!==id)counts.modified++;}
    for(const p of a.entries.keys())if(!b.entries.has(p))counts.removed++;
  }
  const changes=b.checks.map((c,i)=>({...c,before:a.checks[i].status})).filter(c=>c.before!==c.status);
  return {head,base,counts,beforeScore:a.score,afterScore:b.score,changes};
}
