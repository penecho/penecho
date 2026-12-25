#!/usr/bin/env node
"use strict";
// Repeatable performance acceptance gate: runs package.json scripts (test:performance,
// bench:task-send, bench:task-send:git, bench:task-refresh) plus isolated startup and idle CPU.
// Usage: npm run check:performance [-- --startup-runs=3 --idle-ms=6000 --json --out=report.json]

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const {
  appendCapped, buildIsolatedServerEnv, installCliSignalExit, parsePositive,
  prepareIsolatedDirs, runStartupBenchmark, stopChild, trackChild, withTempDir,
} = require("./bench-start.cjs");

const ROOT = path.resolve(__dirname, "../..");

// Practical CI defaults catching regressions; configurable via CLI flags or PENECHO_PERF_* env vars.
const CONFIG_SPECS = [
  { flag: "startup-runs", key: "startupRuns", fallback: 3, integer: true },
  { flag: "idle-ms", key: "idleMs", fallback: 6000, integer: true },
  { flag: "max-send-ack-ms", key: "maxSendAckMs", fallback: 250, budget: true },
  { flag: "max-send-list-ms", key: "maxSendListMs", fallback: 700, budget: true },
  { flag: "max-refresh-ms", key: "maxRefreshMs", fallback: 350, budget: true },
  { flag: "max-startup-config-ms", key: "maxStartupConfigMs", fallback: 1500, budget: true },
  { flag: "max-startup-page-ms", key: "maxStartupPageMs", fallback: 2000, budget: true },
  { flag: "max-idle-cpu-pct", key: "maxIdleCpuPct", fallback: 8, budget: true },
];
const DEFAULT_BUDGETS = Object.freeze(Object.fromEntries(CONFIG_SPECS.filter(s => s.budget).map(s => [s.key, s.fallback])));

const stripAnsi = text => String(text || "").replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
const isNonNegNum = n => typeof n === "number" && Number.isFinite(n) && n >= 0;

function parseCliArgs(argv = [], env = process.env) {
  const options = {
    json: { type: "boolean", default: false }, out: { type: "string", default: "" }, help: { type: "boolean", short: "h", default: false },
    ...Object.fromEntries(CONFIG_SPECS.map(s => [s.flag, { type: "string" }])),
  };
  const { values } = parseArgs({ args: argv, strict: true, allowPositionals: false, options });
  const opts = { json: values.json, out: values.out, help: values.help, budgets: {} };
  for (const s of CONFIG_SPECS) {
    const envName = `PENECHO_PERF_${s.flag.toUpperCase().replaceAll("-", "_")}`;
    const val = values[s.flag] !== undefined
      ? parsePositive(values[s.flag], `--${s.flag}`, { integer: s.integer })
      : (env[envName] !== undefined && String(env[envName]).trim() !== "" ? parsePositive(env[envName], envName, { integer: s.integer }) : s.fallback);
    if (s.budget) opts.budgets[s.key] = val;
    else opts[s.key] = val;
  }
  return opts;
}

