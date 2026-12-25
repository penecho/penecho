#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { selectTestsForFiles, getGitChangedFiles, normalizeRel } = require("./run-changed-tests.cjs");

const ROOT = path.resolve(__dirname, "../..");
const DEFAULT_TIMEOUT_MS = 90000;
const TEST_FILE_RE = /^test\/.+\.test\.m?js$/;
const JS_EXT_RE = /\.[cm]?js$/i;
const EXCLUDED_DIR_RE = /^(?:build|public\/build|local|tmp|\.tmp[^/]*|node_modules)\//;

const PAGE_BUILDER = "tooling/build/web.cjs";
// Without them no page file can be read for its list of sources, so they are known here too.
const PAGE_INPUTS = /^(?:apps\/web\/(?!playground\/)|packages\/shared\/|modules\/projects\/legacy-flags\.js$|packages\/providers\/api-presets\.js$|tooling\/build\/(?:web\.cjs|build-canvas-file-patch\.js)$)/;

let cachedEsbuild;
function loadEsbuild() {
  if (cachedEsbuild !== undefined) return cachedEsbuild;
  try {
    cachedEsbuild = require("esbuild");
  } catch {
    cachedEsbuild = null;
  }
  return cachedEsbuild;
}

let pageSources;
function touchesPages(rel, rootDir) {
  if (path.resolve(rootDir) !== ROOT) return PAGE_INPUTS.test(rel);
  if (!pageSources) {
    try { pageSources = new Set(Object.values(require("../build/web.cjs").OUTPUTS).flatMap(output => output.files)); }
    catch { pageSources = new Set(); /* A copy without the page builder goes by the names above. */ }
  }
  if (!pageSources.size) return PAGE_INPUTS.test(rel);
  return pageSources.has(rel) || PAGE_INPUTS.test(rel) && !/^(?:apps\/web|packages\/shared)\//.test(rel) || rel === "packages/shared/canvas-file-patch.js";
}

function invalidArgError(message) {
  return Object.assign(new Error(message), { code: "INVALID_ARGS" });
}

function parseVerifyArgs(argv = []) {
  const opts = {
    list: false,
    checkOnly: false,
    build: false,
    noBuild: false,
    noSyntax: false,
    base: "",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    json: false,
    help: false,
    files: [],
  };

  const setTimeoutValue = raw => {
    if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
      throw invalidArgError(`Invalid value for --timeout-ms: ${JSON.stringify(raw)}`);
    }
    const num = Number(raw.trim());
    if (!Number.isSafeInteger(num) || num <= 0) {
      throw invalidArgError(`Invalid value for --timeout-ms: ${JSON.stringify(raw)}`);
    }
    opts.timeoutMs = num;
  };

  const setBaseValue = raw => {
    if (typeof raw !== "string" || !raw.trim() || raw.startsWith("-")) {
      throw invalidArgError(`Missing or invalid value for --base: ${JSON.stringify(raw ?? "")}`);
    }
    opts.base = raw.trim();
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--list" || arg === "--dry-run") opts.list = true;
    else if (arg === "--check-only") opts.checkOnly = true;
    else if (arg === "--build") opts.build = true;
    else if (arg === "--no-build") opts.noBuild = true;
    else if (arg === "--no-syntax") opts.noSyntax = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--base") {
      if (i + 1 >= argv.length) throw invalidArgError("Missing value for --base");
      setBaseValue(argv[++i]);
    } else if (arg.startsWith("--base=")) {
      setBaseValue(arg.slice("--base=".length));
    } else if (arg === "--timeout-ms") {
      if (i + 1 >= argv.length) throw invalidArgError("Missing value for --timeout-ms");
      setTimeoutValue(argv[++i]);
    } else if (arg.startsWith("--timeout-ms=")) {
      setTimeoutValue(arg.slice("--timeout-ms=".length));
    } else if (arg === "--") {
      opts.files.push(...argv.slice(i + 1));
      break;
    } else if (arg.startsWith("-")) {
      throw invalidArgError(`Unknown flag: ${arg}`);
    } else {
      opts.files.push(arg);
    }
  }

  if (opts.checkOnly && opts.build) {
    throw invalidArgError("Cannot combine --check-only and --build");
  }
  return opts;
}

function isRegularFile(absPath) {
  try {
    return fs.statSync(absPath).isFile();
  } catch {
    return false;
  }
}

function validateExplicitFiles(files, rootDir) {
  const invalid = [];
  const resolvedRoot = path.resolve(rootDir);
  for (const raw of files || []) {
    const text = String(raw || "");
    if (!text.trim()) {
      invalid.push({ input: raw, reason: "not-found" });
      continue;
    }
    const abs = path.resolve(resolvedRoot, text);
    const rel = path.relative(resolvedRoot, abs).replace(/\\/g, "/");
    if (!rel || rel === "." || rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) {
      invalid.push({ input: raw, reason: "outside-root" });
      continue;
    }
    if (!isRegularFile(abs)) {
      invalid.push({ input: raw, reason: "not-found" });
    }
  }
  return invalid;
}

