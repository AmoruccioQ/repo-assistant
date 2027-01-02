import {usage} from "./usage.mjs";
import {runWorkflow} from "./workflow.mjs";
import {preparePatch,pullDraft} from "./repair.mjs";
import {inspectSecurity,fixedOptions,verifyCandidate} from "./security.mjs";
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
let history=readHistory(storage),current=null,busy=false,revision=0,sample=false,statusKey="",statusExtra="",sourceKey="",sourceExtra="",storageFailed=false,changes=null,changesKey="",changesExtra="",intel={dep:null,pr:null},security=null,workflow=null;
const T=key=>t(lang,key);
const counters=usage({getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k)});
let usageError=false;
function renderUsage(){
  const ru=lang==="ru", c=counters.read();
  $("usage-title").textContent=ru?"Добровольная локальная статистика":"Optional local usage counters";
  $("usage-info").textContent=ru?"По умолчанию выключено. Счётчики только в этом браузере; идентификаторы, названия репозиториев и данные не отправляются. Сводку можно скачать и передать добровольно.":"Off by default. Counts actions in this browser only; no identifiers, repository names or data are transmitted. Download and share totals only if you wish.";
  $("usage-enable").textContent=ru?"Включить":"Enable counters";
  $("usage-export").textContent=ru?"Скачать сводку":"Download totals";
  $("usage-reset").textContent=ru?"Выключить и очистить":"Turn off and clear";
  $("usage-enable").disabled=!!c;$("usage-export").disabled=$("usage-reset").disabled=!c;
  $("usage-summary").textContent=usageError?(ru?"Ошибка локального хранилища.":"Local storage unavailable."):c?(ru?`Загрузки страницы: ${c.pageLoads} · Аудиты: ${c.auditsReturned} · Планы: ${c.workflowsReturned} · Экспорт отчётов: ${c.reportDownloads}`:`Page loads: ${c.pageLoads} · Audits returned: ${c.auditsReturned} · Plans returned: ${c.workflowsReturned} · Report exports: ${c.reportDownloads}`):(ru?"Выключено":"Off");
}
function recordUsage(name){if(counters.read()&&!counters.count(name))usageError=true;renderUsage();}
$("usage-enable").addEventListener("click",()=>{usageError=!counters.enable();renderUsage();});
$("usage-reset").addEventListener("click",()=>{usageError=!counters.reset();renderUsage();});
$("usage-export").addEventListener("click",()=>{const c=counters.read();if(c)downloadText(JSON.stringify({schema:1,scope:"browser-local self-reported counts",counts:c},null,2),"repo-assistant-usage.json","application/json");});

