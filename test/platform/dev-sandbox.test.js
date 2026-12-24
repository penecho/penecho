"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const REPO_ROOT = path.resolve(__dirname, "../..");
const SANDBOX_SCRIPT = path.join(REPO_ROOT, "tooling/dev/dev-sandbox.cjs");
const SANDBOX_BASE = path.join(REPO_ROOT, ".tmp-sandbox");
const HOST_BROWSER_JSON = path.join(os.homedir(), ".penecho", "browser.json");
const HOST_DOCS_BASE = path.join(os.homedir(), "Documents", "PenEcho");

const { createSandboxServer, PRESETS, parseArgs } = require("../../tooling/dev/dev-sandbox.cjs");

function snapshotHostBrowserJson() {
  if (!fs.existsSync(HOST_BROWSER_JSON)) return { exists: false, bytes: null };
  return { exists: true, bytes: fs.readFileSync(HOST_BROWSER_JSON) };
}

function assertHostBrowserJsonUnchanged(before, label) {
  const after = snapshotHostBrowserJson();
  assert.equal(after.exists, before.exists, `${label}: ~/.penecho/browser.json existence changed`);
  if (before.exists) {
    assert.ok(Buffer.compare(before.bytes, after.bytes) === 0, `${label}: ~/.penecho/browser.json bytes changed`);
  }
}

function assertIsolatedPaths(sb) {
  const resolvedRoot = path.resolve(sb.rootDir);
  assert.ok(
    resolvedRoot.startsWith(SANDBOX_BASE + path.sep),
    `Expected rootDir (${resolvedRoot}) to be inside ${SANDBOX_BASE}`
  );
  assert.ok(
    !resolvedRoot.startsWith(HOST_DOCS_BASE + path.sep) && resolvedRoot !== HOST_DOCS_BASE,
    `rootDir must never be inside ${HOST_DOCS_BASE}`
  );
  assert.ok(
    path.resolve(sb.docsDir).startsWith(resolvedRoot + path.sep),
    `docsDir (${sb.docsDir}) must stay inside rootDir (${resolvedRoot})`
  );
  assert.ok(
    path.resolve(sb.stateDir).startsWith(resolvedRoot + path.sep),
    `stateDir (${sb.stateDir}) must stay inside rootDir (${resolvedRoot})`
  );
  assert.equal(
    path.resolve(sb.browserFile),
    path.resolve(path.join(sb.stateDir, "sandbox-browser.json")),
    "browserFile metadata must point to stateDir/sandbox-browser.json"
  );
  assert.ok(
    path.resolve(sb.service.store.docsBase).startsWith(resolvedRoot + path.sep),
    `service.store.docsBase (${sb.service.store.docsBase}) must stay inside rootDir, never ~/Documents/PenEcho`
  );
}

function countFilesRecursive(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFilesRecursive(full);
    else if (entry.isFile()) total++;
  }
  return total;
}

async function fetchJson(url) {
  const res = await fetch(url);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: res.status < 500 && text ? JSON.parse(text) : null };
}

test("exports PRESETS and parses CLI flags safely", () => {
  assert.deepEqual([...PRESETS], ["lines-rich", "canvas-widgets", "option-b-scale", "permission-card"]);

  const defaults = parseArgs([]);
  assert.equal(defaults.preset, "lines-rich");
  assert.equal(defaults.port, 0);
  assert.equal(defaults.liveAgents, 0);
  assert.equal(defaults.ttlSec, 300);
  assert.equal(defaults.keep, false);
  assert.equal(defaults.run, "");
  assert.equal(defaults.help, false);

  const parsed = parseArgs([
    "--preset=option-b-scale",
    "--port=4321",
    "--live-agents=99",
    "--ttl-sec=45",
    "--keep",
    "--run",
    "echo hi",
  ]);
  assert.equal(parsed.preset, "option-b-scale");
  assert.equal(parsed.port, 4321);
  assert.equal(parsed.liveAgents, 12, "liveAgents must cap at 12");
  assert.equal(parsed.ttlSec, 45);
  assert.equal(parsed.keep, true);
  assert.equal(parsed.run, "echo hi");

  const negAgents = parseArgs(["--live-agents=-5"]);
  assert.equal(negAgents.liveAgents, 0, "liveAgents must clamp at 0");

  assert.equal(parseArgs(["--help"]).help, true);
  assert.equal(parseArgs(["-h"]).help, true);

  assert.throws(() => parseArgs(["--preset=unknown-preset"]), /preset/i);
  assert.throws(() => parseArgs(["--unknown-flag"]), /unknown/i);
  assert.throws(() => parseArgs(["--host=0.0.0.0"]), /loopback/i);
  assert.throws(() => parseArgs(["--host=::"]), /loopback/i);
  assert.throws(() => parseArgs(["--host=192.168.1.50"]), /loopback/i);
  assert.equal(parseArgs(["--host=localhost"]).host, "localhost");
  assert.equal(parseArgs(["--host=127.0.0.1"]).host, "127.0.0.1");
  assert.equal(parseArgs(["--host=::1"]).host, "::1");
});

