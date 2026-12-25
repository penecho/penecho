"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const benchStart = require("../../tooling/bench/bench-start.cjs");
const perfAcceptance = require("../../tooling/bench/perf-acceptance.cjs");

const ROOT = path.resolve(__dirname, "../..");

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-perf-gate-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return dir;
}

function writeServer(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `"use strict";\n${body}\n`);
  return file;
}

function httpFixture(handlerBody, afterListen = "") {
  return `
    const http = require("node:http");
    const s = http.createServer((req, res) => { ${handlerBody} });
    s.listen(0, "127.0.0.1", () => {
      console.log("PenEcho: http://127.0.0.1:" + s.address().port + " (test)");
      ${afterListen}
    });
  `;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === "EPERM"; }
}

test("buildIsolatedServerEnv isolates real state, browser discovery, loopback and Windows vars", () => {
  const unix = benchStart.buildIsolatedServerEnv({
    home: "/tmp/iso-home", platform: "darwin",
    baseEnv: { PATH: "/usr/bin", HOME: "/Users/fake", HTTP_PROXY: "http://proxy.invalid", ANTHROPIC_API_KEY: "secret", PENECHO_BROWSER_FILE: "/Users/fake/.penecho/browser.json" },
  });
  assert.equal(unix.HOME, "/tmp/iso-home");
  assert.equal(unix.HOST, "127.0.0.1");
  assert.equal(unix.PORT, "0");
  assert.equal(unix.PENECHO_STATE_DIR, path.join("/tmp/iso-home", "state"));
  assert.equal(unix.PENECHO_BROWSER_FILE, path.join("/tmp/iso-home", "browser.json"));
  assert.equal(unix.PENECHO_DRAW_FILE, path.join("/tmp/iso-home", "draw.json"));
  assert.equal(unix.PENECHO_CLOUD_ORIGIN, "http://127.0.0.1:9");
  assert.equal(unix.HTTP_PROXY, undefined);
  assert.equal(unix.ANTHROPIC_API_KEY, undefined);

  const win = benchStart.buildIsolatedServerEnv({
    home: "C:\\temp\\iso-home", platform: "win32",
    baseEnv: { Path: "C:\\Windows\\System32", SystemRoot: "C:\\Windows", ComSpec: "C:\\Windows\\System32\\cmd.exe", APPDATA: "C:\\Users\\fake\\AppData\\Roaming", OPENAI_API_KEY: "secret" },
  });
  assert.equal(win.PATH, "C:\\Windows\\System32");
  assert.equal(win.SystemRoot, "C:\\Windows");
  assert.equal(win.APPDATA, path.join("C:\\temp\\iso-home", "appdata"));
  assert.equal(win.LOCALAPPDATA, path.join("C:\\temp\\iso-home", "localappdata"));
  assert.equal(win.OPENAI_API_KEY, undefined);
});

