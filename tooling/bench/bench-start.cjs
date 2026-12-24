#!/usr/bin/env node
"use strict";
// Isolated PenEcho startup readiness (/api/config + /projects.html + built assets)
// and optional bounded idle CPU benchmark. Supports 2+ interleaved checkout comparisons.
// Usage: node tooling/bench/bench-start.cjs [--runs=6] [--idle-ms=0] [--json] [other checkout ...]

const { spawn } = require("node:child_process");
const dgram = require("node:dgram");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { buffer } = require("node:stream/consumers");
const { parseArgs } = require("node:util");

const LISTEN_BANNER_RE = /PenEcho:\s+http:\/\/([^:\s/]+):(\d+)/;

function isLoopbackHost(raw) {
  if (raw === undefined || raw === null || raw === "") return true;
  const host = String(raw).trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return !host || host === "localhost" || host === "::1" || /^(?:::ffff:)?127(?:\.\d{1,3}){3}$/.test(host);
}

function installBenchPreload() {
  const violations = [];
  const record = entry => { if (violations.length < 50) violations.push(entry); };
  const udpErr = () => Object.assign(new Error("UDP sockets disabled in benchmark isolation"), { code: "EPERM" });
  const isWildcard = host => !host || host === "0.0.0.0" || host === "::";

  // Force wildcard TCP listeners onto loopback only.
  const origListen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    const first = args[0];
    if (first && typeof first === "object" && !Array.isArray(first)) {
      if (!first.path && first.fd === undefined && isWildcard(first.host)) args[0] = { ...first, host: "127.0.0.1" };
    } else if (typeof first === "number" || /^\d+$/.test(String(first))) {
      if (typeof args[1] === "string") { if (isWildcard(args[1])) args[1] = "127.0.0.1"; }
      else args.splice(1, 0, "127.0.0.1");
    }
    return origListen.apply(this, args);
  };

  // Disable UDP / LAN multicast discovery.
  dgram.Socket.prototype.bind = function () {
    process.nextTick(() => this.listenerCount("error") > 0 && this.emit("error", udpErr()));
    return this;
  };
  dgram.Socket.prototype.send = function (...args) {
    const cb = typeof args.at(-1) === "function" ? args.at(-1) : null;
    process.nextTick(() => (cb ? cb(udpErr()) : this.listenerCount("error") > 0 && this.emit("error", udpErr())));
  };

  // Block and record non-loopback outbound TCP and fetch attempts.
  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const a0 = args[0];
    const opts = Array.isArray(a0) ? a0[0] : (a0 && typeof a0 === "object") ? a0
      : (typeof a0 === "string" && !/^\d+$/.test(a0)) ? { path: a0 } : { port: a0, host: typeof args[1] === "string" ? args[1] : undefined };
    const host = opts?.host ?? opts?.hostname;
    if (opts && !opts.path && !isLoopbackHost(host)) {
      record({ kind: "tcp", host: String(host), port: opts.port ?? null });
      process.nextTick(() => this.destroy(Object.assign(new Error(`Non-loopback TCP blocked: ${host}`), { code: "EPERM" })));
      return this;
    }
    return origConnect.apply(this, args);
  };

  if (typeof globalThis.fetch === "function") {
    const origFetch = globalThis.fetch;
    globalThis.fetch = function (input, init) {
      try {
        const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : String(input?.url || ""));
        if (!isLoopbackHost(url.hostname)) {
          record({ kind: "fetch", url: `${url.origin}${url.pathname}` });
          return Promise.reject(Object.assign(new Error(`Non-loopback fetch blocked: ${url.origin}`), { code: "EPERM" }));
        }
      } catch { /* Let native fetch report malformed URLs. */ }
      return origFetch.call(this, input, init);
    };
  }

  // Cross-platform CPU sampling and graceful shutdown over IPC.
  if (typeof process.send === "function") {
    process.on("message", msg => {
      if (msg?.type === "sample") {
        try { process.send({ type: "sample", cpu: process.cpuUsage(), hrMs: performance.now(), violations: [...violations] }); } catch {}
      } else if (msg?.type === "shutdown") {
        if (process.listenerCount("SIGTERM") > 0) process.emit("SIGTERM", "SIGTERM");
        else process.exit(0);
      }
    });
  }
}

if (process.env.PENECHO_BENCH_PRELOAD === "1" && require.main !== module) {
  installBenchPreload();
  module.exports = { isLoopbackHost };
  return;
}

