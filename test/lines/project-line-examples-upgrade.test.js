require("../helpers/safety.js");
"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const { Store } = require("../../modules/projects/store.js");
const Examples = require("../../modules/projects/examples.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-examples-v3-")));
const prevBrowserFile = process.env.PENECHO_BROWSER_FILE;
process.env.PENECHO_BROWSER_FILE = path.join(temp, "browser.json");

const closing = [];
after(async () => {
  for (const close of closing.reverse()) await close();
  if (prevBrowserFile === undefined) delete process.env.PENECHO_BROWSER_FILE;
  else process.env.PENECHO_BROWSER_FILE = prevBrowserFile;
  fs.rmSync(temp, { recursive:true, force:true });
});

// Minimal self-contained fixture template tree matching v3 layout so tests never depend on live example templates.
function makeFixtureTemplates(baseDir) {
  const root = path.join(baseDir, "fixture-templates");
  const write = (rel, text) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, text);
  };
  // app/code branches: main, fix-p95-window, status-redesign (removes app.js), alert-rules (from status-redesign)
  write("app/code/main/README.md", "# PulseBoard\n");
  write("app/code/main/app.js", "console.log('v1');\n");
  write("app/code/main/metrics.js", "export const p95 = () => 0;\n");

  write("app/code/fix-p95-window/metrics.js", "export const p95 = a => [...a].sort((x, y) => x - y).at(-1) || 0;\n");

  write("app/code/status-redesign/_removed.txt", "app.js\n");
  write("app/code/status-redesign/dashboard.js", "export const render = () => 'obsidian';\n");

  write("app/code/alert-rules/alerts.js", "export const evaluate = () => [];\n");

  // app/docs
  write("app/docs/lines/latency-p95-spike-bug.md", [
    "---",
    "id: {{id 1}}",
    "status: ready",
    "branch: {{branch fix-p95-window}}",
    "base: {{branch main}}",
    "code: {{code}}",
    "---",
    "",
    "# Latency p95 spike bug",
    "",
    "### Ask 1 · {{when -5 10:15}}",
    "Fix sparse p95 window.",
    "",
  ].join("\n"));
  write("app/docs/lines/status-dashboard-design.md", [
    "---",
    "id: {{id 2}}",
    "status: ready",
    "branch: {{branch status-redesign}}",
    "base: {{branch main}}",
    "---",
    "",
    "# Status dashboard design",
    "",
    "### Ask 1 · {{when -3 09:40}}",
    "Design status dashboard.",
    "",
  ].join("\n"));
  write("app/docs/lines/incident-alert-rules.md", [
    "---",
    "id: {{id 3}}",
    "status: ready",
    "branch: {{branch alert-rules}}",
    "base: {{branch status-redesign}}",
    "---",
    "",
    "# Incident alert rules",
    "",
    "### Ask 1 · {{when -1 10:05}}",
    "Add alert rules.",
    "",
  ].join("\n"));
  write("app/docs/lines/draw-a-clock-on-canvas.md", [
    "---",
    "id: {{id 4}}",
    "status: done",
    "---",
    "",
    "# Warm Meridian Clock on Canvas",
    "",
    "### Ask 1 · {{when -2 17:12}}",
    "draw a clock on canvas",
    "",
  ].join("\n"));

  // class/docs
  write("class/docs/lines/math-201-multivariable-calculus.md", [
    "---",
    "id: {{id 1}}",
    "status: done",
    "---",
    "",
    "# MATH 201 · Partial Derivatives & Gradient",
    "",
    "### Ask 1 · {{when -4 11:30}}",
    "Summarize multivariable calculus lecture.",
    "",
  ].join("\n"));
  write("class/docs/lines/phys-102-damped-oscillations.md", [
    "---",
    "id: {{id 2}}",
    "status: done",
    "---",
    "",
    "# PHYS 102 · Harmonic & Damped Oscillations",
    "",
    "### Ask 1 · {{when -2 13:15}}",
    "Summarize damped oscillations lecture.",
    "",
  ].join("\n"));

  // deck/docs
  write("deck/docs/lines/fy2026-strategy-deck.md", [
    "---",
    "id: {{id 1}}",
    "status: done",
    "---",
    "",
    "# Q4 FY26 Strategy Deck",
    "",
    "### Ask 1 · {{when -2 14:20}}",
    "Build 6-slide strategy deck.",
    "",
  ].join("\n"));

  return root;
}

const templates = makeFixtureTemplates(temp);

function watchLooks(folder) {
  const looks = [], undo = [];
  const resolved = path.resolve(folder);
  const note = (kind, value) => {
    if (typeof value === "string" && (value === resolved || value.startsWith(resolved + path.sep) || value.startsWith(folder))) {
      looks.push({ kind, path:value });
    }
  };
  for (const name of Object.keys(fs)) {
    if (!/Sync$/.test(name) || typeof fs[name] !== "function") continue;
    const original = fs[name];
    fs[name] = function (...args) { note("sync:" + name, args[0]); return original.apply(this, args); };
    undo.push(() => { fs[name] = original; });
  }
  const opendir = fs.promises.opendir;
  fs.promises.opendir = function (at, ...rest) { note("opendir", at); return opendir.call(this, at, ...rest); };
  undo.push(() => { fs.promises.opendir = opendir; });
  return { looks, stop:() => undo.forEach(restore => restore()) };
}

async function startServer({ directory, docsBase, holdFolders = false, examples = true, exampleOptions = { templates } }) {
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({
    directory,
    holdFolders,
    examples,
    exampleOptions,
    agents:createAgents({ env:{ PATH:"" } }),
    serviceOptions:{ autoWatch:false, schedules:false, docsBase },
    authorizeRead:() => null,
    authorizeWrite:() => null,
    isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (error) { reject(error); }
      });
    }),
    send:(res, code, data) => {
      res.writeHead(code, { "content-type":"application/json" });
      res.end(JSON.stringify(data));
    },
  });
  const server = http.createServer(async (req, res) => {
    if (!await lines.handle(req, res, new URL(req.url, "http://127.0.0.1"))) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    server.close();
    lines.close();
  };
  closing.push(close);
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const get = async route => {
    const response = await fetch(`${base}${route}`);
    return { status:response.status, body:await response.json() };
  };
  const post = async (route, body) => {
    const response = await fetch(`${base}${route}`, {
      method:"POST",
      headers:{ "content-type":"application/json" },
      body:JSON.stringify(body),
    });
    return { status:response.status, body:await response.json() };
  };
  return { lines, server, base, get, post, close };
}

function seedLegacyDemo(store, { kind, name, root, code = null, lastOpenedAt = Date.now() - 5000 }) {
  const docsPath = path.join(root, name);
  const codePath = code ? path.join(root, code) : null;
  const legacyLine = {
    app:"time-labels-overlap.md",
    class:"class-1-limits.md",
    deck:"q3-sales-review-deck.md",
  }[kind] || "old-task.md";
  const createdAt = lastOpenedAt - 1000;
  const stampAt = new Date(createdAt);
  fs.mkdirSync(path.join(docsPath, "lines"), { recursive:true });
  const lineFile = path.join(docsPath, "lines", legacyLine);
  fs.writeFileSync(lineFile, "---\nid: OL-1\nstatus: ready\n---\n\n# Old task\n");
  fs.utimesSync(lineFile, stampAt, stampAt);
  if (codePath) {
    fs.mkdirSync(codePath, { recursive:true });
    const readmeFile = path.join(codePath, "README.md");
    fs.writeFileSync(readmeFile, `# ${name}\n`);
    fs.utimesSync(readmeFile, stampAt, stampAt);
  }
  const project = {
    id:`p${kind}legacy`,
    name,
    color:"#4f46e5",
    docsPath,
    codePaths:codePath ? [codePath] : [],
    pinned:false,
    createdAt,
    lastOpenedAt,
    prefix:"OL",
    seq:2,
    defaultAgent:"",
    roles:{},
    autoWake:true,
    offerSkill:false,
    example:kind,
  };
  store.projects.push(project);
  return project;
}

test("store.js loads and persists optional integer examplesPrompt (0 on ENOENT fresh start)", () => {
  const dir = path.join(temp, "store-prompt");
  const docsBase = path.join(temp, "store-prompt-docs");
  fs.mkdirSync(dir, { recursive:true });

  const freshStore = new Store({ directory:dir, docsBase });
  assert.equal(freshStore.fresh, true);
  assert.equal(freshStore.examplesPrompt, 0);

  freshStore.examples = 3;
  freshStore.examplesPrompt = 3;
  freshStore.save();

  const saved = JSON.parse(fs.readFileSync(path.join(dir, "projects.json"), "utf8"));
  assert.equal(saved.examples, 3);
  assert.equal(saved.examplesPrompt, 3);

  const reloaded = new Store({ directory:dir, docsBase });
  assert.equal(reloaded.fresh, false);
  assert.equal(reloaded.examples, 3);
  assert.equal(reloaded.examplesPrompt, 3);

  reloaded.examplesPrompt = 0;
  reloaded.save();
  const cleared = JSON.parse(fs.readFileSync(path.join(dir, "projects.json"), "utf8"));
  assert.equal(cleared.examplesPrompt, undefined);
  assert.equal(new Store({ directory:dir, docsBase }).examplesPrompt, 0);

  // Non-integer value in projects.json defaults cleanly to 0.
  fs.writeFileSync(path.join(dir, "projects.json"), JSON.stringify({ version:1, examples:2, examplesPrompt:"bad", projects:[] }));
  assert.equal(new Store({ directory:dir, docsBase }).examplesPrompt, 0);
});

