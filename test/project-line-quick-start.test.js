"use strict";
require("./helpers/safety.js");
// Quick Start (#start) and Quick Lines: standalone Lines without a project stored in PenEcho's own state folder.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test, after } = require("node:test");
const { parseHTML } = require("./helpers/dom.js");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createProjectLines } = require("../src/server/project-lines/http.js");
const { seedExamples } = require("../src/server/project-lines/examples.js");
const { buildInstructions, buildPrompt } = require("../src/server/project-lines/service.js");
const { hasOwnProjects } = require("../desktop/startup-route.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-quick-lines-"));
const servers = [];
after(() => {
  for (const { server, lines } of servers) { server.close(); lines.close(); }
  fs.rmSync(temp, { recursive:true, force:true });
});

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label = "condition", ms = 15000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(25);
  }
}

// Stand-in agent capturing workdir + prompt/instructions so we can assert standalone Line behavior.
const agentScript = path.join(temp, "quick-agent.js");
const capturedFile = path.join(temp, "captured.json");
fs.writeFileSync(agentScript, `
const fs = require("fs");
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  fs.writeFileSync(${JSON.stringify(capturedFile)}, JSON.stringify({
    cwd: process.cwd(),
    docs: process.env.PENECHO_DOCS_FOLDER || "",
    prompt,
    instructions: process.env.TEST_INSTRUCTIONS || "",
  }));
  const say = o => console.log(JSON.stringify(o));
  say({ type:"system", subtype:"init", session_id:"sess-quick-1" });
  say({ type:"assistant", message:{ content:[{ type:"text", text:"Done from standalone Line.\\n<!-- penecho: title=\\"Quick brainstorm note\\" -->" }] } });
  say({ type:"result", subtype:"success", is_error:false, result:"Done from standalone Line.\\n<!-- penecho: title=\\"Quick brainstorm note\\" -->", session_id:"sess-quick-1" });
});
`);

const makeAgents = () => createAgents({
  env:{ PATH:"" },
  extra:{
    fake:{
      name:"Fake", mono:"Fk", color:"#2563eb", role:"Build",
      resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
      command:(launch, { workdir, instructions }) => ({
        command:launch.command,
        args:launch.prefixArgs,
        cwd:workdir,
        stdin:true,
        env:{ ...process.env, TEST_INSTRUCTIONS:instructions || "" },
      }),
    },
  },
});

