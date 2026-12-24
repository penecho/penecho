"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const VERIFY_SCRIPT = path.join(ROOT, "tooling/dev/verify-changed.cjs");
const RUN_CHANGED_SCRIPT = path.join(ROOT, "tooling/dev/run-changed-tests.cjs");
const relPath = (...parts) => parts.join("/");
const PAGES = "tooling/build/web.cjs";

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function makeTempRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-changed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["build", "dev"]) fs.mkdirSync(path.join(dir, "tooling", folder), { recursive: true });
  fs.mkdirSync(path.join(dir, "test"), { recursive: true });
  return dir;
}

test("parseVerifyArgs parses supported flags, defaults timeoutMs to 90000, and rejects unknown or invalid flags", () => {
  const { parseVerifyArgs } = require(VERIFY_SCRIPT);

  const defaults = parseVerifyArgs([]);
  assert.equal(defaults.list, false);
  assert.equal(defaults.checkOnly, false);
  assert.equal(defaults.build, false);
  assert.equal(defaults.noBuild, false);
  assert.equal(defaults.noSyntax, false);
  assert.equal(defaults.base, "");
  assert.equal(defaults.timeoutMs, 90000);
  assert.equal(defaults.json, false);
  assert.deepEqual(defaults.files, []);

  const parsed = parseVerifyArgs([
    "--dry-run",
    "--check-only",
    "--no-build",
    "--no-syntax",
    "--base", "origin/main",
    "--timeout-ms", "4500",
    "--json",
    "--",
    "apps/web/lines/demo-sample.js",
    "--not-a-flag.js",
  ]);
  assert.equal(parsed.list, true);
  assert.equal(parsed.checkOnly, true);
  assert.equal(parsed.noBuild, true);
  assert.equal(parsed.noSyntax, true);
  assert.equal(parsed.base, "origin/main");
  assert.equal(parsed.timeoutMs, 4500);
  assert.equal(parsed.json, true);
  assert.deepEqual(parsed.files, ["apps/web/lines/demo-sample.js", "--not-a-flag.js"]);

  const eqSyntax = parseVerifyArgs(["--list", "--build", "--base=1.5.2", "--timeout-ms=1200", "src/example/sample.js"]);
  assert.equal(eqSyntax.list, true);
  assert.equal(eqSyntax.build, true);
  assert.equal(eqSyntax.base, "1.5.2");
  assert.equal(eqSyntax.timeoutMs, 1200);
  assert.deepEqual(eqSyntax.files, ["src/example/sample.js"]);

  // Unknown flags and invalid option values throw INVALID_ARGS
  assert.throws(() => parseVerifyArgs(["--unknown-flag"]), { code: "INVALID_ARGS", message: /Unknown flag/i });
  assert.throws(() => parseVerifyArgs(["-x"]), { code: "INVALID_ARGS", message: /Unknown flag/i });
  assert.throws(() => parseVerifyArgs(["--timeout-ms", "abc"]), { code: "INVALID_ARGS" });
  assert.throws(() => parseVerifyArgs(["--timeout-ms", "0"]), { code: "INVALID_ARGS" });
  assert.throws(() => parseVerifyArgs(["--timeout-ms"]), { code: "INVALID_ARGS" });
  assert.throws(() => parseVerifyArgs(["--base"]), { code: "INVALID_ARGS" });
  assert.throws(() => parseVerifyArgs(["--base=--json"]), { code: "INVALID_ARGS" });
  assert.throws(() => parseVerifyArgs(["--check-only", "--build"]), { code: "INVALID_ARGS" });

  // CLI rejects unknown flag with non-zero exit code
  const badCli = spawnSync(process.execPath, [VERIFY_SCRIPT, "--not-a-real-flag"], {
    cwd: ROOT,
    encoding: "utf8",
    env: cleanEnv(),
    windowsHide: true,
  });
  assert.equal(badCli.status, 2);
  assert.match(badCli.stderr, /Unknown flag/i);
});

