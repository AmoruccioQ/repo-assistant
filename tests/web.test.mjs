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