test("examples.js exports v3 metadata, helpers, safe purgeOwnedExampleDirs, and Git branch tree", () => {
  assert.equal(Examples.VERSION, 3);
  assert.deepEqual(Examples.KINDS, ["app", "class", "deck"]);
  assert.equal(Examples.EXAMPLES.app.name, "PulseBoard app (Demo)");
  assert.equal(Examples.EXAMPLES.app.code, "pulseboard-app");
  assert.equal(Examples.EXAMPLES.app.lines, 4);
  assert.equal(Examples.EXAMPLES.app.meta, "Code & workflows · 4 tasks");
  assert.deepEqual(
    Examples.EXAMPLES.app.branches.map(b => [b.name, b.from]),
    [["fix-p95-window", "main"], ["status-redesign", "main"], ["alert-rules", "status-redesign"]],
  );
  assert.equal(Examples.EXAMPLES.class.name, "College Math & Physics (Demo)");
  assert.equal(Examples.EXAMPLES.deck.name, "Q4 Strategy Deck (Demo)");

  assert.deepEqual(Examples.LEGACY_NAMES, {
    app:["Timeline app", "Timeline app (Demo)"],
    class:["Calculus class notes", "Calculus class notes (Demo)"],
    deck:["Sales review deck", "Sales review deck (Demo)"],
  });

  assert.equal(typeof Examples.isCurrentExample, "function");
  assert.equal(typeof Examples.purgeOwnedExampleDirs, "function");
  assert.equal(typeof Examples.examplesOfferOf, "function");
  assert.equal(typeof Examples.acceptExamplesOffer, "function");
  assert.equal(typeof Examples.dismissExamplesOffer, "function");

  assert.equal(Examples.isCurrentExample({ example:"app", name:"PulseBoard app (Demo)" }, "app"), true);
  assert.equal(Examples.isCurrentExample({ example:"app", name:"Timeline app (Demo)" }, "app"), false);
  assert.equal(Examples.isCurrentExample({ example:"app", name:"Timeline app" }, "app"), false);
  assert.equal(Examples.isCurrentExample({ example:"class", name:"PulseBoard app (Demo)" }, "app"), false);
  assert.equal(Examples.isCurrentExample({ name:"PulseBoard app (Demo)" }, "app"), false);

  // purgeOwnedExampleDirs only removes directories strictly inside path.resolve(root) + path.sep
  const purgeRoot = path.join(temp, "purge-test", "examples");
  const ownedDocs = path.join(purgeRoot, "Timeline app (Demo)");
  const ownedCode = path.join(purgeRoot, "timeline-app");
  const siblingDir = path.join(temp, "purge-test", "examples-sibling", "keep");
  const outsideDir = path.join(temp, "purge-test", "user-docs", "keep");
  for (const d of [ownedDocs, ownedCode, siblingDir, outsideDir]) {
    fs.mkdirSync(d, { recursive:true });
    fs.writeFileSync(path.join(d, "marker.txt"), "keep");
  }
  Examples.purgeOwnedExampleDirs(
    { directory:path.join(temp, "purge-test") },
    { example:"app", docsPath:ownedDocs, codePaths:[ownedCode, siblingDir, outsideDir, purgeRoot] },
    purgeRoot,
  );
  assert.equal(fs.existsSync(ownedDocs), false, "owned docsPath inside root is removed");
  assert.equal(fs.existsSync(ownedCode), false, "owned codePath inside root is removed");
  assert.equal(fs.existsSync(purgeRoot), true, "root directory itself is never removed");
  assert.equal(fs.existsSync(siblingDir), true, "prefix-similar sibling dir outside root is untouched");
  assert.equal(fs.existsSync(outsideDir), true, "outside user dir is untouched");

  // addExample with fixture templates builds all Git branches including alert-rules from status-redesign
  const dir = path.join(temp, "unit-add-example");
  const docsBase = path.join(temp, "unit-add-example-docs");
  fs.mkdirSync(dir, { recursive:true });
  const store = new Store({ directory:dir, docsBase });
  const app = Examples.addExample(store, "app", { templates });
  assert.equal(app.name, "PulseBoard app (Demo)");
  assert.equal(app.example, "app");
  assert.equal(path.basename(app.codePaths[0]), "pulseboard-app");
  const gitOut = (...args) => execFileSync("git", args, { cwd:app.codePaths[0], encoding:"utf8" }).trim();
  const statusSha = gitOut("rev-parse", "refs/heads/status-redesign");
  const alertParentSha = gitOut("rev-parse", "refs/heads/alert-rules^");
  assert.equal(alertParentSha, statusSha, "alert-rules branches from status-redesign");
  assert.ok(gitOut("rev-parse", "refs/heads/fix-p95-window"));
  assert.equal(fs.existsSync(path.join(app.docsPath, "lines", "latency-p95-spike-bug.md")), true);
  assert.match(fs.readFileSync(path.join(app.docsPath, "lines", "incident-alert-rules.md"), "utf8"), /branch: alert-rules/);
  assert.equal(fs.existsSync(path.join(app.docsPath, "lines", "draw-a-clock-on-canvas.md")), true);
});

test("seedExamples with hasUserContent: true does not auto-seed even on fresh store", () => {
  const dir = path.join(temp, "unit-has-user-content");
  const docsBase = path.join(temp, "unit-has-user-content-docs");
  fs.mkdirSync(dir, { recursive:true });
  const store = new Store({ directory:dir, docsBase });
  assert.equal(store.fresh, true);
  const made = Examples.seedExamples(store, { hasUserContent:true, templates });
  assert.deepEqual(made, []);
  assert.equal(store.examples, 3);
  assert.equal(store.examplesPrompt, 3);
  const offer = Examples.examplesOfferOf(store);
  assert.equal(offer.version, 3);
  assert.equal(offer.items.length, 3);
});

test("(1) Fresh install auto-seeds 3 v3 examples with examplesOffer: undefined and firstOpen: true", async () => {
  const directory = path.join(temp, "case1-fresh", "state");
  const docsBase = path.join(temp, "case1-fresh", "Documents", "PenEcho");

  const srv = await startServer({ directory, docsBase });
  const res = await srv.get("/projects");
  assert.equal(res.status, 200);
  assert.equal(res.body.firstOpen, true);
  assert.equal(res.body.examplesOffer, undefined);

  const byKind = Object.fromEntries(res.body.projects.map(p => [p.example, p]));
  assert.equal(res.body.projects.length, 3);
  assert.equal(byKind.app.name, "PulseBoard app (Demo)");
  assert.equal(byKind.class.name, "College Math & Physics (Demo)");
  assert.equal(byKind.deck.name, "Q4 Strategy Deck (Demo)");
  assert.ok(byKind.app.lastOpenedAt > byKind.class.lastOpenedAt);
  assert.ok(byKind.class.lastOpenedAt > byKind.deck.lastOpenedAt);

  const saved = JSON.parse(fs.readFileSync(path.join(directory, "projects.json"), "utf8"));
  assert.equal(saved.examples, 3);
  assert.equal(saved.examplesPrompt, undefined);

  // Restart does not re-prompt or duplicate examples
  srv.close();
  const restarted = await startServer({ directory, docsBase });
  const afterRestart = await restarted.get("/projects");
  assert.equal(afterRestart.status, 200);
  assert.equal(afterRestart.body.examplesOffer, undefined);
  assert.equal(afterRestart.body.projects.length, 3);
});