test("planVerification maps real builder inputs, excludes generated outputs, and reuses selectTestsForFiles", () => {
  const { planVerification } = require(VERIFY_SCRIPT);

  const personalFile = relPath("apps", "web", "lines", "personal.js");
  // 1) apps/web/lines/*.js triggers the page build + check, syntax check, and mapped test
  const linesPlan = planVerification([personalFile], { rootDir: ROOT });
  assert.deepEqual(
    linesPlan.bundles.map(b => b.args),
    [[PAGES], [PAGES, "--check"]],
  );
  assert.deepEqual(linesPlan.syntaxFiles, [personalFile]);
  assert.ok(linesPlan.tests.includes("test/lines/personal-agent-off.test.js"));

  // 2) legacy-flags.js decides what is built, so it triggers the page build too
  const legacyFlagsPlan = planVerification([relPath("modules", "projects", "legacy-flags.js")], { rootDir: ROOT });
  assert.deepEqual(
    legacyFlagsPlan.bundles.map(b => b.args),
    [[PAGES], [PAGES, "--check"]],
  );

  // 3) --check-only skips build step and keeps only --check
  const checkOnlyPlan = planVerification([personalFile], { rootDir: ROOT, checkOnly: true });
  assert.deepEqual(checkOnlyPlan.bundles.map(b => b.args), [[PAGES, "--check"]]);

  // 4) --no-build and --no-syntax suppress their stages
  const noBuildSyntax = planVerification([personalFile], { rootDir: ROOT, noBuild: true, noSyntax: true });
  assert.deepEqual(noBuildSyntax.bundles, []);
  assert.deepEqual(noBuildSyntax.syntaxFiles, []);

  // 5) Generated outputs do NOT re-trigger builds or syntax checks
  const generatedPlan = planVerification([
    relPath("public", "build", "lines.js"),
    relPath("public", "build", "lines.css"),
    relPath("public", "build", "lines-first.js"),
    relPath("public", "projects.html"),
    relPath("public", "build", "app.js"),
  ], { rootDir: ROOT });
  assert.deepEqual(generatedPlan.bundles, []);
  assert.deepEqual(generatedPlan.syntaxFiles, []);

  // 6) apps/web/canvas and what the pages take from packages/ trigger the page build
  for (const input of [
    relPath("apps", "web", "canvas", "app", "core", "state.js"),
    relPath("packages", "shared", "finish-drawing.js"),
    relPath("packages", "providers", "api-presets.js"),
    relPath("packages", "shared", "slides-pptx.js"),
    relPath("packages", "shared", "canvas-file-patch.js"),
    relPath("tooling", "build", "build-canvas-file-patch.js"),
  ]) {
    const clientPlan = planVerification([input], { rootDir: ROOT });
    assert.deepEqual(
      clientPlan.bundles.map(b => b.args),
      [[PAGES], [PAGES, "--check"]],
      `expected ${input} to build the pages`,
    );
  }

  // 7) The server's own files build nothing: what a model is told is ordinary code that Cloud imports too.
  assert.deepEqual(planVerification([relPath("apps", "server", "main.js")], { rootDir: ROOT }).bundles, []);

  // 8) Excluded directories never enter syntaxFiles
  const excludedPlan = planVerification([
    "build/old.js",
    "local/scratch.js",
    "tmp/a.js",
    ".tmp-verify/b.js",
    "node_modules/pkg/index.js",
  ], { rootDir: ROOT });
  assert.deepEqual(excludedPlan.syntaxFiles, []);
});

test("checkFileSyntax handles browser ESM, plain browser JS, CJS, MJS, and reports real syntax errors", (t) => {
  const { checkFileSyntax } = require(VERIFY_SCRIPT);
  const repo = makeTempRepo(t);
  fs.mkdirSync(path.join(repo, "apps", "web", "lines"), { recursive: true });
  fs.mkdirSync(path.join(repo, "apps", "server"), { recursive: true });

  // Browser ESM file under apps/web/ (would fail plain `node --check` without package type:module)
  fs.writeFileSync(
    path.join(repo, "apps", "web", "lines", "esm-sample.js"),
    "import { x } from './other.js';\nexport const answer = x + 1;\n",
  );
  // Plain browser script under apps/web/lines/
  fs.writeFileSync(
    path.join(repo, "apps", "web", "lines", "classic-sample.js"),
    "window.demoInit = function demoInit() { return document.title; };\n",
  );
  // Broken browser JS
  fs.writeFileSync(
    path.join(repo, "apps", "web", "lines", "broken-browser.js"),
    "export function nope( { return 1; }\n",
  );
  // Valid .mjs and .cjs
  fs.writeFileSync(path.join(repo, "apps", "server", "valid.mjs"), "export const ok = true;\n");
  fs.writeFileSync(path.join(repo, "tooling", "valid.cjs"), "module.exports = { ok: true };\n");
  // Broken Node CJS
  fs.writeFileSync(path.join(repo, "tooling", "broken.cjs"), "const x = ;\n");

  const esmRes = checkFileSyntax("apps/web/lines/esm-sample.js", { rootDir: repo });
  assert.equal(esmRes.ok, true, `expected browser ESM to pass: ${JSON.stringify(esmRes)}`);

  const classicRes = checkFileSyntax("apps/web/lines/classic-sample.js", { rootDir: repo });
  assert.equal(classicRes.ok, true, `expected classic browser JS to pass: ${JSON.stringify(classicRes)}`);

  const brokenBrowserRes = checkFileSyntax("apps/web/lines/broken-browser.js", { rootDir: repo });
  assert.equal(brokenBrowserRes.ok, false);
  assert.ok(brokenBrowserRes.error);

  const mjsRes = checkFileSyntax("apps/server/valid.mjs", { rootDir: repo });
  assert.equal(mjsRes.ok, true);

  const cjsRes = checkFileSyntax("tooling/valid.cjs", { rootDir: repo });
  assert.equal(cjsRes.ok, true);

  const brokenCjsRes = checkFileSyntax("tooling/broken.cjs", { rootDir: repo });
  assert.equal(brokenCjsRes.ok, false);
  assert.ok(brokenCjsRes.error);
});

