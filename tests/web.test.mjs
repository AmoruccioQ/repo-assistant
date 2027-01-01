import test from "node:test";
import assert from "node:assert/strict";
import {normalizeRepo,evaluate,inspect,report} from "../docs/audit.mjs";
test("strict public URL inputs",()=>{assert.equal(normalizeRepo("https://github.com/a/b.git"),"a/b");for(const x of ["https://evil.test/a/b","https://github.com/a/b/issues","https://github.com/a/..","http://github.com/a/b","a/b?c"])assert.throws(()=>normalizeRepo(x));});
test("empty and complete scores",()=>{assert.equal(evaluate([]).score,0);assert.equal(evaluate(["README.md","LICENSE","CONTRIBUTING.md","docs/SECURITY.md","tests/test_app.py",".github/workflows/test.yml",".gitignore"]).score,100);});
test("truncated inventory does not imply absence",()=>{const x=evaluate(["README.md"],true);assert.equal(x.score,null);assert.equal(x.plan.length,0);assert.equal(x.checks[1].status,"unknown");});
test("public mocked inventory; symlinks excluded; report",async()=>{const calls=[];const fake=async(url)=>{calls.push(url);return {ok:true,json:async()=>calls.length===1?{private:false,default_branch:"main"}:{tree:[{path:"README.md",type:"blob"},{path:"LICENSE",type:"blob",mode:"120000"}]}};};const x=await inspect("a/b",fake);assert.equal(x.score,20);assert.equal(x.files,1);assert.match(report(x),/20\/100/);assert.equal(calls[1],"https://api.github.com/repos/a/b/git/trees/main?recursive=1");});
test("private repos rejected",async()=>await assert.rejects(inspect("a/b",async()=>({ok:true,json:async()=>({private:true})}))));
test("rate limit is visible",async()=>await assert.rejects(inspect("a/b",async()=>({ok:false,status:429})),/rate limit/));
import {eligible,reviewText,inspectFile,issueDraft} from "../docs/audit.mjs";
test("file selection excludes sensitive paths",()=>{for(const p of ["../a.py","a/token.py",".env","vendor/a.js","a\\b.py","/x.py"])assert.equal(eligible(p),false);assert.equal(eligible("src/a.py"),true);});
test("line-based review is heuristic and bounded",()=>{const x=reviewText("a.py","# TODO\nexcept:\n"+"x".repeat(201));assert.deepEqual(x.findings.map(f=>f.line),[1,2,3]);assert.equal(reviewText("a.py","print('TODO')").findings.length,0);});
test("selected public blob only",async()=>{const sha="a".repeat(40),content="# TODO\n";const fake=async url=>{assert.equal(url,"https://api.github.com/repos/a/b/git/blobs/"+sha);return {ok:true,json:async()=>({encoding:"base64",content:btoa(content)})};};const x=await inspectFile({name:"a/b",candidates:[{path:"a.py",size:content.length,sha}]},"a.py",fake);assert.equal(x.findings[0].code,"SRC-002");await assert.rejects(inspectFile({name:"a/b",candidates:[]},"a.py",fake));});
test("issue link is a draft, not an API write",()=>{const link=new URL(issueDraft("a/b","Example","Review","a.py",4));assert.equal(link.origin,"https://github.com");assert.equal(link.pathname,"/a/b/issues/new");assert.match(link.searchParams.get("body"),/line 4/);});
import {snapshot,restore,readHistory,saveHistory,compare,exportReport} from "../docs/workspace.mjs";
import {t,localizeFinding} from "../docs/i18n.mjs";
test("extended source checks are explicit heuristics",()=>{const x=reviewText("a.py","<<<<<<< HEAD\nexcept ValueError:\n    pass\nbreakpoint()\n>>>>>>> main");assert.deepEqual(x.findings.map(f=>f.code),["SRC-005","SRC-007","SRC-006","SRC-005"]);});
test("history excludes source paths and reconstructs score",()=>{const r={name:"a/b",branch:"main",files:1,...evaluate(["README.md"]),candidates:[{path:"private.py"}],sourceReview:{path:"a.py"}};const s=snapshot(r,"2027-01-01T00:00:00Z");assert.equal(restore(s).score,20);assert.equal(restore(s).historical,true);assert.ok(!JSON.stringify(s).includes(".py"));});
test("comparison computes signed delta, unknown stays unknown",()=>{const make=(name,paths,cut=false)=>snapshot({name,branch:"main",files:paths.length,truncated:cut,...evaluate(paths,cut)});assert.equal(compare(make("a/b",[]),make("c/d",["README.md"])).delta,20);assert.equal(compare(make("a/b",[],true),make("c/d",[])).delta,null);});
test("storage is capped, invalid records are rejected",()=>{let value;const storage={getItem:()=>value,setItem:(_,v)=>value=v};const s=snapshot({name:"a/b",branch:"main",files:0,...evaluate([])});assert.equal(saveHistory(storage,Array(22).fill(s)),true);assert.equal(readHistory(storage).length,20);value=JSON.stringify([{...s,states:["hacked"]},s]);assert.equal(readHistory(storage).length,1);assert.equal(saveHistory({setItem:()=>{throw Error()}},[]),false);});
test("localized HTML report escapes untrusted text",()=>{const result={name:"a/b",branch:"<script>alert(1)</script>",files:1,...evaluate(["README.md"]),sourceReview:{path:"<img>",findings:[]}};const html=exportReport(result,"ru","html");assert.match(html,/Отчёт/);assert.ok(!html.includes("<script>"));assert.match(html,/&lt;img&gt;/);assert.match(exportReport(result,"en"),/20\/100/);assert.equal(t("ru","theme"),"Тема");assert.match(localizeFinding("ru",result.checks[0]).action,/README/);});

