import {normalizeRepo, inspect, rules} from "./audit.mjs";
export const LIMIT=5, KEY="repo-assistant.portfolio.v1", VERSION=1;
export const COOLDOWN_KEY=KEY+".cooldown";
const keyFor=name=>normalizeRepo(name).toLowerCase();
export function pauseForResponse(response,now=Date.now()){
  if(![403,429].includes(response.status))return null;
  const header=name=>response.headers?.get?.(name)??null;
  const after=header("retry-after"), remaining=header("x-ratelimit-remaining"), reset=header("x-ratelimit-reset");
  const timestamps=[now+60000];
  if(after!==null){
    const delta=/^\d+$/.test(after)?now+Number(after)*1000:Date.parse(after);
    if(Number.isFinite(delta)&&delta>now&&delta<8640000000000000-1000)timestamps.push(delta+1000);
  }
  if(remaining==="0"&&reset!==null&&/^\d+$/.test(reset)){
    const epoch=Number(reset)*1000;
    if(Number.isFinite(epoch)&&epoch>now&&epoch<8640000000000000-1000)timestamps.push(epoch+1000);
  }
  return {reason:response.status===429||remaining==="0"||after!==null?"rate-limit":"access-restricted",retryAt:Math.max(...timestamps)};
}
export async function inspectPortfolio(name,fetcher=fetch,clock=Date.now){
  return inspect(name,async(...args)=>{
    const response=await fetcher(...args);
    const pause=pauseForResponse(response,clock());
    if(pause)throw Object.assign(Error("GitHub rate limit or access restriction."),pause);
    return response;
  });
}
export function readCooldown(storage,now=Date.now()){
  const raw=storage.getItem(COOLDOWN_KEY);
  const n=raw===null?0:Number(raw);
  return Number.isFinite(n)&&n>now&&n<8640000000000000?n:0;
}
export function saveCooldown(storage,until){storage.setItem(COOLDOWN_KEY,String(until));}