test("verify-changed.cjs --list previews required bundle actions and matched tests without executing them", async (t) => {
  const { runVerification } = require(VERIFY_SCRIPT);
  const repo = makeTempRepo(t);
  fs.mkdirSync(path.join(repo, "apps", "web", "lines"), { recursive: true });

  const sentinel = path.join(repo, "executed.sentinel");
  fs.writeFileSync(
    path.join(repo, PAGES),
    `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(sentinel)}, "bundle");\n`,
  );
  fs.writeFileSync(
    path.join(repo, "apps", "web", "lines", "preview-panel.js"),
    "export const preview = 1;\n",
  );
  fs.writeFileSync(
    path.join(repo, "test", "preview-panel.test.js"),
    `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(sentinel)}, "test"); // apps/web/lines/preview-panel.js\n`,
  );

  const preview = await runVerification({ rootDir: repo, files: ["apps/web/lines/preview-panel.js"], list: true });
  assert.equal(preview.ok, true);
  assert.equal(preview.dryRun, true);
  assert.deepEqual(
    preview.bundles.map(b => b.args),
    [[PAGES], [PAGES, "--check"]],
  );
  assert.deepEqual(preview.tests, ["test/preview-panel.test.js"]);
  assert.equal(fs.existsSync(sentinel), false, "--list must not execute build scripts or tests");

  // Also test real CLI --list --json against this repo
  const cli = spawnSync(process.execPath, [VERIFY_SCRIPT, "--list", "--json", relPath("apps", "web", "lines", "personal.js")], {
    cwd: ROOT,
    encoding: "utf8",
    env: cleanEnv(),
    windowsHide: true,
  });
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.dryRun, true);
  assert.deepEqual(
    parsed.bundles.map(b => b.args),
    [[PAGES], [PAGES, "--check"]],
  );
  assert.ok(parsed.tests.includes("test/lines/personal-agent-off.test.js"));
});

test("passing a page file runs the page build+check, validates ESM syntax, sets TMPDIR to .tmp-verify, and runs only mapped tests", async (t) => {
  const { runVerification } = require(VERIFY_SCRIPT);
  const repo = makeTempRepo(t);
  fs.mkdirSync(path.join(repo, "apps", "web", "lines"), { recursive: true });

  const buildLog = path.join(repo, "build-pages.log");
  const testLog = path.join(repo, "mapped-test.log");

  fs.writeFileSync(
    path.join(repo, PAGES),
    `const fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(buildLog)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`,
  );
  fs.writeFileSync(
    path.join(repo, "apps", "web", "lines", "widget-alpha.js"),
    "import { helper } from './helper.js';\nexport const widgetAlpha = () => helper();\n",
  );
  fs.writeFileSync(
    path.join(repo, "test", "widget-alpha.test.js"),
    `"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
// references apps/web/lines/widget-alpha.js
test("runs with repo-local .tmp-verify TMPDIR", () => {
  const expectedTmp = path.join(${JSON.stringify(repo)}, ".tmp-verify");
  assert.equal(process.env.TMPDIR, expectedTmp);
  assert.equal(process.env.TMP, expectedTmp);
  assert.equal(process.env.TEMP, expectedTmp);
  assert.equal(fs.existsSync(expectedTmp), true);
  fs.writeFileSync(${JSON.stringify(testLog)}, "ran-mapped");
});
`,
  );
  fs.writeFileSync(
    path.join(repo, "test", "unrelated-boom.test.js"),
    `throw new Error("unrelated test must NEVER be executed");\n`,
  );

  const res = await runVerification({
    rootDir: repo,
    files: ["apps/web/lines/widget-alpha.js"],
    json: true,
  });

  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.status, "passed");
  assert.equal(res.noTestsMatched, false);
  assert.equal(res.bundles.length, 2);
  assert.deepEqual(
    fs.readFileSync(buildLog, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line)),
    [[], ["--check"]],
  );
  assert.equal(res.syntaxChecked.length, 1);
  assert.equal(res.syntaxChecked[0].file, "apps/web/lines/widget-alpha.js");
  assert.equal(res.syntaxChecked[0].ok, true);
  assert.deepEqual(res.testsRun.map(r => r.file), ["test/widget-alpha.test.js"]);
  assert.equal(res.testsRun[0].ok, true);
  assert.equal(fs.readFileSync(testLog, "utf8"), "ran-mapped");
  assert.equal(fs.existsSync(path.join(repo, ".tmp-verify")), true);

  // Verify --check-only invokes only --check
  fs.unlinkSync(buildLog);
  const checkOnlyRes = await runVerification({
    rootDir: repo,
    files: ["apps/web/lines/widget-alpha.js"],
    checkOnly: true,
    json: true,
  });
  assert.equal(checkOnlyRes.ok, true);
  assert.deepEqual(
    fs.readFileSync(buildLog, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line)),
    [["--check"]],
  );
});