test("(2) Existing user with own project updating from examples: 2 gets examplesOffer.version === 3 and zero auto-added projects", async () => {
  const directory = path.join(temp, "case2-existing-own", "state");
  const docsBase = path.join(temp, "case2-existing-own", "Documents", "PenEcho");
  fs.mkdirSync(directory, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  const garden = seedStore.create({ name:"Garden", docsPath:path.join(docsBase, "Garden") });
  seedStore.examples = 2;
  seedStore.save();

  const srv = await startServer({ directory, docsBase });
  const res = await srv.get("/projects");
  assert.equal(res.status, 200);
  assert.equal(res.body.projects.length, 1);
  assert.equal(res.body.projects[0].id, garden.id);
  assert.equal(res.body.projects[0].name, "Garden");
  assert.equal(res.body.firstOpen, undefined);
  assert.ok(res.body.examplesOffer);
  assert.equal(res.body.examplesOffer.version, 3);
  assert.deepEqual(
    res.body.examplesOffer.items.map(i => [i.kind, i.name, i.lines]),
    [
      ["app", "PulseBoard app (Demo)", 4],
      ["class", "College Math & Physics (Demo)", 2],
      ["deck", "Q4 Strategy Deck (Demo)", 1],
    ],
  );

  // Offer persists across server restart until accepted or dismissed
  srv.close();
  const restarted = await startServer({ directory, docsBase });
  const afterRestart = await restarted.get("/projects");
  assert.equal(afterRestart.body.projects.length, 1);
  assert.equal(afterRestart.body.examplesOffer?.version, 3);
});

test("(3) Existing user with legacy v2 Timeline app (Demo) + user project: accept replaces v2 demos with v3, keeps user project untouched with higher lastOpenedAt, and rejects invalid action with 400", async () => {
  const directory = path.join(temp, "case3-legacy-v2", "state");
  const docsBase = path.join(temp, "case3-legacy-v2", "Documents", "PenEcho");
  const examplesRoot = path.join(directory, "examples");
  fs.mkdirSync(directory, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  const userProject = seedStore.create({ name:"Studio", docsPath:path.join(docsBase, "Studio") });
  const userNotePath = path.join(userProject.docsPath, "keep-me.txt");
  fs.writeFileSync(userNotePath, "precious user content");
  const originalUserOpenedAt = Date.now() - 60_000;
  userProject.lastOpenedAt = originalUserOpenedAt;

  const v2App = seedLegacyDemo(seedStore, {
    kind:"app",
    name:"Timeline app (Demo)",
    code:"timeline-app",
    root:examplesRoot,
    lastOpenedAt:originalUserOpenedAt - 5000,
  });
  const v2Class = seedLegacyDemo(seedStore, {
    kind:"class",
    name:"Calculus class notes (Demo)",
    root:examplesRoot,
    lastOpenedAt:originalUserOpenedAt - 6000,
  });
  seedStore.examples = 2;
  seedStore.save();

  const srv = await startServer({ directory, docsBase });

  // Before accept: legacy v2 demos still present, offer is shown
  const before = await srv.get("/projects");
  assert.equal(before.status, 200);
  assert.equal(before.body.examplesOffer?.version, 3);
  assert.ok(before.body.projects.some(p => p.name === "Timeline app (Demo)"));
  assert.ok(!before.body.projects.some(p => p.name === "PulseBoard app (Demo)"));

  // Invalid action returns 400 and does not clear offer
  const bad = await srv.post("/examples/offer", { action:"invalid" });
  assert.equal(bad.status, 400);
  assert.equal((await srv.get("/projects")).body.examplesOffer?.version, 3);

  // Accept replaces legacy v2 demos with v3 and preserves user project
  const accepted = await srv.post("/examples/offer", { action:"accept" });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.ok, true);
  assert.equal(accepted.body.action, "accept");
  assert.equal(accepted.body.examplesOffer, null);
  assert.equal(accepted.body.projects.length, 3);

  // Owned v2 dirs purged on disk
  assert.equal(fs.existsSync(v2App.docsPath), false, "legacy v2 Timeline app docs dir purged");
  assert.equal(fs.existsSync(v2App.codePaths[0]), false, "legacy v2 timeline-app code dir purged");
  assert.equal(fs.existsSync(v2Class.docsPath), false, "legacy v2 Calculus class notes docs dir purged");

  // User project files untouched
  assert.equal(fs.readFileSync(userNotePath, "utf8"), "precious user content");

  const afterAccept = await srv.get("/projects");
  assert.equal(afterAccept.body.examplesOffer, undefined);
  assert.equal(afterAccept.body.projects.length, 4);
  assert.ok(!afterAccept.body.projects.some(p => p.name === "Timeline app (Demo)"));
  assert.ok(!afterAccept.body.projects.some(p => p.name === "Calculus class notes (Demo)"));

  const studio = afterAccept.body.projects.find(p => p.id === userProject.id);
  const v3App = afterAccept.body.projects.find(p => p.example === "app");
  const v3Class = afterAccept.body.projects.find(p => p.example === "class");
  const v3Deck = afterAccept.body.projects.find(p => p.example === "deck");
  assert.equal(v3App.name, "PulseBoard app (Demo)");
  assert.equal(v3Class.name, "College Math & Physics (Demo)");
  assert.equal(v3Deck.name, "Q4 Strategy Deck (Demo)");

  // User project keeps higher lastOpenedAt than all added examples, and app > class > deck
  assert.equal(studio.lastOpenedAt, originalUserOpenedAt);
  assert.ok(studio.lastOpenedAt > v3App.lastOpenedAt, "user project keeps higher lastOpenedAt than added app example");
  assert.ok(v3App.lastOpenedAt > v3Class.lastOpenedAt, "app example stays ahead of class example");
  assert.ok(v3Class.lastOpenedAt > v3Deck.lastOpenedAt, "class example stays ahead of deck example");

  // Offer remains cleared after restart
  srv.close();
  const restarted = await startServer({ directory, docsBase });
  assert.equal((await restarted.get("/projects")).body.examplesOffer, undefined);
});

test("(3b) Existing user with ONLY legacy v2 Timeline app (Demo) (no own project) gets offer and accept replaces cleanly", async () => {
  const directory = path.join(temp, "case3b-v2-only", "state");
  const docsBase = path.join(temp, "case3b-v2-only", "Documents", "PenEcho");
  const examplesRoot = path.join(directory, "examples");
  fs.mkdirSync(directory, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  const v2App = seedLegacyDemo(seedStore, {
    kind:"app",
    name:"Timeline app (Demo)",
    code:"timeline-app",
    root:examplesRoot,
  });
  seedStore.examples = 2;
  seedStore.save();

  const srv = await startServer({ directory, docsBase });
  const before = await srv.get("/projects");
  assert.equal(before.body.examplesOffer?.version, 3);
  assert.equal(before.body.projects.length, 1);
  assert.equal(before.body.projects[0].name, "Timeline app (Demo)");

  const accepted = await srv.post("/examples/offer", { action:"accept" });
  assert.equal(accepted.status, 200);
  assert.equal(fs.existsSync(v2App.docsPath), false);

  const afterAccept = await srv.get("/projects");
  assert.equal(afterAccept.body.examplesOffer, undefined);
  assert.equal(afterAccept.body.projects.length, 3);
  const v3App = afterAccept.body.projects.find(p => p.example === "app");
  const v3Class = afterAccept.body.projects.find(p => p.example === "class");
  const v3Deck = afterAccept.body.projects.find(p => p.example === "deck");
  assert.equal(v3App.name, "PulseBoard app (Demo)");
  assert.ok(v3App.lastOpenedAt > v3Class.lastOpenedAt);
  assert.ok(v3Class.lastOpenedAt > v3Deck.lastOpenedAt);
});

test("(4) Dismissing examplesOffer persists across server restart", async () => {
  const directory = path.join(temp, "case4-dismiss", "state");
  const docsBase = path.join(temp, "case4-dismiss", "Documents", "PenEcho");
  fs.mkdirSync(directory, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  seedStore.create({ name:"Notes", docsPath:path.join(docsBase, "Notes") });
  seedStore.examples = 2;
  seedStore.save();

  const srv = await startServer({ directory, docsBase });
  assert.equal((await srv.get("/projects")).body.examplesOffer?.version, 3);

  const dismissed = await srv.post("/examples/offer", { action:"dismiss" });
  assert.equal(dismissed.status, 200);
  assert.deepEqual(dismissed.body, { ok:true, action:"dismiss", projects:[], examplesOffer:null });

  const afterDismiss = await srv.get("/projects");
  assert.equal(afterDismiss.body.examplesOffer, undefined);
  assert.equal(afterDismiss.body.projects.length, 1);

  srv.close();
  const restarted = await startServer({ directory, docsBase });
  const afterRestart = await restarted.get("/projects");
  assert.equal(afterRestart.status, 200);
  assert.equal(afterRestart.body.examplesOffer, undefined);
  assert.equal(afterRestart.body.projects.length, 1);

  const saved = JSON.parse(fs.readFileSync(path.join(directory, "projects.json"), "utf8"));
  assert.equal(saved.examples, 3);
  assert.equal(saved.examplesPrompt, undefined);
});

test("(5) holdFolders: true GET /projects?first=1 exposes examplesOffer with zero ~/Documents reads (PE-940)", async () => {
  // Case 5a: Existing user with own project + My Canvases under docsBase updating from examples: 2
  {
    const directory = path.join(temp, "case5a-held-own", "state");
    const docsBase = path.join(temp, "case5a-held-own", "Documents", "PenEcho");
    fs.mkdirSync(directory, { recursive:true });

    const seedStore = new Store({ directory, docsBase });
    seedStore.create({ name:"Garden", docsPath:path.join(docsBase, "Garden") });
    seedStore.myCanvases({ create:true });
    seedStore.examples = 2;
    seedStore.save();

    const watch = watchLooks(docsBase);
    closing.push(() => watch.stop());
    const srv = await startServer({ directory, docsBase, holdFolders:true });

    const first = await srv.get("/projects?first=1");
    assert.equal(first.status, 200);
    assert.equal(first.body.held, true);
    assert.equal(first.body.examplesOffer?.version, 3);
    assert.equal(first.body.examplesOffer?.items?.length, 3);
    assert.equal(srv.lines.service.foldersHeld, true);
    assert.deepEqual(watch.looks, [], "zero touches to ~/Documents with own project + My Canvases under holdFolders");
    watch.stop();
  }

  // Case 5b: Existing user with ONLY My Canvases (no own project!) under docsBase updating from examples: 2
  {
    const directory = path.join(temp, "case5b-held-mycanvases-only", "state");
    const docsBase = path.join(temp, "case5b-held-mycanvases-only", "Documents", "PenEcho");
    fs.mkdirSync(directory, { recursive:true });

    const seedStore = new Store({ directory, docsBase });
    seedStore.myCanvases({ create:true });
    seedStore.examples = 2;
    seedStore.save();

    const watch = watchLooks(docsBase);
    closing.push(() => watch.stop());
    const srv = await startServer({ directory, docsBase, holdFolders:true });

    const first = await srv.get("/projects?first=1");
    assert.equal(first.status, 200);
    assert.equal(first.body.held, true);
    assert.equal(first.body.examplesOffer?.version, 3);
    assert.equal(srv.lines.service.foldersHeld, true);
    assert.deepEqual(watch.looks, [], "zero touches to ~/Documents when only My Canvases is registered under holdFolders");
    watch.stop();
  }

  // Case 5c: Fresh install under holdFolders: true auto-seeds v3 demos, firstOpen: true, examplesOffer: undefined, zero ~/Documents reads
  {
    const directory = path.join(temp, "case5c-held-fresh", "state");
    const docsBase = path.join(temp, "case5c-held-fresh", "Documents", "PenEcho");
    fs.mkdirSync(directory, { recursive:true });

    const watch = watchLooks(docsBase);
    closing.push(() => watch.stop());
    const srv = await startServer({ directory, docsBase, holdFolders:true });

    const first = await srv.get("/projects?first=1");
    assert.equal(first.status, 200);
    assert.equal(first.body.held, true);
    assert.equal(first.body.firstOpen, true);
    assert.equal(first.body.examplesOffer, undefined);
    assert.equal(first.body.projects.length, 3);
    assert.equal(srv.lines.service.foldersHeld, true);
    assert.deepEqual(watch.looks, [], "zero touches to ~/Documents on fresh install under holdFolders");
    watch.stop();
  }
});

test("POST /examples replaces stale v1/v2 demo, unarchives current v3 demo, and clears offer once all 3 current demos exist", async () => {
  const directory = path.join(temp, "case6-single-add", "state");
  const docsBase = path.join(temp, "case6-single-add", "Documents", "PenEcho");
  const examplesRoot = path.join(directory, "examples");
  fs.mkdirSync(directory, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  // Legacy v1 name (without "(Demo)")
  const v1App = seedLegacyDemo(seedStore, {
    kind:"app",
    name:"Timeline app",
    code:"timeline-app",
    root:examplesRoot,
  });
  seedStore.examples = 1;
  seedStore.save();

  const srv = await startServer({ directory, docsBase });
  assert.equal((await srv.get("/projects")).body.examplesOffer?.version, 3);

  // Adding app replaces legacy v1 Timeline app
  const addedApp = await srv.post("/examples", { kind:"app" });
  assert.equal(addedApp.status, 200);
  assert.equal(addedApp.body.project.name, "PulseBoard app (Demo)");
  assert.equal(fs.existsSync(v1App.docsPath), false, "legacy v1 Timeline app dir purged");
  assert.equal((await srv.get("/projects")).body.examplesOffer?.version, 3, "offer stays until all 3 v3 examples exist");

  // Archive app and re-add it: unarchives instead of recreating
  srv.lines.service.store.update(addedApp.body.project.id, { archived:true });
  const restored = await srv.post("/examples", { kind:"app" });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.project.id, addedApp.body.project.id);
  assert.equal(restored.body.project.archived, false);

  // Add remaining two examples individually -> offer clears automatically
  assert.equal((await srv.post("/examples", { kind:"class" })).status, 200);
  assert.equal((await srv.get("/projects")).body.examplesOffer?.version, 3);
  assert.equal((await srv.post("/examples", { kind:"deck" })).status, 200);
  assert.equal((await srv.get("/projects")).body.examplesOffer, undefined);
  assert.equal(srv.lines.service.store.examplesPrompt, 0);
});

test("examplesOfferOf respects skipFsCheck and auto-clears examplesPrompt when all 3 current demos exist on disk", () => {
  const dir = path.join(temp, "unit-offer-fs");
  const docsBase = path.join(temp, "unit-offer-fs-docs");
  fs.mkdirSync(dir, { recursive:true });
  const store = new Store({ directory:dir, docsBase });
  Examples.addExample(store, "app", { templates });
  Examples.addExample(store, "class", { templates });
  const deck = Examples.addExample(store, "deck", { templates });

  // Simulate a pending prompt while one example folder was removed on disk
  store.examplesPrompt = 3;
  store.save();
  fs.rmSync(deck.docsPath, { recursive:true, force:true });

  // With skipFsCheck: true, returns null without clearing store.examplesPrompt
  assert.equal(Examples.examplesOfferOf(store, { skipFsCheck:true }), null);
  assert.equal(store.examplesPrompt, 3);

  // With skipFsCheck: false, sees missing folder on disk and keeps returning offer
  assert.equal(Examples.examplesOfferOf(store, { skipFsCheck:false })?.version, 3);
  assert.equal(store.examplesPrompt, 3);

  // Empty folder on disk is NOT complete -> examplesOfferOf keeps returning offer
  fs.mkdirSync(deck.docsPath, { recursive:true });
  assert.equal(Examples.examplesOfferOf(store)?.version, 3);
  assert.equal(store.examplesPrompt, 3);

  // Restore actual task file on disk -> examplesOfferOf clears examplesPrompt and returns null
  fs.mkdirSync(path.join(deck.docsPath, "lines"), { recursive:true });
  fs.writeFileSync(path.join(deck.docsPath, "lines", "fy2026-strategy-deck.md"), "---\nid: Q4-1\nstatus: done\n---\n\n# Deck\n");
  assert.equal(Examples.examplesOfferOf(store), null);
  assert.equal(store.examplesPrompt, 0);
});

// ==================== Regression tests for Part 4 Review Findings (4 P0, 2 P1) ====================

test("[Finding 1a] Modified legacy demo with personal note + code file is preserved and detached, never stopped or deleted", async () => {
  const directory = path.join(temp, "reg-1a-modified-legacy", "state");
  const docsBase = path.join(temp, "reg-1a-modified-legacy", "Documents", "PenEcho");
  const examplesRoot = path.join(directory, "examples");
  fs.mkdirSync(directory, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  const now = Date.now();
  // Modified app demo: personal task note + user code file
  const modApp = seedLegacyDemo(seedStore, {
    kind:"app",
    name:"Timeline app (Demo)",
    code:"timeline-app",
    root:examplesRoot,
    lastOpenedAt:now - 10_000,
  });
  const personalNote = path.join(modApp.docsPath, "lines", "my-personal-notes.md");
  fs.writeFileSync(personalNote, "---\nid: OL-2\nstatus: ready\n---\n\n# Keep my notes\n");
  const personalCode = path.join(modApp.codePaths[0], "my-feature.js");
  fs.writeFileSync(personalCode, "export const important = 42;\n");

  // Modified class demo: edited existing legacy file with mtime > createdAt + 60_000
  const modClass = seedLegacyDemo(seedStore, {
    kind:"class",
    name:"Calculus class notes (Demo)",
    root:examplesRoot,
    lastOpenedAt:now - 120_000,
  });
  const editedLegacyLine = path.join(modClass.docsPath, "lines", "class-1-limits.md");
  fs.writeFileSync(editedLegacyLine, "---\nid: OL-1\nstatus: ready\n---\n\n# My edited calculus notes\n");
  const later = new Date(now);
  fs.utimesSync(editedLegacyLine, later, later);

  // Untouched deck demo: safe to retire
  const untouchedDeck = seedLegacyDemo(seedStore, {
    kind:"deck",
    name:"Sales review deck (Demo)",
    root:examplesRoot,
    lastOpenedAt:now - 200_000,
  });

  seedStore.examples = 2;
  seedStore.save();

  const srv = await startServer({ directory, docsBase });
  const stoppedIds = [];
  const origStopAll = srv.lines.service.stopAll.bind(srv.lines.service);
  srv.lines.service.stopAll = project => { stoppedIds.push(project.id); return origStopAll(project); };

  const accepted = await srv.post("/examples/offer", { action:"accept" });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.projects.length, 3);

  // Untouched deck was stopped and retired; modified app & class were NEVER stopped
  assert.deepEqual(stoppedIds, [untouchedDeck.id]);
  assert.equal(fs.existsSync(untouchedDeck.docsPath), false, "untouched legacy deck retired");

  // Modified legacy demos are completely preserved on disk
  assert.equal(fs.readFileSync(personalNote, "utf8").includes("Keep my notes"), true);
  assert.equal(fs.readFileSync(personalCode, "utf8"), "export const important = 42;\n");
  assert.equal(fs.readFileSync(editedLegacyLine, "utf8").includes("My edited calculus notes"), true);

  // Preserved demos stay in store.projects detached as ordinary user projects
  const saved = JSON.parse(fs.readFileSync(path.join(directory, "projects.json"), "utf8"));
  const keptApp = saved.projects.find(p => p.id === modApp.id);
  const keptClass = saved.projects.find(p => p.id === modClass.id);
  assert.ok(keptApp, "modified legacy Timeline app stays in projects");
  assert.ok(keptClass, "modified legacy Calculus notes stays in projects");
  assert.equal(keptApp.example, undefined);
  assert.equal(keptApp.exampleVersion, undefined);
  assert.equal(keptApp.exampleOwnedDirs, undefined);
  assert.equal(keptClass.example, undefined);

  // New v3 examples installed separately with exampleVersion + exampleOwnedDirs
  const v3App = saved.projects.find(p => p.example === "app");
  const v3Class = saved.projects.find(p => p.example === "class");
  const v3Deck = saved.projects.find(p => p.example === "deck");
  assert.ok(v3App && v3App.id !== modApp.id);
  assert.equal(v3App.exampleVersion, 3);
  assert.deepEqual(v3App.exampleOwnedDirs, [v3App.docsPath, v3App.codePaths[0]]);
  assert.ok(v3Class && v3Class.id !== modClass.id);
  assert.equal(v3Class.exampleVersion, 3);
  assert.ok(v3Deck && v3Deck.id !== untouchedDeck.id);
  assert.equal(v3Deck.exampleVersion, 3);
});

test("[Finding 1a-git] Modified legacy app with git user commit, extra branch, or dirty working tree is preserved", () => {
  const dir = path.join(temp, "reg-1a-git", "state");
  const docsBase = path.join(temp, "reg-1a-git", "docs");
  const root = path.join(dir, "examples");
  fs.mkdirSync(dir, { recursive:true });
  const store = new Store({ directory:dir, docsBase });
  const gitRun = (cwd, args, env = {}) => execFileSync("git", [
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...args,
  ], { cwd, encoding:"utf8", env:{ ...process.env, ...env } });

  const setupGitApp = (folderName, codeName) => {
    const p = seedLegacyDemo(store, { kind:"app", name:folderName, code:codeName, root });
    gitRun(p.codePaths[0], ["init", "-q"]);
    gitRun(p.codePaths[0], ["symbolic-ref", "HEAD", "refs/heads/main"]);
    gitRun(p.codePaths[0], ["add", "-A"]);
    gitRun(p.codePaths[0], ["-c", "user.name=PenEcho", "-c", "user.email=examples@penecho.ai", "commit", "-q", "-m", "initial"]);
    return p;
  };

  // Untouched git repo passes detector
  const clean = setupGitApp("Timeline app (Demo)", "timeline-app");
  assert.equal(Examples.isUntouchedLegacyExample(store, clean, "app", root), true);

  // User metadata customizations (renamed, pinned, favoriteFiles, defaultAgent, custom roles) fail detector
  assert.equal(Examples.isUntouchedLegacyExample(store, { ...clean, name:"My Timeline" }, "app", root), false);
  assert.equal(Examples.isUntouchedLegacyExample(store, { ...clean, pinned:true }, "app", root), false);
  assert.equal(Examples.isUntouchedLegacyExample(store, { ...clean, favoriteFiles:["lines/time-labels-overlap.md"] }, "app", root), false);
  assert.equal(Examples.isUntouchedLegacyExample(store, { ...clean, defaultAgent:"claude" }, "app", root), false);
  assert.equal(Examples.isUntouchedLegacyExample(store, { ...clean, roles:{ review:"claude" } }, "app", root), false);

  // Extra custom git branch (even pointing at an examples@penecho.ai commit) fails detector
  gitRun(clean.codePaths[0], ["branch", "my-custom-branch"]);
  assert.equal(Examples.isUntouchedLegacyExample(store, clean, "app", root), false);
  gitRun(clean.codePaths[0], ["branch", "-D", "my-custom-branch"]);
  assert.equal(Examples.isUntouchedLegacyExample(store, clean, "app", root), true);

  // Untracked file fails detector
  fs.writeFileSync(path.join(clean.codePaths[0], "draft.js"), "1;\n");
  assert.equal(Examples.isUntouchedLegacyExample(store, clean, "app", root), false);
  fs.unlinkSync(path.join(clean.codePaths[0], "draft.js"));
  assert.equal(Examples.isUntouchedLegacyExample(store, clean, "app", root), true);

  // User commit (different author email) fails detector
  fs.writeFileSync(path.join(clean.codePaths[0], "README.md"), "# User edit\n");
  gitRun(clean.codePaths[0], ["add", "-A"]);
  gitRun(clean.codePaths[0], ["-c", "user.name=Alice", "-c", "user.email=alice@example.com", "commit", "-q", "-m", "user work"]);
  assert.equal(Examples.isUntouchedLegacyExample(store, clean, "app", root), false);
});

test("[Finding 1b] Renamed current v3 demo with added code/files is NEVER treated as stale or deleted on re-add", async () => {
  const directory = path.join(temp, "reg-1b-renamed-v3", "state");
  const docsBase = path.join(temp, "reg-1b-renamed-v3", "Documents", "PenEcho");

  const srv = await startServer({ directory, docsBase });
  const initial = (await srv.get("/projects")).body.projects;
  const app = initial.find(p => p.example === "app");
  assert.ok(app);

  // Rename v3 demo and add user files to docs and code
  srv.lines.service.store.update(app.id, { name:"My PulseBoard Custom" });
  const customDoc = path.join(app.docsPath, "lines", "my-custom-task.md");
  const customCode = path.join(app.codePaths[0], "custom-work.js");
  fs.writeFileSync(customDoc, "---\nid: PU-99\nstatus: ready\n---\n\n# My work\n");
  fs.writeFileSync(customCode, "export const mine = true;\n");

  const storeApp = srv.lines.service.store.get(app.id);
  assert.equal(storeApp.exampleVersion, 3);
  assert.equal(Examples.isCurrentExample(storeApp, "app"), true);

  // Requesting the example again must keep the SAME ID, name, and user files
  const readded = await srv.post("/examples", { kind:"app" });
  assert.equal(readded.status, 200);
  assert.equal(readded.body.project.id, app.id, "renamed current v3 demo keeps same ID");
  assert.equal(readded.body.project.name, "My PulseBoard Custom", "renamed current v3 demo keeps custom name");
  assert.equal(fs.readFileSync(customDoc, "utf8").includes("My work"), true);
  assert.equal(fs.readFileSync(customCode, "utf8"), "export const mine = true;\n");
});

test("[Finding 2] Symlink inside examples/ pointing to external user project and shared codePath are NOT deleted", async () => {
  const directory = path.join(temp, "reg-2-symlink-shared", "state");
  const docsBase = path.join(temp, "reg-2-symlink-shared", "Documents", "PenEcho");
  const examplesRoot = path.join(directory, "examples");
  const externalDocs = path.join(temp, "reg-2-symlink-shared", "external-user-docs");
  const externalCode = path.join(temp, "reg-2-symlink-shared", "external-user-code");
  const externalNested = path.join(temp, "reg-2-symlink-shared", "external-nested", "inner");
  fs.mkdirSync(examplesRoot, { recursive:true });
  fs.mkdirSync(externalDocs, { recursive:true });
  fs.mkdirSync(externalCode, { recursive:true });
  fs.mkdirSync(externalNested, { recursive:true });
  fs.writeFileSync(path.join(externalDocs, "secret.txt"), "external docs");
  fs.writeFileSync(path.join(externalCode, "secret.js"), "external code");
  fs.writeFileSync(path.join(externalNested, "secret.txt"), "nested external");

  // 2a: Direct leaf symlink and intermediate symlink inside examples/
  const leafLink = path.join(examplesRoot, "Timeline app (Demo)");
  const parentLink = path.join(examplesRoot, "link-parent");
  const codeLink = path.join(examplesRoot, "timeline-app");
  fs.symlinkSync(externalDocs, leafLink);
  fs.symlinkSync(path.dirname(externalNested), parentLink);
  fs.symlinkSync(externalCode, codeLink);

  Examples.purgeOwnedExampleDirs(
    { directory, projects:[] },
    {
      id:"psym",
      example:"app",
      docsPath:leafLink,
      codePaths:[codeLink, path.join(parentLink, "inner")],
    },
    examplesRoot,
  );
  assert.equal(fs.readFileSync(path.join(externalDocs, "secret.txt"), "utf8"), "external docs");
  assert.equal(fs.readFileSync(path.join(externalCode, "secret.js"), "utf8"), "external code");
  assert.equal(fs.readFileSync(path.join(externalNested, "secret.txt"), "utf8"), "nested external");
  assert.equal(fs.lstatSync(leafLink).isSymbolicLink(), true, "leaf symlink itself is not removed");
  assert.equal(fs.lstatSync(codeLink).isSymbolicLink(), true, "code symlink itself is not removed");

  // 2b: Shared codePath + non-owned extra folder inside examples/ via HTTP DELETE /projects/:id
  const srvDir = path.join(temp, "reg-2-http", "state");
  const srvDocs = path.join(temp, "reg-2-http", "Documents", "PenEcho");
  const srv = await startServer({ directory:srvDir, docsBase:srvDocs });
  const store = srv.lines.service.store;
  const app = store.projects.find(p => p.example === "app");
  assert.ok(app);
  const sharedCode = app.codePaths[0];
  const extraInExamples = path.join(srvDir, "examples", "user-extra-code");
  fs.mkdirSync(extraInExamples, { recursive:true });
  fs.writeFileSync(path.join(extraInExamples, "keep.js"), "keep");
  store.update(app.id, { addCodePath:extraInExamples });

  // Register a second user project sharing the example's codePath
  const other = store.create({ name:"My App", docsPath:path.join(srvDocs, "My App"), codePath:sharedCode });
  assert.ok(other);

  const delRes = await fetch(`${srv.base}/projects/${encodeURIComponent(app.id)}`, { method:"DELETE" });
  assert.equal(delRes.status, 200);
  assert.equal(fs.existsSync(app.docsPath), false, "unshared owned example docsPath is cleaned up");
  assert.equal(fs.existsSync(sharedCode), true, "codePath shared with another project is NOT deleted");
  assert.equal(fs.existsSync(path.join(sharedCode, "README.md")), true);
  assert.equal(fs.existsSync(path.join(extraInExamples, "keep.js")), true, "non-owned folder inside examples/ is NOT deleted");
});

test("[Finding 3] Failed upgrade due to simulated copy/registration error leaves ALL original legacy demos intact", async () => {
  // 3a: Simulated template copy error on app (last kind in acceptExamplesOffer)
  {
    const directory = path.join(temp, "reg-3a-copy-fail", "state");
    const docsBase = path.join(temp, "reg-3a-copy-fail", "Documents", "PenEcho");
    const examplesRoot = path.join(directory, "examples");
    const brokenTemplates = makeFixtureTemplates(path.join(temp, "reg-3a-broken-tpl"));
    // Remove app docs template so deck & class stage fine while app fails
    fs.rmSync(path.join(brokenTemplates, "app", "docs"), { recursive:true, force:true });

    fs.mkdirSync(directory, { recursive:true });
    const seedStore = new Store({ directory, docsBase });
    const v2App = seedLegacyDemo(seedStore, { kind:"app", name:"Timeline app (Demo)", code:"timeline-app", root:examplesRoot });
    const v2Class = seedLegacyDemo(seedStore, { kind:"class", name:"Calculus class notes (Demo)", root:examplesRoot });
    seedStore.examples = 2;
    seedStore.save();

    const srv = await startServer({ directory, docsBase, exampleOptions:{ templates:brokenTemplates } });
    const stoppedIds = [];
    const origStopAll = srv.lines.service.stopAll.bind(srv.lines.service);
    srv.lines.service.stopAll = project => { stoppedIds.push(project.id); return origStopAll(project); };

    const res = await srv.post("/examples/offer", { action:"accept" });
    assert.ok(res.status >= 400, "accept must fail when template copy fails");
    assert.deepEqual(stoppedIds, [], "service.stopAll must not run on failed upgrade");

    // ALL original legacy demos remain intact in store and on disk
    assert.equal(fs.existsSync(path.join(v2App.docsPath, "lines", "time-labels-overlap.md")), true);
    assert.equal(fs.existsSync(path.join(v2App.codePaths[0], "README.md")), true);
    assert.equal(fs.existsSync(path.join(v2Class.docsPath, "lines", "class-1-limits.md")), true);
    assert.equal(srv.lines.service.store.projects.length, 2);
    assert.equal(srv.lines.service.store.examplesPrompt, 3);
    assert.equal((await srv.get("/projects")).body.examplesOffer?.version, 3);

    // No staging or partial v3 dirs left behind
    const rootEntries = fs.readdirSync(examplesRoot);
    assert.equal(rootEntries.some(n => n.startsWith(".staging-")), false, "staging dirs cleaned up");
    assert.equal(rootEntries.includes("Q4 Strategy Deck (Demo)"), false, "earlier kind not promoted on later staging failure");
  }

  // 3b: Simulated registration failure partway through promotion rolls back earlier promoted kind
  {
    const directory = path.join(temp, "reg-3b-reg-fail", "state");
    const docsBase = path.join(temp, "reg-3b-reg-fail", "Documents", "PenEcho");
    const examplesRoot = path.join(directory, "examples");
    fs.mkdirSync(directory, { recursive:true });
    const store = new Store({ directory, docsBase });
    const v2Deck = seedLegacyDemo(store, { kind:"deck", name:"Sales review deck (Demo)", root:examplesRoot });
    const v2App = seedLegacyDemo(store, { kind:"app", name:"Timeline app (Demo)", code:"timeline-app", root:examplesRoot });
    store.examples = 2;
    store.examplesPrompt = 3;
    store.save();

    let regCalls = 0;
    const origRegister = store.registerPreparedProject.bind(store);
    store.registerPreparedProject = args => {
      regCalls++;
      if (regCalls === 2) throw new Error("Simulated registration crash");
      return origRegister(args);
    };

    assert.throws(() => Examples.acceptExamplesOffer(store, { templates }), /Simulated registration crash/);

    // First promoted kind was rolled back, legacy demos & prompt are 100% intact
    assert.equal(fs.existsSync(path.join(examplesRoot, "Q4 Strategy Deck (Demo)")), false, "rolled back 1st promoted dir");
    assert.equal(fs.existsSync(path.join(v2Deck.docsPath, "lines", "q3-sales-review-deck.md")), true);
    assert.equal(fs.existsSync(path.join(v2App.docsPath, "lines", "time-labels-overlap.md")), true);
    assert.equal(store.projects.length, 2);
    assert.equal(store.examplesPrompt, 3);
    assert.equal(fs.readdirSync(examplesRoot).some(n => n.startsWith(".staging-")), false);
  }
});

test("[Finding 4] Ordinary user project at default v3 destination stays user project; v3 demo installs in separate clean dir", async () => {
  const directory = path.join(temp, "reg-4-occupied-dest", "state");
  const docsBase = path.join(temp, "reg-4-occupied-dest", "Documents", "PenEcho");
  const examplesRoot = path.join(directory, "examples");
  fs.mkdirSync(examplesRoot, { recursive:true });

  const seedStore = new Store({ directory, docsBase });
  // Ordinary user project placed at default v3 deck destination
  const userDeckDir = path.join(examplesRoot, "Q4 Strategy Deck (Demo)");
  const userDeck = seedStore.create({ name:"Q4 Strategy Deck (Demo)", docsPath:userDeckDir });
  const userTask = path.join(userDeckDir, "lines", "my-board-prep.md");
  fs.writeFileSync(userTask, "---\nid: Q4-1\nstatus: ready\n---\n\n# Real board prep\n");

  // Unrelated folder occupying default v3 app code destination
  const occupiedCodeDir = path.join(examplesRoot, "pulseboard-app");
  fs.mkdirSync(occupiedCodeDir, { recursive:true });
  fs.writeFileSync(path.join(occupiedCodeDir, "precious.js"), "export const keep = 1;\n");

  seedStore.examples = 2;
  seedStore.save();

  // Direct registerPreparedProject must refuse adopting existing user project
  assert.throws(
    () => seedStore.registerPreparedProject({ name:"Q4 Strategy Deck (Demo)", docsPath:userDeckDir }),
    err => err.code === "PROJECT_EXISTS" && err.status === 409,
  );

  const srv = await startServer({ directory, docsBase });
  const accepted = await srv.post("/examples/offer", { action:"accept" });
  assert.equal(accepted.status, 200);

  const store = srv.lines.service.store;
  const keptUser = store.get(userDeck.id);
  assert.equal(keptUser.example, undefined, "ordinary user project must NEVER be relabelled as an example");
  assert.equal(keptUser.docsPath, userDeckDir);
  assert.equal(fs.readFileSync(userTask, "utf8").includes("Real board prep"), true);

  const v3Deck = store.projects.find(p => p.example === "deck");
  assert.ok(v3Deck && v3Deck.id !== userDeck.id);
  assert.equal(v3Deck.name, "Q4 Strategy Deck (Demo)");
  assert.equal(v3Deck.docsPath, path.join(examplesRoot, "Q4 Strategy Deck (Demo) 2"));
  assert.deepEqual(v3Deck.exampleOwnedDirs, [v3Deck.docsPath]);
  assert.equal(fs.existsSync(path.join(v3Deck.docsPath, "lines", "fy2026-strategy-deck.md")), true);

  const v3App = store.projects.find(p => p.example === "app");
  assert.ok(v3App);
  assert.equal(v3App.codePaths[0], path.join(examplesRoot, "pulseboard-app-2"));
  assert.equal(fs.readFileSync(path.join(occupiedCodeDir, "precious.js"), "utf8"), "export const keep = 1;\n");

  // Deleting the new v3 deck only removes the suffixed dir, leaving the ordinary user project intact
  const del = await fetch(`${srv.base}/projects/${encodeURIComponent(v3Deck.id)}`, { method:"DELETE" });
  assert.equal(del.status, 200);
  assert.equal(fs.existsSync(v3Deck.docsPath), false);
  assert.equal(fs.readFileSync(userTask, "utf8").includes("Real board prep"), true);
});

test("[Finding 5] Simulated template failure during fresh install and upgrade leaves zero empty project and recovers cleanly", async () => {
  // 5a: store.reload() resets this.examples when removed from projects.json
  {
    const dir = path.join(temp, "reg-5a-reload");
    const docsBase = path.join(temp, "reg-5a-reload-docs");
    fs.mkdirSync(dir, { recursive:true });
    const st = new Store({ directory:dir, docsBase });
    st.examples = 3;
    st.save();
    assert.equal(st.examples, 3);
    fs.writeFileSync(path.join(dir, "projects.json"), JSON.stringify({ version:1, projects:[] }));
    st.reload();
    assert.equal(st.examples, 0, "reload() resets examples to 0 when omitted from projects.json");
  }

  // 5b: Fresh install fails on app template -> zero empty project, examples === 0, prompt === 3 -> restart under holdFolders recovers with zero ~/Documents reads
  {
    const directory = path.join(temp, "reg-5b-fresh-recover", "state");
    const docsBase = path.join(temp, "reg-5b-fresh-recover", "Documents", "PenEcho");
    const brokenTemplates = makeFixtureTemplates(path.join(temp, "reg-5b-broken-tpl"));
    fs.rmSync(path.join(brokenTemplates, "app", "docs"), { recursive:true, force:true });

    const srv1 = await startServer({ directory, docsBase, holdFolders:true, exampleOptions:{ templates:brokenTemplates } });
    const first = await srv1.get("/projects?first=1");
    assert.equal(first.status, 200);
    assert.equal(first.body.projects.length, 2, "only the 2 valid examples registered; failed app left no empty project");
    assert.equal(first.body.projects.some(p => p.example === "app"), false);
    assert.equal(fs.existsSync(path.join(directory, "examples", "PulseBoard app (Demo)")), false);
    assert.equal(first.body.examplesOffer?.version, 3, "failed fresh install leaves offer pending");
    const saved1 = JSON.parse(fs.readFileSync(path.join(directory, "projects.json"), "utf8"));
    assert.equal(saved1.examples, undefined, "store.examples stays 0 until all 3 validate");
    assert.equal(saved1.examplesPrompt, 3);
    srv1.close();

    // Restart with repaired templates under holdFolders: true -> auto-completes missing app with zero ~/Documents reads
    const watch = watchLooks(docsBase);
    closing.push(() => watch.stop());
    const srv2 = await startServer({ directory, docsBase, holdFolders:true, exampleOptions:{ templates } });
    const second = await srv2.get("/projects?first=1");
    assert.equal(second.status, 200);
    assert.equal(second.body.projects.length, 3, "restart automatically completed missing example");
    assert.equal(second.body.examplesOffer, undefined, "offer cleared once all 3 validate");
    assert.equal(second.body.firstOpen, true);
    assert.deepEqual(watch.looks, [], "PE-940 zero ~/Documents reads on retryable fresh install restart");
    watch.stop();

    const saved2 = JSON.parse(fs.readFileSync(path.join(directory, "projects.json"), "utf8"));
    assert.equal(saved2.examples, 3);
    assert.equal(saved2.examplesPrompt, undefined);
  }

  // 5c: Failed acceptExamplesOffer recovers on retry once templates are fixed
  {
    const directory = path.join(temp, "reg-5c-accept-recover", "state");
    const docsBase = path.join(temp, "reg-5c-accept-recover", "Documents", "PenEcho");
    const brokenTemplates = makeFixtureTemplates(path.join(temp, "reg-5c-broken-tpl"));
    fs.rmSync(path.join(brokenTemplates, "deck", "docs", "lines", "fy2026-strategy-deck.md"));
    fs.mkdirSync(directory, { recursive:true });
    const seedStore = new Store({ directory, docsBase });
    seedStore.create({ name:"Garden", docsPath:path.join(docsBase, "Garden") });
    seedStore.examples = 2;
    seedStore.save();

    const srv1 = await startServer({ directory, docsBase, exampleOptions:{ templates:brokenTemplates } });
    const failed = await srv1.post("/examples/offer", { action:"accept" });
    assert.ok(failed.status >= 400);
    assert.equal(srv1.lines.service.store.projects.length, 1, "no empty demo project registered on failed accept");
    assert.equal(srv1.lines.service.store.examplesPrompt, 3);
    srv1.close();

    const srv2 = await startServer({ directory, docsBase, exampleOptions:{ templates } });
    const retried = await srv2.post("/examples/offer", { action:"accept" });
    assert.equal(retried.status, 200);
    assert.equal(retried.body.projects.length, 3);
    assert.equal((await srv2.get("/projects")).body.examplesOffer, undefined);
    assert.equal(srv2.lines.service.store.examples, 3);
    assert.equal(srv2.lines.service.store.examplesPrompt, 0);
  }
});

test("[Finding 6] Dismissed offer returns 409 on accept without touching legacy demos; examples: false returns 404", async () => {
  // 6a: Dismiss then accept returns 409 and never mutates legacy demos
  {
    const directory = path.join(temp, "reg-6a-dismiss-accept", "state");
    const docsBase = path.join(temp, "reg-6a-dismiss-accept", "Documents", "PenEcho");
    const examplesRoot = path.join(directory, "examples");
    fs.mkdirSync(directory, { recursive:true });

    const seedStore = new Store({ directory, docsBase });
    const v2App = seedLegacyDemo(seedStore, { kind:"app", name:"Timeline app (Demo)", code:"timeline-app", root:examplesRoot });
    seedStore.examples = 2;
    seedStore.save();

    const srv = await startServer({ directory, docsBase });
    const stoppedIds = [];
    const origStopAll = srv.lines.service.stopAll.bind(srv.lines.service);
    srv.lines.service.stopAll = project => { stoppedIds.push(project.id); return origStopAll(project); };

    assert.equal((await srv.post("/examples/offer", { action:"dismiss" })).status, 200);

    // Repeat dismiss is idempotent 200 without error
    const dismissAgain = await srv.post("/examples/offer", { action:"dismiss" });
    assert.equal(dismissAgain.status, 200);
    assert.deepEqual(dismissAgain.body, { ok:true, action:"dismiss", projects:[], examplesOffer:null });

    // Accept after dismiss returns 409 OFFER_NOT_PENDING and leaves legacy demo untouched
    const acceptAfterDismiss = await srv.post("/examples/offer", { action:"accept" });
    assert.equal(acceptAfterDismiss.status, 409);
    assert.equal(acceptAfterDismiss.body.code, "OFFER_NOT_PENDING");
    assert.deepEqual(stoppedIds, [], "service.stopAll must not run when offer is not pending");
    assert.equal(fs.existsSync(path.join(v2App.docsPath, "lines", "time-labels-overlap.md")), true);
    assert.equal(srv.lines.service.store.projects.length, 1);

    // Direct acceptExamplesOffer also enforces 409 OFFER_NOT_PENDING
    assert.throws(
      () => Examples.acceptExamplesOffer(srv.lines.service.store, { templates }),
      err => err.code === "OFFER_NOT_PENDING" && err.status === 409,
    );
  }

  // 6b: examples: false returns 404 EXAMPLES_DISABLED on offer endpoint and never mutates legacy demos
  {
    const directory = path.join(temp, "reg-6b-disabled", "state");
    const docsBase = path.join(temp, "reg-6b-disabled", "Documents", "PenEcho");
    const examplesRoot = path.join(directory, "examples");
    fs.mkdirSync(directory, { recursive:true });

    const seedStore = new Store({ directory, docsBase });
    const v2App = seedLegacyDemo(seedStore, { kind:"app", name:"Timeline app (Demo)", code:"timeline-app", root:examplesRoot });
    seedStore.examples = 2;
    seedStore.examplesPrompt = 3;
    seedStore.save();

    const srv = await startServer({ directory, docsBase, examples:false });
    const acceptRes = await srv.post("/examples/offer", { action:"accept" });
    assert.equal(acceptRes.status, 404);
    assert.equal(acceptRes.body.code, "EXAMPLES_DISABLED");

    const dismissRes = await srv.post("/examples/offer", { action:"dismiss" });
    assert.equal(dismissRes.status, 404);
    assert.equal(dismissRes.body.code, "EXAMPLES_DISABLED");

    // Legacy demo and store state completely untouched
    assert.equal(fs.existsSync(path.join(v2App.docsPath, "lines", "time-labels-overlap.md")), true);
    assert.equal(srv.lines.service.store.examplesPrompt, 3);
  }
});

test("Existing 3-task v3 PulseBoard app (Demo) is recognized as current v3, reused/unarchived without duplication, while fresh installs require all 4 tasks", async () => {
  const dropClockTask = app => {
    fs.rmSync(path.join(app.docsPath, "lines", "draw-a-clock-on-canvas.md"));
  };

  // (a) hasAllCurrentExamples returns true and examplesOfferOf clears examplesPrompt once all 3 v3 examples exist
  {
    const dir = path.join(temp, "reg-v3-3task-a", "state");
    const docsBase = path.join(temp, "reg-v3-3task-a", "Documents", "PenEcho");
    fs.mkdirSync(dir, { recursive:true });
    const store = new Store({ directory:dir, docsBase });
    const app = Examples.addExample(store, "app", { templates });
    Examples.addExample(store, "class", { templates });
    Examples.addExample(store, "deck", { templates });
    dropClockTask(app);

    assert.equal(fs.readdirSync(path.join(app.docsPath, "lines")).filter(f => f.endsWith(".md")).length, 3);
    assert.equal(Examples.VERSION, 3);
    assert.equal(Examples.EXAMPLES.app.lines, 4);
    assert.equal(Examples.EXAMPLES.app.minLines, 3);
    assert.equal(Examples.EXAMPLES.app.meta, "Code & workflows · 4 tasks");
    assert.equal(Examples.hasCurrentExampleFiles(app, "app"), true);
    assert.equal(Examples.hasCurrentExampleFiles(app, "app", { exact:true }), false);

    store.examplesPrompt = 3;
    store.save();

    assert.equal(Examples.hasAllCurrentExamples(store), true);
    assert.equal(Examples.examplesOfferOf(store), null);
    assert.equal(store.examplesPrompt, 0);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "projects.json"), "utf8"));
    assert.equal(saved.examplesPrompt, undefined);
  }

  // (b) POST /examples { kind: "app" } when archived or renamed reuses/unarchives the same project with zero detachment or duplicate
  {
    const directory = path.join(temp, "reg-v3-3task-b", "state");
    const docsBase = path.join(temp, "reg-v3-3task-b", "Documents", "PenEcho");
    const examplesRoot = path.join(directory, "examples");
    fs.mkdirSync(directory, { recursive:true });
    const seedStore = new Store({ directory, docsBase });
    const existingApp = Examples.addExample(seedStore, "app", { templates });
    dropClockTask(existingApp);
    seedStore.update(existingApp.id, { archived:true });
    seedStore.examples = 3;
    seedStore.save();

    const srv = await startServer({ directory, docsBase });

    const unarchived = await srv.post("/examples", { kind:"app" });
    assert.equal(unarchived.status, 200);
    assert.equal(unarchived.body.project.id, existingApp.id);
    assert.equal(unarchived.body.project.docsPath, existingApp.docsPath);
    assert.equal(unarchived.body.project.name, "PulseBoard app (Demo)");
    assert.equal(unarchived.body.project.archived, false);
    assert.equal(srv.lines.service.store.projects.length, 1);
    assert.equal(srv.lines.service.store.projects[0].example, "app");
    assert.equal(srv.lines.service.store.projects[0].exampleVersion, 3);

    srv.lines.service.store.update(existingApp.id, { name:"My 3-Task PulseBoard" });
    const renamed = await srv.post("/examples", { kind:"app" });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.project.id, existingApp.id);
    assert.equal(renamed.body.project.docsPath, existingApp.docsPath);
    assert.equal(renamed.body.project.name, "My 3-Task PulseBoard");
    assert.equal(srv.lines.service.store.projects.length, 1);
    assert.equal(srv.lines.service.store.projects[0].example, "app");
    assert.equal(srv.lines.service.store.projects[0].exampleVersion, 3);

    srv.lines.service.store.update(existingApp.id, { archived:true });
    const archivedAndRenamed = await srv.post("/examples", { kind:"app" });
    assert.equal(archivedAndRenamed.status, 200);
    assert.equal(archivedAndRenamed.body.project.id, existingApp.id);
    assert.equal(archivedAndRenamed.body.project.docsPath, existingApp.docsPath);
    assert.equal(archivedAndRenamed.body.project.name, "My 3-Task PulseBoard");
    assert.equal(archivedAndRenamed.body.project.archived, false);
    assert.equal(srv.lines.service.store.projects.length, 1);
    assert.deepEqual(
      fs.readdirSync(examplesRoot).filter(name => name.startsWith("PulseBoard")),
      ["PulseBoard app (Demo)"],
    );
  }

  // (c) Accepting a pending examplesOffer while a 3-task v3 PulseBoard already exists reuses it and installs only class & deck
  {
    const directory = path.join(temp, "reg-v3-3task-c", "state");
    const docsBase = path.join(temp, "reg-v3-3task-c", "Documents", "PenEcho");
    const examplesRoot = path.join(directory, "examples");
    fs.mkdirSync(directory, { recursive:true });
    const seedStore = new Store({ directory, docsBase });
    const existingApp = Examples.addExample(seedStore, "app", { templates });
    dropClockTask(existingApp);
    seedStore.examples = 2;
    seedStore.save();

    const srv = await startServer({ directory, docsBase });
    const before = await srv.get("/projects");
    assert.equal(before.status, 200);
    assert.equal(before.body.projects.length, 1);
    assert.equal(before.body.examplesOffer?.version, 3);

    const accepted = await srv.post("/examples/offer", { action:"accept" });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.ok, true);
    assert.equal(accepted.body.examplesOffer, null);
    assert.equal(accepted.body.projects.length, 3);

    const after = await srv.get("/projects");
    assert.equal(after.status, 200);
    assert.equal(after.body.examplesOffer, undefined);
    assert.equal(after.body.projects.length, 3);
    assert.equal(after.body.projects.filter(p => p.example === "app").length, 1);

    const reusedApp = srv.lines.service.store.projects.find(p => p.example === "app");
    assert.ok(reusedApp);
    assert.equal(reusedApp.id, existingApp.id);
    assert.equal(reusedApp.docsPath, existingApp.docsPath);
    assert.equal(reusedApp.name, "PulseBoard app (Demo)");
    assert.equal(reusedApp.exampleVersion, 3);
    assert.ok(after.body.projects.some(p => p.example === "class" && p.name === "College Math & Physics (Demo)"));
    assert.ok(after.body.projects.some(p => p.example === "deck" && p.name === "Q4 Strategy Deck (Demo)"));
    assert.equal(fs.existsSync(path.join(examplesRoot, "PulseBoard app (Demo) 2")), false);
    assert.equal(fs.existsSync(path.join(examplesRoot, "pulseboard-app-2")), false);
    assert.equal(fs.existsSync(path.join(existingApp.docsPath, "lines", "draw-a-clock-on-canvas.md")), false);
  }

  // (d) Fresh install from a broken 3-task app template still fails validation (exact 4 tasks required),
  //     and an empty or 2-task existing app dir still fails hasCurrentExampleFiles
  {
    const brokenTemplates = makeFixtureTemplates(path.join(temp, "reg-v3-3task-d-tpl"));
    fs.rmSync(path.join(brokenTemplates, "app", "docs", "lines", "draw-a-clock-on-canvas.md"));

    const freshDir = path.join(temp, "reg-v3-3task-d-fresh", "state");
    const freshDocs = path.join(temp, "reg-v3-3task-d-fresh", "Documents", "PenEcho");
    fs.mkdirSync(freshDir, { recursive:true });
    const freshStore = new Store({ directory:freshDir, docsBase:freshDocs });

    assert.throws(
      () => Examples.addExample(freshStore, "app", { templates:brokenTemplates }),
      err => err.code === "EXAMPLE_INVALID" && err.status === 500,
    );
    assert.equal(freshStore.projects.length, 0);
    assert.equal(fs.existsSync(path.join(freshDir, "examples", "PulseBoard app (Demo)")), false);

    const edgeDir = path.join(temp, "reg-v3-3task-d-edge", "state");
    const edgeDocs = path.join(temp, "reg-v3-3task-d-edge", "Documents", "PenEcho");
    fs.mkdirSync(edgeDir, { recursive:true });
    const edgeStore = new Store({ directory:edgeDir, docsBase:edgeDocs });
    const app = Examples.addExample(edgeStore, "app", { templates });
    Examples.addExample(edgeStore, "class", { templates });
    Examples.addExample(edgeStore, "deck", { templates });
    edgeStore.examplesPrompt = 3;
    edgeStore.save();

    // 2 tasks remaining -> fails hasCurrentExampleFiles
    dropClockTask(app);
    fs.rmSync(path.join(app.docsPath, "lines", "incident-alert-rules.md"));
    assert.equal(Examples.hasCurrentExampleFiles(app, "app"), false);
    assert.equal(Examples.hasCurrentExampleFiles(app, "app", { exact:true }), false);
    assert.equal(Examples.hasAllCurrentExamples(edgeStore), false);
    assert.equal(Examples.examplesOfferOf(edgeStore)?.version, 3);
    assert.equal(edgeStore.examplesPrompt, 3);

    // 0 tasks remaining (empty lines/) -> fails hasCurrentExampleFiles
    fs.rmSync(path.join(app.docsPath, "lines", "status-dashboard-design.md"));
    fs.rmSync(path.join(app.docsPath, "lines", "latency-p95-spike-bug.md"));
    assert.equal(Examples.hasCurrentExampleFiles(app, "app"), false);
    assert.equal(Examples.hasCurrentExampleFiles(app, "app", { exact:true }), false);
    assert.equal(Examples.hasAllCurrentExamples(edgeStore), false);
    assert.equal(Examples.examplesOfferOf(edgeStore)?.version, 3);
    assert.equal(edgeStore.examplesPrompt, 3);
  }
});