test("preset lines-rich boots isolated server with rich outputs, active work-2, and finished subtask", async () => {
  const browserBefore = snapshotHostBrowserJson();
  const sb = await createSandboxServer({ preset: "lines-rich" });
  const rootDir = sb.rootDir;
  try {
    assertIsolatedPaths(sb);
    assert.equal(sb.preset, "lines-rich");
    assert.equal(sb.lineSlug, "line-detail-browser");
    assert.equal(sb.projectsUrl, `${sb.url}/projects.html`);
    assert.equal(sb.canvasUrl, `${sb.url}/index.html`);
    assert.equal(sb.lineUrl, `${sb.url}/projects.html#${sb.projectId}/line/line-detail-browser`);

    const [projHtml, indexHtml, configJs, configJson, linesRedirect] = await Promise.all([
      fetch(`${sb.url}/projects.html`),
      fetch(`${sb.url}/index.html`),
      fetch(`${sb.url}/api/config.js`),
      fetchJson(`${sb.url}/api/config`),
      fetch(`${sb.url}/lines.html`, { redirect: "manual" }),
    ]);
    assert.equal(projHtml.status, 200);
    assert.equal(indexHtml.status, 200);
    assert.equal(configJs.status, 200);
    const configJsText = await configJs.text();
    assert.match(configJsText, /window\.PENECHO_CONFIG\s*=/);
    assert.match(configJsText, /sandbox\s*:\s*true/);
    assert.equal(configJson.status, 200);
    assert.deepEqual(configJson.json, { runtime: "local", sandbox: true });
    assert.equal(linesRedirect.status, 302);
    assert.equal(linesRedirect.headers.get("location"), "/projects.html");

    const stateRes = await fetchJson(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}/state`);
    assert.equal(stateRes.status, 200);
    const state = stateRes.json;
    assert.equal(state.project.name, "Sandbox Project");

    const allLines = [...(state.lines || []), ...(state.landed || []), ...(state.backlog || [])];
    const mainLine = allLines.find(l => l.slug === "line-detail-browser");
    assert.ok(mainLine, "Expected line-detail-browser in project state");
    assert.equal(mainLine.running, true, "Expected active work-2 run on line-detail-browser");
    assert.equal(mainLine.runStep, "work-2");
    assert.ok(mainLine.orchestratorRef, "Expected orchestratorRef so Subtasks tab links sub-audit-1");

    const subtask = allLines.find(l => l.slug === "sub-audit-1");
    assert.ok(subtask, "Expected finished subtask sub-audit-1 in project state");
    assert.equal(subtask.orchestratedBySlug, "line-detail-browser");
    assert.equal(subtask.status, "done");

    const folder = path.join(sb.docsDir, "files", "line-detail-browser");
    for (const fname of [
      "detailed-paper.html",
      "compact-page.html",
      "result-image.png",
      "result-canvas.png",
      "result-canvas.penecho.json",
      "notes.md",
      "details.txt",
      "rows.csv",
      "settings.json",
      "example.js",
      "print.pdf",
    ]) {
      assert.ok(fs.existsSync(path.join(folder, fname)), `Expected seeded output ${fname}`);
    }
    const protoHtml = fs.readFileSync(path.join(folder, "detailed-paper.html"), "utf8");
    assert.match(protoHtml, /data-penecho-prototype/);
  } finally {
    await sb.close();
  }
  assert.equal(fs.existsSync(rootDir), false, "close() must remove rootDir when keep=false");
  assertHostBrowserJsonUnchanged(browserBefore, "lines-rich");
});

test("preset canvas-widgets seeds app and deck examples with status dashboard Line and Git branches", async () => {
  const browserBefore = snapshotHostBrowserJson();
  const sb = await createSandboxServer({ preset: "canvas-widgets" });
  const rootDir = sb.rootDir;
  try {
    assertIsolatedPaths(sb);
    assert.equal(sb.preset, "canvas-widgets");
    assert.equal(sb.lineSlug, "status-dashboard-design");
    assert.equal(sb.lineUrl, `${sb.url}/projects.html#${sb.projectId}/line/status-dashboard-design`);

    const [projHtml, indexHtml, projectsRes, stateRes] = await Promise.all([
      fetch(`${sb.url}/projects.html`),
      fetch(`${sb.url}/index.html`),
      fetchJson(`${sb.url}/api/lines/projects`),
      fetchJson(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}/state`),
    ]);
    assert.equal(projHtml.status, 200);
    assert.equal(indexHtml.status, 200);
    assert.equal(projectsRes.status, 200);
    assert.equal(stateRes.status, 200);

    const projectNames = (projectsRes.json.projects || []).map(p => p.name);
    assert.ok(projectNames.some(n => /PulseBoard app/i.test(n)), `Expected app example project in ${JSON.stringify(projectNames)}`);
    assert.ok(projectNames.some(n => /Q4 Strategy Deck/i.test(n)), `Expected deck example project in ${JSON.stringify(projectNames)}`);

    const state = stateRes.json;
    const allLines = [...(state.lines || []), ...(state.landed || []), ...(state.backlog || [])];
    const redesign = allLines.find(l => l.slug === "status-dashboard-design");
    const alertRules = allLines.find(l => l.slug === "incident-alert-rules");
    assert.ok(redesign, "Expected status-dashboard-design Line");
    assert.ok(alertRules, "Expected incident-alert-rules Line");
    assert.equal(redesign.branch, "status-redesign");
    assert.equal(alertRules.branch, "alert-rules");
    assert.ok(fs.existsSync(path.join(sb.docsDir, "files", "status-dashboard-design", "status-built.penecho.json")));
    // The first answer does not wait for Git to be looked at.
    let git = state.project.git;
    for (let i = 0; i < 50 && !git; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      git = (await fetchJson(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}/state`)).json.project.git;
    }
    assert.equal(git, true, "Expected real Git repository on app example");
  } finally {
    await sb.close();
  }
  assert.equal(fs.existsSync(rootDir), false, "close() must remove canvas-widgets rootDir");
  assertHostBrowserJsonUnchanged(browserBefore, "canvas-widgets");
});