let counter = 0;
async function setup({ holdFolders = false } = {}) {
  const stateDir = path.join(temp, `state-${++counter}`);
  const directory = path.join(stateDir, "project-lines");
  const docsBase = path.join(temp, `docs-${counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({
    directory,
    agents:makeAgents(),
    holdFolders,
    serviceOptions:{ autoWatch:false, docsBase },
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
    if (!await lines.handle(req, res, new URL(req.url, "http://x"))) { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  servers.push({ server, lines });
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const call = async (method, route, body) => {
    const res = await fetch(`${base}${route}`, {
      method,
      ...(body !== undefined ? { headers:{ "content-type":"application/json" }, body:JSON.stringify(body) } : {}),
    });
    return { status:res.status, ...await res.json() };
  };
  return {
    stateDir, directory, docsBase, lines, service:lines.service,
    get:route => call("GET", route),
    post:(route, body = {}) => call("POST", route, body),
    patch:(route, body = {}) => call("PATCH", route, body),
    del:route => call("DELETE", route),
  };
}

test("Quick Lines is created lazily inside PenEcho state dir, separate from My Canvases and ~/Documents", async () => {
  const { stateDir, directory, docsBase, get, post, patch, del, service } = await setup();

  // Before any quick line is started: no quick-lines container exists on disk or in /projects,
  // while /projects reports the real storage path for this server (CLI or Electron userData).
  const initial = await get("/projects");
  assert.equal(initial.status, 200);
  assert.equal(initial.quickLines, "");
  assert.equal(initial.quickLinesPath, path.join(directory, "quick-lines"));
  assert.equal(initial.firstOpen, true);
  assert.equal(fs.existsSync(path.join(directory, "quick-lines")), false);
  assert.equal(hasOwnProjects(stateDir), false);

  // Lazy creation via POST /quick-lines.
  const created = await post("/quick-lines");
  assert.equal(created.status, 200);
  assert.equal(created.project.quickLines, true);
  assert.equal(created.project.myCanvases, false);
  assert.equal(created.project.name, "Quick Lines");
  const expectedDir = path.join(directory, "quick-lines");
  assert.equal(fs.realpathSync(created.project.docsPath), fs.realpathSync(expectedDir));
  assert.ok(!created.project.docsPath.startsWith(docsBase), "must stay out of ~/Documents/PenEcho");

  // Layout 2 with mode-specific agent help, but no MEMORY.md or topics/.
  assert.equal(fs.existsSync(path.join(expectedDir, "MEMORY.md")), false);
  assert.equal(fs.existsSync(path.join(expectedDir, "topics")), false);
  assert.equal(fs.existsSync(path.join(expectedDir, "lines")), true);
  assert.equal(fs.existsSync(path.join(expectedDir, ".penecho", require("../src/server/project-lines/agent-help.js").nameFor())), true);

  // Store flags and protections.
  const record = service.store.quickLines({ create:false });
  assert.equal(record.follow, false);
  assert.equal(record.projectMemory, false);
  assert.equal(record.projectTopics, false);
  assert.equal(record.prefix, "QL");
  assert.equal(hasOwnProjects(stateDir), true, "desktop startup opens Projects shell once Quick Lines exists");

  const archRes = await patch(`/projects/${record.id}`, { archived:true });
  assert.equal(archRes.status, 400);
  assert.equal(archRes.code, "KEPT");

  const codeRes = await patch(`/projects/${record.id}`, { codePath:temp });
  assert.equal(codeRes.status, 400);
  assert.equal(codeRes.code, "KEPT");

  const delRes = await del(`/projects/${record.id}`);
  assert.equal(delRes.status, 400);
  assert.equal(delRes.code, "KEPT");

  const followRes = await patch(`/projects/${record.id}`, { follow:true });
  assert.equal(followRes.status, 200);
  assert.equal(service.store.quickLines({ create:false }).follow, false, "follow remains disabled");

  // Examples still seed if only Quick Lines exists (user has no personal projects yet).
  const seeded = seedExamples(service.store);
  assert.equal(seeded.length, 3);
});

test("Quick Lines is readable while desktop folders are held (zero Documents TCC prompt)", async () => {
  const { directory, get, service } = await setup({ holdFolders:true });
  const q = service.store.quickLines();
  const res = await get("/projects?first=1");
  assert.equal(res.status, 200);
  assert.equal(res.quickLines, q.id);
  const summary = res.projects.find(p => p.id === q.id);
  assert.equal(summary.quickLines, true);
  assert.equal(summary.missing, false);
  assert.equal(service.foldersHeld, true, "reading Quick Lines in state dir does not open held folders");
  assert.equal(fs.realpathSync(summary.docsPath), fs.realpathSync(path.join(directory, "quick-lines")));
});

test("starting and running a standalone Line uses standalone instructions and can move into a project", async () => {
  const { docsBase, get, post, service } = await setup();

  // Write directly to alias `quick-lines` (auto-creates container lazily).
  const unsent = await post("/projects/quick-lines/unsent", { text:"Draft an outline for my weekend trip" });
  assert.equal(unsent.status, 200);
  assert.ok(unsent.slug);
  assert.ok(unsent.step);

  const listAfterCreate = await get("/projects");
  assert.ok(!listAfterCreate.firstOpen, "firstOpen clears once a standalone Line exists");
  const quick = service.store.quickLines({ create:false });
  assert.ok(quick);

  // Run the standalone Line with the fake agent.
  const run = await post(`/projects/${quick.id}/topics/${encodeURIComponent(unsent.slug)}/run-unsent`, {
    step:unsent.step,
    agent:"fake",
  });
  assert.equal(run.status, 200);

  await until(async () => {
    const st = await get(`/projects/${quick.id}/state`);
    const line = st.lines?.find(l => l.slug === unsent.slug);
    return line && !line.running && line.stations?.some(s => s.kind === "work" && s.state === "done");
  }, "standalone Line work completion");

  const captured = JSON.parse(fs.readFileSync(capturedFile, "utf8"));
  assert.equal(fs.realpathSync(captured.cwd), fs.realpathSync(quick.docsPath));
  assert.match(captured.instructions, /standalone Line \(no project\)/);
  assert.match(captured.instructions, /There is no project memory \(MEMORY\.md\), Topics, or project code folder/);
  assert.doesNotMatch(captured.instructions, /\.penecho\/memory/);

  // Verify buildPrompt / buildInstructions directly too.
  const promptText = buildPrompt({ quickLines:true, project:"Quick Lines", docs:quick.docsPath, slug:unsent.slug, words:"Hello", files:[], said:[], code:false }, { kind:"work" });
  assert.match(promptText, /^A person using PenEcho started a standalone Line \(no project\):/);
  const instrText = buildInstructions({ compact:true, quickLines:true, project:"Quick Lines", docs:quick.docsPath, slug:unsent.slug, code:false }, { kind:"work" });
  assert.match(instrText, /standalone Line \(no project\)/);

  // Move the standalone Line into a regular project.
  const target = service.store.create({ name:"Travel", docsPath:path.join(docsBase, "Travel") });
  const moved = await post(`/projects/${quick.id}/topics/${encodeURIComponent(unsent.slug)}/move`, { to:target.id });
  assert.equal(moved.status, 200);

  const quickState = await get(`/projects/${quick.id}/state`);
  assert.equal(quickState.lines.some(l => l.slug === unsent.slug), false, "removed from Quick Lines");
  const targetState = await get(`/projects/${target.id}/state`);
  assert.equal(targetState.lines.some(l => l.slug === moved.slug), true, "now lives in target project");
});

// ---------- Frontend UI tests (Quick Start page, project picker, agent picker, sidebar & i18n) ----------
function loadQuickStartEnv({ projects = [], agents = [], presets = [], hosted = false, gitState = null, failRun = false, quickLinesPath = "" } = {}) {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div id="app"><aside id="rail"><div id="railMine"></div><nav id="railList"></nav></aside><div class="shell"><div id="projbar"></div><main id="view"></main></div></div>
    <div id="menu"></div>
  </body></html>`);
  document.getElementById("menu").remove();

  const storage = new Map();
  const apiCalls = [];
  const switched = [];
  const toasts = [];
  const quickSummary = { id:"p-quick", name:"Quick Lines", quickLines:true, docsPath:"/Users/test/.penecho/project-lines/quick-lines", lines:[], backlog:[], landed:[] };
  let projectList = projects.slice();

  const S = {
    projects:projectList,
    data:gitState ? { [gitState.id]:gitState } : {},
    cur:null,
    route:{ view:"home" },
    comp:{},
    agents,
    presets:{ presets, default:presets[0]?.id || "" },
    newPage:false,
    quickStart:true,
    quickLinesPath,
    shelfPage:false,
    thisComputer:true,
  };
  const ACT = {};
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const comp = key => (S.comp[key] ||= { text:"", files:[], refers:[], flags:{}, cmd:null });

  const ctx = vm.createContext({
    window, document, S, ACT, HOSTED:hosted, EMBED:null, MOD_ENTER:"⌘↵",
    $, $$, esc, comp,
    ic:(name, size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, size = 18) => `<span class="av" data-av="${id}" style="--s:${size}px">${id.slice(0, 2)}</span>`,
    glyph:(p, size = 18) => `<span class="pglyph" data-g="${p.id}" style="--s:${size}px">${p.name[0]}</span>`,
    brandMark:() => `<img src="penecho-favicon.png" alt="">`,
    agentInfo:id => agents.find(a => a.id === id) || { id, name:id, mono:id.slice(0, 2), color:"#000" },
    runPresets:() => presets,
    runnableAgents:() => agents.filter(a => a.available && a.runs !== false),
    presetById:id => presets.find(x => x.id === id) || null,
    defaultPreset:() => presets.find(x => x.id === S.presets.default) || null,
    presetTitle:x => x.name,
    presetFacts:x => [x.model, x.effort].filter(Boolean).join(" · "),
    presetShouldShowFacts:x => Boolean(x.model || x.effort),
    runLabel:(a, p) => p?.name || a.name,
    railOrder:() => S.projects.filter(p => !p.archived && !p.myCanvases && !p.quickLines),
    railPick:p => ({ pinned:[], rest:p.lines || [], shown:p.lines || [], here:"" }),
    railIsOpen:p => Boolean(p.quickLines),
    railFold:p => `<button data-act="rail-fold" data-p="${p.id}"></button>`,
    railLines:(p, pick) => pick.shown.length ? `<div class="rail-lines">${pick.shown.map(l => `<button class="rail-line" data-line="${l.id}">${l.title}</button>`).join("")}</div>` : "",
    railLit:p => p.id === S.cur && !S.quickStart,
    shortPath:p => p.replace(/^\/Users\/[^/]+/, "~"),
    folderBranch:p => p.here || p.trunk || "main",
    targetName:(p, t) => t.off ? "Off main" : t.branch || (t.main ? (p.here || p.trunk) : `New branch from ${t.new}`),
    targetBody:(_p, t) => (t?.off ? { offMain:true } : t?.branch ? { branch:t.branch } : t?.new ? { newFrom:t.new } : {}),
    pathFor:id => `/projects/${encodeURIComponent(id)}`,
    uploadFiles:async () => [],
    api:async (route, opts = {}) => {
      apiCalls.push({ route, method:opts.method || "GET", body:opts.body });
      if (route === "/quick-lines" && opts.method === "POST") {
        if (!S.projects.some(p => p.quickLines)) S.projects.push(quickSummary);
        return { project:quickSummary };
      }
      if (route.endsWith("/unsent")) return { slug:"new-quick-line", step:"ask-1" };
      if (route.endsWith("/yours")) return { slug:"new-note-line", step:"note-1" };
      if (route.endsWith("/run-unsent")) {
        if (failRun) throw new Error("Agent offline");
        return { ok:true, ...(opts.body?.preset === "auto" ? { auto:{ agent:"codex" } } : {}) };
      }
      if (route.endsWith("/branches")) return { branches:[{ name:"feat/demo", at:Date.now() }] };
      return {};
    },
    loadProjects:async () => {},
    loadState:async () => {},
    switchProject:async (id, opts) => { switched.push({ id, opts }); },
    wireComposers:() => {},
    syncComposer:() => {},
    unmountLine:() => {},
    refreshChrome:() => {},
    closeSwitcher:() => {},
    closeMenu:() => { document.getElementById("menu")?.remove(); },
    placeMenu:() => {},
    menuOutside:() => {},
    openMenu:(_anchor, items, opts) => { ctx._lastMenu = { items, opts }; },
    toast:msg => { toasts.push(msg); },
    SHEET:null,
    location:{ hash:"#start" },
    history:{ replaceState:(_s, _t, h) => { ctx.location.hash = h; } },
    localStorage:{
      getItem:k => storage.get(k) ?? null,
      setItem:(k, v) => storage.set(k, String(v)),
    },
    setTimeout, clearTimeout, Date, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number, encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/quick-line.js"), "utf8"), ctx);
  return { ctx, document, S, ACT, apiCalls, switched, toasts, storage };
}

test("Quick Start defaults to last accessed project, uses Line composer style (Canvas button, draft default, no Send & run), and switches projects + branches", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const projB = { id:"p2", name:"Beta App", color:"#10b981", code:"/Users/me/beta", docsPath:"/Users/me/Docs/Beta", lastOpenedAt:500 };
  const gitState = { ...projB, git:true, trunk:"main", here:"main", lines:[], branches:{} };
  const agents = [{ id:"codex", name:"Codex", mono:"Cx", color:"#0d9488", available:true, runs:true }];
  const presets = [{ id:"pre-1", name:"Codex High", agent:"codex", model:"gpt-5.4", effort:"high", available:true }];

  const electronPath = "/Users/me/Library/Application Support/PenEcho/project-lines/quick-lines";
  const env = loadQuickStartEnv({ projects:[projA, projB], agents, presets, gitState, quickLinesPath:electronPath });
  const view = env.document.getElementById("view");
  assert.equal(env.ctx.renderQuickStart(view), true);

  // Default state: last accessed project (Beta App) is selected in the top context bar, with Canvas button and Send to AI split button (no agent picker / no Send & run).
  assert.match(view.textContent, /What should we work on\?/);
  assert.match(view.textContent, /This computer/);
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Beta App/);
  assert.ok(view.querySelector(".qs-branch-pick"), "branch picker appears for Git project");
  assert.match(view.querySelector(".qs-branch-pick").textContent, /main/);
  assert.ok(view.querySelector('[data-act="qs-draw"]'), "Canvas button present in composer bar");
  assert.match(view.querySelector('[data-act="qs-draw"]').textContent, /Canvas/);
  assert.equal(view.querySelector(".qs-agent-pick"), null, "no agent picker on New line page");
  assert.match(view.querySelector("#qsSendSlot").textContent, /Send to AI/);

  // Send mode dropdown offers only Send to AI (draft) and Save as note — never Send & run.
  env.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
  assert.deepEqual(Array.from(env.ctx._lastMenu.items, i => i.label), ["Send to AI", "Save as note"]);
  assert.equal(env.ctx._lastMenu.items.some(i => /send & run/i.test(i.label)), false);

  // Clear project back to No project: shows exact server-reported Quick Lines path and hides branch picker.
  env.ACT["qs-clear-project"]();
  assert.match(view.querySelector("#qsProjectSlot").textContent, /No project/);
  assert.equal(view.querySelector(".qs-branch-pick"), null, "no branch picker when No project");
  assert.match(view.querySelector("#qsFootHint").textContent, /~\/Library\/Application Support\/PenEcho\/project-lines\/quick-lines/);
  assert.doesNotMatch(view.querySelector("#qsFootHint").textContent, /~\/\.penecho\/project-lines\/quick-lines/);
  assert.equal(view.querySelector(".qs-sub-note").getAttribute("title"), "~/Library/Application Support/PenEcho/project-lines/quick-lines");

  // Select project Alpha App via picker menu.
  env.ACT["qs-pick-project"](view.querySelector(".qs-project-pick"));
  const menu = env.document.getElementById("menu");
  assert.ok(menu);
  assert.match(menu.textContent, /No project/);
  assert.match(menu.textContent, /Alpha App/);
  menu.querySelector('[data-pick-proj="p1"]').click();
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Alpha App/);
});