function isSyntaxCandidate(rel, rootDir) {
  if (!rel || rel.startsWith("..")) return false;
  if (!JS_EXT_RE.test(rel)) return false;
  if (EXCLUDED_DIR_RE.test(rel)) return false;
  return isRegularFile(path.join(rootDir, rel));
}

function planVerification(changedFiles, {
  rootDir = ROOT,
  checkOnly = false,
  noBuild = false,
  noSyntax = false,
  testFiles,
} = {}) {
  const normalizedSet = new Set();
  for (const raw of changedFiles || []) {
    const rel = normalizeRel(raw, rootDir);
    if (rel && !rel.startsWith("..")) normalizedSet.add(rel);
  }
  const normalized = [...normalizedSet].sort();

  const bundles = [];
  if (!noBuild) {
    const addBundleSteps = (group, script) => {
      if (!checkOnly) {
        bundles.push({ group, name: `${group}:build`, script, args: [script] });
      }
      bundles.push({ group, name: `${group}:check`, script, args: [script, "--check"] });
    };

    if (normalized.some(rel => touchesPages(rel, rootDir))) addBundleSteps("pages", PAGE_BUILDER);
  }

  const syntaxFiles = noSyntax
    ? []
    : normalized.filter(rel => isSyntaxCandidate(rel, rootDir));

  const selected = selectTestsForFiles(normalized, {
    rootDir,
    ...(testFiles ? { testFiles } : {}),
  });
  const tests = selected.filter(rel =>
    TEST_FILE_RE.test(rel) && (testFiles ? true : isRegularFile(path.join(rootDir, rel)))
  );

  return {
    changedFiles: normalized,
    bundles,
    syntaxFiles,
    tests,
  };
}

function runNodeCheck(absPath, rel, rootDir) {
  const res = spawnSync(process.execPath, ["--check", absPath], {
    cwd: rootDir,
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status === 0 && !res.error) {
    return { ok: true, file: rel, method: "node-check" };
  }
  const error = String(res.stderr || res.error?.message || "node --check failed").trim();
  return { ok: false, file: rel, method: "node-check", error };
}

function checkFileSyntax(filePath, { rootDir = ROOT } = {}) {
  const absPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath);
  const rel = normalizeRel(filePath, rootDir);
  if (!isRegularFile(absPath)) {
    return { ok: true, skipped: true, file: rel, reason: "missing" };
  }

  const lower = rel.toLowerCase();
  const isBrowserJs =
    lower.endsWith(".js") &&
    (rel.startsWith("public/") || rel.startsWith("apps/web/"));

  if (isBrowserJs) {
    const esbuild = loadEsbuild();
    if (esbuild) {
      const source = fs.readFileSync(absPath, "utf8");
      try {
        esbuild.transformSync(source, { loader: "js", format: "esm", sourcefile: rel });
        return { ok: true, file: rel, method: "esbuild" };
      } catch (err) {
        return { ok: false, file: rel, method: "esbuild", error: String(err?.message || err).trim() };
      }
    }
  }

  return runNodeCheck(absPath, rel, rootDir);
}

function killProcessGroup(pid, signal) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    return;
  }
  try { process.kill(-pid, signal); } catch { /* ESRCH or already gone */ }
  try { process.kill(pid, signal); } catch { /* ESRCH or already gone */ }
}

function isProcessGroupAlive(pid) {
  if (!pid || process.platform === "win32") return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function waitForProcessGroupExit(pid, maxWaitMs = 500) {
  if (!pid || process.platform === "win32") return Promise.resolve();
  return new Promise(resolve => {
    const deadline = Date.now() + maxWaitMs;
    const poll = () => {
      if (!isProcessGroupAlive(pid) || Date.now() >= deadline) return resolve();
      setTimeout(poll, 20);
    };
    poll();
  });
}

function runTimedTestFile(testRel, { rootDir, env, timeoutMs, json }) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const detached = process.platform !== "win32";
    const child = spawn(process.execPath, ["--test", testRel], {
      cwd: rootDir,
      env,
      detached,
      windowsHide: true,
      stdio: json ? ["ignore", "pipe", "pipe"] : "inherit",
    });

    if (json) {
      child.stdout?.resume();
      child.stderr?.resume();
    }

    let settled = false;
    let timedOut = false;
    let spawnError = null;
    let forceKillTimer = null;

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child.pid, "SIGTERM");
      forceKillTimer = setTimeout(() => {
        killProcessGroup(child.pid, "SIGKILL");
      }, 150);
      forceKillTimer.unref?.();
    }, timeoutMs);

    const finish = async (code, sig) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (forceKillTimer) clearTimeout(forceKillTimer);

      if (timedOut && child.pid) {
        if (isProcessGroupAlive(child.pid)) {
          killProcessGroup(child.pid, "SIGKILL");
          await waitForProcessGroupExit(child.pid, 500);
        }
      }

      const ok = !timedOut && !spawnError && !sig && code === 0;
      resolve({
        file: testRel,
        ok,
        timedOut,
        status: code,
        signal: sig || (timedOut ? "SIGTERM" : null),
        durationMs: Date.now() - t0,
        ...(spawnError ? { error: spawnError.message } : {}),
      });
    };

    child.once("error", err => {
      spawnError = err;
      finish(1, null);
    });
    child.once("close", (code, sig) => {
      finish(code, sig);
    });
  });
}

