import test from "node:test";
import assert from "node:assert/strict";
import {evaluate,inspect} from "../docs/audit.mjs";
import {addEntry,runEntry,makeSnapshot,compareEntry,nextAction,encodePortfolio,restorePortfolio,exportPortfolio,savePortfolio,readPortfolio} from "../docs/portfolio.mjs";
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
