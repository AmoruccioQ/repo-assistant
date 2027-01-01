import {rules,normalizeRepo} from "./audit.mjs";
import {t,localizeFinding,formatDate} from "./i18n.mjs";
export const HISTORY_LIMIT=20;
export const STORE_KEY="repo-assistant-history-v1";
export function snapshot(result,now=new Date().toISOString()){
  const name=normalizeRepo(result.name);
  const states=rules.map(([code])=>{const status=result.checks?.find(c=>c.code===code)?.status;return ["pass","fail","unknown"].includes(status)?status:"unknown";});
  return {id:globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2)+Date.now(),name,branch:String(result.branch||"main").slice(0,200),files:Math.max(0,Math.min(20000,Number(result.files)||0)),truncated:!!result.truncated,at:now,states};
}
export function restore(s){
  const name=normalizeRepo(s.name);
  if(!Array.isArray(s.states)||s.states.length!==rules.length||!s.states.every(x=>["pass","fail","unknown"].includes(x))||!Number.isFinite(Date.parse(s.at))||typeof s.id!=="string"||!s.id||s.id.length>100||!Number.isInteger(s.files)||s.files<0||s.files>20000||typeof s.branch!=="string"||s.branch.length>200)throw Error("Invalid snapshot");
  const checks=rules.map(([code,weight,priority,area,action,detail],i)=>({code,weight,priority,area,action,detail,status:s.states[i]}));
  return {name,branch:s.branch,files:s.files,truncated:!!s.truncated,at:s.at,checks,score:checks.some(c=>c.status==="unknown")?null:checks.filter(c=>c.status==="pass").reduce((sum,c)=>sum+c.weight,0),plan:checks.filter(c=>c.status==="fail").sort((a,b)=>b.weight-a.weight||a.code.localeCompare(b.code)),candidates:[],historical:true};
}
export function readHistory(storage){
  try{const parsed=JSON.parse(storage.getItem(STORE_KEY)||"[]");if(!Array.isArray(parsed))return [];const valid=[];for(const x of parsed.slice(0,HISTORY_LIMIT)){try{restore(x);valid.push(x);}catch{}}return valid;}catch{return [];}
}
export function saveHistory(storage,history){try{storage.setItem(STORE_KEY,JSON.stringify(history.slice(0,HISTORY_LIMIT)));return true;}catch{return false;}}
export function compare(a,b){
  const left=restore(a),right=restore(b);
  return {left,right,delta:left.score===null||right.score===null?null:right.score-left.score,rows:left.checks.map((c,i)=>({code:c.code,action:c.action,left:c.status,right:right.checks[i].status}))};
}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const md=s=>String(s??"").replace(/[\r\n]/g," ").replace(/[\\|`<>]/g,c=>"\\"+c);
export function exportReport(result,lang="en",format="markdown"){
  const T=k=>t(lang,k),score=result.score===null?T("unavailable"):result.score+"/100",when=result.at?formatDate(lang,result.at):T("demo");
  const rows=result.checks.map(c=>localizeFinding(lang,c));
  const plan=result.plan.map(c=>localizeFinding(lang,c));
  const review=result.sourceReview;
  const findings=review?.findings.map(f=>localizeFinding(lang,f))||[];
  if(format==="html"){
    const row=c=>"<tr><td>"+esc(c.action)+"</td><td>"+esc(T(c.status))+"</td><td>"+esc(c.weight)+"</td></tr>";
    return "<!doctype html><html lang=\""+(lang==="ru"?"ru":"en")+"\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\"><title>"+esc(T("reportTitle"))+"</title><style>body{font:16px/1.6 system-ui;color:#172521;background:#f2f5f3;margin:0}main{max-width:850px;margin:32px auto;padding:32px;background:white;border-radius:16px}h1{font-size:32px}h2{margin-top:32px}header{border-bottom:3px solid #127557}.score{font-size:44px;font-weight:bold;color:#127557}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px;border-bottom:1px solid #ddd}small{color:#5b6a62}@media print{body{background:white}main{margin:0;padding:0}tr{break-inside:avoid}}@media(max-width:600px){main{padding:18px;margin:0}td,th{padding:6px}}</style><main><header><small>Repo Assistant · "+esc(when)+"</small><h1>"+esc(T("reportTitle"))+"</h1><p>"+esc(result.name)+" · "+esc(result.branch)+"</p><div class=\"score\">"+esc(score)+"</div><p>"+esc(T("caution"))+"</p></header><h2>"+esc(T("checklist"))+"</h2><table><thead><tr><th>"+esc(T("criterion"))+"</th><th>"+esc(T("summary"))+"</th><th>"+esc(T("points"))+"</th></tr></thead><tbody>"+rows.map(row).join("")+"</tbody></table><h2>"+esc(T("plan"))+"</h2><ol>"+(plan.length?plan.map(c=>"<li><strong>"+esc(c.action)+"</strong> — "+esc(c.detail)+"</li>").join(""):"<li>"+esc(T("noMissing"))+"</li>")+"</ol>"+(review?"<h2>"+esc(T("sourceReport"))+": "+esc(review.path)+"</h2><ul>"+(findings.length?findings.map(f=>"<li>"+esc(T("line"))+" "+f.line+": "+esc(f.title)+" — "+esc(f.detail)+"</li>").join(""):"<li>"+esc(T("noFindings"))+"</li>")+"</ul>":"")+"</main></html>";
  }
  return ["# "+T("reportTitle"),"", "**"+T("repo")+":** "+md(result.name),"**"+T("branch")+":** "+md(result.branch),"**"+T("generated")+":** "+md(when),"**"+T("score")+":** "+score,"",T("caution"),"", "## "+T("checklist"),"", "| "+T("criterion")+" | "+T("summary")+" | "+T("points")+" |","| --- | --- | ---: |",...rows.map(c=>"| "+md(c.action)+" | "+T(c.status)+" | "+c.weight+" |"),"", "## "+T("plan"),"",...(plan.length?plan.map((c,i)=>(i+1)+". "+md(c.action)+" — "+md(c.detail)):[T("noMissing")]),"",...(review?["## "+T("sourceReport")+": "+md(review.path),"",...(findings.length?findings.map(f=>"- "+T("line")+" "+f.line+": "+md(f.title)+" — "+md(f.detail)):[T("noFindings")])]:[]),""].join("\n");
}