test("Quick Start submit saves as draft (never runs an agent), supports No project, project + branch, and note mode", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:200 };
  const gitState = { ...projA, git:true, trunk:"main", here:"main", lines:[], branches:{} };
  const agents = [{ id:"codex", name:"Codex", mono:"Cx", color:"#0d9488", available:true, runs:true }];
  const presets = [{ id:"pre-1", name:"Codex High", agent:"codex", model:"gpt-5.4", effort:"high", available:true }];

  // 1. Explicit No project -> creates quick-lines, posts unsent only (NO run-unsent), navigates to Line.
  {
    const env = loadQuickStartEnv({ projects:[], agents, presets });
    const view = env.document.getElementById("view");
    env.ctx.renderQuickStart(view);
    env.S.comp["quick-start"].text = "Compare SQLite and DuckDB";
    await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));
    assert.deepEqual(env.apiCalls.map(c => `${c.method} ${c.route}`), [
      "POST /quick-lines",
      "POST /projects/p-quick/unsent",
    ]);
    assert.equal(env.switched[0].id, "p-quick");
    assert.equal(env.switched[0].opts.route.line, "new-quick-line");
    assert.equal(env.S.comp["quick-start"].text, "");
  }

  // 2. Default last-accessed project + branch -> submits draft (/unsent only, no run-unsent) to that project with branch target.
  {
    const env = loadQuickStartEnv({ projects:[projA], agents, presets, gitState });
    const view = env.document.getElementById("view");
    env.ctx.renderQuickStart(view);
    vm.runInContext('QS.branchTarget = { new:"main" };', env.ctx);
    env.S.comp["quick-start"].text = "Add quick search";
    await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));
    assert.deepEqual(env.apiCalls.map(c => `${c.method} ${c.route}`), [
      "POST /projects/p1/unsent",
    ]);
    assert.equal(env.apiCalls[0].body.newFrom, "main");
    assert.equal(env.switched[0].id, "p1");
  }

  // 3. Alt submit (Cmd/Ctrl+Enter) flips default draft mode to Save as note (/yours).
  {
    const env = loadQuickStartEnv({ projects:[], agents, presets });
    const view = env.document.getElementById("view");
    env.ctx.renderQuickStart(view);
    env.S.comp["quick-start"].text = "Hold this thought";
    await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"), { alt:true });
    assert.deepEqual(env.apiCalls.map(c => `${c.method} ${c.route}`), [
      "POST /quick-lines",
      "POST /projects/p-quick/yours",
    ]);
    assert.equal(env.switched[0].opts.route.line, "new-note-line");
  }

  // 4. Switching send mode to Save as note persists in composer flags and posts to /yours.
  {
    const env = loadQuickStartEnv({ projects:[projA], agents, presets, gitState });
    const view = env.document.getElementById("view");
    env.ctx.renderQuickStart(view);
    env.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
    env.ctx._lastMenu.items.find(i => i.label === "Save as note").fn();
    assert.match(view.querySelector("#qsSendSlot").textContent, /Save as note/);
    env.S.comp["quick-start"].text = "Personal note";
    await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));
    assert.deepEqual(env.apiCalls.map(c => `${c.method} ${c.route}`), [
      "POST /projects/p1/yours",
    ]);
    assert.equal(env.switched[0].id, "p1");
    assert.equal(env.switched[0].opts.route.line, "new-note-line");
  }
});