test("commit comparison uses immutable trees and detects regressions",async()=>{
  const {inspectChanges}=await import("../docs/changes.mjs");
  const sha=c=>c.repeat(40),entry=(path,c)=>({type:"blob",mode:"100644",path,sha:sha(c)});
  const responses={
    "/git/ref/heads/main":{object:{type:"commit",sha:sha("a")}},
    ["/git/commits/"+sha("a")]:{parents:[{sha:sha("b")}],tree:{sha:sha("c")}},
    ["/git/commits/"+sha("b")]:{tree:{sha:sha("d")}},
    ["/git/trees/"+sha("c")+"?recursive=1"]:{tree:[entry("README.md","e"),entry("new.txt","a")]},
    ["/git/trees/"+sha("d")+"?recursive=1"]:{tree:[entry("README.md","f"),entry("LICENSE","b")]}
  };
  const fetcher=async url=>{
    const key=url.replace("https://api.github.com/repos/owner/repo","");
    assert.ok(key in responses,key);return {ok:true,json:async()=>responses[key]};
  };
  const input={name:"owner/repo",branch:"main"};
  const r=await inspectChanges(input,fetcher);
  assert.deepEqual(r.counts,{added:1,removed:1,modified:1});
  assert.equal(r.beforeScore,40);assert.equal(r.afterScore,20);
  assert.equal(r.changes[0].code,"DOC-002");assert.equal(r.changes[0].status,"fail");
  responses["/git/trees/"+sha("c")+"?recursive=1"].truncated=true;
  const incomplete=await inspectChanges(input,fetcher);
  assert.equal(incomplete.counts,null);assert.equal(incomplete.afterScore,null);
  assert.equal(incomplete.changes[0].status,"unknown");
  responses["/git/commits/"+sha("a")].parents=[];
  assert.equal((await inspectChanges(input,fetcher)).base,null);
  responses["/git/ref/heads/main"].object.sha="invalid";
  await assert.rejects(()=>inspectChanges(input,fetcher),/Invalid commit/);
});

