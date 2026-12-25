"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");

test("sync(A) changes only A's memory key and leaves B's unchanged", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-sync-project-"));
  let service;
  t.after(() => {
    service?.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  });
  function folder(name) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    return dir;
  }
  service = new Service({
    directory: folder("state"),
    agents: { available: () => [], get: () => null },
    autoWatch: false,
    conversations: { home: folder("home") },
  });
  const a = service.store.create({ name: "A", docsPath: folder("a") });
  const b = service.store.create({ name: "B", docsPath: folder("b") });
  const beforeA = service.memoryKey(a);
  const beforeB = service.memoryKey(b);

  service.sync(a);

  assert.notEqual(service.memoryKey(a), beforeA, "sync(A) must change A's memory key");
  assert.equal(service.memoryKey(b), beforeB, "sync(A) must preserve B's memory key");
});