const activeChildren = new Set();
const activeTempDirs = new Set();
const round2 = value => Math.round(value * 100) / 100;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const isExited = child => !child || child.exitCode !== null || child.signalCode !== null;
function median(list) {
  const sorted = [...list].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const appendCapped = (cur, chunk, max = 32 * 1024) => ((cur + chunk).length > max ? (cur + chunk).slice(-max) : cur + chunk);

function parsePositive(raw, label, { integer = false, allowZero = false } = {}) {
  const text = raw === undefined || raw === null ? "" : String(raw).trim();
  const value = Number(text);
  if (!text || !Number.isFinite(value) || (allowZero ? value < 0 : value <= 0) || (integer && !Number.isInteger(value))) {
    throw Object.assign(new Error(`Invalid value for ${label}: ${raw}`), { code: "INVALID_ARGS" });
  }
  return value;
}

function buildIsolatedServerEnv({ home, server = true, baseEnv = process.env, platform = process.platform } = {}) {
  if (!home) throw new Error("Isolated home directory is required.");
  const state = path.join(home, "state"), tmpDir = path.join(home, "tmp");
  const keep = platform === "win32"
    ? ["PATH", "SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]
    : ["PATH"];
  const env = {};
  for (const key of keep) {
    const hit = baseEnv[key] !== undefined ? key : (platform === "win32" ? Object.keys(baseEnv).find(k => k.toLowerCase() === key.toLowerCase()) : null);
    if (hit) env[key] = baseEnv[hit];
  }
  Object.assign(env, {
    HOME: home, USERPROFILE: home, TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir, NODE_ENV: "test",
    PENECHO_STATE_DIR: state, PENECHO_CLOUD_STATE_DIR: path.join(home, "cloud-state"),
    PENECHO_CONFIG_FILE: path.join(state, "config.env"), PENECHO_PRIVATE_PLUGIN_DIR: path.join(state, "plugins", "private"),
    PENECHO_USER_HOME: home, PENECHO_BROWSER_FILE: path.join(home, "browser.json"),
    PENECHO_DRAW_FILE: path.join(home, "draw.json"), PENECHO_CLOUD_ORIGIN: "http://127.0.0.1:9",
    PENECHO_LINES_EXAMPLES: "0", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost",
  });
  if (server) Object.assign(env, { HOST: "127.0.0.1", PORT: "0", PENECHO_HANDLE_SIGNALS: "1", PENECHO_BENCH_PRELOAD: "1" });
  if (platform === "win32") Object.assign(env, { APPDATA: path.join(home, "appdata"), LOCALAPPDATA: path.join(home, "localappdata") });
  return env;
}

function prepareIsolatedDirs(env) {
  for (const dir of [env.HOME, env.PENECHO_STATE_DIR, env.PENECHO_CLOUD_STATE_DIR, env.TMPDIR, env.PENECHO_PRIVATE_PLUGIN_DIR, env.APPDATA, env.LOCALAPPDATA]) {
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }
  for (const dir of [env.PENECHO_STATE_DIR, env.PENECHO_CLOUD_STATE_DIR]) {
    const file = path.join(dir, "usage-stats.json");
    if (!fs.existsSync(file)) fs.writeFileSync(file, '{"enabled":false,"ratingsEnabled":false}');
  }
}

function killHard(child) {
  if (isExited(child)) return;
  try {
    if (process.platform === "win32") spawn("taskkill.exe", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
    else child.kill("SIGKILL");
  } catch { /* Best effort. */ }
}

function trackChild(child) {
  activeChildren.add(child);
  child.once("exit", () => activeChildren.delete(child));
  return child;
}

async function stopChild(child, graceMs = 3000) {
  if (!child || isExited(child)) return;
  // Only the measured process needs a watchdog. Clear both timeouts as
  // soon as it exits, including a child that failed before its IPC handshake.
  await new Promise(resolve => {
    const finish = () => {
      clearTimeout(force);
      clearTimeout(limit);
      child.off("exit", finish).off("close", finish);
      resolve();
    };
    const force = setTimeout(() => killHard(child), graceMs);
    const limit = setTimeout(finish, graceMs + 2000);
    child.once("exit", finish).once("close", finish);
    if (process.platform !== "win32") {
      try { child.kill("SIGTERM"); } catch { killHard(child); }
    } else if (child.connected) {
      try { child.send({ type: "shutdown" }, err => { if (err) killHard(child); }); } catch { killHard(child); }
    } else killHard(child);
  });
}

async function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  activeTempDirs.add(dir);
  try { return await fn(dir); } finally {
    activeTempDirs.delete(dir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

process.on("exit", () => {
  for (const child of [...activeChildren]) { activeChildren.delete(child); killHard(child); }
  for (const dir of [...activeTempDirs]) { activeTempDirs.delete(dir); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }); } catch {} }
});

function installCliSignalExit() {
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => process.exit(sig === "SIGINT" ? 130 : 143));
}

function httpGetLoopback(port, requestPath, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: requestPath, agent: false, headers: { connection: "close" } }, async res => {
      try {
        const buf = await buffer(res);
        resolve({ status: res.statusCode, headers: res.headers, bytes: buf.length, body: buf.toString("utf8") });
      } catch (err) { reject(err); }
    });
    req.setTimeout(Math.max(100, timeoutMs), () => req.destroy(Object.assign(new Error(`HTTP timeout on ${requestPath}`), { code: "ETIMEDOUT" })));
    req.on("error", reject);
  });
}

