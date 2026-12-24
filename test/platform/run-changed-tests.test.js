"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(ROOT, "tooling/dev/run-changed-tests.cjs");
const join = (...parts) => parts.join("/");

function cleanTestEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

test("selectTestsForFiles maps a changed source module to its targeted tests only", () => {
  const { selectTestsForFiles } = require(SCRIPT);
  const target = join("modules", "access", "local-access.js");
  const selected = selectTestsForFiles([target], { rootDir: ROOT });
  assert.ok(selected.includes("test/apps/local-access.test.js"), `expected test/apps/local-access.test.js in ${JSON.stringify(selected)}`);
  assert.ok(selected.length <= 5, `expected targeted subset, got ${selected.length}: ${selected.join(", ")}`);
});

test("selectTestsForFiles includes directly changed test files and skips deleted or non-code files", () => {
  const { selectTestsForFiles } = require(SCRIPT);
  assert.deepEqual(selectTestsForFiles(["README.md", join("docs", "architecture.md")], { rootDir: ROOT }), []);
  assert.deepEqual(
    selectTestsForFiles([join("test", "agents", "windows-processes.test.js"), join("test", "does-not-exist.test.js")], { rootDir: ROOT }),
    ["test/agents/windows-processes.test.js"],
  );
});

test("selectTestsForFiles maps a changed fixture to the test that uses it", () => {
  const { selectTestsForFiles } = require(SCRIPT);
  const fixture = join("test", "fixtures", "shared-import-worker.cjs");
  const selected = selectTestsForFiles([fixture], { rootDir: ROOT });
  assert.deepEqual(selected, ["test/cloud/project-lines-shared-import.test.js"]);
});

test("selectTestsForFiles maps a changed public/lines file without pulling in the whole suite", () => {
  const { selectTestsForFiles } = require(SCRIPT);
  const file = join("apps", "web", "lines", "personal.js");
  const selected = selectTestsForFiles([file], { rootDir: ROOT });
  assert.ok(selected.includes("test/lines/personal-agent-off.test.js"), `expected test/lines/personal-agent-off.test.js in ${JSON.stringify(selected)}`);
  assert.ok(selected.length <= 10, `expected targeted subset, got ${selected.length}`);
});

test("CLI --list prints matched test paths and exits 0 with 0 matches for docs-only edits", () => {
  const target = join("modules", "access", "local-access.js");
  const out = execFileSync(process.execPath, [SCRIPT, "--list", target], {
    cwd: ROOT,
    encoding: "utf8",
    env: cleanTestEnv(),
  }).trim().split(/\r?\n/).filter(Boolean);
  assert.ok(out.includes("test/apps/local-access.test.js"));
  assert.ok(out.every(line => /^test\/.+\.test\.m?js$/.test(line)), `unexpected line format: ${out.join(", ")}`);

  const empty = execFileSync(process.execPath, [SCRIPT, "--list", "README.md"], {
    cwd: ROOT,
    encoding: "utf8",
    env: cleanTestEnv(),
  }).trim();
  assert.equal(empty, "");
});

test("CLI runs only the matched test file and exits 0 when given a single source file", () => {
  const target = join("modules", "access", "local-access.js");
  const out = execFileSync(process.execPath, [SCRIPT, target], {
    cwd: ROOT,
    encoding: "utf8",
    env: cleanTestEnv(),
  });
  assert.match(out, /Running 1 targeted test file\(s\): test\/apps\/local-access\.test\.js/);
  assert.match(out, /pass\s+\d+/i);
});

test("runtime timers select the recurring work inventory",()=>{
  const {selectTestsForFiles}=require(SCRIPT);
  const tests=selectTestsForFiles([join("modules","agents","agent-quotas.js")],{rootDir:ROOT});
  assert.ok(tests.includes("test/platform/recurring-work.test.js"));
});

test("the tool never runs inside a run of its own, whatever a test names",()=>{
  const inside=spawnSync(process.execPath,[SCRIPT,join("modules","access","local-access.js")],{cwd:ROOT,encoding:"utf8",env:{...cleanTestEnv(),PENECHO_CHANGED_TESTS:"2"},windowsHide:true});
  assert.equal(inside.status,1);
  assert.match(inside.stderr,/already running/i);
});
