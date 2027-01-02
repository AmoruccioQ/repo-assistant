import {addEntry,runEntry,compareEntry,nextAction,readPortfolio,savePortfolio,exportPortfolio,KEY,LIMIT,readCooldown,saveCooldown,COOLDOWN_KEY} from "./portfolio.mjs";
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
let entries=[],busy=false,storageError=false,cooldown=0;
try{entries=readPortfolio(localStorage);cooldown=readCooldown(localStorage);}catch{storageError=true;}
function notice(s){$("notice").textContent=s+(storageError?" Local storage unavailable or invalid; changes may not persist.":"");}
function persist(){try{savePortfolio(localStorage,entries);storageError=false;}catch{storageError=true;}}
function refreshCooldown(){
  try{cooldown=Math.max(cooldown,readCooldown(localStorage));}catch{storageError=true;}
  const paused=cooldown>Date.now();
  $("cooldown").hidden=!paused;
  const pauseText=paused?"Checks paused until "+new Date(cooldown).toLocaleString()+". This is the earliest manual retry time, not a guarantee of availability.":"";
  if($("cooldown").textContent!==pauseText)$("cooldown").textContent=pauseText;
  $("run").disabled=busy||paused||!entries.length;
  document.querySelectorAll(".check-one").forEach(b=>{b.disabled=busy||paused;});
  return paused;
}
function render(){
  $("tracked").textContent=entries.length;
  $("complete").textContent=entries.filter(e=>e.history[0]?.state==="complete").length;
  $("attention").textContent=entries.filter(e=>nextAction(e)).length;
  $("empty").hidden=entries.length!==0;
  $("run").disabled=busy||cooldown>Date.now()||!entries.length;
  $("add").querySelector("button").disabled=busy||entries.length>=LIMIT;
  $("repo").disabled=busy||entries.length>=LIMIT;
  $("md").disabled=$("csv").disabled=busy||!entries.length;
  $("clear").disabled=busy;
  const list=$("list");list.replaceChildren();
  entries.forEach((entry,i)=>{
    const s=entry.history[0],d=compareEntry(entry),status=s?.state??"not-run";
    const article=el("article",undefined,"repo");
    const title=el("div");title.append(el("h3",entry.name),el("div",s?new Date(s.at).toLocaleString():"Not checked","meta"));
    const score=el("div");score.append(el("span",s?.score==null?"—":s.score+"/100","score"),el("span",status,status==="complete"?"status":"status warn"));
    const task=el("div",undefined,"task");task.append(el("div",nextAction(entry)??(status==="complete"?"No missing checklist files":status==="unavailable"?"Check unavailable: "+s.reason:status==="partial"?"Incomplete inventory; retry to confirm":"Run a check to see results")));
    task.append(el("div",d?"Change: "+(d.delta>0?"+":"")+d.delta+" · "+d.regressions.length+" regressions · "+d.improvements.length+" improvements":"No comparable previous result"));
    const actions=el("div",undefined,"row-actions"),run=el("button","Check","secondary check-one"),remove=el("button","Remove","subtle");
    run.disabled=busy||cooldown>Date.now();remove.disabled=busy;run.onclick=()=>runChecks([i]);remove.onclick=()=>{entries=entries.filter((_,j)=>i!==j);persist();render();notice("Repository removed.");};actions.append(run,remove);
    article.append(title,score,task,actions);list.append(article);
  });
  refreshCooldown();
}
async function runChecks(indices){
  if(busy||refreshCooldown())return;busy=true;render();
  try{for(const i of indices){notice("Checking "+entries[i].name+"…");entries[i]=await runEntry(entries[i]);persist();render();
      // Stop on rate limiting rather than multiplying requests.
      if(["rate-limit","access-restricted"].includes(entries[i].history[0].reason)){
        cooldown=Math.max(cooldown,entries[i].history[0].retryAt??Date.now()+60000);
        try{saveCooldown(localStorage,cooldown);}catch{storageError=true;}
        notice("GitHub rate limit or access restriction; remaining repositories not checked.");return;
      }
    }notice("Checks finished. Review coverage for each result.");}
  finally{busy=false;render();}
}
$("add").addEventListener("submit",e=>{e.preventDefault();try{entries=addEntry(entries,$("repo").value);$("repo").value="";persist();render();notice("Repository added.");}catch(e){notice(e.message);}});
$("run").onclick=()=>runChecks(entries.map((_,i)=>i));
$("clear").onclick=()=>{if(!confirm("Remove all portfolio repositories and their saved checks from this browser? Any active API retry pause remains until it expires."))return;entries=[];try{localStorage.removeItem(KEY);storageError=false;}catch{storageError=true;}render();notice("Portfolio cleared.");};
function download(format){const blob=new Blob([exportPortfolio(entries,format)],{type:format==="csv"?"text/csv;charset=utf-8":"text/markdown;charset=utf-8"});const url=URL.createObjectURL(blob);const a=el("a");a.href=url;a.download="repo-assistant-portfolio."+format;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$("md").onclick=()=>download("md");$("csv").onclick=()=>download("csv");
render();if(storageError)notice("Could not load saved portfolio.");
window.addEventListener("storage",e=>{if(e.key===COOLDOWN_KEY)refreshCooldown();});
setInterval(refreshCooldown,1000);