export function addEntry(entries,input){
  if(typeof input!=="string"||input.length>300)throw Error("Enter a valid repository.");
  const name=normalizeRepo(input);
  if(entries.some(e=>keyFor(e.name)===keyFor(name)))throw Error("Repository already added.");
  if(entries.length>=LIMIT)throw Error("Up to five repositories in this preview.");
  return [...entries,{name,history:[]}];
}
export function makeSnapshot(name,result,at=new Date().toISOString()){
  if(keyFor(name)!==keyFor(result.name))throw Error("Repository mismatch.");
  if(!Array.isArray(result.checks)||result.checks.length!==rules.length)throw Error("Invalid checklist.");
  const checks=rules.map(([code,weight])=>{
    const c=result.checks.find(c=>c.code===code);
    if(!c||!["pass","fail","unknown"].includes(c.status))throw Error("Invalid checklist status.");
    return {code,status:c.status,weight};
  });
  const partial=result.truncated!==false||checks.some(c=>c.status==="unknown");
  // A partial inventory never establishes failure, even if a caller supplies one.
  if(partial)for(const c of checks)if(c.status==="fail")c.status="unknown";
  return {version:VERSION,name,at,state:partial?"partial":"complete",score:partial?null:checks.filter(c=>c.status==="pass").reduce((n,c)=>n+c.weight,0),checks};
}
export async function runEntry(entry,inspectFn=inspectPortfolio,clock=()=>new Date().toISOString()){
  let next;
  try{next=makeSnapshot(entry.name,await inspectFn(entry.name),clock());}
  catch(e){const message=String(e?.message||"Request failed");next={version:VERSION,name:entry.name,at:clock(),state:"unavailable",score:null,checks:[],reason:["rate-limit","access-restricted"].includes(e?.reason)?e.reason:/rate limit|access restriction/i.test(message)?"rate-limit":/not found|not public|public repository/i.test(message)?"not-public":"unavailable",...((Number.isFinite(e?.retryAt)&&e.retryAt>0&&e.retryAt<8640000000000000)?{retryAt:e.retryAt}:{})};}
  return {...entry,history:[next,...entry.history].slice(0,2)};
}
export function compareEntry(entry){
  const [a,b]=entry.history;
  if(!a||!b||a.version!==VERSION||b.version!==VERSION||a.state!=="complete"||b.state!=="complete"||keyFor(a.name)!==keyFor(b.name)||keyFor(a.name)!==keyFor(entry.name))return null;
  return {delta:a.score-b.score,regressions:a.checks.filter(c=>c.status==="fail"&&b.checks.some(x=>x.code===c.code&&x.status==="pass")).map(c=>c.code),improvements:a.checks.filter(c=>c.status==="pass"&&b.checks.some(x=>x.code===c.code&&x.status==="fail")).map(c=>c.code)};
}
export function nextAction(entry){
  const latest=entry.history[0];
  if(!latest||latest.state!=="complete")return null;
  const missing=rules.filter(([code])=>latest.checks.some(c=>c.code===code&&c.status==="fail")).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  return missing[0]?.[4]??null;
}
export function restorePortfolio(raw){
  const data=JSON.parse(raw);
  if(data?.version!==VERSION||!Array.isArray(data.entries)||data.entries.length>LIMIT)throw Error("Unsupported saved portfolio.");
  let entries=[];
  for(const e of data.entries){
    entries=addEntry(entries,e.name);
    if(!Array.isArray(e.history)||e.history.length>2)throw Error("Invalid saved history.");
    entries.at(-1).history=e.history.map(s=>{
      if(s.version!==VERSION||keyFor(s.name)!==keyFor(e.name)||typeof s.at!=="string"||!Number.isFinite(Date.parse(s.at))||new Date(s.at).toISOString()!==s.at)throw Error("Invalid saved snapshot.");
      if(s.state==="unavailable")return {version:VERSION,name:e.name,at:s.at,state:s.state,score:null,checks:[],reason:["rate-limit","access-restricted","not-public","unavailable"].includes(s.reason)?s.reason:"unavailable",...((Number.isFinite(s.retryAt)&&s.retryAt>0&&s.retryAt<8640000000000000)?{retryAt:s.retryAt}:{})};
      if(!["partial","complete"].includes(s.state))throw Error("Invalid saved state.");
      return makeSnapshot(e.name,{name:s.name,truncated:s.state==="partial",checks:s.checks},s.at);
    });
  }return entries;
}
export const encodePortfolio=entries=>JSON.stringify({version:VERSION,entries});
export function readPortfolio(storage){const raw=storage.getItem(KEY);return raw===null?[]:restorePortfolio(raw);}
export function savePortfolio(storage,entries){storage.setItem(KEY,encodePortfolio(entries));}
const csvCell=v=>{let s=String(v??"");if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
const cleanMd=v=>String(v??"").replace(/[\r\n|]/g," ");
function row(e){const a=e.history[0],d=compareEntry(e);return [e.name,a?.at??"",a?.state??"not-run",a?.score??"",d?.delta??"",d?.regressions.join("; ")??"",d?.improvements.join("; ")??"",nextAction(e)??"",a?.reason??"",a?.retryAt?new Date(a.retryAt).toISOString():""];}
const headers=["Repository","Checked (UTC)","Coverage","Readiness / 100","Change","Regressions","Improvements","Next action","Unavailable reason","Retry not before (UTC)"];
export function exportPortfolio(entries,format){
  if(format==="csv")return [headers,...entries.map(row)].map(r=>r.map(csvCell).join(",")).join("\r\n");
  return ["# Repository portfolio — checklist report","","File presence only, not code quality or security. Partial and unavailable results are not scored. Changes only compare consecutive complete checks for the same repository and checklist version.","","| "+headers.join(" | ")+" |","| "+headers.map(()=> "---").join(" | ")+" |",...entries.map(e=>"| "+row(e).map(cleanMd).join(" | ")+" |"),""].join("\n");
}
