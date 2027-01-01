import {parseManifest,readManifest} from "./intelligence.mjs";
const normal=(eco,name)=>eco==="PyPI"?name.toLowerCase().replace(/[-_.]+/g,"-"):name;
const esc=s=>s.replace(/[.*+?^$${}()|[\]\\]/g,"\\$&");
function versionValid(eco,v){return typeof v==="string"&&v.length<=120&&(eco==="npm"?/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/:/^\d[0-9A-Za-z.!+_-]*$/).test(v);}
export function singleLinePatch(path,oldText,newText){
  if(!/^[A-Za-z0-9_.@/-]{1,300}$/.test(path)||path.split("/").some(p=>["",".",".."].includes(p))||[oldText,newText].some(t=>!t.endsWith("\n")||/[\r\0]/.test(t)))throw Error("Unsupported patch path or line endings (LF required).");
  const a=oldText.slice(0,-1).split("\n"),b=newText.slice(0,-1).split("\n");
  if(a.length!==b.length)throw Error("Only one changed line is supported.");
  const changed=a.map((line,i)=>line!==b[i]?i:-1).filter(i=>i>=0);
  if(changed.length!==1)throw Error("Only one changed line is supported.");
  const i=changed[0],start=Math.max(0,i-3),end=Math.min(a.length,i+4),n=end-start;
  const rows=[];for(let j=start;j<end;j++){if(j===i)rows.push("-"+a[j],"+"+b[j]);else rows.push(" "+a[j]);}
  // Independently reconstruct the replacement and compare against intended output.
  const replay=[...a];replay.splice(i,1,b[i]);if(replay.join("\n")+"\n"!==newText)throw Error("Patch replay failed.");
  return ["--- a/"+path,"+++ b/"+path,"@@ -"+(start+1)+","+n+" +"+(start+1)+","+n+" @@",...rows,""].join("\n");
}
export function dependencyPatch(path,text,report,lockRefresh=false){
  const v=report.candidate_verification;
  if(!v||v.status!=="checked"||v.advisories.length||!["npm","PyPI"].includes(v.ecosystem)||typeof v.name!=="string"||!versionValid(v.ecosystem,v.version))throw Error("A successful candidate re-check with no returned matches is required.");
  if(path!==(v.ecosystem==="npm"?"package.json":"requirements.txt"))throw Error("Manifest mismatch.");
  const {entries}=parseManifest(path,text);
  const matches=entries.filter(e=>e.ecosystem===v.ecosystem&&normal(v.ecosystem,e.name)===v.name&&e.version&&e.version!==v.version);
  if(matches.length!==1)throw Error("Exactly one matching exact declaration is required.");
  const e=matches[0];
  if(!report.packages.some(p=>p.ecosystem===v.ecosystem&&p.name===v.name&&p.version===e.version&&p.status==="checked"&&p.advisories.some(a=>a.fixed_candidates.includes(v.version))))throw Error("Candidate does not match this exact declaration.");
  let updated;
  if(v.ecosystem==="npm"){
    // Require a single literal key occurrence even outside dependency groups.
    // Escaped duplicate key names are not safe to change using a textual rule.
    if(/\\u[0-9a-f]{4}/i.test(text))throw Error("Escaped JSON keys are unsupported.");
    const key=esc(JSON.stringify(e.name)),old=esc(JSON.stringify(e.version));
    if([...text.matchAll(new RegExp(key+"[ \\t]*:","g"))].length!==1)throw Error("Ambiguous JSON key.");
    const pattern=new RegExp("("+key+"[ \\t]*:[ \\t]*)"+old,"g");
    if([...text.matchAll(pattern)].length!==1)throw Error("Ambiguous JSON edit.");
    updated=text.replace(pattern,(_,prefix)=>prefix+JSON.stringify(v.version));
    const expected=JSON.parse(text);expected[e.scope][e.name]=v.version;
    if(JSON.stringify(JSON.parse(updated))!==JSON.stringify(expected))throw Error("Unexpected manifest edit.");
  }else{
    const pattern=new RegExp("^([ \\t]*"+esc(e.name)+"(?:\\[[^\\]\\n]+\\])?[ \\t]*==[ \\t]*)"+esc(e.version)+"(?=[ \\t]*(?:#.*)?$)","gm");
    if([...text.matchAll(pattern)].length!==1)throw Error("Ambiguous requirements edit.");
    updated=text.replace(pattern,(_,prefix)=>prefix+v.version);
    const expected=entries.map(x=>x===e?{...x,version:v.version}:x);
    if(JSON.stringify(parseManifest(path,updated).entries)!==JSON.stringify(expected))throw Error("Unexpected requirements change.");
  }
  const patch=singleLinePatch(path,text,updated);
  return {path,patch,lock_refresh_required:lockRefresh,checks:["manifest_structure","single_line_replay","osv_candidate_recheck"],project_tests_run:false};
}
export async function preparePatch(result,report,fetcher=fetch){
  const path=report.candidate_verification?.ecosystem==="npm"?"package.json":"requirements.txt";
  const text=await readManifest(result,path,fetcher);
  const lockRefresh=path==="package.json"&&(result.manifestPaths||[]).some(p=>["package-lock.json","npm-shrinkwrap.json","yarn.lock","pnpm-lock.yaml","bun.lock","bun.lockb"].includes(p));
  return dependencyPatch(path,text,report,lockRefresh);
}
export function pullDraft(plan,report){
  const p=report.candidate_verification;
  return ["Title: Review dependency update: "+p.name+" "+p.version,"","## Proposed change","Update the exact direct declaration in "+plan.path+" to the OSV-listed candidate "+p.version+".","","## Validation","- OSV re-query completed with no returned matches for the candidate.","- Manifest structure and single-line patch replay checked in browser.","- Run git apply --check on your checkout and run project tests before submitting.",...(plan.lock_refresh_required?["- Regenerate the lockfile using the project's package manager and review the resulting changes."]:[]),"- No automatic commit or pull request was created.","","Advisory matches are not proof of exploitability; no matches are not proof of safety.","","## Manual workflow (not executed)","1. Use a clean checkout. Create a branch: git switch -c repo-assistant/fix","2. git apply --check repo-assistant-fix.patch","3. If the check succeeds and you approve the change: git apply repo-assistant-fix.patch","4. Inspect git diff, regenerate affected lockfiles, run project tests, and commit reviewed files.","5. Push your branch and open a pull request on GitHub."].join("\n");
}