test("Sidebar + hover card, MeetCue placement under projects, and homepage without bottom composer", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div id="app">
      <aside id="rail"><div id="railMine"></div><nav class="rail-list" id="railList"></nav><div id="railUpdate"></div><div id="railAccount"></div></aside>
      <div class="shell"><div id="projbar"></div><main id="view"></main></div>
    </div>
  </body></html>`);
  const rail = document.getElementById("rail");
  rail.getBoundingClientRect = () => ({ left:0, top:0, right:240, bottom:800, width:240, height:800 });

  const proj = { id:"p1", name:"PenEcho", color:"#2563eb", docsPath:"/Users/me/Docs/PenEcho", lines:[], backlog:[], landed:[] };
  const quickStarted = [], switched = [], went = [];
  const S = {
    projects:[proj],
    data:{ p1:{ ...proj, files:[], pictures:[], notes:[], synced:true, lines:[{ id:"l1", title:"One", stations:[], ask:{ files:[], later:[] } }] } },
    cur:"p1",
    route:{ view:"home" },
    comp:{},
    newPage:false,
    quickStart:false,
    shelfPage:false,
  };
  const ACT = {};
  const SEND = {};
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const ctx = vm.createContext({
    window, document, S, ACT, SEND, HOSTED:false, EMBED:null,
    LINE_STATUS:require("../public/lines/line-status.js"),
    $, $$, esc,
    innerWidth:1280, innerHeight:800,
    matchMedia:() => ({ matches:false }),
    addEventListener:() => {},
    requestAnimationFrame:() => {},
    localStorage:{ getItem:() => null, setItem:() => {} },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    ic:(name, size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    glyph:(p, size = 18) => `<span class="pglyph" style="--s:${size}px">${p.name[0]}</span>`,
    brandMark:() => `<img src="penecho-favicon.png" alt="">`,
    projectsToggleHTML:() => "",
    railSettingsHTML:() => "",
    railProjectGesture:false,
    railProjectOrder:(_g, list) => list,
    railChoice:{}, RAIL_KEY:"rail-open", LINE_ORDER_KEY:"line-pos", railLinePositions:{},
    readLists:() => ({}), writeLists:() => {},
    linePins:() => [], lineUnread:() => false, needsLook:() => false, shownState:() => "notes",
    lineReads:{}, STATE_TEXT:{ notes:"Notes" },
    shortPath:p => p,
    project:(id = S.cur) => S.data[id] || null,
    allLines:p => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])],
    homeShape:() => "map", showsMap:() => true, panoHTML:() => '<div id="pano"></div>',
    belowHTML:() => "", fvBackTo:() => {}, fvPendingTry:() => {}, lineWarningsHTML:() => "",
    skillOfferHTML:() => "", deckHeroHTML:() => "", syncOfferHTML:() => "",
    composerHTML:() => '<form class="composer" data-test-home-composer="1"></form>',
    composerWords:() => "Start a new line.",
    openQuickStart:async opts => { quickStarted.push(opts); },
    go:route => { went.push(route); S.route = route; },
    switchProject:async (id, opts) => { switched.push({ id, opts }); S.cur = id; S.route = opts?.route || { view:opts?.view || "home" }; },
    railMeetcueHTML:() => '<div class="rail-item rail-meetcue"><button type="button" class="rail-row" data-act="open-meetcue"><span class="rail-name">MeetCue</span></button></div>',
    railQuickNewHTML:() => '<div class="rail-item rail-quick-new"><button type="button" class="rail-row" data-act="open-quick-start">New line</button></div>',
    setTimeout, clearTimeout, Date, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number, encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/canvases.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/pages.js"), "utf8"), ctx);

  // 1. MeetCue is NOT in fixed #railMine; it IS in scrollable #railList after Projects.
  ctx.renderRail();
  assert.equal(document.querySelector("#railMine .rail-meetcue"), null, "MeetCue is not fixed at top");
  assert.ok(document.querySelector("#railList .rail-meetcue"), "MeetCue is inside scrollable railList");
  const railListHTML = document.getElementById("railList").innerHTML;
  assert.ok(railListHTML.indexOf('data-project="p1"') < railListHTML.indexOf("rail-meetcue"), "MeetCue sits under projects");

  // 2. Project + button has no native title tooltip, and hovering it shows New Line / New Orchestrator to the right of the sidebar.
  const addBtn = document.querySelector('#railList .rail-project[data-project="p1"] .rail-add');
  assert.ok(addBtn);
  assert.equal(addBtn.getAttribute("title"), null, "no native tooltip covering lines");
  addBtn.closest(".rail-item").getBoundingClientRect = () => ({ left:8, top:120, right:232, bottom:158, width:224, height:38 });

  const ev = new window.Event("pointerover", { bubbles:true });
  Object.defineProperty(ev, "pointerType", { value:"mouse" });
  addBtn.dispatchEvent(ev);

  const card = document.querySelector(".rail-card.rail-add-card");
  assert.ok(card, "hovering + immediately opens flyout card");
  assert.equal(card.style.left, "246px", "placed to the right of sidebar (rail.right + 6), not covering lines");
  const items = [...card.querySelectorAll("button")].map(b => b.textContent.trim());
  assert.deepEqual(items, ["New Line", "New Orchestrator", "/Users/me/Docs/PenEcho"], "folders are there at once too");

  // Clicking New Line leads to New line page with this project selected.
  ACT["rail-add-line"](card.querySelector('[data-act="rail-add-line"]'));
  assert.deepEqual(JSON.parse(JSON.stringify(quickStarted)), [{ projectId:"p1" }]);
  assert.equal(document.querySelector(".rail-card.rail-add-card"), null, "card closes after click");

  // Clicking New Orchestrator navigates to Orchestrator and focuses #orchGoal.
  let focused = false;
  const orchInput = document.createElement("textarea");
  orchInput.id = "orchGoal";
  orchInput.focus = () => { focused = true; };
  document.getElementById("view").append(orchInput);
  await ACT["rail-add-orch"]({ dataset:{ p:"p1" } });
  assert.deepEqual(JSON.parse(JSON.stringify(went)), [{ view:"orchestrator" }]);
  assert.equal(focused, true, "Orchestrator top input box focused");

  // 3. Homepage omits bottom composer while keeping planTray.
  const home = ctx.homeHTML(S.data.p1);
  assert.doesNotMatch(home, /data-test-home-composer/, "homepage bottom composer removed");
  assert.match(home, /id="planTray"/, "branch merge planTray preserved");
});

test("Sidebar New line and Quick Lines group are local-only and hidden in HOSTED mode", () => {
  const quick = { id:"p-quick", name:"Quick Lines", quickLines:true, lines:[{ id:"ql-1", title:"Weekend plan" }] };
  const local = loadQuickStartEnv({ projects:[quick], hosted:false });
  assert.match(local.ctx.railQuickNewHTML(), /data-act="open-quick-start"/);
  assert.match(local.ctx.railQuickNewHTML(), /New line/);
  const groupHtml = local.ctx.railQuickLinesHTML();
  assert.match(groupHtml, /Quick Lines/);
  assert.match(groupHtml, /Weekend plan/);
  assert.match(groupHtml, /data-act="quick-new-line"/);

  // quickLinesRail inserts Quick Lines above the sticky Projects header.
  const draft = local.document.createElement("div");
  draft.innerHTML = '<div class="rail-sec rail-sec-projects"><span>Projects</span></div>';
  local.ctx.quickLinesRail(draft);
  assert.ok(draft.querySelector(".rail-quick-group"));
  assert.ok(draft.innerHTML.indexOf("rail-quick-group") < draft.innerHTML.indexOf("rail-sec-projects"));

  const hosted = loadQuickStartEnv({ projects:[quick], hosted:true });
  assert.equal(hosted.ctx.railQuickNewHTML(), "");
  assert.equal(hosted.ctx.railQuickLinesHTML(), "");
  assert.equal(hosted.ctx.quickStartHash("#start"), false);
});

test("i18n translates Quick Start and Quick Lines UI phrases to Chinese while preserving Line", () => {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const storage = new Map([["penecho-language", "zh"]]);
  const ctx = vm.createContext({
    window, document,
    localStorage:{ getItem:k => storage.get(k) ?? null, setItem:(k, v) => storage.set(k, String(v)) },
    queueMicrotask, MutationObserver:undefined, CustomEvent:undefined,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/i18n.js"), "utf8"), ctx);
  assert.equal(ctx.linesT("What should we work on?"), "我们要做什么？");
  assert.equal(ctx.linesT("This computer"), "此计算机");
  assert.equal(ctx.linesT("No project"), "无项目");
  assert.equal(ctx.linesT("Send & run"), "发送并运行");
  assert.equal(ctx.linesT("Save as draft (Not sent)"), "存为草稿（暂不发送）");
  assert.equal(ctx.linesT("Starts a new Line in Alpha · Press Enter to start"), "将在 Alpha 中新建 Line · 按 Enter 开始");
});

test("Regression: qsBranchPickerHTML does not loop or refetch when loadState returns empty or rejects", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const projB = { id:"p2", name:"Beta App", color:"#10b981", code:"/Users/me/beta", docsPath:"/Users/me/Docs/Beta", lastOpenedAt:500 };
  const env = loadQuickStartEnv({ projects:[projA, projB] });
  let loadCalls = [];
  let failNext = false;
  env.ctx.loadState = async id => {
    loadCalls.push(id);
    if (failNext) throw new Error("network");
    // Deliberately resolves WITHOUT populating S.data[id].
  };

  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(loadCalls, ["p2"], "loads missing state at most once even when S.data stays empty");

  // Repeated refreshes (e.g. typing in composer) must NOT trigger more /state fetches.
  env.ctx.refreshQuickStart();
  env.ctx.refreshQuickStart();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(loadCalls, ["p2"], "does not refetch on keystrokes/refreshes");

  // Switching to another project whose loadState rejects also stops after one try.
  failNext = true;
  env.ACT["qs-pick-project"](view.querySelector(".qs-project-pick"));
  env.document.getElementById("menu").querySelector('[data-pick-proj="p1"]').click();
  await new Promise(r => setTimeout(r, 20));
  env.ctx.refreshQuickStart();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(loadCalls, ["p2", "p1"], "failed loadState is not retried on every refresh");
});

test("Regression: openQuickStart preserves pendingBranch and records qsNoProject history state", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[projA] });
  const replaced = [];
  env.ctx.history.replaceState = (st, _t, h) => { replaced.push({ st, h }); env.ctx.location.hash = h; };

  await env.ctx.openQuickStart({ projectId:"p1", branchTarget:{ branch:"feat/x" } });
  const pending = JSON.parse(JSON.stringify(vm.runInContext("QS.pendingBranch", env.ctx)));
  assert.deepEqual(pending, { projectId:"p1", target:{ branch:"feat/x" } });
  assert.equal(env.ctx.location.hash, "start/p1");

  env.ctx.renderQuickStart(env.document.getElementById("view"));
  env.ACT["qs-clear-project"]();
  assert.deepEqual(JSON.parse(JSON.stringify(replaced.at(-1))), { st:{ qsNoProject:true }, h:"#start" });
});

test("Regression: cross-project attached drawings are preserved by boxUrls and re-uploaded when switching projects", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const projB = { id:"p2", name:"Beta App", color:"#10b981", docsPath:"/Users/me/Docs/Beta", lastOpenedAt:500 };
  const env = loadQuickStartEnv({ projects:[projA, projB] });
  const uploadedTo = [];
  env.ctx.uploadFiles = async (p, files) => {
    uploadedTo.push({ id:p.id, files:files.map(f => ({ path:f.path, hasBlob:Boolean(f.blob), name:f.name })) });
    return [{ path:"files/_incoming/reup.png", name:"drawing.png", type:"image/png" }];
  };
  env.ctx.fetch = async () => ({ ok:true, blob:async () => ({ size:12, type:"image/png" }) });

  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  // Attached drawing originally saved in p1, now submitting to p2.
  env.S.comp["quick-start"].text = "Use this sketch";
  env.S.comp["quick-start"].files = [{
    id:"a1", name:"Drawing", type:"image/png", size:12,
    path:"files/_incoming/drawing-1.png", source:"files/_incoming/drawing-1.penecho.json",
    projectId:"p1", url:"/api/projects/p1/raw?path=files/_incoming/drawing-1.png",
  }];
  await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));
  assert.deepEqual(JSON.parse(JSON.stringify(uploadedTo)), [{ id:"p2", files:[{ path:"", hasBlob:true, name:"drawing.png" }] }]);
});

test("Regression: PenEchoCanvasShell clears S.quickStart on open and navigates cleanly back to #start routes", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div id="app"><aside id="rail"></aside><div class="shell"><div id="canvasStage" hidden></div><main id="view"></main></div></div>
  </body></html>`);
  const pushed = [];
  let renderCount = 0;
  let syncCount = 0;
  const S = {
    cur:"p1",
    projects:[{ id:"p1", name:"Alpha" }],
    data:{ p1:{ id:"p1", name:"Alpha", files:[], pictures:[] } },
    route:{ view:"home" },
    newPage:false,
    quickStart:true,
    shelfPage:false,
    hashWrite:"",
  };
  const QS = { projectId:"p1", explicitNone:false, branchTarget:{ branch:"feat" }, pendingBranch:null, pendingNone:false, loadingProject:"", triedProject:"p1", sending:false };
  const ctx = vm.createContext({
    window, document, S, QS, HOSTED:false, EMBED:null,
    $: (s, r = document) => r.querySelector(s),
    location:{ origin:"http://127.0.0.1:4173", href:"http://127.0.0.1:4173/projects.html#start/p1", hash:"#start/p1", assign:() => {} },
    history:{
      state:null,
      pushState:(st, _t, h) => { pushed.push({ st, h }); ctx.location.hash = h; },
      replaceState:(st, _t, h) => { ctx.location.hash = h; },
    },
    URL, URLSearchParams, Map, Set, Promise, Object, Array, Boolean, String, Number, encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    summaryOf:id => S.projects.find(p => p.id === id) || null,
    project:(id = S.cur) => S.data[id] || null,
    routeToHash:r => `p1/${r.view}`,
    hashToRoute:() => null,
    outsidePage:() => false,
    startHash:h => h === "#start" || /^#start\/[^/?#]+$/.test(h),
    parseQuickStartHash:h => h === "#start" ? { projectId:"" } : { projectId:decodeURIComponent(h.slice(7)) },
    render:() => { renderCount++; },
    renderRail:() => {},
    syncHash:() => {},
    syncComposer:() => { syncCount++; },
    refreshQuickStart:() => {},
    loadState:async () => true,
    pendingDrawing:() => null,
  });
  ctx.window = ctx;
  ctx.top = ctx;
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/canvas-shell.js"), "utf8"), ctx);

  // Opening Canvas from #start/p1 clears S.quickStart.
  await ctx.PenEchoCanvasShell.open("/?linesProject=p1&linesCanvas=files/_incoming/d.penecho.json&linesBack=start%2Fp1&linesDraft=1");
  assert.equal(S.quickStart, false, "S.quickStart cleared when Canvas opens");

  // Leaving Canvas back to #start/p1 restores Quick Start, hash, and QS.projectId.
  await ctx.PenEchoCanvasShell.navigateToDestination("/projects.html#start/p1");
  assert.equal(S.quickStart, true, "S.quickStart restored on #start/p1 leave");
  assert.equal(QS.projectId, "p1");
  assert.equal(QS.explicitNone, false);
  assert.equal(ctx.location.hash, "#start/p1");
  assert.ok(renderCount >= 1);

  // Leaving Canvas to bare #start restores explicit No project with history state.
  await ctx.PenEchoCanvasShell.open("/?linesProject=p1&linesCanvas=files/_incoming/d2.penecho.json&linesBack=start&linesDraft=1");
  await ctx.PenEchoCanvasShell.navigateToDestination("/projects.html#start");
  assert.equal(S.quickStart, true);
  assert.equal(QS.projectId, "");
  assert.equal(QS.explicitNone, true);
  assert.deepEqual(JSON.parse(JSON.stringify(pushed.at(-1))), { st:{ qsNoProject:true }, h:"#start" });
  void syncCount;
});

