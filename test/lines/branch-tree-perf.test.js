"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const Git = require("../../packages/platform/git.js");
const { branchTree, groupByBranch } = require("../../modules/projects/branches.js");

test("branch map batches each folder and branch once in first-seen order", () => {
  const rows = [["a","main"], ["b",""], ["b","main"], ["a","side"], ["a","main"], ["b","main"], ["b",""], ["a","side"]]
    .map(([codeFolder, branch], id) => ({ id, codeFolder, branch }));
  const before = rows.slice();
  groupByBranch(rows);
  assert.deepEqual(rows.map(row => before.indexOf(row)), [0,4,1,2,5,3,7,6]);
  const shared = Array.from({ length:2000 }, (_, id) => ({ id, branch:"main" }));
  groupByBranch(shared);
  assert.equal(shared.length, 2000);
  assert.ok(shared.every((row, i) => row.id === i));
});

test("background Git reuses only a verified checkout for an implicit Task base", async t => {
  const Branches = require("../../modules/lines/service/branches.js");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(),"pe-checkout-"));
  t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
  const svc = new Branches(), project = { id:"a", codePaths:[repo], name:"Project" };
  svc.trunkLooks = new Map();
  await svc.refreshTrunk(project);
  const verify = t.mock.method(Git, "isRepo");
  assert.equal(await svc.checkoutBranch(project), null);
  assert.equal(verify.mock.callCount(),0);
  const run = async (...args) => assert.ok((await Git.git(repo, args)).ok);
  await run("init","-q","-b","main");
  assert.equal(await svc.checkoutBranch(project),"main", "newly initialized repository");
  await run("-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgSign=false","commit","-q","--allow-empty","-m","start");
  const active = { ...project };
  await svc.refreshTrunk(active);
  verify.mock.resetCalls();
  assert.equal(await svc.checkoutBranch(active),"main");
  assert.equal(verify.mock.callCount(),0);
  await run("checkout","-qb","nested/other");
  assert.equal(await svc.checkoutBranch(active),"nested/other");
  await run("checkout","-q","--detach");
  assert.equal(await svc.checkoutBranch(active),null);
  assert.equal(verify.mock.callCount(),2);
});

test("branch map batches unrelated tips and preserves parents, equal tips and merges", async t => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "pe-branch-map-"));
  t.after(() => fs.rmSync(repo, { recursive:true, force:true }));
  const run = async (...args) => {
    const r = await Git.git(repo, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args]);
    assert.ok(r.ok, r.stderr);
    return r.stdout.trim();
  };
  await run("init", "-q", "-b", "main");
  const tree = await run("write-tree");
  const commit = (message, ...parents) => run("commit-tree", tree, "-m", message, ...parents.flatMap(id => ["-p", id]));
  const base = await commit("base"), main = await commit("main", base);
  const a = await commit("a", base), b = await commit("b", a), c = await commit("c", a);
  const side = await commit("side", base), merged = await commit("merge", b, side);
  const heads = {main, a, b, c, side, merged, same:a, old:base};
  for (let i=0; i<12; i++) heads["independent"+i] = await commit("peer"+i, main);
  for (const [name, id] of Object.entries(heads)) await run("update-ref", "refs/heads/"+name, id);
  const spy = t.mock.method(Git, "git");
  const lines = [...Object.keys(heads), "missing"].map((branch, i) => ({ branch, started:String(i).padStart(2,"0") }));
  const result = await branchTree(repo, "main", lines);
  const calls = spy.mock.calls.map(c => c.arguments[1]);
  assert.equal(calls.filter(args => args[0] === "merge-base").length, 0);
  assert.ok(calls.length <= 9, JSON.stringify(calls));
  assert.equal(result.a.ahead, 1);
  assert.equal(result.b.parent, "a");
  assert.equal(result.c.parent, "a");
  assert.equal(result.c.ahead, 1);
  assert.equal(result.same.note, "Same commit");
  assert.equal(result.old.note, "No commits of its own");
  assert.equal(result.side.merged, true);
  assert.equal(result.side.parent, "merged");
  assert.equal(result.missing.note, "Not in Git");
  assert.equal(result.independent9.parent, null);
  assert.equal(result.independent9.ahead, 1);
});

test("background Git shares idle reads and invalidates them on a ref change",async t=>{
  const {Service} = require("../../modules/lines/service.js");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(),"pe-tip-cache-"));
  t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
  assert.ok((await Git.git(repo,["init","-q","-b","main"])).ok);
  assert.ok((await Git.git(repo,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-q","--allow-empty","-m","first"])).ok);
  const view = {codePath:()=>repo,gitId:()=>"repo",tipSnapshots:new Map()};
  const read = ()=>Service.prototype.watchedTips.call(view,{});
  const spy = t.mock.method(Git,"git");
  const [a,b] = await Promise.all([read(),read()]);
  assert.equal(a,b);
  assert.equal(a,await read());
  assert.ok(a.has("main"));
  assert.ok((await Git.git(repo,["branch","nested/change"])).ok);
  assert.equal((await read()).get("nested/change"),a.get("main"));
  assert.equal(spy.mock.calls.filter(c=>c.arguments[1][0]==="for-each-ref").length,2);
});
