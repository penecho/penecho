"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");

// A status-block CONFLICT from syncGenerated() while handOn() refreshes must not stop the next Work from launching.
test("handOn still launches the next Work when syncGenerated throws a status-block CONFLICT", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-handon-conflict-"));
  const docsPath = path.join(root, "docs"), codePath = path.join(root, "code"), dir = path.join(root, "state");
  for (const p of [docsPath, codePath, dir]) fs.mkdirSync(p, { recursive: true });
  const agents = {
    available: () => [{ id: "claude", name: "Claude", available: true, runs: true }],
    get: id => ({ id, available: true, runs: true }),
    nameOf: id => id,
    command: () => null,
  };
  const service = new Service({ directory: dir, agents, autoWatch: false });
  t.after(() => { try { service.close?.(); } catch {} fs.rmSync(root, { recursive: true, force: true }); });
  const project = service.store.create({ name: "Demo", docsPath, codePaths: [codePath] });
  const topic = await service.createTopic(project, { text: "Fix the login timeout", kinds: ["ask", "work"], agent: "claude", start: false });
  // A finished Line that gets a follow-up Ask: handOn() hands it straight back to an agent.
  service.writeDoc(project, topic.slug, F.setFront(service.readDoc(project, topic.slug), { status: "done" }));

  const realSync = service.store.syncGenerated.bind(service.store);
  let conflicts = 0;
  service.store.syncGenerated = (...args) => {
    if (!conflicts++) {
      const error = Object.assign(new Error("Status refresh kept the displaced Task. Review it before continuing."), { code: "CONFLICT", status: 409, conflict: { recoveryPath: "recovery/x.md" } });
      throw error;
    }
    return realSync(...args);
  };
  const launched = [];
  service.next = async (p, slug) => { launched.push(slug); };

  await service.handOn(project, topic.slug);

  assert.equal(conflicts >= 1, true, "the CONFLICT was raised during handOn");
  assert.deepEqual(launched, [topic.slug], "next() ran despite the CONFLICT");
  assert.equal(F.parseLine(service.readDoc(project, topic.slug)).status, "working");
});
