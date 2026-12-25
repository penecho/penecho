require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const core = () => require("../../packages/shared/bots-core.js");
const projects = ["a","b","c"].map(id => ({ id, name:id.toUpperCase(), cloud:{ sync:true, owner:"one" } }));

test("plain browser script exposes the same rules as Node", () => {
  const source = require("../helpers/source.js").source("packages/shared/bots-core.js");
  const browser = vm.runInNewContext(source + "\nBotsCore");
  assert.deepEqual(Object.keys(browser), Object.keys(core()));
  assert.deepEqual([...browser.CONFIRM], ["merge","push","delete","spend","publish"]);
  assert.equal(browser.LIMITS.plus.local, Infinity);
});

test("three eligible projects yield five unstarted Auto bots", () => {
  const excluded = ["missing","archived","readOnly","quickLines","myCanvases"].map(flag => ({ id:flag, [flag]:true }));
  const bots = core().defaultsFor([...projects, ...excluded]);
  assert.deepEqual(bots.map(b => b.id), ["p-a","p-b","p-c","canvases","penecho"]);
  assert.deepEqual(bots.map(b => b.name), ["A","B","C","My Canvases","PenEcho"]);
  assert.ok(bots.every(b => b.isDefault && !b.agent && !b.startedAt && !b.askFirst.startTask));
  assert.deepEqual(core().counts(bots), { local:0, sync:0, cloud:0 });
});

test("scopes isolate My Canvases and require one active sync owner", () => {
  const { defaultsFor, projectsOf, syncable } = core();
  const [first,,,canvas,all] = defaultsFor(projects);
  const board = { id:"board", myCanvases:true };
  const mixed = [...projects, board, { id:"old", archived:true }];
  assert.deepEqual(projectsOf(all,mixed), projects);
  assert.deepEqual(projectsOf(canvas,mixed), [board]);
  assert.deepEqual(projectsOf(first,mixed), [projects[0]]);
  assert.ok(syncable(all,mixed));
  for (const cloud of [{ sync:true, owner:"two" }, { sync:false, owner:"one" }, {}]) {
    assert.equal(syncable(all,[...projects,{ id:"d",cloud }]), false);
  }
  assert.equal(syncable(first,[]), false);
  assert.equal(syncable(canvas,mixed), false);
});

test("only started, unarchived bots use local, sync and cloud slots", () => {
  const { counts, canStart, canSync } = core();
  const bots = core().defaultsFor(projects).map((b,i) => ({ ...b, sync:true, startedAt:i === 4 ? 0 : 1, archivedAt:i === 3 ? 2 : 0 }));
  bots.push({ origin:"cloud", startedAt:1, archivedAt:0 });
  assert.deepEqual(counts(bots), { local:3,sync:3,cloud:1 });
  assert.deepEqual(canStart(bots,"free","computer"), { ok:false,limit:"local",used:3,max:3 });
  assert.equal(canStart(bots,"plus","computer").ok,true);
  assert.deepEqual(canSync(bots), { ok:false,limit:"sync",used:3,max:3 });
  assert.equal(canStart(bots,"free","cloud").ok,false);
  assert.equal(canStart(bots,"plus","cloud").max,10);
  assert.ok(canSync(bots.slice(0,2)).ok);
});

test("two replicas converge on highest revision and chronological id order even on ties", () => {
  const { mergeMessages } = core();
  const old = { id:"b",at:3,rev:0,seq:1,card:{ state:"running" } };
  const ready = { ...old,rev:1,card:{ state:"ready" } };
  const a = [old,{ id:"a",at:3,rev:0,seq:2 }];
  const b = [ready,{ id:"z",at:1,rev:0 },{ ...a[1],seq:1 }];
  const result = mergeMessages(a,b);
  assert.deepEqual(result,mergeMessages(b,a));
  assert.deepEqual(result.map(m => m.id),["z","a","b"]);
  assert.deepEqual(result[2],ready);
  assert.deepEqual(mergeMessages(result,result),result);
});

test("profile merge keeps newer settings, earliest start and furthest read", () => {
  const { mergeProfile } = core();
  const a = { updated:2,name:"old",startedAt:1,readSeq:8 };
  const b = { updated:3,name:"new",startedAt:5,readSeq:3 };
  assert.deepEqual(mergeProfile(a,b),{ ...b,startedAt:1,readSeq:8 });
  assert.deepEqual(mergeProfile(b,a),mergeProfile(a,b));
  assert.equal(mergeProfile({ ...a,startedAt:0 },b).startedAt,5);
});