test("a hanging test fixture and its spawned grandchild process are killed at --timeout-ms 2500 and reported as timedOut", (t) => {
  const repo = makeTempRepo(t);
  fs.copyFileSync(VERIFY_SCRIPT, path.join(repo, "tooling/dev/verify-changed.cjs"));
  fs.copyFileSync(RUN_CHANGED_SCRIPT, path.join(repo, "tooling/dev/run-changed-tests.cjs"));

  const pidFile = path.join(repo, "grandchild.pid");
  const childCmd = process.platform === "win32"
    ? JSON.stringify(process.execPath)
    : JSON.stringify("sleep");
  const childArgs = process.platform === "win32"
    ? JSON.stringify(["-e", "setInterval(() => {}, 1000)"])
    : JSON.stringify(["30"]);

  fs.writeFileSync(
    path.join(repo, "test", "hang-fixture.test.js"),
    `"use strict";
const test = require("node:test");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
test("hangs with a live grandchild process", async () => {
  const kid = spawn(${childCmd}, ${childArgs}, { stdio: "ignore" });
  fs.writeFileSync(${JSON.stringify(pidFile)}, String(kid.pid));
  await new Promise(resolve => kid.once("exit", resolve));
});
`,
  );

  const t0 = Date.now();
  const cli = spawnSync(
    process.execPath,
    [
      path.join(repo, "tooling/dev/verify-changed.cjs"),
      "--no-build",
      "--no-syntax",
      "--timeout-ms", "2500",
      "--json",
      "test/hang-fixture.test.js",
    ],
    {
      cwd: repo,
      encoding: "utf8",
      env: cleanEnv(),
      windowsHide: true,
    },
  );
  const elapsed = Date.now() - t0;

  assert.notEqual(cli.status, 0, "timed-out verification must exit non-zero");
  assert.ok(elapsed < 10000, `expected timeout kill quickly, took ${elapsed}ms`);
  const summary = JSON.parse(cli.stdout);
  assert.equal(summary.ok, false);
  assert.equal(summary.status, "failed");
  assert.deepEqual(summary.timedOut, ["test/hang-fixture.test.js"]);
  assert.equal(summary.testsRun.length, 1);
  assert.equal(summary.testsRun[0].timedOut, true);
  assert.ok(summary.failed.some(f => f.target === "test/hang-fixture.test.js" && f.timedOut === true));

  // Verify the spawned grandchild process is also dead (ESRCH)
  assert.equal(fs.existsSync(pidFile), true, "fixture should have recorded grandchild PID");
  const grandchildPid = Number(fs.readFileSync(pidFile, "utf8").trim());
  assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
  t.after(() => { try { process.kill(grandchildPid, "SIGKILL"); } catch { /* already dead */ } });
  assert.throws(
    () => process.kill(grandchildPid, 0),
    err => err?.code === "ESRCH",
    `expected grandchild PID ${grandchildPid} to be killed on timeout`,
  );
});

