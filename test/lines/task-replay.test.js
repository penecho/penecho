"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { lightState } = require("../../modules/projects/light-state.js");
const F = require("../../modules/projects/format.js");

// Play the public key/put protocol against a copy of what the page already has.
function replay(rows, patch) {
  if (!patch) return rows;
  if (patch.all) return patch.all;
  const byId = new Map(rows.map(r => [r.id, r]));
  for (const row of patch.put) byId.set(row.id, row);
  const keys = patch.keys || rows.map(r => r.id).filter(id => !patch.drop?.includes(id));
  for (const [at, id] of patch.insert || []) keys.splice(at, 0, id);
  return keys.map(id => byId.get(id));
}
const row = l => [l.id, l.title, l.status, !!l.running, !!l.asking, !!l.pinned, l.questions?.length, l.stations?.map(s => [s.kind, s.state])];
const files = state => state.files.filter(f => f.path.startsWith("files/")).map(f => [f.path, f.size, f.line, f.kind]);

test("a watched project replays mixed Task, attachment and run changes like an independent full read", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-replay-"));
  const docsPath = path.join(root, "docs");
  let notify;
  function open(name, watched) {
    const directory = path.join(root, name);
    fs.mkdirSync(directory);
    return new Service({
      directory, docsBase:root, keepAgents:false, autoWatch:false, agents:createAgents({ env:{ PATH:"" } }),
      folderWatch:{ enabled:watched, watch:(_path, _options, cb) => { notify = cb; return { close() {} }; } },
    });
  }
  const live = open("live", true), oracle = open("oracle", false);
  t.after(async () => { await live.close(); await oracle.close(); fs.rmSync(root, { recursive:true, force:true }); });
  const project = live.store.create({ name:"Mixed", docsPath });
  const copy = { ...project };
  oracle.store.projects.push(copy);
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(docsPath, rel)), { recursive:true });
    fs.writeFileSync(path.join(docsPath, rel), body);
    notify?.("rename", rel);
  };
  const text = n => F.initialLine({ id:"X-" + n, title:"Task " + n, status:"done", steps:[F.askStep({ words:"Check " + n })] });
  for (let i = 0; i < 260; i++) write("lines/t-" + i + ".md", text(i));
  const first = await live.stateForAsync(project, "light");
  let { tag, lines } = live.stateSince(project, first, "");
  assert.equal(lines.length, 260);
  const check = async (label, expected = 261) => {
    const current = await live.stateForAsync(project, "light");
    const diff = live.stateSince(project, current, tag);
    assert.ok(diff.same || diff.delta, label + " has a known base");
    lines = replay(lines, diff.lists?.lines);
    tag = diff.tag;
    const fresh = oracle.makeState(copy, oracle.store.walk(copy), { fresh:true }).state;
    assert.equal(lines.length, expected, label);
    assert.deepEqual(lines.map(row), lightState(fresh).lines.map(row), label);
    const summary = await live.summaryOfAsync(project);
    assert.deepEqual(summary.lines.map(l => [l.id, l.title, l.running]), fresh.lines.map(l => [l.id, l.title, !!l.running]), label);
    assert.deepEqual(files(live.states.get(project.id).state), files(fresh), label);
  };
  write("lines/t-260.md", text(260));
  await check("external Task");
  write("lines/t-15.md", text(15).replace("Task 15", "Task 42"));
  write("files/t-15/data.pdf", "one");
  await check("edit and new file");
  const key = live.key(project, "t-15");
  for (const s of [live, oracle]) s.runs.set(key, { stepId:"work-1", started:123, agent:"fake" });
  await check("run start");
  for (const s of [live, oracle]) s.runs.delete(key);
  write("files/t-15/data.pdf", "changed size");
  await check("run stop and attachment replacement");
  fs.renameSync(path.join(docsPath, "files/t-15/data.pdf"), path.join(root, "moved.pdf"));
  notify("rename", "files/t-15/data.pdf");
  await check("file moved out");
  fs.renameSync(path.join(docsPath, "lines/t-260.md"), path.join(root, "moved.md"));
  notify("rename", null);
  await check("unnamed change", 260);
  const whole = live.stateSince(project, await live.stateForAsync(project, "light"), "unrecognized");
  assert.equal(whole.lines.length, 260, "a forgotten base recovers with a full response");
});
