import test from "node:test";
import assert from "node:assert/strict";
import {normalizeRepo,evaluate,inspect,report} from "../docs/audit.mjs";
test("strict public URL inputs",()=>{assert.equal(normalizeRepo("https://github.com/a/b.git"),"a/b");for(const x of ["https://evil.test/a/b","https://github.com/a/b/issues","https://github.com/a/..","http://github.com/a/b","a/b?c"])assert.throws(()=>normalizeRepo(x));});
test("empty and complete scores",()=>{assert.equal(evaluate([]).score,0);assert.equal(evaluate(["README.md","LICENSE","CONTRIBUTING.md","docs/SECURITY.md","tests/test_app.py",".github/workflows/test.yml",".gitignore"]).score,100);});
test("truncated inventory does not imply absence",()=>{const x=evaluate(["README.md"],true);assert.equal(x.score,null);assert.equal(x.plan.length,0);assert.equal(x.checks[1].status,"unknown");});
test("public mocked inventory; symlinks excluded; report",async()=>{const calls=[];const fake=async(url)=>{calls.push(url);return {ok:true,json:async()=>calls.length===1?{private:false,default_branch:"main"}:{tree:[{path:"README.md",type:"blob"},{path:"LICENSE",type:"blob",mode:"120000"}]}};};const x=await inspect("a/b",fake);assert.equal(x.score,20);assert.equal(x.files,1);assert.match(report(x),/20\/100/);assert.equal(calls[1],"https://api.github.com/repos/a/b/git/trees/main?recursive=1");});
test("private repos rejected",async()=>await assert.rejects(inspect("a/b",async()=>({ok:true,json:async()=>({private:true})}))));
test("rate limit is visible",async()=>await assert.rejects(inspect("a/b",async()=>({ok:false,status:429})),/rate limit/));
