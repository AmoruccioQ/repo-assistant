import {evaluate, inspect, report} from "./audit.mjs";
const $ = id => document.getElementById(id);
const element = (tag, text, cls) => {const node = document.createElement(tag); if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
let current = null;
let busy = false;
function renderChecks() {
  const list=$("checks"); list.replaceChildren();
  const selected=$("filter").value;
  const items=current.checks.filter(c=>selected==="all"||c.status===selected);
  for(const c of items){
    const row=element("li"), indicator=element("span",c.status==="pass"?"✓":c.status==="fail"?"!":"?","indicator "+c.status);
    indicator.setAttribute("aria-label",c.status);
    const content=element("div");
    content.append(element("p",c.action,"check-title"),element("p",c.detail,"check-detail"));
    row.append(indicator,content,element("span",c.weight+" pts","weight"));list.append(row);
  }
  if(!items.length)list.append(element("li","No checks match this filter."));
}
function show(result,sample=false) {
  current=result;
  $("result-kind").textContent=sample?"SAMPLE AUDIT · NOT LIVE DATA":"LIVE PUBLIC REPOSITORY AUDIT";
  $("result-title").textContent=result.name;
  $("result-meta").textContent=result.branch+" · "+result.files+" files in inventory"+(result.truncated?" · incomplete":"");
  $("score").textContent=result.score===null?"—":result.score;
  $("progress").value=result.score??0;
  $("score-note").textContent=result.score===null?"Incomplete inventory — no reliable score.":"A checklist of seven maintenance practices.";
  for(const status of ["pass","fail","unknown"])$(status).textContent=result.checks.filter(c=>c.status===status).length;
  $("filter").value="all"; renderChecks();
  const plans=$("plan");plans.replaceChildren();
  for(const c of result.plan){const li=element("li"), content=element("div");content.append(element("strong",c.action),element("p","+"+c.weight+" readiness points · "+c.detail));li.append(content);plans.append(li);}
  if(!result.plan.length){const li=element("li");li.append(element("div","No confirmed missing checklist items."));plans.append(li);}
  $("results").hidden=false;
}
$("audit-form").addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;busy=true;$("submit").disabled=true;$("example").disabled=true;$("results").hidden=true;$("status").className="";$("status").textContent="Fetching the public repository inventory…";
  try{const data=await inspect($("repo").value);show(data);$("status").textContent="Audit complete.";}
  catch(error){$("status").className="error";$("status").textContent=error instanceof Error?error.message:"Unable to connect to GitHub.";}
  finally{busy=false;$("submit").disabled=false;$("example").disabled=false;}
});
$("example").addEventListener("click",()=>{if(busy)return;$("status").className="";$("status").textContent="Illustrative sample — no network request made.";const paths=["README.md","LICENSE","src/main.py",".gitignore","tests/test_main.py"];show({name:"example / starter-app",branch:"main",files:paths.length,truncated:false,...evaluate(paths)},true);});
$("filter").addEventListener("change",renderChecks);
$("download").addEventListener("click",()=>{if(!current)return;const url=URL.createObjectURL(new Blob([report(current)],{type:"text/markdown;charset=utf-8"}));const link=element("a");link.href=url;link.download="repo-assistant-report.md";document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);});
// Initial sample is visibly labeled and makes the interface useful offline.
$("example").click();
