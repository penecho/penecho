"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { COMMANDS, PROJECT_COMMANDS, createMenuTemplate } = require("../../apps/desktop/menu.js");

const ROOT = path.resolve(__dirname, "../..");

function startServer() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-brand-redirect-"));
  const env = {
    ...process.env,
    AI_PROVIDER: "api",
    HOST: "127.0.0.1",
    PORT: "0",
    AI_API_KEY: "test-key",
    AI_API_URL: "http://127.0.0.1:1/v1",
    AI_API_MODEL: "test-model",
    AI_EFFORT: "",
    DEEPSEEK_SEARCH_PROVIDER: "",
    PENECHO_CONFIG_FILE: path.join(stateDir, "config.env"),
    NODE_ENV: "test",
    PENECHO_TEST_OPEN_ACCESS: "1",
    PENECHO_STATE_DIR: stateDir,
  };
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  return new Promise((resolve, reject) => {
    let stdout = "", stderr = "";
    const cleanup = () => {
      try { child.kill("SIGTERM"); } catch {}
      fs.rmSync(stateDir, { recursive:true, force:true });
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Server did not start.\n${stdout}\n${stderr}`));
    }, 10000);
    const finish = (error, value) => {
      clearTimeout(timeout);
      child.stdout.removeAllListeners("data");
      child.stderr.removeAllListeners("data");
      child.removeAllListeners("exit");
      if (error) { cleanup(); reject(error); }
      else resolve(value);
    };
    child.stdout.on("data", chunk => {
      stdout += chunk.toString("utf8");
      const match = stdout.match(/PenEcho: http:\/\/[^:]+:(\d+)/);
      if (match) finish(null, { port:Number(match[1]), stop:cleanup, child, stateDir });
    });
    child.stderr.on("data", chunk => { stderr += chunk.toString("utf8"); });
    child.once("exit", code => finish(new Error(`Server exited early (${code}).\n${stdout}\n${stderr}`)));
  });
}

function httpRequest(port, method, requestPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host:"127.0.0.1", port, method, path:requestPath }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({
        status:res.statusCode,
        headers:res.headers,
        body:Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("GET and HEAD /lines.html redirect 302 to /projects.html preserving query string", async () => {
  const srv = await startServer();
  try {
    const getPlain = await httpRequest(srv.port, "GET", "/lines.html");
    assert.equal(getPlain.status, 302);
    assert.equal(getPlain.headers.location, "/projects.html");

    const headPlain = await httpRequest(srv.port, "HEAD", "/lines.html");
    assert.equal(headPlain.status, 302);
    assert.equal(headPlain.headers.location, "/projects.html");

    const getQuery = await httpRequest(srv.port, "GET", "/lines.html?from=readme");
    assert.equal(getQuery.status, 302);
    assert.equal(getQuery.headers.location, "/projects.html?from=readme");

    const headQuery = await httpRequest(srv.port, "HEAD", "/lines.html?from=readme&tab=1");
    assert.equal(headQuery.status, 302);
    assert.equal(headQuery.headers.location, "/projects.html?from=readme&tab=1");

    const projectsPage = await httpRequest(srv.port, "GET", "/projects.html");
    assert.equal(projectsPage.status, 200);
  } finally {
    srv.stop();
  }
});

test("desktop menu uses New Task / 新建任务 while keeping the new-line command ID", () => {
  assert.ok(PROJECT_COMMANDS.includes("new-line"));
  assert.ok(COMMANDS.includes("new-line"));
  const menuSource = require("../helpers/source.js").source("apps/desktop/menu.js");
  assert.doesNotMatch(menuSource, /PenEcho Lines/);
  for (const [language, expected] of [["en", "New Task"], ["zh", "新建任务"]]) {
    const template = createMenuTemplate({
      platform:"darwin",
      language,
      state:{ page:"projects", enabled:{ "new-line":true } },
      canvasFocused:true,
      dispatch:() => {},
      edit:() => {},
    });
    const fileMenu = template.find(item => item.submenu?.some(sub => sub.id === "new-line"));
    assert.ok(fileMenu, `${language} File menu should include new-line`);
    const newLineItem = fileMenu.submenu.find(sub => sub.id === "new-line");
    assert.equal(newLineItem.label, expected);
  }
});

test("Canvas topbar companion brand link and example badges use PenEcho and Tasks", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
  assert.doesNotMatch(indexHtml, /PenEcho Lines/);
  const brandMatch = indexHtml.match(/<a\b[^>]*id="companionBrandLink"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(brandMatch, "#companionBrandLink must exist");
  assert.match(brandMatch[0], /aria-label="PenEcho"/);
  assert.match(brandMatch[0], /title="PenEcho"/);
  const brandText = brandMatch[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  assert.equal(brandText, "PenEcho");

  const examplesSrc = require("../helpers/source.js").source("apps/web/canvas/app/example-canvases.js");
  assert.doesNotMatch(examplesSrc, /PenEcho Lines/);
  assert.match(examplesSrc, /function exampleRouteLabel[\s\S]*?agent:\s*exampleCopy\("Tasks",\s*"任务"\)/);
  assert.match(examplesSrc, /function exampleBadgeLabel[\s\S]*?exampleCopy\("Tasks",\s*"任务"\)/);
  assert.match(examplesSrc, /function exampleFeatureLabel[\s\S]*?agent:\s*exampleCopy\("Tasks",\s*"任务"\)/);
});

test("SVG logo and architecture graphics show PenEcho and Tasks while keeping disk paths", () => {
  for (const [relPath, ink, blue] of [
    ["docs/assets/penecho-lines-logo.svg", "#0f172a", "#2563eb"],
    ["docs/assets/penecho-lines-logo-dark.svg", "#f8fafc", "#7c9aff"],
  ]) {
    const svg = require("../helpers/source.js").source(relPath);
    assert.ok(svg.includes(ink) && svg.includes(blue), `${relPath} must preserve brand palette`);
    assert.match(svg, /<title[^>]*>PenEcho<\/title>/);
    assert.match(svg, /<tspan[^>]*>Pen<\/tspan><tspan[^>]*>Echo<\/tspan>/);
    assert.doesNotMatch(svg, /\bLines\b/);
    assert.match(svg, /id="nautilus-cut"/);
  }

  const arch = fs.readFileSync(path.join(ROOT, "docs/assets/penecho-lines-architecture.svg"), "utf8");
  assert.doesNotMatch(arch, /PenEcho Lines/);
  assert.ok(arch.includes("Canvas · Tasks · Workflows"), "architecture SVG must show Canvas · Tasks · Workflows");
  assert.ok(arch.includes("lines/*.md"), "architecture SVG must keep lines/*.md");
  assert.ok(arch.includes("works/*.md"), "architecture SVG must keep works/*.md");
});

test("all 9 READMEs and docs/project-lines.md drop PenEcho Lines and preserve disk paths", () => {
  const readmeFiles = [
    "README.md",
    ...fs.readdirSync(path.join(ROOT, "docs/readme"))
      .filter(file => /^README.*\.md$/.test(file))
      .map(file => `docs/readme/${file}`),
  ];
  assert.equal(readmeFiles.length, 9);
  for (const file of readmeFiles) {
    const content = require("../helpers/source.js").source(file);
    assert.doesNotMatch(content, /PenEcho Lines/, `${file} must not contain PenEcho Lines`);
    assert.match(content, /penecho-lines-logo\.svg" alt="PenEcho" width="340"/, `${file} logo alt must be PenEcho`);
    assert.match(content, /prefers-color-scheme: dark[\s\S]*?penecho-lines-logo-dark\.svg/, `${file} dark logo must stay linked`);
  }

  const projectLinesDoc = fs.readFileSync(path.join(ROOT, "docs/project-lines.md"), "utf8");
  assert.doesNotMatch(projectLinesDoc, /PenEcho Lines/);
  assert.ok(projectLinesDoc.includes("lines/"), "docs/project-lines.md must preserve lines/ path");
  assert.ok(projectLinesDoc.includes("works/"), "docs/project-lines.md must preserve works/ path");
});