test("dependency declarations are classified and direct source URLs are redacted",async()=>{
  const {parseManifest,inspectDependencies}=await import("../docs/intelligence.mjs");
  const raw=JSON.stringify({dependencies:{a:"1.2.3",b:"^2",c:"https://user:secret@example.invalid/a"}});
  const base64=Buffer.from(raw).toString("base64");
  const result={name:"owner/repo",manifestPaths:["package.json"],manifests:[{path:"package.json",sha:"c".repeat(40),size:Buffer.byteLength(raw)}]};
  const r=await inspectDependencies(result,async url=>{
    assert.equal(url,"https://api.github.com/repos/owner/repo/git/blobs/"+"c".repeat(40));
    return {ok:true,json:async()=>({encoding:"base64",content:base64})};
  });
  assert.deepEqual(r.findings.map(f=>f.code),["DEP-002","DEP-001","DEP-003"]);
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.deepEqual(parseManifest("requirements.txt","a==2.1\nb>=2\nc @ https://example.invalid\n-r a.txt").entries.map(e=>e.kind),["exact","range","direct"]);
  assert.equal(parseManifest("requirements.txt","-r a.txt").unsupported,1);
});
test("PR review reports metadata and suppresses incomplete absence claims",async()=>{
  const {inspectPull,classifyChanges}=await import("../docs/intelligence.mjs");
  const r=await inspectPull({name:"a/b"},1,async url=>({ok:true,json:async()=>url.includes("/files?")?[{filename:".github/workflows/ci.yml",status:"modified",patch:"secret diff"},{filename:"src/a.py",status:"modified"}]:{changed_files:3}}));
  assert.equal(r.complete,false);assert.deepEqual(r.findings.map(f=>f.code),["PR-001"]);assert.ok(!JSON.stringify(r).includes("secret diff"));
  assert.deepEqual(classifyChanges([["src/a.py","modified"],["requirements.txt","modified"],["old.md","removed"]]).findings.map(f=>f.code),["PR-002","PR-003","PR-004"]);
  await assert.rejects(()=>inspectPull({name:"a/b"},0),/Invalid pull request/);
});
test("oversized and invalid manifests do not yield false complete results",async()=>{
  const {inspectDependencies,parseManifest}=await import("../docs/intelligence.mjs");
  const result={name:"a/b",manifestPaths:["package.json"],manifests:[{path:"package.json",sha:"a".repeat(40),size:200000}]};
  const r=await inspectDependencies(result,async()=>{throw Error("must not fetch");});
  assert.equal(r.complete,false);assert.equal(r.findings[0].code,"DEP-005");
  const entries=Object.fromEntries(Array.from({length:510},(_,i)=>["a"+i,"*"]));
  assert.equal(parseManifest("package.json",JSON.stringify({dependencies:entries})).unsupported,10);
});