test("missing or outside-root explicit paths fail before running any bundle build", async (t) => {
  const { runVerification } = require(VERIFY_SCRIPT);
  const repo = makeTempRepo(t);
  fs.mkdirSync(path.join(repo, "apps", "web", "lines"), { recursive: true });

  const buildSentinel = path.join(repo, "bundle-ran.sentinel");
  fs.writeFileSync(
    path.join(repo, PAGES),
    `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(buildSentinel)}, "ran");\n`,
  );
  fs.writeFileSync(path.join(repo, "apps", "web", "lines", "real.js"), "export const ok = 1;\n");

  const missingRes = await runVerification({
    rootDir: repo,
    files: ["apps/web/lines/real.js", "apps/web/lines/nonexistent.js"],
    json: true,
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.status, "invalid-files");
  assert.deepEqual(missingRes.bundles, []);
  assert.equal(fs.existsSync(buildSentinel), false, "bundle build must not run when explicit paths are invalid");
  assert.ok(missingRes.failed.some(f => f.stage === "input" && f.target === "apps/web/lines/nonexistent.js"));

  const outsideRes = await runVerification({
    rootDir: repo,
    files: ["../outside-repo.js"],
    json: true,
  });
  assert.equal(outsideRes.ok, false);
  assert.equal(outsideRes.status, "invalid-files");
  assert.equal(outsideRes.invalidFiles[0].reason, "outside-root");
  assert.equal(fs.existsSync(buildSentinel), false);
});

test("zero matched tests reports distinct no-tests-matched status without running bare node --test, and package.json wires npm run verify", async (t) => {
  const { runVerification } = require(VERIFY_SCRIPT);
  const repo = makeTempRepo(t);
  fs.copyFileSync(VERIFY_SCRIPT, path.join(repo, "tooling/dev/verify-changed.cjs"));
  fs.copyFileSync(RUN_CHANGED_SCRIPT, path.join(repo, "tooling/dev/run-changed-tests.cjs"));
  fs.writeFileSync(path.join(repo, "README.md"), "# docs only\n");
  fs.writeFileSync(
    path.join(repo, "test", "must-not-run.test.js"),
    `throw new Error("bare node --test must never execute");\n`,
  );

  const res = await runVerification({ rootDir: repo, files: ["README.md"], json: true });
  assert.equal(res.ok, false);
  assert.equal(res.status, "no-tests-matched");
  assert.equal(res.noTestsMatched, true);
  assert.deepEqual(res.testsRun, []);
  assert.deepEqual(res.failed, []);

  // CLI never prints "Verify PASSED" when 0 tests ran
  const cli = spawnSync(
    process.execPath,
    [path.join(repo, "tooling/dev/verify-changed.cjs"), "README.md"],
    { cwd: repo, encoding: "utf8", env: cleanEnv(), windowsHide: true },
  );
  assert.equal(cli.status, 1);
  assert.match(cli.stdout, /NO TESTS MATCHED/);
  assert.doesNotMatch(cli.stdout, /Verify PASSED/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts.verify, "node tooling/dev/verify-changed.cjs");
});

test("no-file form defaults bundles to check-only unless --build is passed", async (t) => {
  const { runVerification } = require(VERIFY_SCRIPT);
  const repo = makeTempRepo(t);
  fs.mkdirSync(path.join(repo, "apps", "web", "lines"), { recursive: true });

  const buildLog = path.join(repo, "build-pages.log");
  fs.writeFileSync(
    path.join(repo, PAGES),
    `const fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(buildLog)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`,
  );
  fs.writeFileSync(path.join(repo, "apps", "web", "lines", "panel.js"), "export const panel = 1;\n");
  fs.writeFileSync(
    path.join(repo, "test", "panel.test.js"),
    `"use strict";
const test = require("node:test");
// apps/web/lines/panel.js
test("passes", () => {});
`,
  );

  // Initialize a minimal git repo so getGitChangedFiles detects apps/web/lines/panel.js
  execFileSync("git", ["init", "-q"], { cwd: repo, windowsHide: true });

  // 1) No-file default uses check-only (does NOT invoke build step)
  const defaultRes = await runVerification({ rootDir: repo, json: true });
  assert.equal(defaultRes.ok, true, JSON.stringify(defaultRes));
  assert.equal(defaultRes.checkOnly, true);
  assert.deepEqual(
    fs.readFileSync(buildLog, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line)),
    [["--check"]],
  );

  // 2) No-file with build: true (--build) runs build + --check
  fs.unlinkSync(buildLog);
  const buildRes = await runVerification({ rootDir: repo, build: true, json: true });
  assert.equal(buildRes.ok, true, JSON.stringify(buildRes));
  assert.equal(buildRes.checkOnly, false);
  assert.deepEqual(
    fs.readFileSync(buildLog, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line)),
    [[], ["--check"]],
  );
});
