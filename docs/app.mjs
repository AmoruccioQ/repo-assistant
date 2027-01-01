import {inspectDependencies,inspectPull} from "./intelligence.mjs";
import {inspectChanges} from "./changes.mjs";
import {evaluate,inspect,inspectFile,issueDraft} from "./audit.mjs";
import {t,localizeFinding,formatDate} from "./i18n.mjs";
import {snapshot,restore,readHistory,saveHistory,compare,exportReport,HISTORY_LIMIT} from "./workspace.mjs";
const $=id=>document.getElementById(id);
const element=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
const storage={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)};
const pref=(key,fallback)=>{try{return storage.getItem(key)||fallback;}catch{return fallback;}};
const setPref=(key,value)=>{try{storage.setItem(key,value);}catch{}};
let lang=pref("repo-assistant-lang","en")==="ru"?"ru":"en";
let theme=pref("repo-assistant-theme","system");
if(!["system","light","dark"].includes(theme))theme="system";
let history=readHistory(storage),current=null,busy=false,revision=0,sample=false,statusKey="",statusExtra="",sourceKey="",sourceExtra="",storageFailed=false,changes=null,changesKey="",changesExtra="",intel={dep:null,pr:null};
const T=key=>t(lang,key);
const local=f=>localizeFinding(lang,f);
function status(key,extra="",error=false){
  statusKey=key;statusExtra=extra;$("status").className=error?"error":"";$("status").textContent=T(key)+(extra?" "+extra:"");
}
function sourceStatus(key,extra=""){
  sourceKey=key;sourceExtra=extra;$("source-status").textContent=key?T(key)+(extra?" "+extra:""):"";
}
function applyTheme(){
  document.documentElement.dataset.theme=theme==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):theme;
  $("theme").value=theme;
}
function applyLanguage(){
  document.documentElement.lang=lang;$("language").value=lang;
  document.querySelectorAll("[data-t]").forEach(n=>n.textContent=T(n.dataset.t));
  document.querySelectorAll("[data-placeholder]").forEach(n=>n.placeholder=T(n.dataset.placeholder));
  $("progress").setAttribute("aria-label",T("readiness"));
  $("language").setAttribute("aria-label",T("language"));
  $("status").textContent=statusKey?T(statusKey)+(statusExtra?" "+statusExtra:""):"";
  if(current){renderResult();renderSource();renderChanges();renderIntel();}
  renderHistory();
}
function draftLink(result,item,path=null,line=null){
  const link=element("a",T("draft"),"issue-link");
  // Keep issue drafts in English for cross-language maintainers.
  link.href=issueDraft(result.name,item.action||item.title,item.detail,path,line);
  link.target="_blank";link.rel="noopener noreferrer";return link;
}
function indicator(status){const node=element("span",status==="pass"?"✓":status==="fail"?"!":"?","indicator "+status);node.setAttribute("aria-label",T(status));return node;}
function renderChecks(){
  const list=$("checks");list.replaceChildren();
  const selected=$("filter").value;
  for(const item of current.checks.filter(c=>selected==="all"||c.status===selected)){
    const c=local(item),row=element("li"),content=element("div");
    content.append(element("p",c.action,"check-title"),element("p",c.detail,"check-detail"));
    row.append(indicator(c.status),content,element("span",c.weight+" "+T("points"),"weight"));list.append(row);
  }
  if(!list.children.length)list.append(element("li",T("noFilter")));
}
function renderResult(){
  $("result-kind").textContent=T(sample?"sampleLabel":current.historical?"saved":"live");
  $("result-title").textContent=current.name;
  $("result-meta").textContent=current.branch+" · "+current.files+" "+T("files")+(current.truncated?" · "+T("incomplete"):"")+(current.at?" · "+formatDate(lang,current.at):"");
  $("score").textContent=current.score===null?"—":current.score;
  $("progress").value=current.score??0;
  $("score-note").textContent=T(current.score===null?"scoreUnknown":"scoreNote");
  for(const state of ["pass","fail","unknown"])$(state).textContent=current.checks.filter(c=>c.status===state).length;
  renderChecks();
  const plans=$("plan");plans.replaceChildren();
  for(const original of current.plan){const c=local(original),li=element("li"),content=element("div");content.append(element("strong",c.action),element("p","+"+c.weight+" "+T("points")+" · "+c.detail));if(!sample&&!current.historical)content.append(draftLink(current,original));li.append(content);plans.append(li);}
  if(!resultPlanCount()) {const li=element("li");li.append(element("div",T("noMissing")));plans.append(li);}
}
function resultPlanCount(){return current.plan.length;}
function renderSource(){
  const list=$("source-findings");list.replaceChildren();
  const r=current.sourceReview;
  if(!r){$("source-status").textContent=sourceKey?T(sourceKey)+(sourceExtra?" "+sourceExtra:""):"";return;}
  $("source-status").textContent=r.path+" · "+r.lines+" "+T("lines")+" · "+r.findings.length+" "+T("findings")+(r.limit_reached?" ("+T("limit")+")":"");
  for(const original of r.findings){const f=local(original),row=element("li"),content=element("div");content.append(element("p",T("line")+" "+f.line+" · "+f.title,"check-title"),element("p",f.detail,"check-detail"),draftLink(current,original,r.path,f.line));row.append(indicator("fail"),content);list.append(row);}
  if(!r.findings.length)list.append(element("li",T("noFindings")));
}
function renderChanges(){
  const box=$("changes-result");box.replaceChildren();
  $("changes-status").textContent=changesKey?T(changesKey)+(changesExtra?" "+changesExtra:""):"";
  if(!changes)return;
  if(!changes.base){box.append(element("p",T("firstCommit")));return;}
  box.append(element("p",changes.base.slice(0,7)+" → "+changes.head.slice(0,7),"muted"));
  if(changes.counts){
    const stats=element("div",undefined,"stats");
    for(const key of ["added","removed","modified"]){const item=element("div");item.append(element("span",String(changes.counts[key]),"count"),element("span",T(key)));stats.append(item);}box.append(stats);
  }else box.append(element("p",T("unknownCounts"),"muted"));
  const score=n=>n===null?"—":n+"/100";
  box.append(element("p",T("readiness")+": "+score(changes.beforeScore)+" → "+score(changes.afterScore)));
  const list=element("ul",undefined,"checks");
  for(const c of changes.changes){const row=element("li"),content=element("div");content.append(element("p",local(c).action,"check-title"),element("p",T(c.before)+" → "+T(c.status),"check-detail"));if(c.before==="pass"&&c.status==="fail")content.append(draftLink(current,c));row.append(indicator(c.status),content);list.append(row);}
  if(!changes.changes.length)box.append(element("p",T("unchangedChecks"),"muted"));else box.append(list);
}
function renderIntel(){
  for(const kind of ["dep","pr"]){
    const box=$(kind+"-result");box.replaceChildren();const state=intel[kind];if(!state)continue;
    if(state.loading){box.append(element("p",T("intelLoading"),"muted"));continue;}
    if(state.error){box.append(element("p",T("intelError")+" "+state.error,"muted"));continue;}
    const r=state.result;
    if(kind==="dep"){
      if(!r.manifests.length)box.append(element("p",T("noManifest"),"muted"));
      for(const m of r.manifests)box.append(element("p",m.path+": "+(m.status==="reviewed"?m.entries.length+" "+T("declarations"):T("unavailable")),"muted"));
    }else{
      box.append(element("p","#"+r.number+" · "+r.visible_files+"/"+r.total_files+" "+T("files"),"muted"));
      const counts=element("div",undefined,"intel-counts");
      for(const [k,v] of Object.entries(r.counts))counts.append(element("span",T("prCount_"+k)+": "+v));
      box.append(counts);
    }
    if(!r.complete)box.append(element("p",T("intelIncomplete"),"muted"));
    const list=element("ul",undefined,"intel-findings");
    for(const f of r.findings){
      const li=element("li");li.append(element("strong",T(f.code)+(f.package?" · "+f.package:"")),element("p",T(f.code+"_detail"),"muted"),element("span",T("priority_"+f.priority),"state-pill "+(f.priority==="high"?"fail":"unknown")));list.append(li);
    }
    if(!r.findings.length)box.append(element("p",T("noIntel"),"muted"));else box.append(list);
  }
}
async function runIntel(kind,request){
  if(!current||busy||sample||current.historical)return;
  const selected=current,epoch=revision,button=$(kind==="dep"?"review-deps":"review-pr");button.disabled=true;intel[kind]={loading:true};renderIntel();
  try{const r=await request(selected);if(epoch!==revision)return;intel[kind]={result:r};}
  catch(error){if(epoch!==revision)return;intel[kind]={error:error instanceof Error?error.message:"Error"};}
  finally{if(epoch===revision){button.disabled=false;renderIntel();}}
}
function show(result,isSample=false){
  current=result;sample=isSample;revision++;intel={dep:null,pr:null};$("intelligence-panel").hidden=sample||current.historical;$("review-deps").disabled=false;$("review-pr").disabled=false;$("pr-number").value="";renderIntel();sourceKey="";sourceExtra="";changes=null;changesKey="";changesExtra="";$("changes-panel").hidden=sample||current.historical;$("check-changes").disabled=false;renderChanges();
  $("source-panel").hidden=sample||current.historical||!result.candidates?.length;
  $("source-file").replaceChildren();$("source-status").textContent="";
  for(const entry of result.candidates||[]){const option=element("option",entry.path);option.value=entry.path;$("source-file").append(option);}
  $("review-file").disabled=false;$("filter").value="all";
  renderResult();renderSource();$("results").hidden=false;
}
function persist(){storageFailed=!saveHistory(storage,history);renderHistory();}
function renderHistory(){
  const list=$("history-list");list.replaceChildren();
  $("clear-history").disabled=!history.length||busy;
  $("history-status").textContent=storageFailed?T("storageError"):"";
  for(const s of history){
    const r=restore(s),row=element("li"),button=element("button",undefined,"history-entry");
    button.type="button";button.disabled=busy;
    const info=element("span",undefined,"history-info");info.append(element("strong",r.name),element("small",formatDate(lang,r.at)));
    button.append(info,element("span",r.score===null?"—":r.score+"/100","history-score"));
    button.addEventListener("click",()=>{if(busy)return;show(restore(s));status("snapshotNote");$("results").scrollIntoView({block:"start"});});row.append(button);list.append(row);
  }
  if(!history.length)list.append(element("li",T("emptyHistory"),"empty-state"));
  for(const [id,index] of [["compare-a",1],["compare-b",0]]){
    const control=$(id),previous=control.value;control.replaceChildren();
    const placeholder=element("option",T("choose"));placeholder.value="";control.append(placeholder);
    for(const s of history){const opt=element("option",s.name+" · "+formatDate(lang,s.at));opt.value=s.id;control.append(opt);}
    if(history.some(s=>s.id===previous))control.value=previous;
    else if(history.length>=2)control.value=history[index].id;
  }
  renderComparison();
}
function renderComparison(){
  const box=$("comparison");box.replaceChildren();
  const a=history.find(s=>s.id===$("compare-a").value),b=history.find(s=>s.id===$("compare-b").value);
  if(!a||!b||a.id===b.id){box.append(element("p",T("noCompare"),"muted comparison-note"));return;}
  const result=compare(a,b),summary=element("div",undefined,"compare-score");
  const score=r=>r.score===null?"—":r.score+"/100";
  summary.append(element("strong",score(result.left)),element("span",result.delta===null?"—":(result.delta>0?"+":"")+result.delta+" "+T("points")),element("strong",score(result.right)));box.append(summary);
  const table=element("table",undefined,"compare-table"),head=element("thead"),hr=element("tr");
  for(const label of [T("criterion"),"A","B"]){const th=element("th",label);th.scope="col";hr.append(th);}head.append(hr);table.append(head);
  const body=element("tbody");
  for(const row of result.rows){const tr=element("tr"),th=element("th",local(row).action);th.scope="row";tr.append(th);for(const state of [row.left,row.right]){const td=element("td");td.append(element("span",T(state),"state-pill "+state));tr.append(td);}body.append(tr);}
  table.append(body);box.append(table);
}
$("language").addEventListener("change",()=>{lang=$("language").value==="ru"?"ru":"en";setPref("repo-assistant-lang",lang);applyLanguage();});
$("theme").addEventListener("change",()=>{theme=$("theme").value;setPref("repo-assistant-theme",theme);applyTheme();});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change",()=>{if(theme==="system")applyTheme();});
$("audit-form").addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;busy=true;revision++;$("submit").disabled=true;$("example").disabled=true;$("results").hidden=true;renderHistory();status("fetching");
  try{const result=await inspect($("repo").value);const s=snapshot(result);result.at=s.at;history=[s,...history].slice(0,HISTORY_LIMIT);persist();show(result);status("complete");}
  catch(error){status("error",error instanceof Error?error.message:"",true);}
  finally{busy=false;$("submit").disabled=false;$("example").disabled=false;renderHistory();}
});
$("example").addEventListener("click",()=>{if(busy)return;status("sampleStatus");const paths=["README.md","LICENSE","src/main.py",".gitignore","tests/test_main.py"];show({name:"example / starter-app",branch:"main",files:paths.length,truncated:false,...evaluate(paths)},true);});
$("filter").addEventListener("change",renderChecks);
$("compare-a").addEventListener("change",renderComparison);$("compare-b").addEventListener("change",renderComparison);
$("clear-history").addEventListener("click",()=>{history=[];persist();});
function download(format){if(!current)return;const blob=new Blob([exportReport(current,lang,format)],{type:format==="html"?"text/html;charset=utf-8":"text/markdown;charset=utf-8"});const url=URL.createObjectURL(blob),link=element("a");link.href=url;link.download="repo-assistant-report."+(format==="html"?"html":"md");document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$("download").addEventListener("click",()=>download("markdown"));$("download-html").addEventListener("click",()=>download("html"));
$("review-file").addEventListener("click",async()=>{
  if(!current||busy)return;
  const selected=current,epoch=revision;$("review-file").disabled=true;delete selected.sourceReview;sourceStatus("fileFetching");$("source-findings").replaceChildren();
  try{const r=await inspectFile(selected,$("source-file").value);if(epoch!==revision)return;selected.sourceReview=r;renderSource();}
  catch(error){if(epoch===revision)sourceStatus("fileError",error instanceof Error?error.message:"");}
  finally{if(epoch===revision)$("review-file").disabled=false;}
});
$("check-changes").addEventListener("click",async()=>{
  if(!current||busy||sample||current.historical)return;
  const selected=current,epoch=revision;$("check-changes").disabled=true;changes=null;changesKey="changesFetching";changesExtra="";renderChanges();
  try{const result=await inspectChanges(selected);if(epoch!==revision)return;changes=result;changesKey="";}
  catch(error){if(epoch!==revision)return;changesKey="changesError";changesExtra=error instanceof Error?error.message:"";}
  finally{if(epoch===revision){$("check-changes").disabled=false;renderChanges();}}
});
$("review-deps").addEventListener("click",()=>runIntel("dep",inspectDependencies));
$("review-pr").addEventListener("click",()=>runIntel("pr",r=>inspectPull(r,Number($("pr-number").value))));
applyTheme();applyLanguage();$("example").click();
