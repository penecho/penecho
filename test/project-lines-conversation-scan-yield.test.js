"use strict";
require("./helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { Service } = require("../src/server/project-lines/service.js");
const { encodeFolder } = require("../src/server/project-lines/conversations.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-conversation-yield-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
const fakeAgents = { available:() => [], list:() => [], get:() => null, has:() => false, defaultId:() => "" };

test("a look over many conversation files lets timers run between them", async t => {
  const root = path.join(temp, "many"), directory = path.join(root, "state"), home = path.join(root, "home"), docs = path.join(root, "docs");
  for (const dir of [directory, home, docs]) fs.mkdirSync(dir, { recursive:true });
  const folder = path.join(home, ".claude", "projects", encodeFolder(fs.realpathSync(docs)));
  fs.mkdirSync(folder, { recursive:true });
  const old = new Date(Date.now() - 3600e3);
  for (let i = 0; i < 2000; i++) { const file = path.join(folder, `chat-${i}.jsonl`); fs.writeFileSync(file, ""); fs.utimesSync(file, old, old); }
  const service = new Service({ directory, agents:fakeAgents, autoWatch:false, conversations:{ home, idleMs:45000, env:{ HOME:home, PATH:"" } } });
  const project = service.store.create({ name:"Many", docsPath:fs.realpathSync(docs), codePath:null });
  project.followSince = Date.now();
  service.store.save();
  t.after(() => service.close());
  const conv = service.conversations;
  let scans = 0;
  const scanFiles = conv.scanFiles.bind(conv);
  conv.scanFiles = async (...args) => { scans++; return scanFiles(...args); };
  const gaps = [];
  let last = Date.now(), probeTicks = 0;
  const probe = setInterval(() => { const now = Date.now(); gaps.push(now - last); last = now; probeTicks++; }, 1);
  try { await conv.tick(); } finally { clearInterval(probe); }
  const longest = gaps.length ? Math.max(...gaps) : Date.now() - last;
  assert.equal(scans, 1, "the look scanned the agent's folder");
  assert.equal(Object.keys(conv.records).length, 0, "files from before the project was linked stay out");
  assert.ok(probeTicks >= 5, `a timer fires while the look runs (${probeTicks} times, longest gap ${longest} ms)`);
  assert.ok(longest < 100, `no single stretch holds the loop long (longest ${longest} ms)`);
});