test("Regression: RailCard hover bridge over pin, moving to another project row, and rail-add-orch closing active Canvas", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div id="app">
      <aside id="rail"><div id="railMine"></div><nav class="rail-list" id="railList"></nav><div id="railUpdate"></div><div id="railAccount"></div></aside>
      <div class="shell"><div id="projbar"></div><main id="view"></main></div>
    </div>
  </body></html>`);
  document.getElementById("rail").getBoundingClientRect = () => ({ left:0, top:0, right:240, bottom:800, width:240, height:800 });

  const proj1 = { id:"p1", name:"PenEcho", color:"#2563eb", docsPath:"/Users/me/Docs/PenEcho", code:"/Users/me/src/penecho", lines:[], backlog:[], landed:[] };
  const proj2 = { id:"p2", name:"Other", color:"#10b981", docsPath:"/Users/me/Docs/Other", code:"/Users/me/src/other", lines:[], backlog:[], landed:[] };
  const S = { projects:[proj1, proj2], data:{ p1:proj1, p2:proj2 }, cur:"p1", route:{ view:"orchestrator" }, comp:{}, newPage:false, quickStart:false, shelfPage:false };
  const ACT = {}, SEND = {};
  let canvasClosed = 0, syncedHash = 0, focused = false;
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // Controllable timers so we can test the card's grace period without waiting for real time.
  let fakeNow = 1000, nextId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms = 0) => {
    const id = nextId++;
    timers.set(id, { fn, due:fakeNow + ms, ms });
    return id;
  };
  const fakeClearTimeout = id => { timers.delete(id); };
  const advance = ms => {
    fakeNow += ms;
    for (const [id, t] of [...timers]) {
      if (t.due <= fakeNow && timers.has(id)) {
        timers.delete(id);
        t.fn();
      }
    }
  };
  const FakeDate = class extends Date {
    static now() { return fakeNow; }
  };

  window.PenEchoCanvasShell = {
    active:true,
    close:async () => { canvasClosed++; window.PenEchoCanvasShell.active = false; return true; },
  };
  const ctx = vm.createContext({
    window, document, S, ACT, SEND, HOSTED:false, EMBED:null,
    LINE_STATUS:require("../public/lines/line-status.js"),
    $, $$, esc, innerWidth:1280, innerHeight:800,
    matchMedia:() => ({ matches:false }), addEventListener:() => {}, requestAnimationFrame:() => {},
    localStorage:{ getItem:() => null, setItem:() => {} },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    ic:(name, size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    glyph:(p, size = 18) => `<span class="pglyph" style="--s:${size}px">${p.name[0]}</span>`,
    projectsToggleHTML:() => "", railSettingsHTML:() => "", railProjectGesture:false,
    railProjectOrder:(_g, list) => list, railChoice:{}, RAIL_KEY:"rail-open", LINE_ORDER_KEY:"line-pos", railLinePositions:{},
    readLists:() => ({}), writeLists:() => {}, linePins:() => [], lineUnread:() => false, needsLook:() => false, shownState:() => "notes",
    lineReads:{}, STATE_TEXT:{ notes:"Notes" }, shortPath:p => p.replace(/^\/Users\/me/, "~"),
    project:(id = S.cur) => S.data[id] || null, allLines:() => [],
    closeSwitcher:() => {}, settingsUp:() => false, closeSettings:() => {},
    render:() => {}, syncHash:() => { syncedHash++; },
    go:route => { S.route = route; }, switchProject:async () => {},
    setTimeout:fakeSetTimeout, clearTimeout:fakeClearTimeout, Date:FakeDate, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number, encodeURIComponent, decodeURIComponent,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/canvases.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/pages.js"), "utf8"), ctx);

  ctx.renderRail();
  const item1 = document.querySelector('#railList .rail-project[data-project="p1"] > .rail-item');
  const row1 = item1.querySelector(".rail-row");
  const fold1 = item1.querySelector(".rail-fold");
  const addBtn1 = item1.querySelector(".rail-add");
  const pinBtn1 = item1.querySelector(".rail-pin");
  const item2 = document.querySelector('#railList .rail-project[data-project="p2"] > .rail-item');
  const row2 = item2.querySelector(".rail-row");
  item1.getBoundingClientRect = () => ({ left:8, top:120, right:232, bottom:158, width:224, height:38 });
  item2.getBoundingClientRect = () => ({ left:8, top:164, right:232, bottom:202, width:224, height:38 });

  const hover = el => {
    const ev = new window.Event("pointerover", { bubbles:true });
    Object.defineProperty(ev, "pointerType", { value:"mouse" });
    el.dispatchEvent(ev);
  };

  // 1. Hovering the project name immediately shows New Line, New Orchestrator and the folders together.
  hover(row1);
  let card = document.querySelector(".rail-card.rail-add-card");
  assert.ok(card, "hovering project name immediately opens flyout card");
  assert.equal(item1.classList.contains("is-card-open"), true);
  const sep = card.querySelector("hr.rail-card-sep[role='separator']");
  assert.ok(sep, "separator is there at once");
  const buttons = [...card.querySelectorAll("button")];
  assert.deepEqual(
    buttons.map(b => b.textContent.trim()),
    ["New Line", "New Orchestrator", "~/Docs/PenEcho", "~/src/penecho"]
  );
  assert.equal(buttons[2].dataset.act, "project-folder");
  assert.equal(buttons[2].dataset.which, "docs");
  assert.equal(buttons[2].dataset.p, "p1");
  assert.equal(buttons[3].dataset.act, "project-folder");
  assert.equal(buttons[3].dataset.which, "code");
  assert.equal(buttons[3].dataset.p, "p1");

  // Crossing fold chevron, +, and pin star within the same item keeps the card open without closing or resetting.
  hover(fold1);
  hover(addBtn1);
  hover(pinBtn1);
  advance(1999);
  assert.ok(document.querySelector(".rail-card.rail-add-card"), "card stays open while crossing item controls");
  assert.equal(card.querySelectorAll('[data-act="project-folder"]').length, 2, "folders stay, with no duplicates");

  // 2. Moving onto another project's name immediately switches the card, folders included.
  hover(row2);
  card = document.querySelector(".rail-card.rail-add-card");
  assert.ok(card, "hovering another project name immediately opens its card");
  assert.equal(item1.classList.contains("is-card-open"), false);
  assert.equal(item2.classList.contains("is-card-open"), true);
  assert.equal(card.querySelector('[data-act="rail-add-line"]').dataset.p, "p2");
  assert.deepEqual(
    [...card.querySelectorAll("button")].map(b => b.textContent.trim()),
    ["New Line", "New Orchestrator", "~/Docs/Other", "~/src/other"]
  );

  // Moving outside closes the card after the grace period.
  hover(document.getElementById("view"));
  advance(240);
  assert.equal(document.querySelector(".rail-card.rail-add-card"), null, "card closes after leaving");
  assert.equal(item2.classList.contains("is-card-open"), false);

  // Clicking New Orchestrator while already on Orchestrator behind an active Canvas closes Canvas, syncs hash, and focuses #orchGoal.
  const goal = document.createElement("textarea");
  goal.id = "orchGoal";
  goal.focus = () => { focused = true; };
  document.getElementById("view").append(goal);
  await ACT["rail-add-orch"]({ dataset:{ p:"p1" } });
  assert.equal(canvasClosed, 1, "active Canvas closed before focusing Orchestrator");
  assert.equal(syncedHash, 1, "hash synced after leaving Canvas");
  assert.equal(focused, true, "Orchestrator top input focused");
});

test("Regression: composer & make actions on quick-start target selected project, boxUrls preserves cross-project files, and newline draw-line keeps draft", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <form class="composer qs-composer" data-comp="quick-start" data-on="quick-start" data-preview="1">
      <div class="cmp-files" id="files-quick-start"></div>
      <textarea class="cmp-input qs-input"></textarea>
      <button type="button" class="cmp-draw-btn" data-act="cmp-draw"></button>
      <button type="button" class="cmp-edit-btn" data-act="cmp-edit-draw" data-file="f1"></button>
      <button type="button" class="mc-btn" data-act="make-mc-add" data-m="m1"></button>
    </form>
    <form class="composer" data-comp="home-p1" data-on="newline" data-preview="1">
      <textarea class="cmp-input"></textarea>
      <button type="button" class="hosted-draw-btn" data-act="draw-line"></button>
    </form>
  </body></html>`);
  const S = {
    cur:"p1",
    projects:[{ id:"p1", name:"Alpha" }, { id:"p2", name:"Beta" }],
    data:{
      p1:{ id:"p1", name:"Alpha", files:[{ path:"files/a.txt" }], pictures:[], lines:[] },
      p2:{ id:"p2", name:"Beta", files:[{ path:"files/_incoming/d.png" }], pictures:[], lines:[] },
    },
    route:{ view:"newline" },
    comp:{
      "quick-start":{ project:"p2", text:"", files:[{ id:"f1", name:"Drawing", type:"image/png", path:"files/_incoming/d.png", source:"files/_incoming/d.penecho.json", projectId:"p2", url:"/old" }], refers:[], flags:{}, cmd:null },
      "home-p1":{ project:"p1", text:"Draft words", files:[], refers:[], flags:{}, cmd:null },
    },
  };
  const ACT = {};
  const qsDrawCalls = [], qsEditCalls = [], openDrawingCalls = [], apiCalls = [], mcOpened = [];
  const ctx = vm.createContext({
    window, document, S, ACT, HOSTED:false, EMBED:null,
    ICONS:{}, COMMANDS:[], MC:{ meetings:[] },
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"0px", paddingBottom:"0px" }),
    refreshQuickStart:() => {},
    navigator:{ platform:"MacIntel", userAgent:"Mac" },
    $: (s, r = document) => r.querySelector(s),
    $$: (s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? ""),
    ic:() => "<svg></svg>",
    uid:() => "u1",
    project:(id = S.cur) => S.data[id] || null,
    listsFiles:() => true,
    fileEntry:(p, path) => (p.files || []).find(f => f.path === path) || null,
    assetUrl:(p, path) => `/api/projects/${p.id}/raw?path=${path}`,
    pathFor:id => `/projects/${id}`,
    lineById:() => null,
    can:() => true,
    openMenu:() => {}, closeMenu:() => {}, toast:() => {},
    redrawBox:() => {},
    mcFindMeeting:id => id === "m1" ? { id:"m1", title:"Sync" } : null,
    mcRememberLink:() => {},
    mcOpenLine:async (pid, slug) => { mcOpened.push({ pid, slug }); },
    mcSay:e => e.message,
    refreshMcLinks:() => {},
    api:async (route, opts) => { apiCalls.push({ route, opts }); return { slug:"sync-line" }; },
    qsResolveTargetState:async () => S.data.p2,
    qsOpenFileDrawing:async (form, file) => { qsEditCalls.push({ comp:form.dataset.comp, fileId:file.id }); },
    openDrawing:async (p, form, opts) => { openDrawingCalls.push({ pid:p.id, on:form.dataset.on, asLine:opts?.asLine }); },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    localStorage:{ getItem:() => null, setItem:() => {} },
    URL:{ createObjectURL:() => "blob:1", revokeObjectURL:() => {} },
    CSS:{ escape:s => s },
    addEventListener:() => {}, setTimeout, clearTimeout, setInterval, clearInterval,
    Date, JSON, Math, Object, Array, Set, Map, WeakMap, Promise, Boolean, String, Number, encodeURIComponent, decodeURIComponent,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/composer.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/make.js"), "utf8"), ctx);
  ACT["qs-draw"] = async (_el, opts) => { qsDrawCalls.push(opts); };
  ctx.openDrawing = async (p, form, opts) => { openDrawingCalls.push({ pid:p.id, on:form.dataset.on, asLine:opts?.asLine }); };

  // 1. boxUrls(p1) must NOT wipe a quick-start drawing belonging to p2.
  ctx.boxUrls(S.data.p1);
  assert.equal(S.comp["quick-start"].files.length, 1, "quick-start file from p2 preserved during p1 poll");
  ctx.boxUrls(S.data.p2);
  assert.equal(S.comp["quick-start"].files[0].url, "/api/projects/p2/raw?path=files/_incoming/d.png");

  // 2. drawableBoxFile allows drawing on quick-start attachments.
  const qsForm = document.querySelector(".qs-composer");
  assert.ok(vm.runInContext('drawableBoxFile(document.querySelector(".qs-composer"), S.comp["quick-start"].files[0])', ctx));

  // 3. cmp-draw and cmp-edit-draw delegate to Quick Start's handlers.
  ACT["cmp-draw"](qsForm.querySelector(".cmp-draw-btn"));
  assert.deepEqual(JSON.parse(JSON.stringify(qsDrawCalls)), [{ attach:true }]);
  ACT["cmp-edit-draw"](qsForm.querySelector(".cmp-edit-btn"));
  assert.deepEqual(qsEditCalls, [{ comp:"quick-start", fileId:"f1" }]);

  // 4. make-mc-add on quick-start adds meeting to Quick Start's selected project (p2), not S.cur (p1).
  await ACT["make-mc-add"](qsForm.querySelector(".mc-btn"));
  assert.equal(apiCalls[0].route, "/projects/p2/meetings");
  assert.deepEqual(mcOpened, [{ pid:"p2", slug:"sync-line" }]);

  // 5. draw-line on newline composer attaches (asLine:false) when draft text is present.
  ACT["draw-line"](document.querySelector(".hosted-draw-btn"));
  assert.deepEqual(openDrawingCalls, [{ pid:"p1", on:"newline", asLine:false }]);
});