function validateConfigResponse(res, label = "/api/config") {
  if (!res || res.status < 200 || res.status >= 300) throw new Error(`${label} returned non-2xx HTTP ${res?.status ?? "error"}.`);
  let data;
  try { data = JSON.parse(res.body); } catch (err) { throw new Error(`${label} returned invalid JSON: ${err.message}`); }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length) throw new Error(`${label} returned an empty or non-object JSON payload.`);
  return data;
}

async function validateWorkingPage(res, port, timeoutMs = 10_000) {
  if (!res || res.status < 200 || res.status >= 300) throw new Error(`/projects.html returned non-2xx HTTP ${res?.status ?? "error"}.`);
  const type = String(res.headers?.["content-type"] || "").toLowerCase();
  if (!type.includes("text/html")) throw new Error(`/projects.html returned unexpected Content-Type: ${type || "(missing)"}.`);
  if (!res.bytes || !/<html\b|<!doctype\s+html/i.test(res.body)) throw new Error("/projects.html returned an empty or non-HTML response.");
  if (/class=["']access-shell["']|build\/access\.css/i.test(res.body)) throw new Error("/projects.html served the access gate instead of the working page.");

  const assets = [...new Set([...res.body.matchAll(/(?:src|href)=["'](\/?build\/[^"'#]+)["']/gi)].map(m => (m[1].startsWith("/") ? m[1] : `/${m[1]}`)))].slice(0, 16);
  for (const assetPath of assets) {
    const asset = await httpGetLoopback(port, assetPath, timeoutMs);
    if (asset.status < 200 || asset.status >= 300) throw new Error(`Page asset ${assetPath} returned HTTP ${asset.status}.`);
    if (asset.bytes <= 0) throw new Error(`Page asset ${assetPath} returned an empty body.`);
  }
  return { status: res.status, bytes: res.bytes, checkedAssets: assets.length };
}

function sampleChild(child, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (isExited(child) || !child.connected) return reject(new Error("Server child not connected for IPC sample."));
    const done = (err, val) => { clearTimeout(timer); child.off("message", onMsg); child.off("exit", onExit); child.off("disconnect", onDisc); err ? reject(err) : resolve(val); };
    const onMsg = msg => { if (msg?.type === "sample") done(null, msg); };
    const onExit = (code, signal) => done(new Error(`Server exited during IPC sample (code=${code}, signal=${signal}).`));
    const onDisc = () => done(new Error("Server IPC disconnected during sample."));
    const timer = setTimeout(() => done(new Error(`IPC sample timed out after ${timeoutMs} ms.`)), timeoutMs);
    timer.unref?.();
    child.on("message", onMsg).once("exit", onExit).once("disconnect", onDisc);
    try { child.send({ type: "sample" }); } catch (err) { done(err); }
  });
}

function waitWhileAlive(child, ms, label) {
  if (ms <= 0) return Promise.resolve();
  if (isExited(child)) return Promise.reject(new Error(`Server exited before ${label} (code=${child.exitCode}, signal=${child.signalCode}).`));
  return new Promise((resolve, reject) => {
    const onExit = (code, signal) => { clearTimeout(timer); reject(new Error(`Server exited prematurely during ${label} (code=${code}, signal=${signal}).`)); };
    const timer = setTimeout(() => { child.off("exit", onExit); resolve(); }, ms);
    child.once("exit", onExit);
  });
}