test("OSV opt-in query candidates dedupe and omit ranges and URLs",async()=>{
  const {candidates,scan,verifyCandidate}=await import("../docs/security.mjs");
  const {parseManifest}=await import("../docs/intelligence.mjs");
  const entries=parseManifest("package.json",JSON.stringify({dependencies:{demo:"1.0.0",range:"^1",url:"https://user:secret@example.invalid/a"},devDependencies:{demo:"1.0.0"}})).entries;
  const deps={complete:true,manifests:[{entries}]};
  assert.deepEqual(candidates(deps),{selected:[{ecosystem:"npm",name:"demo",version:"1.0.0"}],skipped:2,total:1});
  const raw={vulns:[{id:"OSV-TEST-1",affected:[{package:{ecosystem:"npm",name:"demo"},ranges:[{type:"SEMVER",events:[{fixed:"1.2.3"}]}]},{package:{ecosystem:"npm",name:"other"},ranges:[{type:"SEMVER",events:[{fixed:"9.9.9"}]}]}]}]};
  const result=await scan(deps,async p=>{assert.equal(p.version,"1.0.0");return raw;});
  assert.deepEqual(result.packages[0].advisories,[{id:"OSV-TEST-1",fixed_candidates:["1.2.3"]}]);
  assert.equal(result.complete,false);
  const verified=await verifyCandidate(result,{ecosystem:"npm",name:"demo",version:"1.2.3"},async p=>{assert.equal(p.version,"1.2.3");return {};});
  assert.equal(verified.status,"checked");
  await assert.rejects(()=>verifyCandidate(result,{ecosystem:"npm",name:"demo",version:"9.9.9"},async()=>({})),/Candidate/);
});
test("OSV caps and partial failures preserve unknown coverage",async()=>{
  const {scan,summarize}=await import("../docs/security.mjs");
  const entries=Array.from({length:30},(_,i)=>({name:"a"+i,kind:"exact",ecosystem:"npm",version:"1.0.0"}));
  const result=await scan({complete:true,manifests:[{entries}]},async p=>{if(p.name==="a0")throw Error("offline");return {};});
  assert.equal(result.checked,23);assert.equal(result.omitted_exact,6);assert.equal(result.complete,false);
  assert.equal(summarize(entries[0],{vulns:[{id:"<script>"}],next_page_token:"a"}).status,"partial");
  assert.throws(()=>summarize(entries[0],{error:"bad"}));
});
test("OSV POST sends only package and version",async()=>{
  const {queryOSV}=await import("../docs/security.mjs");
  const result=await queryOSV({ecosystem:"PyPI",name:"jinja2",version:"2.4.1"},async (url,options)=>{
    assert.equal(url,"https://api.osv.dev/v1/query");assert.equal(options.credentials,"omit");assert.equal(options.redirect,"error");
    assert.deepEqual(JSON.parse(options.body),{package:{name:"jinja2",ecosystem:"PyPI"},version:"2.4.1"});
    return new Response("{}");
  });
  assert.deepEqual(result,{});
});
test("source review prioritizes security hints over maintenance markers",()=>{
  const result=reviewText("src/file.js","// TODO\n".repeat(35)+"eval(input);\nnode.innerHTML = input;");
  assert.equal(result.findings.length,30);
  assert.ok(result.findings.some(f=>f.code==="SEC-001"));
  assert.ok(result.findings.some(f=>f.code==="SEC-008"));
});