function parseNodeScriptArgs(command) {
  const src = String(command || "").trim();
  if (!src) throw new Error("Missing package script command.");
  const unquoted = src.replace(/"[^"]*"|'[^']*'/g, "");
  if (/["']/.test(unquoted)) throw new Error(`Unterminated quote in package script: ${src}`);
  if (/[|&;<>`$]/.test(unquoted)) throw new Error(`Unsupported shell operator in package script: ${src}`);
  const tokens = [...src.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(m => m[0].replace(/["']/g, ""));
  if (tokens[0] !== "node" || tokens.length < 2) throw new Error(`Expected direct node command in package script: ${src}`);
  return tokens.slice(1);
}

async function runPackageScript(scriptName, { root = ROOT, tempRoot, timeoutMs = 180_000 } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const args = parseNodeScriptArgs(pkg.scripts?.[scriptName]);
  const env = buildIsolatedServerEnv({ home: path.join(tempRoot, scriptName.replace(/[^a-z0-9_-]+/gi, "_")), server: false });
  prepareIsolatedDirs(env);
  env.npm_lifecycle_event = scriptName;

  const started = performance.now();
  return new Promise(resolve => {
    let stdout = "", stderr = "", timedOut = false, settled = false;
    const child = trackChild(spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }));
    const timer = setTimeout(() => { timedOut = true; void stopChild(child, 2000); }, timeoutMs).unref();
    const finish = (exitCode, signal, err = null) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ script: scriptName, exitCode, signal: signal || null, timedOut, error: err ? String(err.message || err) : null, durationMs: Math.round(performance.now() - started), stdout, stderr });
    };
    child.stdout.on("data", chunk => { stdout = appendCapped(stdout, chunk.toString("utf8"), 128 * 1024); });
    child.stderr.on("data", chunk => { stderr = appendCapped(stderr, chunk.toString("utf8"), 128 * 1024); });
    child.once("error", err => finish(null, null, err)).once("close", (code, signal) => finish(code, signal));
  });
}

function parseTestSummary(output) {
  const summary = { tests: null, pass: null, fail: null, cancelled: null, skipped: null };
  for (const [, key, num] of stripAnsi(output).matchAll(/(?:^|\r?\n)\s*[ℹ#]\s+(tests|pass|fail|cancelled|skipped)\s+(\d+)\s*(?=\r?\n|$)/g)) {
    summary[key] = Number(num);
  }
  return summary;
}

function extractDiagnosticJson(output, predicate = () => true) {
  let matched = null;
  for (const line of stripAnsi(output).split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^[ℹ#]\s*/, "").trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && predicate(parsed)) matched = parsed;
    } catch { /* Ignore non-JSON lines. */ }
  }
  return matched;
}

// Use the same order statistic as the 2,000-Task benchmark.
const measuredMedian = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function validateTaskSendDiagnostic(diag, expectedOnBranch) {
  if (!diag || typeof diag !== "object") return "missing JSON diagnostic from bench:task-send";
  if (!Number.isInteger(diag.size) || diag.size < 2000) return `unexpected fixture size (${diag.size})`;
  if (diag.onBranch !== expectedOnBranch) return `unexpected onBranch=${diag.onBranch}`;
  if (!Array.isArray(diag.samplesMs) || diag.samplesMs.length < 5) return "expected >= 5 samples";
  if (!diag.samplesMs.every(row => ["ack", "detail", "list"].every(k => isNonNegNum(row?.[k])))) return "invalid sample timing value";
  const m = diag.medianMs;
  if (!["ack", "detail", "list"].every(k => isNonNegNum(m?.[k]))) return `invalid medianMs: ${JSON.stringify(m)}`;
  if (diag.samplesMs.some(r => r.ack > r.detail || r.detail > r.list)) return "non-monotonic samples";
  return ["ack", "detail", "list"].every(k => measuredMedian(diag.samplesMs.map(r => r[k])) === m[k])
    ? null : "median does not match the samples";
}

function validateTaskRefreshDiagnostic(diag) {
  if (!diag || typeof diag !== "object") return "missing JSON diagnostic from bench:task-refresh";
  if (!Number.isInteger(diag.size) || diag.size < 2000) return `unexpected fixture size (${diag.size})`;
  if (!Number.isInteger(diag.active) || diag.active < 32) return `unexpected active run count (${diag.active})`;
  if (!Array.isArray(diag.reads) || diag.reads.length < 5 || !diag.reads.every(n => Number.isInteger(n) && n >= 0 && n <= 64)) return "invalid or unbounded reads";
  if (!Array.isArray(diag.times) || diag.times.length !== diag.reads.length || !diag.times.every(isNonNegNum)) return "invalid timing samples";
  return diag.medianMs === measuredMedian(diag.times) ? null : `invalid medianMs=${diag.medianMs}`;
}

const stepFailure = step => (!step ? "missing step result" : step.error || (step.timedOut ? "timed out" : (step.exitCode === 0 ? null : `exit=${step.exitCode}`)));

function evaluateAcceptance({ steps, budgets = DEFAULT_BUDGETS }) {
  const checks = [], failures = [];
  const record = (name, actual, budget, pass, reason = null) => {
    checks.push({ name, actual, budget, pass, reason });
    if (!pass) failures.push(`${name}: ${reason || "failed"}`);
  };
  const checkBudget = (name, value, max, unit, err) => {
    const valid = !err && isNonNegNum(value);
    const pass = valid && value <= max;
    record(name, valid ? `${value} ${unit}` : "missing", `<= ${max} ${unit}`, pass, err || (!valid ? "missing or invalid measurement" : pass ? null : `${value} ${unit} exceeded <= ${max} ${unit}`));
  };

  const perfErr = stepFailure(steps.testPerformance), s = steps.testPerformance?.summary || {};
  const perfOk = !perfErr && Number.isInteger(s.tests) && s.tests > 0 && Number.isInteger(s.pass) && s.pass > 0 && s.fail === 0 && s.cancelled === 0 && s.pass + (s.skipped || 0) === s.tests;
  record("test:performance", s.tests ? `${s.pass}/${s.tests} pass` : "missing", "all pass (fail=0)", perfOk, perfOk ? null : (perfErr || `summary=${JSON.stringify(s)}`));

  for (const [step, label, onBranch] of [[steps.taskSend, "bench:task-send (2k)", false], [steps.taskSendGit, "bench:task-send:git (2k)", true]]) {
    const err = stepFailure(step) || validateTaskSendDiagnostic(step.diagnostic, onBranch);
    checkBudget(`${label} (ack median)`, step?.diagnostic?.medianMs?.ack, budgets.maxSendAckMs, "ms", err);
    checkBudget(`${label} (full light list median)`, step?.diagnostic?.medianMs?.list, budgets.maxSendListMs, "ms", err);
  }

  const refreshErr = stepFailure(steps.taskRefresh) || validateTaskRefreshDiagnostic(steps.taskRefresh?.diagnostic);
  checkBudget("bench:task-refresh (2k, 32 active)", steps.taskRefresh?.diagnostic?.medianMs, budgets.maxRefreshMs, "ms", refreshErr);

  const checkout = steps.startupAndIdle?.report?.checkouts?.[0] || null;
  const startErr = steps.startupAndIdle?.error || (!checkout ? "missing startup/idle benchmark report" : null);
  const assets = checkout?.minCheckedAssets;
  const assetsOk = !startErr && Number.isInteger(assets) && assets >= 2;
  record("startup.pageAssets", assets ?? "missing", ">= 2", assetsOk, assetsOk ? null : (startErr || "expected built project page assets"));
  checkBudget("startup.firstConfigMedianMs", checkout?.warmMedian?.firstConfigMs, budgets.maxStartupConfigMs, "ms", startErr);
  checkBudget("startup.firstPageMedianMs", checkout?.warmMedian?.firstPageMs, budgets.maxStartupPageMs, "ms", startErr);
  checkBudget("idle.cpuPercent", checkout?.idle?.cpuPercent, budgets.maxIdleCpuPct, "%", startErr);

  const postStatus = checkout?.idle?.postIdleConfigStatus;
  const postOk = !startErr && Number.isInteger(postStatus) && postStatus >= 200 && postStatus < 300;
  record("idle.postIdleLiveness", postOk ? `HTTP ${postStatus}` : "missing", "HTTP 2xx /api/config", postOk, startErr || (postOk ? null : "missing or non-2xx post-idle check"));
  return { ok: failures.length === 0, checks, failures };
}

function formatMarkdownSummary(report) {
  const lines = [
    `## PenEcho Performance Acceptance (${report.ok ? "PASS" : "FAIL"})`,
    "",
    `- Node: \`${report.node}\` · Platform: \`${report.platform}\` · Load (1m): \`${report.loadAvg1m}\` · Startup runs: \`${report.options.startupRuns}\` · Idle window: \`${report.options.idleMs} ms\``,
    "",
    "| Check | Measured | Budget | Result |",
    "| --- | ---: | ---: | --- |",
    ...report.checks.map(c => `| ${c.name} | ${c.actual} | ${c.budget} | ${c.pass ? "PASS" : "FAIL"} |`),
  ];
  if (report.failures.length) lines.push("", "### Failures", "", ...report.failures.map(f => `- ${f}`));
  return `${lines.join("\n")}\n`;
}

async function runAcceptance(options = {}, { root = ROOT } = {}) {
  const budgets = { ...DEFAULT_BUDGETS, ...(options.budgets || {}) };
  const startupRuns = options.startupRuns ?? 3, idleMs = options.idleMs ?? 6000;

  return withTempDir("penecho-perf-gate-", async tempRoot => {
    const runStep = async (script, parse) => {
      const { stdout, stderr, ...meta } = await runPackageScript(script, { root, tempRoot });
      return { ...meta, ...parse(`${stdout}\n${stderr}`) };
    };
    const steps = {
      testPerformance: await runStep("test:performance", out => ({ summary: parseTestSummary(out) })),
      taskSend: await runStep("bench:task-send", out => ({ diagnostic: extractDiagnosticJson(out, o => o.onBranch === false && o.medianMs) })),
      taskSendGit: await runStep("bench:task-send:git", out => ({ diagnostic: extractDiagnosticJson(out, o => o.onBranch === true && o.medianMs) })),
      taskRefresh: await runStep("bench:task-refresh", out => ({ diagnostic: extractDiagnosticJson(out, o => Array.isArray(o.reads) && Array.isArray(o.times)) })),
    };
    try { steps.startupAndIdle = { error: null, report: await runStartupBenchmark({ roots: [root], runs: startupRuns, idleMs }) }; }
    catch (err) { steps.startupAndIdle = { error: err?.message || String(err), report: null }; }

    const evaluation = evaluateAcceptance({ steps, budgets });
    return {
      ok: evaluation.ok, generatedAt: new Date().toISOString(), node: process.versions.node,
      platform: process.platform, loadAvg1m: Math.round(os.loadavg()[0] * 100) / 100,
      options: { startupRuns, idleMs, budgets }, checks: evaluation.checks, failures: evaluation.failures, steps,
    };
  });
}

async function main(argv = process.argv.slice(2)) {
  installCliSignalExit();
  let opts;
  try { opts = parseCliArgs(argv); } catch (err) { console.error(err.message); return 2; }
  if (opts.help) {
    console.log("Usage: npm run check:performance -- [--startup-runs=3] [--idle-ms=6000] [--max-send-ack-ms=250] [--max-send-list-ms=700] [--max-refresh-ms=350] [--max-startup-config-ms=1500] [--max-startup-page-ms=2000] [--max-idle-cpu-pct=8] [--json] [--out=<file>]");
    return 0;
  }
  const report = await runAcceptance(opts);
  if (opts.out) {
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(path.resolve(opts.out), `${JSON.stringify(report, null, 2)}\n`);
  }
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : formatMarkdownSummary(report));
  return report.ok ? 0 : 1;
}

module.exports = {
  DEFAULT_BUDGETS, parseCliArgs, parseNodeScriptArgs, parseTestSummary,
  extractDiagnosticJson, validateTaskSendDiagnostic, validateTaskRefreshDiagnostic,
  evaluateAcceptance, formatMarkdownSummary, runAcceptance,
};

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(err => {
    console.error(err?.stack || err?.message || String(err));
    process.exitCode = 1;
  });
}
