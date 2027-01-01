import {inspectDependencies,inspectPull} from "./intelligence.mjs";
import {attachLock} from "./lockfiles.mjs";
import {scan,queryOSV} from "./security.mjs";
import {inspectFile} from "./audit.mjs";
import {inspectChanges} from "./changes.mjs";
const priority={high:0,medium:1,low:2},rank={osv:0,source:1,change:2,dependency:3,maintenance:4,pull:5};
export function prioritize(items){
  const unique=new Map();
  for(const t of items){const key=JSON.stringify([t.category,t.code,t.path||"",t.line||0,t.package||"",t.version||""]);if(!unique.has(key))unique.set(key,t);}
  const all=[...unique.values()].sort((a,b)=>priority[a.priority]-priority[b.priority]||rank[a.category]-rank[b.category]||a.code.localeCompare(b.code)||(a.path||"").localeCompare(b.path||""));
  return {tasks:all.slice(0,100).map((t,i)=>({...t,id:"RA-"+String(i+1).padStart(3,"0")})),omitted:Math.max(0,all.length-100)};
}
export async function runWorkflow(result,options={},fetcher=fetch,onStage=()=>{}){
  const stages={inventory:result.truncated?"partial":"complete",dependencies:"pending",source:"not_requested",changes:"not_requested",pull:"not_requested",osv:"not_requested",model:"not_requested"};
  const items=[],outputs={};
  const add=(category,code,priority,extra={})=>items.push({category,code,priority,...extra});
  const set=(key,status)=>{stages[key]=status;onStage({...stages});};
  for(const c of result.checks||[])if(c.status==="fail")add("maintenance",c.code,c.priority,{title:c.action,detail:c.detail});
  onStage({...stages});
  try{
    outputs.dep=await attachLock(await inspectDependencies(result,fetcher),result,fetcher);
    for(const f of outputs.dep.findings)add("dependency",f.code,f.priority,{package:f.package});
    set("dependencies",outputs.dep.complete?"complete":"partial");
  }catch{set("dependencies","unavailable");}
  if(options.source){
    set("source","pending");
    try{
      outputs.source=await inspectFile(result,options.source,fetcher);
      for(const f of outputs.source.findings)add("source",f.code,f.code.startsWith("SEC-")?"high":"medium",{path:outputs.source.path,line:f.line,title:f.title,detail:f.detail});
      set("source",outputs.source.limit_reached?"partial":"complete");
    }catch{set("source","unavailable");}
  }
  if(options.changes){
    set("changes","pending");
    try{
      outputs.changes=await inspectChanges(result,fetcher);
      for(const c of outputs.changes.changes||[])if(c.before==="pass"&&c.status==="fail")add("change",c.code,"high",{title:c.action,detail:c.detail});
      set("changes",outputs.changes.base===null||outputs.changes.counts?"complete":"partial");
    }catch{set("changes","unavailable");}
  }
  if(options.pr!==null&&options.pr!==undefined){
    set("pull","pending");
    try{outputs.pr=await inspectPull(result,options.pr,fetcher);for(const f of outputs.pr.findings)add("pull",f.code,f.priority);for(const f of outputs.pr.added_line_review.findings)add("pull",f.code,f.priority,{path:f.path,line:f.line});set("pull",outputs.pr.complete&&!outputs.pr.added_line_review.skipped&&!outputs.pr.added_line_review.omitted?"complete":"partial");}catch{set("pull","unavailable");}
  }
  if(options.osv){
    set("osv","pending");
    if(!outputs.dep)set("osv","unavailable");
    else try{
      outputs.osv=await scan(outputs.dep,p=>queryOSV(p,fetcher),options.page??1);
      for(const p of outputs.osv.packages)if(p.advisories.length)add("osv","OSV-MATCH","high",{package:p.name,version:p.version,ecosystem:p.ecosystem,advisories:p.advisories.map(a=>a.id)});
      set("osv",outputs.osv.complete&&outputs.osv.attempted?"complete":"partial");
    }catch{set("osv","unavailable");}
  }
  const {tasks,omitted}=prioritize(items);
  return {plan:{schema:1,version:"1.0.0",repository:result.name,readiness:result.score,stages,tasks,omitted_tasks:omitted,project_tests_run:false},outputs};
}