test("Quick Start composer omits --float-halo so the context bar above it has no fade overlay", () => {
  const css = fs.readFileSync(path.join(__dirname, "../public/lines/quick-line.css"), "utf8");
  assert.doesNotMatch(css, /var\(--float-halo\)/, "quick-line.css should not use --float-halo over .qs-context-bar");
  assert.match(css, /\.qs-composer[\s\S]*box-shadow:\s*var\(--float-shadow\);/);
});

test("Hovering New line > 0.2s reveals New Orchestrator below in same style, auto-hides, and opens active project Orchestrator (ignoring My Canvases)", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div id="app">
      <aside id="rail"><div id="railMine"></div><nav class="rail-list" id="railList"></nav></aside>
      <div class="shell"><div id="projbar"></div><main id="view"></main></div>
    </div>
  </body></html>`);

  let fakeNow = 1000, nextId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms = 0) => {
    const id = nextId++;
    timers.set(id, { fn, due:fakeNow + ms, ms });
    return id;
  };
  const fakeClearTimeout = id => { timers.delete(id); };
  const advance = ms => {
    fakeNow += ms;
    for (const [id, t] of [...timers]) {
      if (t.due <= fakeNow && timers.has(id)) {
        timers.delete(id);
        t.fn();
      }
    }
  };

  const myCanvases = { id:"p-mine", name:"My Canvases", myCanvases:true, lastOpenedAt:9999 };
  const quickLines = { id:"p-quick", name:"Quick Lines", quickLines:true, lastOpenedAt:9000 };
  const projA = { id:"p1", name:"Alpha", color:"#2563eb", lastOpenedAt:100 };
  const projB = { id:"p2", name:"Beta", color:"#10b981", lastOpenedAt:500 };

  const S = {
    projects:[myCanvases, quickLines, projA, projB],
    data:{ p1:projA, p2:projB, "p-mine":myCanvases, "p-quick":quickLines },
    cur:"p1",
    route:{ view:"home" },
    comp:{},
    newPage:false,
    quickStart:false,
    shelfPage:false,
  };
  const orchCalls = [];
  const ACT = {
    "rail-add-orch":async el => { orchCalls.push(el.dataset.p); },
  };
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const ctx = vm.createContext({
    window, document, S, ACT, HOSTED:false, EMBED:null, MOD_ENTER:"⌘↵",
    $, $$, esc,
    comp:key => (S.comp[key] ||= { text:"", files:[], refers:[], flags:{}, cmd:null }),
    ic:(name, size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    glyph:(p, size = 18) => `<span class="pglyph" style="--s:${size}px">${p.name[0]}</span>`,
    brandMark:() => `<img src="penecho-favicon.png" alt="">`,
    railOrder:() => S.projects.filter(p => !p.archived && !p.myCanvases && !p.quickLines),
    railPick:() => ({ pinned:[], rest:[], shown:[], here:"" }),
    railIsOpen:() => false,
    railFold:() => "",
    railLines:() => "",
    railLit:() => false,
    shortPath:p => p,
    pathFor:id => `/projects/${id}`,
    api:async () => ({}),
    loadProjects:async () => {},
    loadState:async () => {},
    switchProject:async () => {},
    go:() => {},
    wireComposers:() => {},
    syncComposer:() => {},
    unmountLine:() => {},
    refreshChrome:() => {},
    closeSwitcher:() => {},
    closeMenu:() => {},
    placeMenu:() => {},
    menuOutside:() => {},
    openMenu:() => {},
    toast:() => {},
    SHEET:null,
    location:{ hash:"" },
    history:{ replaceState:() => {} },
    localStorage:{ getItem:() => null, setItem:() => {} },
    setTimeout:fakeSetTimeout, clearTimeout:fakeClearTimeout,
    Date, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number, encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/quick-line.js"), "utf8"), ctx);

  const railMine = document.getElementById("railMine");
  railMine.innerHTML = ctx.railQuickNewHTML() + '<div class="rail-item rail-mine"><button type="button" class="rail-row" data-act="open-my-canvases">My Canvases</button></div>';

  const newLineBtn = railMine.querySelector('[data-act="open-quick-start"]');
  const newOrchBtn = railMine.querySelector('[data-act="open-quick-orch"]');
  assert.ok(newLineBtn, "New line button rendered");
  assert.ok(newOrchBtn, "New Orchestrator button rendered below New line");
  assert.equal(newOrchBtn.classList.contains("rail-row"), true, "uses same rail-row style");
  assert.match(newOrchBtn.textContent, /New Orchestrator/);
  assert.ok(newOrchBtn.querySelector('[data-ic="orchestrate"]'), "uses orchestrate icon");
  assert.equal(railMine.classList.contains("is-orch-open"), false, "hidden initially");

  const hover = (el, pointerType = "mouse") => {
    const ev = new window.Event("pointerover", { bubbles:true });
    Object.defineProperty(ev, "pointerType", { value:pointerType });
    el.dispatchEvent(ev);
  };

  // 1. Hovering < 200ms and leaving does NOT reveal New Orchestrator.
  hover(newLineBtn);
  advance(199);
  assert.equal(railMine.classList.contains("is-orch-open"), false, "does not open before 200ms");
  hover(document.getElementById("view"));
  advance(200);
  assert.equal(railMine.classList.contains("is-orch-open"), false, "leaving cancels reveal timer");

  // 2. Hovering >= 200ms reveals New Orchestrator; moving onto it keeps it open; leaving auto-hides it.
  hover(newLineBtn);
  advance(200);
  assert.equal(railMine.classList.contains("is-orch-open"), true, "opens after 200ms hover");
  hover(newOrchBtn);
  advance(500);
  assert.equal(railMine.classList.contains("is-orch-open"), true, "stays open while hovering New Orchestrator");
  hover(document.getElementById("view"));
  advance(219);
  assert.equal(railMine.classList.contains("is-orch-open"), true, "grace period prevents flicker");
  advance(1);
  assert.equal(railMine.classList.contains("is-orch-open"), false, "auto-hides after leaving");

  // 3. Clicking New Orchestrator opens active project (p1) and hides the option.
  hover(newLineBtn);
  advance(200);
  assert.equal(railMine.classList.contains("is-orch-open"), true);
  await ACT["open-quick-orch"]();
  assert.equal(railMine.classList.contains("is-orch-open"), false, "hides immediately on click");
  assert.deepEqual(orchCalls, ["p1"]);

  // 4. When active project is My Canvases, ignores My Canvases and routes to last active real project (p1).
  S.cur = "p-mine";
  railMine.innerHTML = ctx.railQuickNewHTML() + '<div class="rail-item rail-mine"><button type="button" class="rail-row on" data-act="open-my-canvases">My Canvases</button></div>';
  await ACT["open-quick-orch"]();
  assert.deepEqual(orchCalls, ["p1", "p1"]);

  // 5. If app started directly on My Canvases (no prior active project), picks most recently opened real project (p2), ignoring My Canvases & Quick Lines.
  vm.runInContext('QS.lastActiveProjectId = "";', ctx);
  S.cur = "p-mine";
  await ACT["open-quick-orch"]();
  assert.deepEqual(orchCalls, ["p1", "p1", "p2"]);

  // 6. Active Canvas in My Canvases is also ignored in favor of real active project.
  S.cur = "p1";
  window.PenEchoCanvasShell = { active:true, activeProject:"p-mine" };
  await ACT["open-quick-orch"]();
  assert.deepEqual(orchCalls, ["p1", "p1", "p2", "p1"]);
  window.PenEchoCanvasShell = { active:true, activeProject:"p2" };
  await ACT["open-quick-orch"]();
  assert.deepEqual(orchCalls, ["p1", "p1", "p2", "p1", "p2"]);
  delete window.PenEchoCanvasShell;

  // 7. When no eligible projects exist (only My Canvases / Quick Lines), hover does not reveal New Orchestrator.
  S.projects = [myCanvases, quickLines];
  S.cur = "p-mine";
  hover(railMine.querySelector('[data-act="open-quick-start"]'));
  advance(1000);
  assert.equal(railMine.classList.contains("is-orch-open"), false, "does not open when no real project exists");
});
