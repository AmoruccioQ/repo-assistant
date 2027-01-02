import test from "node:test";
import assert from "node:assert/strict";
import {evaluate,inspect} from "../docs/audit.mjs";
import {addEntry,runEntry,makeSnapshot,compareEntry,nextAction,encodePortfolio,restorePortfolio,exportPortfolio,savePortfolio,readPortfolio,pauseForResponse,inspectPortfolio,readCooldown,saveCooldown,COOLDOWN_KEY} from "../docs/portfolio.mjs";
const now=()=>new Date("2027-01-02T00:00:00Z").toISOString();
const result=(name,paths,truncated=false)=>({name,truncated,...evaluate(paths,truncated)});
test("strict validation, case-insensitive duplicates, five maximum",()=>{
 let e=addEntry([],"https://github.com/a/b.git");
 assert.equal(e[0].name,"a/b");assert.throws(()=>addEntry(e,"A/B"));assert.throws(()=>addEntry(e,"https://evil.test/a/b"));
 for(let i=0;i<4;i++)e=addEntry(e,"a/b"+i);
 assert.throws(()=>addEntry(e,"a/extra"));
});
test("reuses public inventory, no source reads",async()=>{
 const calls=[];const fake=async(url,options)=>{calls.push([url,options.credentials]);return {ok:true,json:async()=>calls.length===1?{private:false,default_branch:"main"}:{tree:[{path:"README.md",type:"blob"}]}}};
 const x=await runEntry(addEntry([],"a/b")[0],n=>inspect(n,fake),now);
 assert.equal(x.history[0].score,20);assert.equal(calls.length,2);assert.equal(calls[0][1],"omit");assert.equal(nextAction(x),"Add an open-source license");
});
test("partial even when all checks pass has no score",()=>{
 const x=makeSnapshot("a/b",result("a/b",["README.md","LICENSE","CONTRIBUTING.md","SECURITY.md",".github/workflows/test.yml","tests/test_app.py",".gitignore"],true),now());
 assert.equal(x.score,null);assert.equal(x.state,"partial");
});
test("confirmed changes compare only consecutive complete runs",async()=>{
 let e=addEntry([],"a/b")[0];e=await runEntry(e,n=>result(n,["README.md","LICENSE"]),now);
 e=await runEntry(e,n=>result(n,["README.md",".gitignore"]),now);
 assert.deepEqual(compareEntry(e),{delta:-15,regressions:["DOC-002"],improvements:["META-001"]});
 e=await runEntry(e,n=>result(n,["README.md"],true),now);assert.equal(compareEntry(e),null);assert.equal(nextAction(e),null);assert.equal(e.history.length,2);
});
test("rate limit and private failure not scored",async()=>{
 let e=await runEntry(addEntry([],"a/b")[0],async()=>{throw Error("GitHub rate limit or access restriction.")},now);
 assert.equal(e.history[0].score,null);assert.equal(e.history[0].reason,"rate-limit");
 e=await runEntry(e,async()=>{throw Error("Public repository with a default branch required.")},now);
 assert.equal(e.history[0].reason,"not-public");assert.equal(compareEntry(e),null);
});
test("persistence round trip, version guard and recomputed score",async()=>{
 let e=await runEntry(addEntry([],"a/b")[0],n=>result(n,["README.md"]),now);
 let raw=encodePortfolio([e]);assert.deepEqual(restorePortfolio(raw),[e]);assert.throws(()=>restorePortfolio(raw.replace('"version":1','"version":2')));
 const bad=JSON.parse(raw);bad.entries[0].history[0].score=100;assert.equal(restorePortfolio(JSON.stringify(bad))[0].history[0].score,20);
 const storage=new Map();const adapter={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};savePortfolio(adapter,[e]);assert.deepEqual(readPortfolio(adapter),[e]);
});
test("exports explicit coverage and spreadsheet formula protection",async()=>{
 const e=await runEntry(addEntry([],"-a/b")[0],n=>result(n,[],true),now);
 const csv=exportPortfolio([e],"csv"),md=exportPortfolio([e],"md");
 assert.match(csv,/"'-a\/b"/);assert.match(csv,/"partial",""/);assert.match(md,/Partial and unavailable results are not scored/);
});
test("mismatched repository returns unavailable",async()=>{
 const e=await runEntry(addEntry([],"a/b")[0],()=>result("c/d",["README.md"]),now);assert.equal(e.history[0].state,"unavailable");
});

test("429 honors later retry and reset, never retries automatically",async()=>{
 const t=Date.parse(now()), headers=new Headers({"retry-after":"120","x-ratelimit-remaining":"0","x-ratelimit-reset":String((t+300000)/1000)});
 assert.deepEqual(pauseForResponse({status:429,headers},t),{reason:"rate-limit",retryAt:t+301000});
 let count=0;const e=await runEntry(addEntry([],"a/b")[0],n=>inspectPortfolio(n,async()=>{count++;return {ok:false,status:429,headers};},()=>t),now);
 assert.equal(count,1);assert.equal(e.history[0].retryAt,t+301000);assert.equal(e.history[0].score,null);
 assert.deepEqual(restorePortfolio(encodePortfolio([e])),[e]);assert.match(exportPortfolio([e],"md"),/2027-01-02T00:05:01.000Z/);
});
test("403 without clear rate-limit evidence is an access restriction",()=>{
 const t=Date.parse(now());
 assert.deepEqual(pauseForResponse({status:403,headers:new Headers()},t),{reason:"access-restricted",retryAt:t+60000});
 assert.deepEqual(pauseForResponse({status:429,headers:new Headers({"retry-after":"invalid"})},t),{reason:"rate-limit",retryAt:t+60000});
 assert.equal(pauseForResponse({status:404},t),null);
});
test("cooldown storage survives unrelated portfolio deletion and expires",()=>{
 const m=new Map(),s={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};
 const t=Date.parse(now());saveCooldown(s,t+60000);savePortfolio(s,[]);
 assert.equal(readCooldown(s,t+2000),t+60000);assert.equal(readCooldown(s,t+60000),0);
 m.set(COOLDOWN_KEY,"garbage");assert.equal(readCooldown(s,t),0);
});