async function measureStart({ root, home, entryScript = "server.js", readyTimeoutMs = 30_000, postReadyWaitMs = 700, idleSettleMs = 0, idleWindowMs = 0 } = {}) {
  const resolvedRoot = path.resolve(root);
  const entryPath = path.isAbsolute(entryScript) ? entryScript : path.join(resolvedRoot, entryScript);
  if (!fs.existsSync(entryPath)) throw new Error(`Server entry script not found: ${entryPath}`);

  const env = buildIsolatedServerEnv({ home, server: true });
  prepareIsolatedDirs(env);
  const began = performance.now(), deadline = began + readyTimeoutMs;
  const leftMs = () => Math.max(1, Math.ceil(deadline - performance.now()));
  const child = trackChild(spawn(process.execPath, ["--require", __filename, entryPath], {
    cwd: resolvedRoot, stdio: ["ignore", "pipe", "pipe", "ipc"], env, windowsHide: true,
  }));

  let stdout = "", stderr = "", earlyErr = null, port = 0, host = "";
  const withLogs = msg => [msg, stdout.trim() && `stdout:\n${stdout.trim().slice(-1200)}`, stderr.trim() && `stderr:\n${stderr.trim().slice(-1200)}`].filter(Boolean).join("\n");
  const bannerReady = new Promise((resolve, reject) => {
    let settled = false;
    const finish = err => { if (!settled) { settled = true; clearTimeout(timer); err ? reject(err) : resolve(); } };
    const timer = setTimeout(() => finish(new Error(withLogs(`Server never reported a listening loopback port within ${readyTimeoutMs} ms.`))), readyTimeoutMs).unref();
    child.on("error", err => { earlyErr = err; finish(err); });
    child.on("exit", (code, signal) => { earlyErr = earlyErr || new Error(withLogs(`Server exited before becoming ready (code=${code}, signal=${signal}).`)); finish(earlyErr); });
    child.stdout.on("data", chunk => {
      stdout = appendCapped(stdout, chunk.toString("utf8"));
      const match = !port && LISTEN_BANNER_RE.exec(stdout);
      if (match) { host = match[1]; port = Number(match[2]); finish(null); }
    });
    child.stderr.on("data", chunk => { stderr = appendCapped(stderr, chunk.toString("utf8")); });
  });

  try {
    await bannerReady;
    if (!isLoopbackHost(host) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Server bound invalid or non-loopback address (${host}:${port}).`);

    let configRes = null;
    while (!configRes && performance.now() < deadline) {
      if (earlyErr) throw earlyErr;
      try { configRes = await httpGetLoopback(port, "/api/config", Math.min(5000, leftMs())); validateConfigResponse(configRes); }
      catch (err) {
        configRes = null;
        if (["ECONNREFUSED", "ECONNRESET"].includes(err?.code) && performance.now() < deadline) { await delay(10); continue; }
        throw new Error(withLogs(`Startup config check failed: ${err.message}`));
      }
    }
    if (!configRes) throw new Error(withLogs("Timed out waiting for /api/config."));
    const firstConfigMs = round2(performance.now() - began);
    const pageInfo = await validateWorkingPage(await httpGetLoopback(port, "/projects.html", Math.min(10_000, leftMs())), port, Math.min(10_000, leftMs()));
    const firstPageMs = round2(performance.now() - began);

    let idle = null, violations = [];
    if (idleWindowMs > 0) {
      await waitWhileAlive(child, idleSettleMs, "idle settle");
      const startSnap = await sampleChild(child);
      await waitWhileAlive(child, idleWindowMs, "idle window");
      const endSnap = await sampleChild(child);
      const wallMs = round2(endSnap.hrMs - startSnap.hrMs);
      const cpuMs = round2(((endSnap.cpu.user - startSnap.cpu.user) + (endSnap.cpu.system - startSnap.cpu.system)) / 1000);
      if (!Number.isFinite(wallMs) || wallMs < idleWindowMs * 0.8 || !Number.isFinite(cpuMs) || cpuMs < 0) throw new Error(`Invalid idle CPU window (wallMs=${wallMs}, cpuMs=${cpuMs}).`);
      const postConfig = await httpGetLoopback(port, "/api/config", 5000);
      validateConfigResponse(postConfig, "/api/config (post-idle)");
      violations = endSnap.violations || [];
      idle = { settleMs: idleSettleMs, windowMs: idleWindowMs, wallMs, cpuMs, cpuPercent: round2((cpuMs / wallMs) * 100), postIdleConfigStatus: postConfig.status };
    } else {
      await waitWhileAlive(child, postReadyWaitMs, "post-ready settle");
      violations = (await sampleChild(child, 3000)).violations || [];
    }
    if (violations.length > 0) throw new Error(`Isolated server attempted non-loopback network access: ${JSON.stringify(violations.slice(0, 5))}`);
    return { port, configStatus: configRes.status, pageStatus: pageInfo.status, checkedAssets: pageInfo.checkedAssets, firstConfigMs, firstPageMs, idle };
  } finally {
    await stopChild(child);
  }
}

async function runStartupBenchmark({ roots = [path.resolve(__dirname, "../..")], runs = 6, idleMs = 0, idleSettleMs = 2000, readyTimeoutMs = 30_000, postReadyWaitMs = 700, entryScript = "server.js" } = {}) {
  const resolvedRoots = roots.map(r => path.resolve(r));
  return withTempDir("penecho-bench-start-", async temp => {
    const homes = resolvedRoots.map((_, i) => path.join(temp, `home-${i}`));
    const baseOpts = { entryScript, readyTimeoutMs, postReadyWaitMs };
    const fresh = [], seen = resolvedRoots.map(() => []), idleResults = [];

    for (const [i, root] of resolvedRoots.entries()) fresh[i] = await measureStart({ root, home: homes[i], ...baseOpts });
    for (let run = 0; run < runs; run++) for (const [i, root] of resolvedRoots.entries()) seen[i].push(await measureStart({ root, home: homes[i], ...baseOpts }));
    if (idleMs > 0) for (const [i, root] of resolvedRoots.entries()) idleResults[i] = (await measureStart({ root, home: homes[i], ...baseOpts, postReadyWaitMs: 0, idleSettleMs, idleWindowMs: idleMs })).idle;

    const checkouts = resolvedRoots.map((root, i) => {
      const cfg = seen[i].map(s => s.firstConfigMs), pg = seen[i].map(s => s.firstPageMs);
      return {
        checkout: path.basename(root), root, runs,
        minCheckedAssets: Math.min(fresh[i].checkedAssets, ...seen[i].map(s => s.checkedAssets)),
        freshStart: { firstConfigMs: fresh[i].firstConfigMs, firstPageMs: fresh[i].firstPageMs, checkedAssets: fresh[i].checkedAssets },
        warmMedian: { firstConfigMs: round2(median(cfg)), firstPageMs: round2(median(pg)) },
        warmFastest: { firstConfigMs: round2(Math.min(...cfg)), firstPageMs: round2(Math.min(...pg)) },
        idle: idleResults[i] || null,
      };
    });
    return { node: process.versions.node, platform: process.platform, loadAvg1m: round2(os.loadavg()[0]), runs, idleMs, idleSettleMs, checkouts };
  });
}

function parseCliArgs(argv = []) {
  const { values, positionals } = parseArgs({
    args: argv, strict: true, allowPositionals: true,
    options: { runs: { type: "string" }, "idle-ms": { type: "string" }, json: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } },
  });
  return {
    runs: values.runs !== undefined ? parsePositive(values.runs, "--runs", { integer: true }) : 6,
    idleMs: values["idle-ms"] !== undefined ? parsePositive(values["idle-ms"], "--idle-ms", { integer: true, allowZero: true }) : 0,
    json: values.json, help: values.help, extraRoots: positionals.map(p => path.resolve(p)),
  };
}

async function main(argv = process.argv.slice(2)) {
  installCliSignalExit();
  let opts;
  try { opts = parseCliArgs(argv); } catch (err) { console.error(err.message); return 2; }
  if (opts.help) {
    console.log("Usage: node tooling/bench/bench-start.cjs [--runs=6] [--idle-ms=0] [--json] [other checkout ...]");
    return 0;
  }
  const report = await runStartupBenchmark({ roots: [path.resolve(__dirname, "../.."), ...opts.extraRoots], runs: opts.runs, idleMs: opts.idleMs });
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Node ${report.node}, ${report.platform}, load ${report.loadAvg1m.toFixed(1)}, ${report.runs} warm starts each`);
    console.table(report.checkouts.map(c => ({
      checkout: c.checkout, "fresh config (ms)": Math.round(c.freshStart.firstConfigMs),
      "warm config median (ms)": Math.round(c.warmMedian.firstConfigMs), "fastest config (ms)": Math.round(c.warmFastest.firstConfigMs),
      "warm page median (ms)": Math.round(c.warmMedian.firstPageMs), ...(c.idle ? { "idle CPU (ms)": c.idle.cpuMs, "idle CPU (%)": c.idle.cpuPercent } : {}),
    })));
  }
  return 0;
}

module.exports = {
  isLoopbackHost, appendCapped, parsePositive, buildIsolatedServerEnv, prepareIsolatedDirs,
  trackChild, stopChild, withTempDir, installCliSignalExit,
  validateConfigResponse, validateWorkingPage, measureStart, runStartupBenchmark, parseCliArgs,
};

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(err => {
    console.error(err?.stack || err?.message || String(err));
    process.exitCode = 1;
  });
}