test("preset option-b-scale seeds 650 bulk files, 16 Lines (260 steps), and stops simulated live agents cleanly", async () => {
  const browserBefore = snapshotHostBrowserJson();
  const sb = await createSandboxServer({ preset: "option-b-scale", liveAgents: 2 });
  const rootDir = sb.rootDir;
  try {
    assertIsolatedPaths(sb);
    assert.equal(sb.preset, "option-b-scale");

    const [projHtml, indexHtml, stateRes] = await Promise.all([
      fetch(`${sb.url}/projects.html`),
      fetch(`${sb.url}/index.html`),
      fetchJson(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}/state`),
    ]);
    assert.equal(projHtml.status, 200);
    assert.equal(indexHtml.status, 200);
    assert.equal(stateRes.status, 200);

    const bulkDir = path.join(sb.docsDir, "files", "bulk");
    assert.ok(fs.existsSync(bulkDir), "Expected files/bulk directory");
    assert.equal(countFilesRecursive(bulkDir), 650, "Expected exactly 650 files under files/bulk/");

    const notesPath = path.join(bulkDir, "docs", "notes.md");
    assert.ok(fs.existsSync(notesPath), "Expected files/bulk/docs/notes.md");
    assert.match(fs.readFileSync(notesPath, "utf8"), /!\[[^\]]*\]\([^)]+\.png\)/, "Expected embedded image in notes.md");

    const state = stateRes.json;
    const allLines = [...(state.lines || []), ...(state.landed || []), ...(state.backlog || [])];
    assert.equal(allLines.length, 16, "Expected 16 seeded Lines");
    const totalSteps = allLines.reduce((sum, l) => sum + (Array.isArray(l.stations) ? l.stations.length : 0), 0);
    assert.equal(totalSteps, 260, "Expected 260 total steps across the 16 Lines");

    assert.equal(sb.service.runs.size, 2, "Expected 2 active simulated streaming agent runs");
  } finally {
    await sb.close();
  }
  assert.equal(sb.service.runs.size, 0, "close() must stop all simulated streaming runs");
  assert.equal(fs.existsSync(rootDir), false, "close() must remove option-b-scale rootDir");
  assertHostBrowserJsonUnchanged(browserBefore, "option-b-scale");
});

test("preset option-b-scale with liveAgents=0 and keep=true preserves rootDir until removed", async () => {
  const sb = await createSandboxServer({ preset: "option-b-scale", liveAgents: 0, keep: true });
  const rootDir = sb.rootDir;
  try {
    assertIsolatedPaths(sb);
    const stateRes = await fetchJson(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}/state`);
    assert.equal(stateRes.status, 200);
    const allLines = [...(stateRes.json.lines || []), ...(stateRes.json.landed || []), ...(stateRes.json.backlog || [])];
    assert.equal(allLines.length, 16);
    const totalSteps = allLines.reduce((sum, l) => sum + (Array.isArray(l.stations) ? l.stations.length : 0), 0);
    assert.equal(totalSteps, 260);
    assert.equal(sb.service.runs.size, 0);
  } finally {
    await sb.close();
  }
  assert.equal(fs.existsSync(rootDir), true, "keep=true must preserve rootDir after close()");
  fs.rmSync(rootDir, { recursive: true, force: true });
});

test("CLI --run injects SANDBOX_* env, propagates exit codes 0 and non-0, cleans up rootDir, and leaves browser.json untouched", () => {
  const browserBefore = snapshotHostBrowserJson();

  const helpRes = spawnSync(process.execPath, [SANDBOX_SCRIPT, "--help"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--preset/);
  assert.match(helpRes.stdout, /--run/);

  // 1) Exit code 0: verify env vars, live HTTP reachability, and temp cleanup
  const okCmd = `${JSON.stringify(process.execPath)} -e ${JSON.stringify(
    "const fs=require('node:fs'),path=require('node:path');" +
    "(async()=>{" +
    "const req=['SANDBOX_URL','SANDBOX_PROJECTS_URL','SANDBOX_CANVAS_URL','SANDBOX_LINE_URL','SANDBOX_PORT','SANDBOX_PROJECT_ID','SANDBOX_LINE_SLUG','SANDBOX_STATE_DIR'];" +
    "for(const k of req){if(!process.env[k]){console.error('missing',k);process.exit(2);}}" +
    "const r=await fetch(process.env.SANDBOX_PROJECTS_URL);" +
    "const s=await fetch(process.env.SANDBOX_URL+'/api/lines/projects/'+encodeURIComponent(process.env.SANDBOX_PROJECT_ID)+'/state');" +
    "console.log(JSON.stringify({projectsStatus:r.status,stateStatus:s.status,stateDir:process.env.SANDBOX_STATE_DIR,rootDir:path.dirname(process.env.SANDBOX_STATE_DIR),lineUrl:process.env.SANDBOX_LINE_URL}));" +
    "})().catch(e=>{console.error(e);process.exit(3);});"
  )}`;
  const okRes = spawnSync(process.execPath, [SANDBOX_SCRIPT, "--preset=lines-rich", "--run", okCmd], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
  assert.equal(okRes.status, 0, `CLI --run (0) failed: ${okRes.stderr}`);
  const payload = JSON.parse(okRes.stdout.trim().split("\n").pop());
  assert.equal(payload.projectsStatus, 200);
  assert.equal(payload.stateStatus, 200);
  assert.ok(path.resolve(payload.rootDir).startsWith(SANDBOX_BASE + path.sep), "CLI rootDir must live in .tmp-sandbox");
  assert.equal(fs.existsSync(payload.rootDir), false, "CLI --run (0) must delete rootDir on exit");

  // 2) Non-zero exit code: verify code propagation and temp cleanup
  const failCmd = `${JSON.stringify(process.execPath)} -e ${JSON.stringify(
    "const path=require('node:path');console.log(path.dirname(process.env.SANDBOX_STATE_DIR));process.exit(7);"
  )}`;
  const failRes = spawnSync(process.execPath, [SANDBOX_SCRIPT, "--preset=lines-rich", "--run", failCmd], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
  assert.equal(failRes.status, 7, `Expected exit code 7, got ${failRes.status}: ${failRes.stderr}`);
  const failRoot = failRes.stdout.trim().split("\n").pop();
  assert.ok(path.resolve(failRoot).startsWith(SANDBOX_BASE + path.sep));
  assert.equal(fs.existsSync(failRoot), false, "CLI --run (non-0) must still delete rootDir on exit");

  assertHostBrowserJsonUnchanged(browserBefore, "CLI --run");
});

test("CLI server mode prints one JSON line and cleans up on SIGTERM", async () => {
  const child = spawn(process.execPath, [SANDBOX_SCRIPT, "--preset=lines-rich", "--ttl-sec=30"], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  let info = null;
  try {
    info = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for JSON line. stderr=${stderr}`)), 15000);
      child.stdout.on("data", chunk => {
        stdout += chunk.toString("utf8");
        const nl = stdout.indexOf("\n");
        if (nl >= 0) {
          clearTimeout(timer);
          try { resolve(JSON.parse(stdout.slice(0, nl))); }
          catch (err) { reject(err); }
        }
      });
      child.stderr.on("data", chunk => { stderr += chunk.toString("utf8"); });
      child.once("exit", code => {
        clearTimeout(timer);
        reject(new Error(`Server exited early with code ${code}. stderr=${stderr}`));
      });
    });

    assert.equal(info.ok, true);
    assert.equal(info.preset, "lines-rich");
    assert.equal(info.pid, child.pid);
    assert.equal(typeof info.port, "number");
    assert.ok(info.port > 0);
    assert.equal(info.lineSlug, "line-detail-browser");
    assert.ok(path.resolve(info.stateDir).startsWith(SANDBOX_BASE + path.sep));

    const res = await fetch(info.projectsUrl);
    assert.equal(res.status, 200);

    const exitCode = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for SIGTERM exit")), 10000);
      child.once("exit", (code) => { clearTimeout(timer); resolve(code); });
      child.kill("SIGTERM");
    });
    assert.equal(exitCode, 0);
    const rootDir = path.dirname(info.stateDir);
    assert.equal(fs.existsSync(rootDir), false, "SIGTERM shutdown must remove rootDir");
  } finally {
    if (child.exitCode === null) {
      try { child.kill("SIGKILL"); } catch {}
    }
    if (info?.stateDir) {
      fs.rmSync(path.dirname(info.stateDir), { recursive: true, force: true });
    }
  }
});

test("[P0] rejects cross-origin writes, missing Origin writes, and outside-sandbox project/folder paths while allowing valid same-origin requests", async () => {
  const sb = await createSandboxServer({ preset: "lines-rich" });
  const testRunBase = path.join(REPO_ROOT, ".tmp-test-run");
  fs.mkdirSync(testRunBase, { recursive: true });
  const outsideTarget = path.join(testRunBase, `outside-escape-${process.pid}-${Date.now()}`);
  const insideTarget = path.join(sb.rootDir, "docs-base", "Allowed Inside");
  try {
    // 1) Cross-origin text/plain POST must be rejected with 403 and create nothing outside sandbox
    const crossOriginRes = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ name: "EvilProject", docsPath: outsideTarget }),
    });
    assert.equal(crossOriginRes.status, 403, "Cross-origin text/plain POST must return 403");
    assert.equal(fs.existsSync(outsideTarget), false, "Cross-origin POST must not create outside folder");

    // 2) Write without Origin header must be rejected with 403
    const noOriginRes = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "NoOrigin", docsPath: insideTarget }),
    });
    assert.equal(noOriginRes.status, 403, "Write without Origin header must return 403");
    assert.equal(fs.existsSync(insideTarget), false);

    // 3) Same-origin POST with outside docsPath or codePath must be rejected with 403
    const outsideDocsRes = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: sb.url,
      },
      body: JSON.stringify({ name: "OutsideDocs", docsPath: outsideTarget }),
    });
    assert.equal(outsideDocsRes.status, 403, "Same-origin POST with outside docsPath must return 403");
    assert.equal(fs.existsSync(outsideTarget), false, "Outside docsPath must not be created");

    const outsideCodeRes = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: sb.url,
      },
      body: JSON.stringify({ name: "OutsideCode", docsPath: insideTarget, codePath: outsideTarget }),
    });
    assert.equal(outsideCodeRes.status, 403, "Same-origin POST with outside codePath must return 403");

    const homeEscapeRes = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: sb.url,
      },
      body: JSON.stringify({ name: "HomeEscape", docsPath: "~/Documents/PenEcho/should-never-exist" }),
    });
    assert.equal(homeEscapeRes.status, 403, "Same-origin POST with ~ docsPath must return 403");

    const patchOutsideRes = await fetch(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: sb.url,
      },
      body: JSON.stringify({ addCodePath: outsideTarget }),
    });
    assert.equal(patchOutsideRes.status, 403, "PATCH with outside addCodePath must return 403");

    // Symlink inside sandbox pointing outside sandbox must also be rejected with 403
    const symlinkEscape = path.join(sb.rootDir, "docs-base", "symlink-escape");
    fs.symlinkSync(testRunBase, symlinkEscape, "dir");
    const symlinkPostRes = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: sb.url,
      },
      body: JSON.stringify({ name: "SymlinkEscape", docsPath: path.join(symlinkEscape, `escaped-${process.pid}`) }),
    });
    assert.equal(symlinkPostRes.status, 403, "Same-origin POST through symlink escaping sandbox root must return 403");
    assert.equal(fs.existsSync(path.join(testRunBase, `escaped-${process.pid}`)), false);

    // 4) Valid sandbox GET and same-origin POST inside sandbox root still succeed
    const validGet = await fetch(`${sb.url}/api/lines/projects/${encodeURIComponent(sb.projectId)}/state`);
    assert.equal(validGet.status, 200);

    const validPost = await fetch(`${sb.url}/api/lines/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: sb.url,
      },
      body: JSON.stringify({ name: "Allowed Inside", docsPath: insideTarget }),
    });
    assert.equal(validPost.status, 200, "Valid same-origin POST inside sandbox root must succeed");
    assert.equal(fs.existsSync(insideTarget), true);
  } finally {
    await sb.close();
    fs.rmSync(outsideTarget, { recursive: true, force: true });
  }
});

test("[P0] rejects non-loopback host (0.0.0.0) in CLI and createSandboxServer before creating any directories", async () => {
  const testRunBase = path.join(REPO_ROOT, ".tmp-test-run");
  fs.mkdirSync(testRunBase, { recursive: true });
  const untouchedRoot = path.join(testRunBase, `non-loopback-${process.pid}-${Date.now()}`);

  const beforeDirs = fs.existsSync(SANDBOX_BASE) ? new Set(fs.readdirSync(SANDBOX_BASE)) : new Set();

  await assert.rejects(
    () => createSandboxServer({ host: "0.0.0.0", rootDir: untouchedRoot }),
    /loopback/i
  );
  assert.equal(fs.existsSync(untouchedRoot), false, "Must not create rootDir when host is rejected");

  const cliRes = spawnSync(process.execPath, [SANDBOX_SCRIPT, "--host=0.0.0.0"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  assert.notEqual(cliRes.status, 0, "CLI --host=0.0.0.0 must exit non-zero");
  assert.match(cliRes.stderr, /loopback/i);

  const afterDirs = fs.existsSync(SANDBOX_BASE) ? fs.readdirSync(SANDBOX_BASE) : [];
  const created = afterDirs.filter(d => !beforeDirs.has(d));
  assert.deepEqual(created, [], "Must not create any .tmp-sandbox directories when host is rejected");
});

test("[P0] preserves pre-existing sentinel files inside a caller-supplied rootDir on close and startup failure", async () => {
  const testRunBase = path.join(REPO_ROOT, ".tmp-test-run");
  fs.mkdirSync(testRunBase, { recursive: true });
  const callerRoot = fs.mkdtempSync(path.join(testRunBase, "caller-root-"));
  const sentinelPath = path.join(callerRoot, "sentinel.txt");
  fs.writeFileSync(sentinelPath, "must-survive-close", "utf8");

  try {
    // 1) Normal lifecycle close()
    const sb = await createSandboxServer({ preset: "lines-rich", rootDir: callerRoot });
    const ownedDir = sb.rootDir;
    await sb.close();

    assert.equal(fs.existsSync(callerRoot), true, "Caller-supplied rootDir must not be deleted");
    assert.equal(fs.readFileSync(sentinelPath, "utf8"), "must-survive-close", "Pre-existing sentinel must survive close()");
    assert.equal(fs.existsSync(ownedDir), false, "Sandbox-created subdirectory inside caller rootDir must be cleaned up");

    // 2) Startup failure (port already in use)
    const blocker = await createSandboxServer({ preset: "lines-rich" });
    try {
      await assert.rejects(
        () => createSandboxServer({ preset: "lines-rich", rootDir: callerRoot, port: blocker.port })
      );
    } finally {
      await blocker.close();
    }
    assert.equal(fs.existsSync(callerRoot), true, "Caller-supplied rootDir must survive startup failure");
    assert.equal(fs.readFileSync(sentinelPath, "utf8"), "must-survive-close", "Pre-existing sentinel must survive startup failure");
  } finally {
    fs.rmSync(callerRoot, { recursive: true, force: true });
  }
});

test("[P1] CLI --run terminates entire background process tree on SIGTERM before deleting scratch dir", async () => {
  const testRunBase = path.join(REPO_ROOT, ".tmp-test-run");
  fs.mkdirSync(testRunBase, { recursive: true });
  const infoFile = path.join(testRunBase, `bg-tree-${process.pid}-${Date.now()}.json`);

  // Background worker registers a SIGTERM ignore handler BEFORE writing infoFile so SIGKILL escalation is deterministically exercised.
  const bgScript =
    `const fs = require('node:fs');` +
    `const path = require('node:path');` +
    `process.on('SIGTERM', () => {});` +
    `fs.writeFileSync(${JSON.stringify(infoFile)}, JSON.stringify({ bgPid: process.pid, rootDir: path.dirname(process.env.SANDBOX_STATE_DIR) }));` +
    `setInterval(() => {}, 1000);`;
  const runCmd = `${JSON.stringify(process.execPath)} -e ${JSON.stringify(
    `const { spawn } = require('node:child_process');` +
    `spawn(process.execPath, ['-e', ${JSON.stringify(bgScript)}], { stdio: 'ignore' });` +
    `setInterval(() => {}, 1000);`
  )}`;

  const child = spawn(process.execPath, [SANDBOX_SCRIPT, "--preset=lines-rich", "--run", runCmd], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let info = null;
  let stderr = "";
  child.stderr.on("data", d => { stderr += d.toString("utf8"); });
  try {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !fs.existsSync(infoFile)) {
      if (child.exitCode !== null) throw new Error(`CLI exited early (${child.exitCode}): ${stderr}`);
      await new Promise(r => setTimeout(r, 30));
    }
    assert.ok(fs.existsSync(infoFile), `Expected background worker info file. stderr=${stderr}`);
    info = JSON.parse(fs.readFileSync(infoFile, "utf8"));
    assert.ok(Number.isInteger(info.bgPid) && info.bgPid > 0);
    // Confirm background worker is currently alive
    process.kill(info.bgPid, 0);

    const exited = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Timed out waiting for CLI SIGTERM exit")), 10000);
      child.once("exit", (code, sig) => { clearTimeout(t); resolve({ code, sig }); });
    });
    child.kill("SIGTERM");
    await exited;

    // Background worker MUST be dead after CLI exits (even though it ignored SIGTERM -> SIGKILL escalation)
    let bgAlive = true;
    try {
      process.kill(info.bgPid, 0);
    } catch (err) {
      if (err.code === "ESRCH") bgAlive = false;
    }
    assert.equal(bgAlive, false, `Background worker pid ${info.bgPid} must be terminated before CLI exits`);
    assert.equal(fs.existsSync(info.rootDir), false, "Scratch rootDir must be deleted after process tree exits");
  } finally {
    if (child.exitCode === null) {
      try { child.kill("SIGKILL"); } catch {}
    }
    if (info?.bgPid) {
      try { process.kill(info.bgPid, "SIGKILL"); } catch {}
    }
    if (info?.rootDir) {
      fs.rmSync(info.rootDir, { recursive: true, force: true });
    }
    fs.rmSync(infoFile, { force: true });
  }
});

test("[P1] removes scratch dir on uncaughtException and recovers stale dead-PID folders while preserving keep/live folders", async () => {
  // 1) Uncaught exception in a child process using createSandboxServer cleans up its scratch dir
  const testRunBase = path.join(REPO_ROOT, ".tmp-test-run");
  fs.mkdirSync(testRunBase, { recursive: true });
  const crashOut = path.join(testRunBase, `crash-root-${process.pid}-${Date.now()}.txt`);
  const crashScript =
    `const fs = require('node:fs');` +
    `const { createSandboxServer } = require(${JSON.stringify(SANDBOX_SCRIPT)});` +
    `(async () => {` +
    `  const sb = await createSandboxServer({ preset: 'lines-rich' });` +
    `  fs.writeFileSync(${JSON.stringify(crashOut)}, sb.rootDir);` +
    `  setTimeout(() => { throw new Error('boom-crash'); }, 20);` +
    `})();`;
  const crashRes = spawnSync(process.execPath, ["-e", crashScript], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 20000,
    windowsHide: true,
  });
  assert.notEqual(crashRes.status, 0, "Crash process must exit non-zero");
  const crashedRoot = fs.readFileSync(crashOut, "utf8").trim();
  fs.rmSync(crashOut, { force: true });
  assert.ok(crashedRoot.startsWith(SANDBOX_BASE + path.sep));
  assert.equal(fs.existsSync(crashedRoot), false, "Scratch folder must be cleaned up on uncaughtException exit");

  // 2) Stale-directory recovery on startup: dead PID cleaned, keep:true and live PID preserved
  fs.mkdirSync(SANDBOX_BASE, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}`;
  const staleDeadDir = path.join(SANDBOX_BASE, `sandbox-stale-dead-${stamp}`);
  const staleKeepDir = path.join(SANDBOX_BASE, `sandbox-stale-keep-${stamp}`);
  const livePidDir = path.join(SANDBOX_BASE, `sandbox-live-pid-${stamp}`);
  const unknownDir = path.join(SANDBOX_BASE, `sandbox-no-meta-${stamp}`);

  // Spawn and immediately reap a short-lived process to get a guaranteed dead PID
  const deadChild = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
  const deadPid = deadChild.pid;

  for (const d of [staleDeadDir, staleKeepDir, livePidDir, unknownDir]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(path.join(staleDeadDir, ".sandbox-meta.json"), JSON.stringify({ pid: deadPid, keep: false, createdAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(staleKeepDir, ".sandbox-meta.json"), JSON.stringify({ pid: deadPid, keep: true, createdAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(livePidDir, ".sandbox-meta.json"), JSON.stringify({ pid: process.pid, keep: false, createdAt: new Date().toISOString() }));

  try {
    const sb = await createSandboxServer({ preset: "lines-rich" });
    try {
      assert.equal(fs.existsSync(staleDeadDir), false, "Dead-PID stale sandbox folder must be removed on startup");
      assert.equal(fs.existsSync(staleKeepDir), true, "keep:true sandbox folder must be preserved on startup");
      assert.equal(fs.existsSync(livePidDir), true, "Live-PID sandbox folder must be preserved on startup");
      assert.equal(fs.existsSync(unknownDir), true, "Folder without .sandbox-meta.json must not be removed");
    } finally {
      await sb.close();
    }
  } finally {
    for (const d of [staleDeadDir, staleKeepDir, livePidDir, unknownDir]) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

test("[P2 #15] isolates PENECHO_STATE_DIR and Cloud env vars so workflow publish never sends real sign-in tokens", async () => {
  const http = require("node:http");
  const testRunBase = path.join(REPO_ROOT, ".tmp-test-run");
  fs.mkdirSync(testRunBase, { recursive: true });
  const fakeRealStateDir = fs.mkdtempSync(path.join(testRunBase, "fake-real-state-"));
  fs.writeFileSync(
    path.join(fakeRealStateDir, "cloud-device.json"),
    JSON.stringify({ accountToken: "secret-real-account-token" }),
    "utf8",
  );

  const mockHits = [];
  const mockCloud = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      mockHits.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization || "",
        body: Buffer.concat(chunks).toString("utf8"),
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise(resolve => mockCloud.listen(0, "127.0.0.1", resolve));
  const mockOrigin = `http://127.0.0.1:${mockCloud.address().port}`;

  const envKeys = [
    "PENECHO_STATE_DIR",
    "PENECHO_CLOUD_STATE_DIR",
    "PENECHO_CLOUD_ORIGIN",
    "PENECHO_CLOUD_ENV",
    "PENECHO_WORKFLOW_MARKET_ORIGIN",
    "PENECHO_WORKFLOW_MARKET_TOKEN",
  ];
  const savedEnv = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));

  try {
    // 1) Programmatic API isolation when process.env carries real PENECHO_STATE_DIR + Cloud origin + market token
    process.env.PENECHO_STATE_DIR = fakeRealStateDir;
    process.env.PENECHO_CLOUD_STATE_DIR = fakeRealStateDir;
    process.env.PENECHO_CLOUD_ORIGIN = mockOrigin;
    process.env.PENECHO_WORKFLOW_MARKET_ORIGIN = mockOrigin;
    process.env.PENECHO_WORKFLOW_MARKET_TOKEN = "secret-env-market-token";

    const sb = await createSandboxServer({ preset: "lines-rich" });
    try {
      const pubRes = await fetch(`${sb.url}/api/lines/workflows/coding/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: sb.url },
        body: JSON.stringify({ slug: "sandbox-probe", version: "1.0.0", license: "MIT", category: "coding" }),
      });
      assert.notEqual(pubRes.status, 200, "Sandbox workflow publish must not succeed against real Cloud");
      assert.equal(mockHits.length, 0, `Programmatic sandbox must never send requests/tokens to Cloud, got: ${JSON.stringify(mockHits)}`);
    } finally {
      await sb.close();
    }

    // 2) CLI mode isolation when spawned with inherited PENECHO_STATE_DIR + Cloud vars
    const probeCmd = `${JSON.stringify(process.execPath)} -e ${JSON.stringify(
      "(async()=>{" +
      "const r=await fetch(process.env.SANDBOX_URL+'/api/lines/workflows/coding/publish',{" +
      "method:'POST',headers:{'Content-Type':'application/json',Origin:process.env.SANDBOX_URL}," +
      "body:JSON.stringify({slug:'sandbox-cli-probe',version:'1.0.0',license:'MIT',category:'coding'})});" +
      "console.log(JSON.stringify({status:r.status}));" +
      "})().catch(e=>{console.error(e);process.exit(3);});"
    )}`;
    const cliRes = spawnSync(process.execPath, [SANDBOX_SCRIPT, "--preset=lines-rich", "--run", probeCmd], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true,
      env: {
        ...process.env,
        PENECHO_STATE_DIR: fakeRealStateDir,
        PENECHO_CLOUD_STATE_DIR: fakeRealStateDir,
        PENECHO_CLOUD_ORIGIN: mockOrigin,
        PENECHO_WORKFLOW_MARKET_ORIGIN: mockOrigin,
        PENECHO_WORKFLOW_MARKET_TOKEN: "secret-env-market-token",
      },
    });
    assert.equal(cliRes.status, 0, `CLI probe failed: ${cliRes.stderr}`);
    assert.equal(mockHits.length, 0, `CLI sandbox must never send requests/tokens to Cloud, got: ${JSON.stringify(mockHits)}`);
  } finally {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    await new Promise(resolve => mockCloud.close(resolve));
    fs.rmSync(fakeRealStateDir, { recursive: true, force: true });
  }
});

test("[P2 #16] rejects --ttl-sec values beyond Node's 32-bit timer limit without TimeoutOverflowWarning", () => {
  assert.throws(
    () => parseArgs(["--ttl-sec=2147484"]),
    /ttl-sec/i,
    "parseArgs must reject --ttl-sec=2147484",
  );
  assert.throws(
    () => parseArgs(["--ttl-sec=2147483.5"]),
    /ttl-sec/i,
    "parseArgs must reject fractional TTL overflowing 2147483647ms",
  );
  assert.equal(parseArgs(["--ttl-sec=2147483"]).ttlSec, 2147483);
  assert.equal(parseArgs(["--ttl-sec=0"]).ttlSec, 0);

  const before = fs.existsSync(SANDBOX_BASE) ? new Set(fs.readdirSync(SANDBOX_BASE)) : new Set();
  const res = spawnSync(process.execPath, [SANDBOX_SCRIPT, "--ttl-sec=2147484"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  assert.equal(res.status, 2, `CLI must exit 2 on overflowing --ttl-sec, got ${res.status}`);
  assert.doesNotMatch(res.stderr, /TimeoutOverflowWarning/, "CLI must not emit TimeoutOverflowWarning");
  const after = fs.existsSync(SANDBOX_BASE) ? fs.readdirSync(SANDBOX_BASE) : [];
  assert.deepEqual(after.filter(d => !before.has(d)), [], "Rejected --ttl-sec must not create any scratch directory");
});