test("measureStart rejects failures, cleans up timed-out children, catches busy idle, and compares 2 checkouts", async t => {
  const dir = makeTempDir(t);
  const pidFile = path.join(dir, "hung.pid");
  const okConfig = 'if (req.url === "/api/config") { res.writeHead(200, { "content-type": "application/json" }); return res.end(\'{"aiProvider":"test"}\'); }';

  const failingCases = [
    ["crash.js", "process.exit(1);", {}, /exited before/i],
    ["hang.js", `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`, { readyTimeoutMs: 400 }, /never reported a listening/i],
    ["bad-cfg.js", httpFixture('res.writeHead(500); res.end("{}");'), {}, /non-2xx HTTP 500/i],
    ["bad-page.js", httpFixture(`${okConfig} res.writeHead(503, { "content-type": "text/html" }); res.end("<html></html>");`), {}, /non-2xx HTTP 503/i],
    ["gate.js", httpFixture(`${okConfig} res.writeHead(200, { "content-type": "text/html" }); res.end('<!doctype html><html><link href="build/access.css"><main class="access-shell"></main></html>');`), {}, /access gate/i],
    ["bad-asset.js", httpFixture(`${okConfig} if (req.url === "/projects.html") { res.writeHead(200, { "content-type": "text/html" }); return res.end('<!doctype html><html><script src="build/lines.js"></script></html>'); } res.writeHead(404); res.end();`), {}, /asset \/build\/lines\.js returned HTTP 404/],
    ["net-leak.js", httpFixture('if (req.url === "/api/config") { fetch("https://example.invalid/leak").catch(() => {}); res.writeHead(200, { "content-type": "application/json" }); return res.end(\'{"ok":true}\'); } res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><html></html>");'), { postReadyWaitMs: 50 }, /non-loopback network/i],
    ["idle-crash.js", httpFixture(`${okConfig} res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><html></html>");`, "setTimeout(() => process.exit(2), 180);"), { idleSettleMs: 50, idleWindowMs: 600 }, /exited prematurely/i],
  ];

  for (const [name, body, opts, pattern] of failingCases) {
    const entry = writeServer(dir, name, body);
    await assert.rejects(() => benchStart.measureStart({ root: dir, home: path.join(dir, `h-${name}`), entryScript: entry, readyTimeoutMs: 5000, ...opts }), pattern);
  }
  assert.equal(isPidAlive(Number(fs.readFileSync(pidFile, "utf8").trim())), false, "timed-out child must be terminated");

  // Healthy server verifies built asset, bounded idle CPU, post-idle liveness, and child cleanup.
  const okPidFile = path.join(dir, "ok.pid");
  const healthy = writeServer(dir, "healthy.js", `require("node:fs").writeFileSync(${JSON.stringify(okPidFile)}, String(process.pid));` + httpFixture(`
    ${okConfig}
    if (req.url === "/projects.html") { res.writeHead(200, { "content-type": "text/html" }); return res.end('<!doctype html><html><script src="build/lines.js?v=1"></script></html>'); }
    if (req.url === "/build/lines.js?v=1") { res.writeHead(200); return res.end("ok();"); }
    res.writeHead(404); res.end();
  `));
  const res = await benchStart.measureStart({ root: dir, home: path.join(dir, "h-ok"), entryScript: healthy, readyTimeoutMs: 5000, idleSettleMs: 50, idleWindowMs: 300 });
  assert.ok(res.firstConfigMs > 0 && res.firstPageMs >= res.firstConfigMs);
  assert.equal(res.checkedAssets, 1);
  assert.ok(res.idle.wallMs >= 240 && res.idle.postIdleConfigStatus === 200);
  assert.equal(isPidAlive(Number(fs.readFileSync(okPidFile, "utf8").trim())), false, "healthy child must exit after measurement");

  // Busy idle server reports elevated CPU and fails the default 8% idle budget in acceptance gate.
  const busy = writeServer(dir, "busy.js", httpFixture(`${okConfig} res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><html></html>");`, "setInterval(() => { const end = Date.now() + 25; while (Date.now() < end) {} }, 35).unref();"));
  const busyReport = await benchStart.runStartupBenchmark({ roots: [dir], runs: 1, idleMs: 400, idleSettleMs: 50, postReadyWaitMs: 0, entryScript: busy });
  assert.ok(busyReport.checkouts[0].idle.cpuPercent > 8, `expected >8% idle CPU, got ${busyReport.checkouts[0].idle.cpuPercent}%`);
  const busyEval = perfAcceptance.evaluateAcceptance({ steps: { startupAndIdle: { error: null, report: busyReport } } });
  assert.equal(busyEval.ok, false);
  assert.ok(busyEval.failures.some(f => /idle\.cpuPercent/.test(f)));

  // 2-checkout interleaved startup comparison produces distinct isolated results.
  const rootA = path.join(dir, "checkout-a"), rootB = path.join(dir, "checkout-b");
  fs.mkdirSync(rootA); fs.mkdirSync(rootB);
  const simpleBody = httpFixture(`${okConfig} res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><html></html>");`);
  writeServer(rootA, "server.js", simpleBody);
  writeServer(rootB, "server.js", simpleBody);
  const compared = await benchStart.runStartupBenchmark({ roots: [rootA, rootB], runs: 2, postReadyWaitMs: 0 });
  assert.deepEqual(compared.checkouts.map(c => c.checkout), ["checkout-a", "checkout-b"]);
  assert.ok(compared.checkouts.every(c => c.warmMedian.firstConfigMs > 0 && c.warmMedian.firstPageMs >= c.warmMedian.firstConfigMs));
});