async function runVerification({
  rootDir = ROOT,
  files = [],
  base = "",
  list = false,
  checkOnly = false,
  build = false,
  noBuild = false,
  noSyntax = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  json = false,
} = {}) {
  const startedAt = Date.now();
  const hasExplicitFiles = Array.isArray(files) && files.length > 0;
  const effectiveCheckOnly = Boolean(checkOnly || (!hasExplicitFiles && !build));

  if (hasExplicitFiles) {
    const invalidFiles = validateExplicitFiles(files, rootDir);
    if (invalidFiles.length > 0) {
      return {
        ok: false,
        status: "invalid-files",
        dryRun: Boolean(list),
        checkOnly: effectiveCheckOnly,
        changedFiles: [],
        invalidFiles,
        bundles: [],
        syntaxFiles: [],
        tests: [],
        syntaxChecked: [],
        testsRun: [],
        failed: invalidFiles.map(item => ({
          stage: "input",
          target: item.input,
          error: item.reason === "outside-root"
            ? `File path is outside repository root: ${item.input}`
            : `File not found: ${item.input}`,
        })),
        timedOut: [],
        noTestsMatched: false,
        durationMs: Date.now() - startedAt,
        tmpDir: null,
      };
    }
  }

  const changed = hasExplicitFiles
    ? files
    : getGitChangedFiles({ rootDir, base });
  const plan = planVerification(changed, {
    rootDir,
    checkOnly: effectiveCheckOnly,
    noBuild,
    noSyntax,
  });

  if (list) {
    return {
      ok: true,
      status: "dry-run",
      dryRun: true,
      checkOnly: effectiveCheckOnly,
      changedFiles: plan.changedFiles,
      bundles: plan.bundles,
      syntaxFiles: plan.syntaxFiles,
      tests: plan.tests,
      syntaxChecked: [],
      testsRun: [],
      failed: [],
      timedOut: [],
      noTestsMatched: plan.tests.length === 0,
      durationMs: Date.now() - startedAt,
    };
  }

  const bundles = [];
  const syntaxChecked = [];
  const testsRun = [];
  const failed = [];
  const timedOut = [];

  const baseEnv = { ...process.env };
  delete baseEnv.NODE_TEST_CONTEXT;

  // Step A: Auto bundle build / check
  const failedBundleGroups = new Set();
  for (const step of plan.bundles) {
    if (failedBundleGroups.has(step.group) && step.args.includes("--check")) {
      continue;
    }
    const t0 = Date.now();
    const res = spawnSync(process.execPath, step.args, {
      cwd: rootDir,
      env: baseEnv,
      encoding: "utf8",
      windowsHide: true,
      stdio: json ? "pipe" : "inherit",
    });
    const ok = res.status === 0 && !res.error;
    const error = ok
      ? ""
      : String(res.stderr || res.stdout || res.error?.message || `Exit code ${res.status ?? 1}`).trim();
    const entry = {
      name: step.name,
      args: step.args,
      ok,
      status: res.status ?? 1,
      durationMs: Date.now() - t0,
      ...(error ? { error } : {}),
    };
    bundles.push(entry);
    if (!ok) {
      failedBundleGroups.add(step.group);
      failed.push({ stage: "bundle", target: step.name, status: entry.status, ...(error ? { error } : {}) });
    }
  }

  // Step B: Syntax validation
  for (const rel of plan.syntaxFiles) {
    const res = checkFileSyntax(rel, { rootDir });
    syntaxChecked.push(res);
    if (!res.ok) {
      failed.push({ stage: "syntax", target: rel, error: res.error || "Syntax error" });
    }
  }

  // Step C: Scoped test execution with repo-local TMPDIR & per-file process-group timeout
  // Never invoke `node --test` with zero file arguments.
  const validTests = plan.tests.filter(rel =>
    TEST_FILE_RE.test(rel) && isRegularFile(path.join(rootDir, rel))
  );

  let tmpDir = null;
  if (validTests.length > 0) {
    tmpDir = path.join(rootDir, ".tmp-verify");
    fs.mkdirSync(tmpDir, { recursive: true });
    const childEnv = {
      ...baseEnv,
      PENECHO_CHANGED_TESTS: "1",
      TMPDIR: tmpDir,
      TMP: tmpDir,
      TEMP: tmpDir,
    };

    for (const testRel of validTests) {
      const entry = await runTimedTestFile(testRel, {
        rootDir,
        env: childEnv,
        timeoutMs,
        json,
      });
      testsRun.push(entry);
      if (entry.timedOut) {
        timedOut.push(testRel);
        failed.push({
          stage: "test",
          target: testRel,
          timedOut: true,
          status: entry.status,
          signal: entry.signal || "SIGTERM",
          error: `Timed out after ${timeoutMs}ms`,
        });
      } else if (!entry.ok) {
        failed.push({
          stage: "test",
          target: testRel,
          timedOut: false,
          status: entry.status ?? 1,
          ...(entry.signal ? { signal: entry.signal } : {}),
          ...(entry.error ? { error: entry.error } : {}),
        });
      }
    }
  }

  const hasFailures = failed.length > 0 || timedOut.length > 0;
  const noTestsMatched = testsRun.length === 0;
  const status = hasFailures
    ? "failed"
    : noTestsMatched
      ? "no-tests-matched"
      : "passed";
  const ok = status === "passed";

  return {
    ok,
    status,
    dryRun: false,
    checkOnly: effectiveCheckOnly,
    changedFiles: plan.changedFiles,
    bundles,
    syntaxChecked,
    testsRun,
    failed,
    timedOut,
    noTestsMatched,
    durationMs: Date.now() - startedAt,
    tmpDir,
  };
}

