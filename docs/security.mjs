import {attachLock} from "./lockfiles.mjs";
import {inspectDependencies} from "./intelligence.mjs";
const maxQueries=24,maxBytes=2*1024*1024,maxMatches=100;
const npmName=/^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]{1,200}$/,pyName=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const npmVersion=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,pyVersion=/^\d[0-9A-Za-z.!+_-]*$/;
const idPattern=/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const normal=(eco,name)=>eco==="PyPI"?name.toLowerCase().replace(/[-_.]+/g,"-"):name;
const versionValid=(eco,version)=>typeof version==="string"&&version.length<=120&&(eco==="npm"?npmVersion:pyVersion).test(version);
export function candidates(deps,page=1){
  if(!Number.isInteger(page)||page<1||page>200)throw Error("Invalid page.");
  const unique=new Map();let skipped=0;
  for(const m of [...deps.manifests,...(deps.lockfile?[deps.lockfile]:[])])for(const e of m.entries){
    const {ecosystem:eco,name,version}=e;
    if(e.kind!=="exact"||!["npm","PyPI"].includes(eco)||typeof name!=="string"||!(eco==="npm"?npmName:pyName).test(name)||!versionValid(eco,version)){skipped++;continue;}
    const n=normal(eco,name),key=eco+":"+n+":"+version;if(!unique.has(key))unique.set(key,{p:{ecosystem:eco,name:n,version},locked:e.scope==="lockfile"});
  }
  const all=[...unique.values()].sort((a,b)=>{const x=a.p.ecosystem+":"+a.p.name+":"+a.p.version,y=b.p.ecosystem+":"+b.p.name+":"+b.p.version;return Number(a.locked)-Number(b.locked)||(x<y?-1:x>y?1:0);}).map(x=>x.p);
  return {selected:all.slice((page-1)*maxQueries,page*maxQueries),skipped,total:all.length};
}
async function boundedJson(response){
  if(!response.ok)throw Error("OSV unavailable.");
  if(Number(response.headers?.get("content-length"))>maxBytes)throw Error("Response too large.");
  if(!response.body){const text=await response.text();if(text.length>maxBytes)throw Error("Response too large.");return JSON.parse(text);}
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,text="";
  try{
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error("Response too large.");}text+=decoder.decode(value,{stream:true});}
    return JSON.parse(text+decoder.decode());
  }finally{reader.releaseLock();}
}
export async function queryOSV(p,fetcher=fetch){
  const response=await fetcher("https://api.osv.dev/v1/query",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},credentials:"omit",redirect:"error",signal:AbortSignal.timeout(12000),body:JSON.stringify({package:{name:p.name,ecosystem:p.ecosystem},version:p.version})});
  return boundedJson(response);
}
export function summarize(p,raw){
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||["error","code","message"].some(k=>Object.hasOwn(raw,k))||(Object.keys(raw).length&&!["vulns","next_page_token"].some(k=>Object.hasOwn(raw,k))))throw Error("Invalid OSV response.");
  const vulns=Object.hasOwn(raw,"vulns")?raw.vulns:[];
  if(!Array.isArray(vulns))throw Error("Invalid OSV vulnerabilities.");
  let complete=!raw.next_page_token&&vulns.length<=maxMatches;
  const advisories=[],seen=new Set();
  for(const record of vulns.slice(0,maxMatches)){
    if(!record||typeof record.id!=="string"||!idPattern.test(record.id)){complete=false;continue;}
    if(record.withdrawn||seen.has(record.id))continue;
    seen.add(record.id);const fixed=new Set();
    for(const a of Array.isArray(record.affected)?record.affected:[]){
      const k=a?.package;
      if(!k||k.ecosystem!==p.ecosystem||typeof k.name!=="string"||normal(p.ecosystem,k.name)!==p.name)continue;
      for(const r of Array.isArray(a.ranges)?a.ranges:[]){
        if(!r||!["SEMVER","ECOSYSTEM"].includes(r.type))continue;
        for(const e of Array.isArray(r.events)?r.events:[])if(versionValid(p.ecosystem,e?.fixed))fixed.add(e.fixed);
      }
    }
    advisories.push({id:record.id,fixed_candidates:[...fixed].sort().slice(0,20)});
  }
  return {...p,status:complete?"checked":"partial",advisories};
}
export async function scan(deps,query=queryOSV,page=1){
  const {selected,skipped,total}=candidates(deps,page),packages=[];
  for(let i=0;i<selected.length;i+=4){
    const batch=await Promise.all(selected.slice(i,i+4).map(async p=>{
      try{return summarize(p,await query(p));}catch{return {...p,status:"unavailable",advisories:[]};}
    }));packages.push(...batch);
  }
  const checked=packages.filter(p=>p.status==="checked").length;
  return {provider:"OSV",page,lockfile_status:deps.lockfile?.status||"not_inspected",total_exact:total,attempted:selected.length,checked,skipped_declarations:skipped,omitted_exact:total-selected.length,complete:!!deps.complete&&!skipped&&checked===total,packages};
}
export async function inspectSecurity(result,fetcher=fetch,page=1){
  const deps=await attachLock(await inspectDependencies(result,fetcher),result,fetcher);
  return scan(deps,p=>queryOSV(p,fetcher),page);
}

export function fixedOptions(report){
  const choices=new Map();
  for(const p of report.packages)for(const a of p.advisories)for(const version of a.fixed_candidates){
    const value={ecosystem:p.ecosystem,name:p.name,version};
    const key=JSON.stringify(value);
    if(!choices.has(key)&&choices.size<100)choices.set(key,value);
  }
  return [...choices.values()];
}
export async function verifyCandidate(report,choice,query=queryOSV){
  if(!choice||!fixedOptions(report).some(c=>c.ecosystem===choice.ecosystem&&c.name===choice.name&&c.version===choice.version))throw Error("Candidate not in current advisory results.");
  try{return summarize(choice,await query(choice));}catch{return {...choice,status:"unavailable",advisories:[]};}
}
