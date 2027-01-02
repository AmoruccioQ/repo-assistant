import test from "node:test";
import assert from "node:assert/strict";
import {usage} from "../docs/usage.mjs";
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),m};};
test("off by default; no writes before opt-in",()=>{const s=storage(),u=usage(s);assert.equal(u.read(),null);assert.equal(u.count("auditsReturned"),false);assert.equal(s.m.size,0);});
test("allowlisted counts survive reload, reset removes state",()=>{const s=storage(),u=usage(s);assert.ok(u.enable());assert.ok(u.count("auditsReturned"));assert.equal(u.count("repo:private"),false);assert.equal(usage(s).read().auditsReturned,1);assert.ok(u.enable());assert.equal(u.read().auditsReturned,1);assert.ok(u.reset());assert.equal(u.read(),null);assert.equal(s.m.size,0);});
test("corrupt or blocked storage does not throw",()=>{const s=storage();s.setItem("repo-assistant-usage-v1","{");assert.equal(usage(s).read(),null);const u=usage({getItem(){throw Error()},setItem(){throw Error()},removeItem(){throw Error()}});assert.equal(u.enable(),false);assert.equal(u.reset(),false);});