function formatPreview(result) {
  const lines = [];
  lines.push(`Changed files (${result.changedFiles.length}): ${result.changedFiles.join(", ") || "(none)"}`);
  lines.push(
    `Bundles (${result.bundles.length}${result.checkOnly ? ", check-only" : ""}): ${
      result.bundles.length
        ? result.bundles.map(b => `node ${b.args.join(" ")}`).join(" ; ")
        : "(none)"
    }`
  );
  lines.push(`Syntax (${result.syntaxFiles.length}): ${result.syntaxFiles.join(", ") || "(none)"}`);
  lines.push(`Tests (${result.tests.length}):`);
  if (result.tests.length === 0) lines.push("  (none)");
  else for (const t of result.tests) lines.push(`  ${t}`);
  return lines.join("\n");
}

function formatSummary(result) {
  const lines = [];
  const heading = result.status === "passed"
    ? "PASSED"
    : result.status === "no-tests-matched"
      ? "NO TESTS MATCHED"
      : "FAILED";
  lines.push(
    `Verify ${heading} in ${result.durationMs}ms ` +
    `(bundles: ${result.bundles.length}, syntaxChecked: ${result.syntaxChecked.length}, ` +
    `testsRun: ${result.testsRun.length}, failed: ${result.failed.length}, timedOut: ${result.timedOut.length})`
  );
  if (result.status === "no-tests-matched") {
    lines.push("  No mapped test files ran; pass an explicit test file or run a targeted suite directly.");
  }
  for (const item of result.failed) {
    lines.push(`  FAIL [${item.stage}] ${item.target}${item.timedOut ? " (TIMED OUT)" : ""}${item.error ? `: ${item.error}` : ""}`);
  }
  return lines.join("\n");
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseVerifyArgs(argv);
  } catch (err) {
    if (argv.includes("--json")) {
      process.stdout.write(`${JSON.stringify({ ok: false, status: "invalid-args", error: err.message }, null, 2)}\n`);
    } else {
      console.error(`Error: ${err.message}`);
    }
    return 2;
  }

  if (opts.help) {
    console.log(
      "Usage: node tooling/dev/verify-changed.cjs [--list|--dry-run] [--check-only|--build] [--no-build] [--no-syntax] [--base <ref>] [--timeout-ms <ms>] [--json] [--] [file ...]"
    );
    return 0;
  }

  const result = await runVerification({ ...opts, rootDir: ROOT });
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.ok ? 0 : 1;
  }
  if (opts.list && result.ok) {
    console.log(formatPreview(result));
    return 0;
  }
  console.log(formatSummary(result));
  return result.ok ? 0 : 1;
}

module.exports = { planVerification, checkFileSyntax, runVerification, parseVerifyArgs };

if (require.main === module) {
  main().then(code => {
    process.exit(code);
  }).catch(err => {
    console.error(err);
    process.exit(1);
  });
}