test("real isolated PenEcho server passes startup readiness, built page assets, and bounded idle CPU", async t => {
  const isoHome = path.join(makeTempDir(t), "real-server-home");
  const measured = await benchStart.measureStart({
    root: ROOT, home: isoHome, readyTimeoutMs: 25_000, idleSettleMs: 1200, idleWindowMs: 1000,
  });
  assert.ok(measured.firstConfigMs > 0);
  assert.ok(measured.firstPageMs >= measured.firstConfigMs);
  assert.ok(measured.checkedAssets >= 2, "expected built CSS and JS assets from /projects.html");
  assert.ok(measured.idle.wallMs >= 800 && measured.idle.cpuMs >= 0 && measured.idle.postIdleConfigStatus === 200);
  assert.equal(fs.existsSync(path.join(isoHome, "state")), true, "isolated state dir must be used");
});

test("perf-acceptance validates structural summaries, task diagnostics, budgets, CLI args, and package scripts", () => {
  assert.deepEqual(perfAcceptance.parseTestSummary("\x1b[32m✔\x1b[0m\nℹ tests 17\nℹ pass 17\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\n"), { tests: 17, pass: 17, fail: 0, cancelled: 0, skipped: 0 });
  assert.deepEqual(perfAcceptance.parseTestSummary("# tests 12\n# pass 11\n# fail 1\n# cancelled 0\n# skipped 0\n"), { tests: 12, pass: 11, fail: 1, cancelled: 0, skipped: 0 });

  const sendDiag = perfAcceptance.extractDiagnosticJson('ℹ {"size":2000,"onBranch":false,"samplesMs":[{"ack":10,"detail":12,"list":50},{"ack":11,"detail":13,"list":51},{"ack":12,"detail":14,"list":52},{"ack":13,"detail":15,"list":53},{"ack":14,"detail":16,"list":54}],"medianMs":{"ack":12,"detail":14,"list":52}}\n', o => o.onBranch === false);
  assert.equal(perfAcceptance.validateTaskSendDiagnostic(sendDiag, false), null);
  assert.ok(perfAcceptance.validateTaskSendDiagnostic({ ...sendDiag, size: 24 }, false));
  assert.ok(perfAcceptance.validateTaskSendDiagnostic({ ...sendDiag, medianMs: { ack: 50, detail: 10, list: 60 } }, false));

  const refreshDiag = { size: 2000, active: 32, reads: [6, 6, 6, 6, 6], times: [20, 21, 22, 23, 24], medianMs: 22 };
  assert.equal(perfAcceptance.validateTaskRefreshDiagnostic(refreshDiag), null);
  assert.ok(perfAcceptance.validateTaskRefreshDiagnostic({ ...refreshDiag, reads: [2000, 6, 6, 6, 6] }));

  const goodSteps = () => ({
    testPerformance: { exitCode: 0, timedOut: false, error: null, summary: { tests: 17, pass: 17, fail: 0, cancelled: 0, skipped: 0 } },
    taskSend: { exitCode: 0, timedOut: false, error: null, diagnostic: sendDiag },
    taskSendGit: { exitCode: 0, timedOut: false, error: null, diagnostic: { ...sendDiag, onBranch: true } },
    taskRefresh: { exitCode: 0, timedOut: false, error: null, diagnostic: refreshDiag },
    startupAndIdle: { ok: true, error: null, report: { checkouts: [{ minCheckedAssets: 2, warmMedian: { firstConfigMs: 300, firstPageMs: 350 }, idle: { cpuPercent: 1.5, postIdleConfigStatus: 200 } }] } },
  });

  const pass = perfAcceptance.evaluateAcceptance({ steps: goodSteps() });
  assert.equal(pass.ok, true, JSON.stringify(pass.failures));
  assert.match(perfAcceptance.formatMarkdownSummary({ ok: true, node: "26.8.1", platform: "darwin", loadAvg1m: 1, options: { startupRuns: 3, idleMs: 6000 }, checks: pass.checks, failures: [] }), /PenEcho Performance Acceptance \(PASS\)/);

  // Missing diagnostics, zero tests, non-2xx post-idle, and budget regressions must fail.
  const mutate = fn => { const s = goodSteps(); fn(s); return perfAcceptance.evaluateAcceptance({ steps: s }); };
  assert.equal(mutate(s => { s.taskSend.diagnostic = null; }).ok, false);
  assert.equal(mutate(s => { s.startupAndIdle.report.checkouts[0].minCheckedAssets = 0; }).ok, false);
  assert.equal(mutate(s => { s.taskRefresh.diagnostic = { ...refreshDiag, medianMs: 1 }; }).ok, false);
  assert.equal(mutate(s => { s.taskSend.diagnostic = { ...sendDiag, medianMs: { ack: 1, detail: 2, list: 3 } }; }).ok, false);
  assert.equal(mutate(s => { s.testPerformance.summary = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0 }; }).ok, false);
  assert.equal(mutate(s => { s.startupAndIdle.report.checkouts[0].idle.postIdleConfigStatus = 500; }).ok, false);
  assert.equal(mutate(s => { s.taskSend.diagnostic = { ...sendDiag, medianMs: { ack: 300, detail: 320, list: 800 } }; }).ok, false);
  assert.equal(perfAcceptance.evaluateAcceptance({ steps: goodSteps(), budgets: { ...perfAcceptance.DEFAULT_BUDGETS, maxRefreshMs: 10 } }).ok, false);

  // parseArgs + env override precedence + strict validation.
  const parsed = perfAcceptance.parseCliArgs(["--startup-runs=5", "--max-refresh-ms=200", "--max-idle-cpu-pct=6.5"], { PENECHO_PERF_MAX_SEND_ACK_MS: "180", PENECHO_PERF_MAX_REFRESH_MS: "500" });
  assert.equal(parsed.startupRuns, 5);
  assert.equal(parsed.budgets.maxSendAckMs, 180);
  assert.equal(parsed.budgets.maxRefreshMs, 200);
  assert.equal(parsed.budgets.maxIdleCpuPct, 6.5);
  assert.throws(() => perfAcceptance.parseCliArgs(["--max-refresh-ms=0"]), /Invalid value/);
  assert.throws(() => perfAcceptance.parseCliArgs(["--unknown-flag"]));

  // Real package.json performance scripts parse cleanly; shell chaining is rejected.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  for (const name of ["test:performance", "bench:task-send", "bench:task-send:git", "bench:task-refresh"]) {
    const args = perfAcceptance.parseNodeScriptArgs(pkg.scripts[name]);
    assert.equal(args[0], "--test", name);
  }
  assert.throws(() => perfAcceptance.parseNodeScriptArgs("node a.js && node b.js"), /Unsupported shell operator/);

  // Invalid CLI invocation exits with code 2.
  assert.equal(spawnSync(process.execPath, ["tooling/bench/bench-start.cjs", "--runs=0"], { cwd: ROOT, windowsHide: true }).status, 2);
  assert.equal(spawnSync(process.execPath, ["tooling/bench/perf-acceptance.cjs", "--max-idle-cpu-pct=0"], { cwd: ROOT, windowsHide: true }).status, 2);
});