let modelConfig=null,modelBusy=false;
const localGateway=location.protocol==="http:"&&location.hostname==="127.0.0.1";
if(localGateway){$("ai-local").hidden=false;}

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
  if(current){renderResult();renderSource();renderChanges();renderIntel();renderSecurity();renderWorkflow();}
  renderHistory();renderUsage();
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
  if(!r.findings.length)list.append(element("li",T("noFindings"),"source-empty"));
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
      if(r.added_line_review){const d=r.added_line_review;box.append(element("p",T("prDiffCoverage")+": "+d.reviewed+"/"+d.eligible+" · "+T("prDiffSkipped")+": "+d.skipped,"muted"));
        for(const f of d.findings){const item=element("div",undefined,"ai-advice");item.append(element("strong",T(f.code)),element("p",f.path+":"+f.line),element("p",T(f.code+"_detail"),"muted"));box.append(item);}}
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
function renderSecurity(){
  const box=$("security-result");box.replaceChildren();
  $("download-security").disabled=!security?.result;
  $("prepare-patch").disabled=!(security?.candidate?.result?.status==="checked"&&!security.candidate.result.advisories.length)||!!security?.repair?.loading;
  const repair=security?.repair;
  $("repair-panel").hidden=!repair;
  $("repair-status").textContent=repair?.loading?T("securityLoading"):repair?.error?T("patchError")+" "+repair.error:repair?.result?T("patchReady"):"";
  $("patch-preview").textContent=repair?.result?.patch||"";
  $("patch-preview").hidden=!repair?.result;
  $("download-patch").disabled=!repair?.result;
  $("download-pr-draft").disabled=!repair?.result;
  $("lock-warning").hidden=!repair?.result?.lock_refresh_required;
  const candidatePanel=$("candidate-panel"),select=$("candidate-version"),previous=select.value;
  candidatePanel.hidden=true;
  const choices=security?.result?fixedOptions(security.result):[];
  if(choices.length){
    candidatePanel.hidden=false;select.replaceChildren();
    for(const c of choices){const o=element("option",c.ecosystem+" "+c.name+" "+c.version);o.value=JSON.stringify(c);select.append(o);}
    if(choices.some(c=>JSON.stringify(c)===previous))select.value=previous;
    const candidate=security.candidate;
    $("verify-candidate").disabled=!!candidate?.loading||!!security?.repair?.loading;
    $("candidate-status").textContent=candidate?.loading?T("securityLoading"):candidate?.result?candidate.result.name+" "+candidate.result.version+" · "+(candidate.result.advisories.length?T("securityAdvisories")+": "+candidate.result.advisories.length+(candidate.result.status==="checked"?"":" · "+T("security_"+candidate.result.status)):T("security_"+candidate.result.status)):"";
  }
  if(!security)return;
  if(security.loading){box.append(element("p",T("securityLoading"),"muted"));return;}
  if(security.error){box.append(element("p",T("securityError"),"muted"));return;}
  const r=security.result,stats=element("div",undefined,"stats security-stats");
  const matched=r.packages.filter(p=>p.advisories.length).length;
  for(const [n,label] of [[r.checked+"/"+r.total_exact,"securityChecked"],[matched,"securityAffected"],[r.skipped_declarations+r.omitted_exact,"securitySkipped"]]){
    const stat=element("div");stat.append(element("span",String(n),"count"),element("span",T(label)));stats.append(stat);
  }box.append(stats);
  box.append(element("p",T("osvPage")+": "+r.page+" · "+T("lockStatus")+": "+T("lock_"+r.lockfile_status),"muted"));
  if(!r.complete)box.append(element("p",T("securityIncomplete"),"muted"));
  if(!r.packages.length){box.append(element("p",T("securityEmpty"),"muted"));return;}
  const filter=$("security-filter").value,list=element("ul",undefined,"security-list");
  for(const p of r.packages){
    if(filter==="matches"&&!p.advisories.length||filter==="unknown"&&p.status==="checked")continue;
    const item=element("li"),head=element("div",undefined,"security-row");
    head.append(element("strong",p.name+" · "+p.version),element("span",p.ecosystem,"muted"),element("span",p.advisories.length?T("securityAdvisories")+": "+p.advisories.length:T("security_"+p.status),"state-pill "+(p.advisories.length?"fail":"unknown")));item.append(head);
    for(const a of p.advisories){
      const row=element("div",undefined,"advisory-row"),link=element("a",a.id,"issue-link");
      link.href="https://osv.dev/vulnerability/"+encodeURIComponent(a.id);link.target="_blank";link.rel="noopener noreferrer";row.append(link,element("p",T("securityFixed")+": "+(a.fixed_candidates.join(", ")||T("securityNoFix")),"muted"));item.append(row);
    }list.append(item);
  }
  if(!list.children.length)box.append(element("p",T("securityNoResults"),"muted"));else box.append(list);
}
function renderWorkflow(){
  const box=$("workflow-status"),list=$("workflow-tasks");box.replaceChildren();list.replaceChildren();
  $("download-workflow").disabled=!workflow?.plan;
  $("run-workflow").disabled=!!workflow?.loading;
  $("ai-run").disabled=!workflow?.plan?.tasks.length||!$("ai-consent").checked||modelBusy;
  $("ai-status").textContent=workflow?.aiStatus?T(workflow.aiStatus):"";
  if(!workflow)return;
  if(workflow.error){box.textContent=T("workflowError");return;}
  const stages=workflow.plan?.stages||workflow.stages||{};
  const stageList=element("div",undefined,"workflow-stages");
  for(const [key,value] of Object.entries(stages)){const node=element("div",undefined,"workflow-stage");node.append(element("span",T("stage_"+key)),element("span",T("state_"+value),"state-pill "+(value==="complete"?"pass":"unknown")));stageList.append(node);}
  box.append(stageList);
  if(!workflow.plan)return;
  const p=workflow.plan;box.append(element("p",T("workflowTaskCount")+": "+p.tasks.length+(p.omitted_tasks?" · "+T("workflowOmitted")+": "+p.omitted_tasks:""),"muted"));
  for(const task of p.tasks.filter(t=>$("workflow-filter").value==="all"||t.priority===$("workflow-filter").value)){
    const row=element("li"),title=element("div",undefined,"workflow-task-title"),label=task.code==="OSV-MATCH"?T("workflowAdvisory"):task.category==="source"?localizeFinding(lang,task).title:task.category==="maintenance"||task.category==="change"?localizeFinding(lang,{...task,action:task.title}).action:T(task.code);
    title.append(element("strong",task.id+" · "+(label||task.code)+(task.package?" · "+task.package:"")+(task.version?" "+task.version:"")),element("span",T("priority_"+task.priority),"state-pill "+(task.priority==="high"?"fail":"unknown")));row.append(title);
    if(task.path)row.append(element("p",task.path+(task.line?":"+task.line:""),"muted"));
    const detail=task.category==="dependency"||task.category==="pull"?T(task.code+"_detail"):task.detail;
    if(detail)row.append(element("p",detail,"muted"));
    const target={osv:"security-panel",source:"source-panel",dependency:"intelligence-panel",pull:"intelligence-panel",change:"changes-panel",maintenance:"checks"}[task.category];
    const advice=p.suggestions?.find(a=>a.id===task.id);
    if(advice){const adviceBox=element("div",undefined,"ai-advice");adviceBox.append(element("strong",T("aiSuggestion")),element("p",advice.recommendation),element("p",T("aiVerify")+": "+advice.verification));row.append(adviceBox);}
    if(target){const button=element("button",T("workflowReview"),"text-button");button.type="button";button.addEventListener("click",()=>$(target).scrollIntoView({block:"start",behavior:"smooth"}));row.append(button);}list.append(row);
  }
  if(!p.tasks.length)list.append(element("li",T("workflowNone"),"muted"));
}
function show(result,isSample=false){
  current=result;sample=isSample;revision++;workflow=null;$("ai-consent").checked=false;$("workflow-filter").value="all";$("workflow-panel").hidden=sample||current.historical;$("workflow-source").checked=false;$("workflow-pr").checked=false;$("workflow-osv").checked=false;$("workflow-changes").checked=true;renderWorkflow();security=null;$("security-panel").hidden=sample||current.historical;$("scan-security").disabled=false;$("security-filter").value="all";$("osv-page").value="1";renderSecurity();intel={dep:null,pr:null};$("intelligence-panel").hidden=sample||current.historical;$("review-deps").disabled=false;$("review-pr").disabled=false;$("pr-number").value="";renderIntel();sourceKey="";sourceExtra="";changes=null;changesKey="";changesExtra="";$("changes-panel").hidden=sample||current.historical;$("check-changes").disabled=false;renderChanges();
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
  try{const result=await inspect($("repo").value);const s=snapshot(result);result.at=s.at;history=[s,...history].slice(0,HISTORY_LIMIT);persist();show(result);status("complete");recordUsage("auditsReturned");}
  catch(error){status("error",error instanceof Error?error.message:"",true);}
  finally{busy=false;$("submit").disabled=false;$("example").disabled=false;renderHistory();}
});
$("example").addEventListener("click",()=>{if(busy)return;status("sampleStatus");const paths=["README.md","LICENSE","src/main.py",".gitignore","tests/test_main.py"];show({name:"example / starter-app",branch:"main",files:paths.length,truncated:false,...evaluate(paths)},true);});
$("filter").addEventListener("change",renderChecks);
$("compare-a").addEventListener("change",renderComparison);$("compare-b").addEventListener("change",renderComparison);
$("clear-history").addEventListener("click",()=>{history=[];persist();});
function download(format){if(!current)return;const blob=new Blob([exportReport(current,lang,format)],{type:format==="html"?"text/html;charset=utf-8":"text/markdown;charset=utf-8"});const url=URL.createObjectURL(blob),link=element("a");link.href=url;link.download="repo-assistant-report."+(format==="html"?"html":"md");document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);if(!sample)recordUsage("reportDownloads");}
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
$("scan-security").addEventListener("click",async()=>{
  if(!current||busy||sample||current.historical)return;
  const epoch=revision,selected=current;$("scan-security").disabled=true;security={loading:true};renderSecurity();
  try{const r=await inspectSecurity(selected,fetch,Number($("osv-page").value));if(epoch!==revision)return;security={result:r};}
  catch{if(epoch!==revision)return;security={error:true};}
  finally{if(epoch===revision){$("scan-security").disabled=false;renderSecurity();}}
});
$("security-filter").addEventListener("change",renderSecurity);
$("verify-candidate").addEventListener("click",async()=>{
  if(!security?.result||security.candidate?.loading||security.repair?.loading||busy)return;
  const selected=security,epoch=revision;let choice;
  try{choice=JSON.parse($("candidate-version").value);}catch{return;}
  selected.candidate={loading:true};delete selected.repair;delete selected.result.candidate_verification;renderSecurity();
  try{const result=await verifyCandidate(selected.result,choice);if(epoch!==revision||security!==selected)return;selected.candidate={result};selected.result.candidate_verification=result;}
  catch{if(epoch!==revision||security!==selected)return;selected.candidate={result:{...choice,status:"unavailable",advisories:[]}};}
  finally{if(epoch===revision&&security===selected)renderSecurity();}
});
$("download-security").addEventListener("click",()=>{
  if(!security?.result)return;
  const blob=new Blob([JSON.stringify({repository:current.name,...security.result},null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=element("a");a.href=url;a.download="repo-assistant-security.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$("prepare-patch").addEventListener("click",async()=>{
  if(!security?.result||security.repair?.loading||busy)return;
  const selected=security,epoch=revision;selected.repair={loading:true};renderSecurity();
  try{const result=await preparePatch(current,selected.result);if(epoch!==revision||security!==selected)return;selected.repair={result,draft:pullDraft(result,selected.result)};}
  catch(error){if(epoch!==revision||security!==selected)return;selected.repair={error:error instanceof Error?error.message:"Unsupported edit."};}
  finally{if(epoch===revision&&security===selected)renderSecurity();}
});
function downloadText(text,filename,type){
  const url=URL.createObjectURL(new Blob([text],{type})),a=element("a");a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$("download-patch").addEventListener("click",()=>{if(security?.repair?.result)downloadText(security.repair.result.patch,"repo-assistant-fix.patch","text/plain;charset=utf-8");});
$("download-pr-draft").addEventListener("click",()=>{if(security?.repair?.draft)downloadText(security.repair.draft,"repo-assistant-pr.md","text/markdown;charset=utf-8");});
$("run-workflow").addEventListener("click",async()=>{
  if(!current||busy||sample||current.historical||workflow?.loading)return;
  const controls=["review-file","check-changes","review-deps","review-pr","scan-security","verify-candidate","prepare-patch"];
  if(controls.slice(0,5).some(id=>$(id).disabled))return;
  const selected=current,epoch=revision,state={loading:true,stages:{}};workflow=state;for(const id of controls)$(id).disabled=true;renderWorkflow();
  const options={changes:$("workflow-changes").checked,source:$("workflow-source").checked?$("source-file").value:null,pr:$("workflow-pr").checked?Number($("pr-number").value):null,osv:$("workflow-osv").checked,page:Number($("osv-page").value)};
  try{
    if($("workflow-source").checked&&!options.source)throw Error("No file selected.");
    const r=await runWorkflow(selected,options,fetch,stages=>{if(epoch===revision&&workflow===state){state.stages=stages;renderWorkflow();}});
    if(epoch!==revision||workflow!==state)return;
    workflow={plan:r.plan};recordUsage("workflowsReturned");
    if(r.outputs.dep)intel.dep={result:r.outputs.dep};
    if(r.outputs.pr)intel.pr={result:r.outputs.pr};
    if(r.outputs.source)selected.sourceReview=r.outputs.source;
    if(r.outputs.changes){changes=r.outputs.changes;changesKey="";}
    if(r.outputs.osv)security={result:r.outputs.osv};
    renderIntel();renderSource();renderChanges();renderSecurity();
  }catch{if(epoch===revision&&workflow===state)workflow={error:true};}
  finally{if(epoch===revision){for(const id of controls.slice(0,5))$(id).disabled=false;renderSecurity();renderWorkflow();}}
});
$("download-workflow").addEventListener("click",()=>{if(workflow?.plan)downloadText(JSON.stringify(workflow.plan,null,2),"repo-assistant-plan.json","application/json");});
$("workflow-filter").addEventListener("change",renderWorkflow);
$("ai-consent").addEventListener("change",renderWorkflow);
$("ai-run").addEventListener("click",async()=>{
  if(!localGateway||!workflow?.plan?.tasks.length||!$("ai-consent").checked||modelBusy)return;
  const selected=workflow;modelBusy=true;selected.aiStatus="aiPending";renderWorkflow();
  try{
    const config=await fetch("/api/config",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000)});
    if(!config.ok)throw Error("Gateway unavailable");
    modelConfig=await config.json();
    if(!modelConfig.enabled||typeof modelConfig.token!=="string")throw Error("No model configured");
    const tasks=selected.plan.tasks.slice(0,20).map(({id,category,code,priority})=>({id,category,code,priority}));
    const response=await fetch("/api/advice",{method:"POST",headers:{"Content-Type":"application/json","X-Repo-Session":modelConfig.token},body:JSON.stringify({tasks,consent:true}),redirect:"error",signal:AbortSignal.timeout(130000)});
    if(!response.ok)throw Error("Model unavailable");
    const result=await response.json();
    if(!Array.isArray(result.suggestions)||result.suggestions.length>5)throw Error("Invalid advice");
    if(workflow!==selected)return;
    selected.plan.suggestions=result.suggestions.filter(a=>a&&tasks.some(t=>t.id===a.id)&&typeof a.recommendation==="string"&&typeof a.verification==="string");
    selected.plan.stages.model="complete";selected.aiStatus="aiDone";
  }catch{if(workflow===selected){selected.plan.stages.model="unavailable";selected.aiStatus="aiUnavailable";}}
  finally{modelBusy=false;renderWorkflow();}
});
applyTheme();applyLanguage();recordUsage("pageLoads");$("example").click();