test("npm lockfile v2/v3 includes transitive registry packages and skips local links",async()=>{
  const {parseLock}=await import("../docs/lockfiles.mjs");
  const {candidates}=await import("../docs/security.mjs");
  const entry={version:"1.0.0",resolved:"https://registry.npmjs.org/demo/-/demo.tgz"};
  const lock=parseLock(JSON.stringify({lockfileVersion:3,packages:{"":{},"node_modules/demo":entry,"node_modules/demo/node_modules/child":{...entry,version:"2.0.0"},"node_modules/local":{...entry,resolved:"file:../local"}}}));
  assert.deepEqual(lock.entries.map(e=>e.name),["demo","child"]);assert.equal(lock.unsupported,1);
  const result=candidates({manifests:[{entries:[{name:"demo",ecosystem:"npm",kind:"exact",version:"1.0.0",scope:"dependencies"}]}],lockfile:lock});
  assert.equal(result.total,2);assert.equal(result.selected[0].name,"demo");
  assert.throws(()=>parseLock('{"lockfileVersion":1}'));
});
test("manifest patch and draft require exact current declaration and verified candidate",async()=>{
  const {dependencyPatch,pullDraft}=await import("../docs/repair.mjs");
  const report={candidate_verification:{ecosystem:"npm",name:"demo",version:"2.0.0",status:"checked",advisories:[]},packages:[{ecosystem:"npm",name:"demo",version:"1.0.0",status:"checked",advisories:[{fixed_candidates:["2.0.0"]}]}]};
  const plan=dependencyPatch("package.json",'{"dependencies":{"demo":"1.0.0"}}\n',report,true);
  assert.match(plan.patch,/\+"?\{/);assert.ok(plan.patch.includes('"demo":"2.0.0"'));
  assert.equal(plan.project_tests_run,false);assert.ok(pullDraft(plan,report).includes("Regenerate the lockfile"));
  assert.throws(()=>dependencyPatch("package.json",'{"dependencies":{"demo":"3.0.0"}}\n',report));
  assert.throws(()=>dependencyPatch("package.json",'{"dependencies":{"demo":"1.0.0","demo":"1.0.0"}}\n',report));
  report.candidate_verification.advisories=[{}];assert.throws(()=>dependencyPatch("package.json",'{"dependencies":{"demo":"1.0.0"}}\n',report));
});
test("patch preview rejects unsupported paths and line endings",async()=>{
  const {singleLinePatch}=await import("../docs/repair.mjs");
  assert.throws(()=>singleLinePatch("../x.py","a\n","b\n"));
  assert.throws(()=>singleLinePatch("x.py","a\r\n","b\r\n"));
  assert.throws(()=>singleLinePatch("x.py","a\nb\n","c\nd\n"));
});

test("workflow prioritizes observations and bounds duplicate tasks",async()=>{
  const {prioritize}=await import("../docs/workflow.mjs");
  const items=Array.from({length:105},(_,i)=>({category:"maintenance",code:"DOC-001",priority:"low",path:"file"+i}));
  const high={category:"osv",code:"OSV-MATCH",priority:"high",package:"demo",version:"1.0.0"};
  const r=prioritize([...items,high,high]);assert.equal(r.tasks[0].category,"osv");assert.equal(r.tasks.length,100);assert.equal(r.omitted,6);
});
test("workflow defaults to no OSV or source and retains explicit stage statuses",async()=>{
  const {runWorkflow}=await import("../docs/workflow.mjs");
  const result={name:"a/b",score:20,checks:[{code:"DOC-002",priority:"high",status:"fail",action:"License",detail:"Add license"}],manifestPaths:[],manifests:[],truncated:false};
  const r=await runWorkflow(result,{},async()=>{throw Error("network should not be used");});
  assert.equal(r.plan.stages.dependencies,"complete");assert.equal(r.plan.stages.osv,"not_requested");assert.equal(r.plan.stages.source,"not_requested");assert.equal(r.plan.tasks[0].code,"DOC-002");
});
test("workflow retains unavailable stage without fabricating findings",async()=>{
  const {runWorkflow}=await import("../docs/workflow.mjs");
  const result={name:"a/b",score:20,branch:"main",checks:[],manifestPaths:[],manifests:[],candidates:[],truncated:false};
  const r=await runWorkflow(result,{changes:true,pr:42,source:"bad.py"},async()=>{throw Error("offline");});
  assert.equal(r.plan.stages.changes,"unavailable");assert.equal(r.plan.stages.pull,"unavailable");assert.equal(r.plan.stages.source,"unavailable");assert.equal(r.plan.tasks.length,0);
});

test("PR added-line review reports new line numbers and rejects incomplete hunks without exposing diff text",async()=>{
  const {reviewDiff}=await import("../docs/pr-diff.mjs");
  const r=reviewDiff([{filename:"a.py",status:"modified",patch:"@@ -1,2 +9,2 @@\n-eval(old)\n+eval(value)\n unchanged"},{filename:"b.js",status:"modified",patch:"@@ -1 +3,2 @@\n+node.innerHTML = x"},{filename:"c.js",status:"modified",patch:"@@ -1 +4 @@\n-old\n+node.innerHTML = x"}]);
  assert.equal(r.reviewed,2);assert.equal(r.skipped,1);assert.deepEqual(r.findings.map(x=>x.line),[9,4]);assert.ok(!JSON.stringify(r).includes("eval(value)"));
});
