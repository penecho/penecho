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
function loadQuickStartEnv({ projects = [], agents = [], presets = [], hosted = false, gitState = null, states = null, failRun = false, quickLinesPath = "", orchestration = null, orchSettingsData = null, orchOn = undefined, storage: savedStorage = null, orchestratorReply = null } = {}) {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div id="app"><aside id="rail"><div id="railMine"></div><nav id="railList"></nav></aside><div class="shell"><div id="projbar"></div><main id="view"></main></div></div>
    <div id="menu"></div>
  </body></html>`);
  document.getElementById("menu").remove();

  const storage = savedStorage || new Map();
  if (orchOn === true) storage.set("penecho-quick-start-orch-v1", "1");
  else if (orchOn === false) storage.set("penecho-quick-start-orch-v1", "0");
  const apiCalls = [], switched = [], toasts = [], toastCalls = [], drawingCalls = [];
  const quickSummary = { id:"p-quick", name:"Quick Lines", quickLines:true, docsPath:"/Users/test/.penecho/project-lines/quick-lines", lines:[], backlog:[], landed:[] };
  let projectList = projects.slice();
  const data = states ? { ...states } : gitState ? { [gitState.id]:gitState } : {};

  const S = {
    projects:projectList,
    data,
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
  const codeFolders = p => (Array.isArray(p?.folders) && p.folders.length > 1 ? p.folders : null);
  const homeFolder = p => codeFolders(p)?.[0]?.path || "";
  const folderProject = (p, folder) => {
    const all = codeFolders(p);
    if (!all || p.folder) return p;
    const f = all.find(x => x.path === folder) || all[0];
    return { ...p, trunk:f.trunk, here:f.here || "", git:f.git, branches:f.branches || {}, folder:f.path, folderName:f.name };
  };
  const targetProject = (p, t) => (p.folder || !codeFolders(p) ? p : folderProject(p, t?.folder || homeFolder(p)));
  const targetBody = (_p, t) => ({
    ...(t?.off ? { offMain:true } : t?.branch ? { branch:t.branch } : t?.new ? { newFrom:t.new } : {}),
    ...(t?.folder ? { folder:t.folder } : {}),
  });

  const orchPresetsList = orchestration?.presets || presets.filter(x => x.available !== false && x.showInPicker !== false);
  const orchSet = { project:null, data:null };
  const settingsFor = id => orchSettingsData || { seen:true, review:true, reviewer:"auto", sync:{ at:Date.now() }, agents:1, costsKnown:true, id };
  const orchStub = orchestration ? {
    orchPresets:() => orchPresetsList,
    orchChosen:() => orchestration.chosen || orchPresetsList[0] || null,
    orchAgentMenu:(anchor) => { ctx._orchMenuAnchor = anchor; },
    orchAgentInnerHTML:(chosen) => `<span class="orch-auto-av" aria-hidden="true"></span><span class="orch-agent-name">${esc(chosen.name || chosen.id)}</span><svg data-ic="down"></svg>`,
    orchAgentLabel:(chosen) => chosen.name || chosen.id,
    orchGearHTML:() => (orchSet.data ? `<button type="button" class="icon-btn orch-gear" data-act="orch-settings" aria-label="Orchestrator settings">gear</button>` : ""),
    orchSettings:(p) => (p && orchSet.project === p.id ? orchSet.data : null),
    loadOrchSettings:async (p) => {
      if (!p) return null;
      if (orchSet.project !== p.id || !orchSet.data) {
        orchSet.project = p.id;
        orchSet.data = settingsFor(p.id);
        if (typeof ctx.refreshQuickStart === "function") ctx.refreshQuickStart();
      }
      return orchSet.data;
    },
    orchCloseSettings:() => { ctx._orchSettingsClosed = (ctx._orchSettingsClosed || 0) + 1; },
  } : {};

  const ctx = vm.createContext({
    window, document, S, ACT, HOSTED:hosted, EMBED:null, MOD_ENTER:"⌘↵", ORCH_KIND:{ Code:"Code", Chat:"Chat", Design:"Design", Research:"Research", Docs:"Docs" },
    $, $$, esc, comp, innerWidth:1280, innerHeight:800,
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
    codeFolders, projectFolders:codeFolders, homeFolder, folderProject, targetProject,
    ageWords:at => at ? "today" : "",
    targetName:(p, t) => t.off ? "Off main" : t.branch || (t.main ? (p.here || p.trunk) : `New branch from ${t.new}`),
    targetBody,
    pageRect:el => el?.getBoundingClientRect?.() || { left:0, top:0, right:0, bottom:0, width:0, height:0 },
    pageViewport:() => ({ width:1280, height:800, scale:1 }),
    pathFor:id => `/projects/${encodeURIComponent(id)}`,
    uploadFiles:async (_p, files) => files.map(f => ({ path:`files/_incoming/${f.name || "file"}`, name:f.name || "file", type:f.type || "" })),
    openDrawing:async (p, _form, opts) => { drawingCalls.push({ pid:p.id, asLine:opts?.asLine, place:opts?.place }); },
    ...orchStub,
    api:async (route, opts = {}) => {
      apiCalls.push({ route, method:opts.method || "GET", body:opts.body });
      if (route === "/quick-lines" && opts.method === "POST") {
        if (!S.projects.some(p => p.quickLines)) S.projects.push(quickSummary);
        return { project:quickSummary };
      }
      if (route.endsWith("/orchestrator/settings")) return settingsFor("p1");
      if (/\/orchestrator(\/save)?$/.test(route)) return orchestratorReply || { line:"orch-line", status:"waiting", auto:{ agent:"codex", kind:"code" }, browserAttached:true };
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
    toast:(msg, action) => { toasts.push(msg); toastCalls.push({ msg, action }); },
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
  return { ctx, document, window, S, ACT, apiCalls, switched, toasts, toastCalls, storage, drawingCalls };
}

test("Quick Start defaults to last accessed project, uses Line composer style (Canvas button, draft default, no Send & run), and switches projects + branches", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const projB = { id:"p2", name:"Beta App", color:"#10b981", code:"/Users/me/beta", docsPath:"/Users/me/Docs/Beta", lastOpenedAt:500 };
  const gitState = { ...projB, git:true, trunk:"main", here:"main", lines:[], branches:{} };
  const agents = [{ id:"codex", name:"Codex", mono:"Cx", color:"#0d9488", available:true, runs:true }];
  const presets = [{ id:"pre-1", name:"Codex High", agent:"codex", model:"gpt-5.4", effort:"high", available:true }];

  const electronPath = "/Users/me/Library/Application Support/PenEcho/project-lines/quick-lines";
  const env = loadQuickStartEnv({ projects:[projA, projB], agents, presets, gitState, quickLinesPath:electronPath, orchOn:false });
  const view = env.document.getElementById("view");
  assert.equal(env.ctx.renderQuickStart(view), true);

  // Default state: last accessed project (Beta App) is selected in the top row above the composer, with Canvas button and compact ↑ split button (no agent picker / no Send & run / no noisy top bar).
  assert.match(view.textContent, /What should we work on\?/);
  assert.doesNotMatch(view.textContent, /This computer/);
  assert.equal(view.querySelector(".qs-context-bar"), null, "no grey top context strip");
  assert.equal(view.querySelector(".qs-subtitle"), null, "no duplicate project subtitle under heading");
  assert.ok(view.querySelector(".qs-hero .qs-where"), "project and branch sit under the question on the same axis");
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Beta App/);
  assert.equal(view.querySelector(".qs-proj-clear"), null, "no permanent × clear button next to project");
  assert.ok(view.querySelector(".qs-git-slot .qs-more-btn"), "branch icon trigger appears for a Git project");
  assert.equal(view.querySelector(".qs-git-slot .qs-more-btn [data-ic='branch']")?.tagName, "SVG", "the default branch control is the branch icon, not ···");
  assert.equal(view.querySelector(".qs-branch-btn"), null, "default trunk branch hides branch button so only the icon shows");
  assert.ok(view.querySelector('[data-act="qs-draw"]'), "Canvas button present in composer bar");
  assert.match(view.querySelector('[data-act="qs-draw"]').textContent, /Canvas/);
  assert.equal(view.querySelector(".qs-agent-pick"), null, "no agent picker on New line page");
  assert.ok(view.querySelector("#qsSendSlot .qs-send-split.is-icon-only"), "default Direct Line CTA uses compact ↑ split button");
  assert.match(view.querySelector("#qsSendSlot .qs-split-main").getAttribute("aria-label"), /Send to an agent/);

  // Send mode dropdown offers only Send to AI (draft) and Save as note — never Send & run — with OS-aware shortcut badges.
  env.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
  assert.deepEqual(Array.from(env.ctx._lastMenu.items, i => i.label), ["Send to AI", "Save as note"]);
  assert.equal(env.ctx._lastMenu.items.some(i => /send & run/i.test(i.label)), false);
  assert.equal(env.ctx._lastMenu.items[0].key, "Enter");
  assert.match(env.ctx._lastMenu.items[1].key, /^(⌘|Ctrl)\+Enter$/);

  // Clear project back to No project: shows Quick Line with exact server-reported Quick Lines path in tooltip and hides branch picker.
  env.ACT["qs-clear-project"]();
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Quick Line/);
  assert.equal(view.querySelector(".qs-more-btn"), null, "'...' Git trigger hidden when No project");
  assert.equal(view.querySelector(".qs-branch-btn"), null, "Git branch button hidden when No project");
  assert.equal(view.querySelector("#qsProjectSlot .qs-project-pick").getAttribute("title"), "Saved locally in ~/Library/Application Support/PenEcho/project-lines/quick-lines");
  assert.ok(view.querySelector("#qsFootHint").classList.contains("is-hidden"), "Direct Line hides the mode hint but keeps its line's height");
  assert.equal(view.querySelector("#qsFootHint").getAttribute("aria-hidden"), "true");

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
    const env = loadQuickStartEnv({ projects:[projA], agents, presets, gitState, orchOn:false });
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
    assert.equal(vm.runInContext("QS.branchTarget", env.ctx), null, "branch resets after a normal Line submit");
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
    const env = loadQuickStartEnv({ projects:[projA], agents, presets, gitState, orchOn:false });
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
  const mineRows = [...document.querySelectorAll("#railMine .rail-row")].map(row => row.dataset.act);
  assert.deepEqual(mineRows.slice(0, 2), ["open-my-canvases", "open-quick-start"], "My Canvases is the top row, New line is under it");

  // 2. Project + button has no native title tooltip, and hovering it shows New Line and the folders to the right of the sidebar.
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
  assert.deepEqual(items, ["New Line", "/Users/me/Docs/PenEcho"], "only New Line and the folders: no New Orchestrator");
  assert.equal(card.querySelector('[data-act="rail-add-orch"]'), null, "project hover card has no New Orchestrator");
  assert.equal(typeof ACT["rail-add-orch"], "undefined", "rail-add-orch action is gone");

  // Clicking New Line leads to New line page with this project selected.
  ACT["rail-add-line"](card.querySelector('[data-act="rail-add-line"]'));
  assert.deepEqual(JSON.parse(JSON.stringify(quickStarted)), [{ projectId:"p1" }]);
  assert.equal(document.querySelector(".rail-card.rail-add-card"), null, "card closes after click");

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
  assert.doesNotMatch(local.ctx.railQuickNewHTML(), /New Orchestrator|open-quick-orch|rail-quick-orch/);
  assert.equal(local.ACT["open-quick-orch"], undefined, "no hover-reveal Orchestrator action");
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
  assert.equal(ctx.linesT("Additional settings"), "更多设置");
  assert.equal(ctx.linesT("New worktree"), "新建 Worktree");
  assert.equal(ctx.linesT("Branches"), "分支列表");
  assert.equal(ctx.linesT("In your folder"), "当前文件夹所在分支");
  assert.equal(ctx.linesT("Off main"), "独立于主线 (Off main)");
  assert.equal(ctx.linesT("No Git · notes, plans, drawings"), "不使用 Git · 笔记、方案、画布");
  assert.equal(ctx.linesT("No branch by that name"), "没有匹配的分支");
  assert.equal(ctx.linesT("Set up an agent…"), "配置 Agent…");
  assert.equal(ctx.linesT("Orchestrator requires a project — click to pick one"), "调度器需要选择一个项目——点击选择");
  assert.equal(ctx.linesT("Pick a project to start as Orchestrator"), "请先选择一个项目以使用调度器");
  assert.equal(ctx.linesT("What should get done or discussed? Type / for quick starts."), "想让调度器完成或讨论什么？输入 / 快速开始。");
  assert.equal(ctx.linesT("Start immediately & open the new Line"), "立即启动调度器并打开新 Line");
  assert.equal(ctx.linesT("Save deferred task & open the new Line"), "保存待启动任务并打开新 Line");
  assert.equal(ctx.linesT("Direct Line"), "直接 Line");
  assert.equal(ctx.linesT("Start an agent on a new Line"), "在一条新 Line 中启动 Agent");
  assert.equal(ctx.linesT("Keep on a new Line without AI"), "保存在新 Line 中，不调用 AI");
  assert.equal(ctx.linesT("How it works"), "工作原理");
  assert.equal(ctx.linesT("Turn on “Show in agent pickers” in Settings → Agents to start an Orchestrator."), "请在「设置 → Agent」中为可用 Agent 开启“在选择器中显示”。");
  assert.equal(ctx.linesT("Search PenEcho…"), "搜索 PenEcho 分支");
  assert.equal(ctx.linesT("New from feature-x"), "新分支自 feature-x");

  // Foot hint keeps its How it works button in Chinese.
  const hint = document.createElement("p");
  hint.innerHTML = 'PenEcho chooses whether to handle this directly or send parts to sub-lines · <button type="button" data-act="orch-how-models">How it works</button>';
  document.body.append(hint);
  ctx.linesTranslateTree(hint);
  assert.match(hint.textContent, /PenEcho 会自动决定直接处理或拆分到子 Line/);
  assert.match(hint.textContent, /工作原理/);
  assert.equal(hint.querySelector('[data-act="orch-how-models"]')?.tagName, "BUTTON");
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
  const env = loadQuickStartEnv({ projects:[projA, projB], orchOn:false });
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

test("Regression: RailCard hover bridge over pin, moving to another project row, and no New Orchestrator in the card", async () => {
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

  // 1. Hovering the project name immediately shows New Line and the folders together, with no New Orchestrator.
  hover(row1);
  let card = document.querySelector(".rail-card.rail-add-card");
  assert.ok(card, "hovering project name immediately opens flyout card");
  assert.equal(item1.classList.contains("is-card-open"), true);
  const sep = card.querySelector("hr.rail-card-sep[role='separator']");
  assert.ok(sep, "separator is there at once");
  const buttons = [...card.querySelectorAll("button")];
  assert.deepEqual(
    buttons.map(b => b.textContent.trim()),
    ["New Line", "~/Docs/PenEcho", "~/src/penecho"]
  );
  assert.equal(card.querySelector('[data-act="rail-add-orch"]'), null, "no New Orchestrator in the card");
  assert.equal(buttons[1].dataset.act, "project-folder");
  assert.equal(buttons[1].dataset.which, "docs");
  assert.equal(buttons[1].dataset.p, "p1");
  assert.equal(buttons[2].dataset.act, "project-folder");
  assert.equal(buttons[2].dataset.which, "code");
  assert.equal(buttons[2].dataset.p, "p1");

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
    ["New Line", "~/Docs/Other", "~/src/other"]
  );

  // Moving outside closes the card after the grace period.
  hover(document.getElementById("view"));
  advance(240);
  assert.equal(document.querySelector(".rail-card.rail-add-card"), null, "card closes after leaving");
  assert.equal(item2.classList.contains("is-card-open"), false);

  assert.equal(typeof ACT["rail-add-orch"], "undefined", "rail-add-orch action is gone");
  assert.equal(canvasClosed, 0);
  void focused; void syncedHash;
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


const gitStateFor = (proj, over = {}) => ({ ...proj, git:true, trunk:"main", here:"main", lines:[], branches:{}, ...over });
const testAgents = [{ id:"codex", name:"Codex", mono:"Cx", color:"#0d9488", available:true, runs:true }];
const testPresets = [{ id:"pre-1", name:"Codex High", agent:"codex", model:"gpt-5.4", effort:"high", available:true }];

test("Direction C segmented mode control defaults to Orchestrator ON, remembers choice, embeds gear inside active tab, and wakes compact ↑ on draft", async () => {
  const proj = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{} });
  const view = env.document.getElementById("view");
  assert.equal(env.ctx.renderQuickStart(view), true);

  const orchTab = () => view.querySelector('#qsOrchSlot [data-act="qs-mode-orch"]');
  const directTab = () => view.querySelector('#qsOrchSlot [data-act="qs-mode-direct"]');
  assert.equal(orchTab().getAttribute("role"), "tab");
  assert.equal(orchTab().getAttribute("aria-selected"), "true", "Orchestrator is selected by default when storage is unset");
  assert.equal(directTab().getAttribute("aria-selected"), "false");
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), undefined, "unset in storage until switched");
  assert.match(view.querySelector(".qs-input").placeholder, /What should get done or discussed\?/);
  assert.match(view.querySelector(".qs-input").getAttribute("aria-label"), /What should get done or discussed\?/);
  assert.ok(view.querySelector("#qsSendSlot .orch-picker"), "coordinator picker appears by default when Orchestrator is on");
  assert.ok(view.querySelector("#qsSendSlot .qs-send-split.is-icon-only"), "compact ↑ split button is default");
  assert.equal(view.querySelector("#qsSendSlot .qs-send-split").classList.contains("is-ready"), false, "empty draft keeps compact ↑ calm");
  assert.match(view.querySelector("#qsSendSlot .qs-orch-go").getAttribute("aria-label"), /^Start \(Enter\)$/);
  assert.ok(view.querySelector('.qs-how .qs-seg-group.is-on #orchGearSlot [data-act="orch-settings"]'), "settings gear is embedded inside active Orchestrator tab under the box");
  assert.ok(view.querySelector(".qs-dock .orch-set-anchor #orchSetPanel"), "settings popover anchor sits under the mode switch");
  assert.ok(view.querySelector(".qs-dock > .qs-composer"), "the box is directly above the mode switch");
  assert.match(view.querySelector("#qsFootHint").textContent, /PenEcho chooses whether to handle this directly or send parts to sub-lines/);
  assert.ok(view.querySelector('#qsFootHint [data-act="orch-how-models"]'), "the hint carries the existing How it works action");

  // Typing draft text wakes up the compact ↑ button (.is-ready).
  env.S.comp["quick-start"].text = "Ship Direction C";
  env.ctx.refreshQuickStart();
  assert.equal(view.querySelector("#qsSendSlot .qs-send-split").classList.contains("is-ready"), true, "draft text activates ink ready state");
  env.S.comp["quick-start"].text = "";
  env.ctx.refreshQuickStart();

  // Switching to Direct Line is remembered across #start reopens.
  env.ACT["qs-mode-direct"](directTab());
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), "0");
  assert.equal(orchTab().getAttribute("aria-selected"), "false");
  assert.equal(directTab().getAttribute("aria-selected"), "true");
  assert.match(view.querySelector("#qsSendSlot .qs-split-main").getAttribute("aria-label"), /Send to an agent/);
  env.ctx.location.hash = "#start/p1";
  await env.ctx.openQuickStart({ projectId:"p1" });
  assert.equal(orchTab().getAttribute("aria-selected"), "false", "Orchestrator stays off after reopening #start");

  // Switching back to Orchestrator is remembered too.
  env.ACT["qs-mode-orch"](orchTab());
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), "1");
  assert.equal(orchTab().getAttribute("aria-selected"), "true");
  await env.ctx.openQuickStart({ projectId:"p1" });
  assert.equal(orchTab().getAttribute("aria-selected"), "true", "Orchestrator stays on after reopening #start");

  // No project pauses Orchestrator without erasing the saved default.
  env.ACT["qs-clear-project"]();
  const muted = orchTab();
  assert.equal(muted.getAttribute("aria-selected"), "false");
  assert.equal(muted.classList.contains("is-blocked"), true);
  assert.equal(muted.getAttribute("title"), "Orchestrator requires a project — click to pick one");
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), "1", "the saved default is not erased");
  assert.equal(view.querySelector(".qs-more-btn"), null, "Git menu hidden with no project");
  assert.equal(view.querySelector(".qs-branch-btn"), null, "Git branch button hidden with no project");

  // Clicking the muted Orchestrator tab opens the project picker and turns Orchestrator on for the picked project.
  env.ACT["qs-mode-orch"](muted);
  const menu = env.document.getElementById("menu");
  assert.ok(menu, "project picker opens from the muted tab");
  assert.ok(env.toasts.some(msg => /Pick a project to start as Orchestrator/.test(msg)));
  menu.querySelector('[data-pick-proj="p1"]').click();
  assert.equal(orchTab().getAttribute("aria-selected"), "true", "picking a project from the muted tab enables Orchestrator");
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), "1");

  // A normal project pick restores the remembered default, including OFF.
  env.ACT["qs-mode-direct"](directTab());
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), "0");
  env.ACT["qs-clear-project"]();
  env.ACT["qs-pick-project"](view.querySelector(".qs-project-pick"));
  env.document.getElementById("menu").querySelector('[data-pick-proj="p1"]').click();
  assert.equal(orchTab().getAttribute("aria-selected"), "false", "normal pick restores the remembered OFF default");

  const savedOn = new Map([["penecho-quick-start-orch-v1", "1"]]);
  const env2 = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{}, storage:savedOn });
  const view2 = env2.document.getElementById("view");
  env2.ctx.renderQuickStart(view2);
  assert.equal(view2.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "true", "stored ON is restored on mount");
  env2.ACT["qs-clear-project"]();
  env2.ACT["qs-pick-project"](view2.querySelector(".qs-project-pick"));
  env2.document.getElementById("menu").querySelector('[data-pick-proj="p1"]').click();
  assert.equal(view2.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "true", "normal pick restores the remembered ON default");

  // Unset storage also defaults back to ON after picking a project from No project.
  const env3 = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{} });
  const view3 = env3.document.getElementById("view");
  env3.ctx.renderQuickStart(view3);
  env3.ACT["qs-clear-project"]();
  assert.equal(view3.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "false");
  env3.ACT["qs-pick-project"](view3.querySelector(".qs-project-pick"));
  env3.document.getElementById("menu").querySelector('[data-pick-proj="p1"]').click();
  assert.equal(view3.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "true", "picking a project with unset storage defaults to Orchestrator ON");
});

test("'...' opens Additional settings, hides '...' when a branch/worktree/Off main is active, and renders a calm non-pill branch button", async () => {
  const proj = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:300 };
  const proj2 = { id:"p2", name:"Beta App", color:"#10b981", code:"/Users/me/beta", docsPath:"/Users/me/Docs/Beta", lastOpenedAt:200 };
  const env = loadQuickStartEnv({ projects:[proj, proj2], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{} });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);

  const more = () => view.querySelector(".qs-more-btn");
  const branchBtn = () => view.querySelector(".qs-branch-btn");
  const gitTrigger = () => view.querySelector('[data-act="qs-more"]');
  const target = () => JSON.parse(JSON.stringify(vm.runInContext("QS.branchTarget", env.ctx)));

  assert.ok(more());
  assert.equal(branchBtn(), null, "default In your folder on main shows only '...' and no branch button");
  env.ACT["qs-more"](gitTrigger());
  let pop = env.document.querySelector(".qs-more-pop");
  assert.ok(pop, "Additional settings popover opens");
  assert.equal(pop.getAttribute("role"), "dialog");
  assert.equal(pop.getAttribute("aria-label"), "Additional settings");
  assert.match(pop.textContent, /Additional settings/);
  assert.match(pop.textContent, /New worktree/);
  assert.match(pop.textContent, /Branch/);
  assert.equal(pop.querySelector(".qs-pop-row [role='switch']").getAttribute("aria-checked"), "false");

  // New worktree ON keeps the popover open, removes '...', and shows the calm branch button.
  pop.querySelector('[data-pop="worktree"]').click();
  pop = env.document.querySelector(".qs-more-pop");
  assert.ok(pop, "popover stays open while toggling New worktree");
  assert.equal(pop.querySelector("[role='switch']").getAttribute("aria-checked"), "true");
  assert.equal(more(), null, "'...' is removed once a worktree/branch is active");
  assert.match(branchBtn().textContent, /New worktree/);
  assert.equal(branchBtn().classList.contains("qs-branch-pill"), false, "calm button is not pill style");
  assert.equal(branchBtn().classList.contains("is-override"), false, "calm button has no loud blue override class");
  assert.deepEqual(target(), { new:"main" });

  // New worktree OFF goes back to In your folder (restores '...' and hides branch button).
  pop.querySelector('[data-pop="worktree"]').click();
  assert.equal(branchBtn(), null);
  assert.ok(more(), "'...' returns when back on default main");

  // Branch flyout: current folder first, trunk and listed branches, search, Off main.
  pop.querySelector('[data-pop="branch"]').click();
  await wait(25);
  let fly = env.document.querySelector(".qs-flyout");
  assert.ok(fly, "Branch flyout opens beside Additional settings");
  assert.equal(fly.querySelector(".qs-fly-search input").getAttribute("placeholder"), "Find a branch");
  assert.match(fly.textContent, /In your folder/);
  assert.match(fly.textContent, /feat\/demo/);
  assert.match(fly.textContent, /Off main/);
  assert.match(fly.textContent, /No Git · notes, plans, drawings/);

  const search = fly.querySelector(".qs-fly-search input");
  search.value = "zzz";
  search.dispatchEvent(new env.window.Event("input", { bubbles:true }));
  assert.match(fly.textContent, /No branch by that name/);
  search.value = "feat";
  search.dispatchEvent(new env.window.Event("input", { bubbles:true }));
  fly.querySelector('[data-pick-branch="feat/demo"]').click();
  assert.deepEqual(target(), { branch:"feat/demo" });
  assert.equal(env.document.querySelector(".qs-more-pop"), null, "popover closes after picking a branch");
  assert.equal(more(), null, "'...' is removed when a branch is selected");
  assert.match(branchBtn().textContent, /feat\/demo/);
  assert.equal(branchBtn().classList.contains("is-override"), false, "selected branch uses calm styling");

  // Clicking the calm branch button opens Additional settings cleanly.
  env.ACT["qs-more"](branchBtn());
  assert.ok(env.document.querySelector(".qs-more-pop"));
  env.document.querySelector(".qs-more-pop [data-pop='branch']").click();
  await wait(25);
  fly = env.document.querySelector(".qs-flyout");
  assert.match(fly.textContent, /feat\/demo/);

  // Off main clears New worktree and shows the calm Off main button without '...'.
  fly.querySelector("[data-pick-off]").click();
  assert.deepEqual(target(), { off:true });
  assert.equal(more(), null);
  assert.match(branchBtn().textContent, /Off main/);
  assert.equal(branchBtn().classList.contains("is-off"), true);

  // New worktree from a non-trunk base: the Branch flyout picks the base.
  env.ACT["qs-more"](gitTrigger());
  env.document.querySelector(".qs-more-pop [data-pop='worktree']").click();
  assert.deepEqual(target(), { new:"main" });
  env.document.querySelector(".qs-more-pop [data-pop='branch']").click();
  await wait(25);
  env.document.querySelector('.qs-flyout [data-pick-branch="feat/demo"]').click();
  assert.deepEqual(target(), { new:"feat/demo" });
  assert.equal(more(), null);
  assert.match(branchBtn().textContent, /New from feat\/demo/);

  // Turning New worktree off restores the base branch.
  env.ACT["qs-more"](gitTrigger());
  env.document.querySelector(".qs-more-pop [data-pop='worktree']").click();
  assert.deepEqual(target(), { branch:"feat/demo" });

  // Every visit to #start resets the branch; so does switching project.
  env.ctx.location.hash = "#start/p1";
  await env.ctx.openQuickStart({ projectId:"p1" });
  assert.equal(target(), null, "reopening #start resets to In your folder");
  vm.runInContext('QS.branchTarget = { branch:"feat/demo" };', env.ctx);
  env.ACT["qs-pick-project"](view.querySelector(".qs-project-pick"));
  env.document.getElementById("menu").querySelector('[data-pick-proj="p2"]').click();
  assert.equal(target(), null, "switching project resets the branch");

  // A folder checked out on feature-x shows the calm branch button and omits '...'.
  const featureState = gitStateFor(proj, { here:"feature-x" });
  const env2 = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:featureState }, orchestration:{} });
  const view2 = env2.document.getElementById("view");
  env2.ctx.renderQuickStart(view2);
  const featureBtn = view2.querySelector(".qs-branch-btn");
  assert.match(featureBtn.textContent, /feature-x/);
  assert.equal(view2.querySelector(".qs-more-btn"), null, "'...' is omitted when a non-trunk branch is already shown");
});

test("Multi-folder projects show Code folder in Additional settings; default first folder stays '...' even when homeFolder returns empty", async () => {
  const proj = { id:"p1", name:"Suite", color:"#2563eb", code:"/Users/me/app", docsPath:"/Users/me/Docs/Suite", lastOpenedAt:100 };
  const f1 = { name:"app", path:"/Users/me/app", git:true, trunk:"main", here:"main", branches:{} };
  const f2 = { name:"cloud", path:"/Users/me/cloud", git:true, trunk:"main", here:"feature-x", branches:{} };
  const state = gitStateFor(proj, { folders:[f1, f2] });
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:state }, orchestration:{} });
  // Simulate panorama.js homeFolder returning "" when the project home is on the "All folders" tab.
  env.ctx.homeFolder = () => "";
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  const target = () => JSON.parse(JSON.stringify(vm.runInContext("QS.branchTarget", env.ctx)));

  assert.ok(view.querySelector(".qs-more-btn"));
  assert.equal(view.querySelector(".qs-branch-btn"), null, "first folder on main stays '...' with no branch button even when homeFolder() is empty");
  env.ACT["qs-more"](view.querySelector(".qs-more-btn"));
  let pop = env.document.querySelector(".qs-more-pop");
  assert.match(pop.textContent, /Code folder/);
  assert.match(pop.querySelector('[data-pop="folder"]').textContent, /app/);

  pop.querySelector('[data-pop="folder"]').click();
  let fly = env.document.querySelector(".qs-flyout");
  assert.ok(fly, "Code folder flyout opens beside the popover");
  assert.match(fly.textContent, /\/Users\/me\/app/);
  assert.match(fly.textContent, /\/Users\/me\/cloud/);
  fly.querySelector('[data-pick-folder="/Users/me/cloud"]').click();

  assert.deepEqual(target(), { main:true, folder:"/Users/me/cloud" });
  assert.ok(env.document.querySelector(".qs-more-pop"), "popover stays open after switching folder");
  assert.equal(view.querySelector(".qs-more-btn"), null, "'...' hides when non-default folder is active");
  assert.match(view.querySelector(".qs-branch-btn").textContent, /cloud · feature-x/);

  // Back to the first folder restores '...' and hides the branch button again.
  env.document.querySelector(".qs-more-pop [data-pop='folder']").click();
  env.document.querySelector('.qs-flyout [data-pick-folder="/Users/me/app"]').click();
  assert.equal(view.querySelector(".qs-branch-btn"), null);
  assert.ok(view.querySelector(".qs-more-btn"));
});

test("A project without Git hides '...' completely while the Orchestrator gear still works in the segmented tab", async () => {
  const proj = { id:"p1", name:"Notes", color:"#0d9488", docsPath:"/Users/me/Docs/Notes", lastOpenedAt:100 };
  const state = { ...proj, git:false, trunk:"main", here:"", lines:[], branches:{} };
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:state }, orchestration:{}, orchOn:true });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);

  assert.equal(view.querySelector(".qs-git-slot"), null, "no Git menu for a project without Git");
  assert.equal(view.querySelector(".qs-more-btn"), null);
  assert.equal(view.querySelector(".qs-branch-btn"), null);
  assert.equal(view.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "true");
  assert.match(view.querySelector(".qs-input").placeholder, /What should get done or discussed\?/);
  const gear = view.querySelector('#orchGearSlot [data-act="orch-settings"]');
  assert.ok(gear, "gear appears inside active Orchestrator tab");
  const panel = view.querySelector(".qs-dock .orch-set-anchor #orchSetPanel");
  assert.ok(panel, "the same 3-row settings popover is mounted under the top row");
  assert.equal(panel.hidden, true);
  env.ctx.ACT["orch-settings"] = () => { panel.hidden = false; };
  gear.click();
  env.ctx.ACT["orch-settings"]();
  assert.equal(panel.hidden, false, "gear opens Orchestrator settings on a non-Git project");

  env.ACT["qs-mode-direct"](view.querySelector('[data-act="qs-mode-direct"]'));
  assert.equal(view.querySelector("#orchGearSlot"), null, "gear goes away when Direct Line is active");
  assert.equal(env.storage.get("penecho-quick-start-orch-v1"), "0");
});

test("Orchestrator Start posts the job with placement + browser transfer, opens the new Line, and resets branch and mode", async () => {
  const proj = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{}, orchOn:true });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  const transferred = [];
  env.window.isQuickLineBrowserAttached = () => true;
  env.window.onOrchestratorBrowserTransferred = (...args) => transferred.push(args);

  env.S.comp["quick-start"].text = "Plan the release";
  vm.runInContext('QS.branchTarget = { new:"main" }; QS.orchMode = "start";', env.ctx);
  await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));

  const call = env.apiCalls.find(c => /\/orchestrator$/.test(c.route));
  assert.ok(call, "POST /orchestrator");
  assert.equal(call.method, "POST");
  assert.equal(call.body.goal, "Plan the release");
  assert.equal(call.body.preset, "pre-1");
  assert.equal(call.body.newFrom, "main");
  assert.equal(call.body.attachBrowser, true);
  assert.equal(call.body.attachBrowserFrom, "quick-lines/__new-line__");
  assert.match(call.body.requestId, /^[0-9a-f]{32}$/);
  assert.deepEqual(transferred, [["p1", "orch-line", "quick-lines/__new-line__"]]);
  assert.deepEqual(JSON.parse(JSON.stringify(env.switched)), [{ id:"p1", opts:{ route:{ view:"line", line:"orch-line" }, fresh:true } }]);
  assert.ok(env.toastCalls.some(t => /Orchestrator started with browser/.test(t.msg)));
  assert.equal(vm.runInContext("QS.branchTarget", env.ctx), null, "branch resets after starting");
  assert.equal(vm.runInContext("QS.orchMode", env.ctx), "start", "mode resets after starting");
  assert.equal(env.S.quickStart, false);
});

test("Orchestrator Add for later posts /orchestrator/save, opens the new Line smoothly, and resets branch and mode", async () => {
  const proj = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{}, orchOn:true });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  env.window.isQuickLineBrowserAttached = () => true;
  env.window.onOrchestratorBrowserTransferred = () => {};

  env.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
  assert.deepEqual(Array.from(env.ctx._lastMenu.items, i => i.label), ["Start", "Add for later"]);
  assert.equal(env.ctx._lastMenu.items.find(i => i.label === "Start").note, "Start immediately & open the new Line");
  assert.equal(env.ctx._lastMenu.items.find(i => i.label === "Add for later").note, "Save deferred task & open the new Line");
  env.ctx._lastMenu.items.find(i => i.label === "Add for later").fn();
  assert.equal(vm.runInContext("QS.orchMode", env.ctx), "later");
  assert.match(view.querySelector("#qsSendSlot .qs-orch-go").textContent, /Add for later/);
  assert.match(view.querySelector("#qsFootHint").textContent, /Adds an Orchestrator job for later/);
  assert.match(view.querySelector("#qsFootHint").textContent, /PenEcho chooses whether to run directly or send parts to sub-lines/);

  const ta = view.querySelector(".qs-input");
  ta.value = "Read this tomorrow";
  env.S.comp["quick-start"].text = "Read this tomorrow";
  vm.runInContext('QS.branchTarget = { branch:"feat/demo" };', env.ctx);
  await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));

  const call = env.apiCalls.find(c => /\/orchestrator\/save$/.test(c.route));
  assert.ok(call, "POST /orchestrator/save");
  assert.equal(call.body.branch, "feat/demo");
  assert.equal(call.body.attachBrowserFrom, "quick-lines/__new-line__");
  assert.deepEqual(JSON.parse(JSON.stringify(env.switched)), [{ id:"p1", opts:{ route:{ view:"line", line:"orch-line" }, fresh:true } }]);
  assert.equal(env.S.quickStart, false);
  assert.equal(vm.runInContext("QS.branchTarget", env.ctx), null, "branch resets after saving for later");
  assert.equal(vm.runInContext("QS.orchMode", env.ctx), "start", "mode resets after saving for later");
  const added = env.toastCalls.find(t => /Task added for later with browser/.test(t.msg));
  assert.ok(added, "Add for later toast");
  assert.equal(added.action, undefined, "no redundant Open toast action when already opening the new Line");
  assert.equal(env.S.comp["quick-start"].text, "");
});

test("Canvas with an empty draft while Orchestrator is on attaches to the job, never opening a standalone Canvas Line", async () => {
  const proj = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{}, orchOn:true });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);

  await env.ctx.ACT["qs-draw"](view.querySelector('[data-act="qs-draw"]'));
  assert.equal(env.drawingCalls[0].pid, "p1");
  assert.equal(env.drawingCalls[0].asLine, false, "Orchestrator canvas attaches to the prompt");

  env.ACT["qs-mode-direct"](view.querySelector('[data-act="qs-mode-direct"]'));
  await env.ctx.ACT["qs-draw"](view.querySelector('[data-act="qs-draw"]'));
  assert.equal(env.drawingCalls[1].asLine, true, "without Orchestrator an empty draft opens a Canvas Line");
});

test("Sidebar has no hover-revealed New Orchestrator and no .rail-quick-orch markup", () => {
  const proj = { id:"p1", name:"Alpha", color:"#2563eb", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[proj] });
  const html = env.ctx.railQuickNewHTML();
  assert.match(html, /data-act="open-quick-start"/);
  assert.match(html, /New line/);
  assert.doesNotMatch(html, /New Orchestrator|open-quick-orch|rail-quick-orch|is-orch-open/);
  assert.equal(env.ACT["open-quick-orch"], undefined);
  const css = fs.readFileSync(path.join(__dirname, "../public/lines/quick-line.css"), "utf8");
  assert.doesNotMatch(css, /\.rail-quick-orch/);
  assert.match(css, /\.qs-where\s*\{[^}]*justify-content:\s*center;/);
  assert.match(css, /\.qs-dock\s*\{[^}]*margin-top:\s*26px;/);
});

test("Regression: New worktree + non-default base branch shows base in popover/flyout, OS-aware shortcut badges switch macOS vs Windows/Linux, and image-only Orchestrator submit sends fallback goal", async () => {
  const proj = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:100 };
  const env = loadQuickStartEnv({ projects:[proj], agents:testAgents, presets:testPresets, states:{ p1:gitStateFor(proj) }, orchestration:{}, orchOn:true });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);

  // Set New worktree off feat/demo and open via calm branch button click (no '...').
  vm.runInContext('QS.branchTarget = { new:"feat/demo" };', env.ctx);
  env.ctx.refreshQuickStart();
  const btn = view.querySelector(".qs-branch-btn");
  assert.ok(btn);
  assert.equal(view.querySelector(".qs-more-btn"), null, "'...' is hidden when a worktree/branch is active");
  env.ACT["qs-more"](btn);
  const branchRow = env.document.querySelector(".qs-more-pop [data-pop='branch']");
  assert.match(branchRow.textContent, /feat\/demo/, "Branch row shows the worktree base branch, not main");
  branchRow.click();
  await wait(25);
  assert.equal(env.document.querySelector(".qs-more-pop [data-pop='branch']").classList.contains("is-open"), true, "clicking Branch marks row open");
  const fly = env.document.querySelector(".qs-flyout");
  assert.equal(fly.querySelector('[data-pick-branch="feat/demo"]').classList.contains("on"), true, "base branch is marked active in flyout");
  assert.equal(fly.querySelector('[data-pick-branch="__here__"]').classList.contains("on"), false, "In your folder is not falsely checked");

  // Second click on the branch button toggles the popover closed.
  env.ACT["qs-more"](btn);
  assert.equal(env.document.querySelector(".qs-more-pop"), null);

  // OS-aware shortcut labels in the action menu: Mac = ⌘+Enter, Windows/Linux = Ctrl+Enter.
  env.ctx.MAC_KEYS = true;
  env.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
  assert.deepEqual(Array.from(env.ctx._lastMenu.items, i => i.key), ["Enter", "⌘+Enter"]);
  env.ctx.MAC_KEYS = false;
  env.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
  assert.deepEqual(Array.from(env.ctx._lastMenu.items, i => i.key), ["Enter", "Ctrl+Enter"]);

  // Busy spinner renders when QS.sending is true in Orchestrator mode.
  vm.runInContext("QS.sending = true;", env.ctx);
  env.ctx.refreshQuickStart();
  assert.match(view.querySelector("#qsSendSlot").textContent, /Starting…/);
  assert.equal(view.querySelector("#qsSendSlot .qs-send-btn").disabled, true);
  vm.runInContext("QS.sending = false;", env.ctx);
  env.ctx.refreshQuickStart();

  // Submitting an Orchestrator job with only an attached drawing (no typed words) sends a non-empty fallback goal.
  env.ctx.uploadFiles = async () => [{ path:"files/_incoming/sketch.png", name:"sketch.png", type:"image/png" }];
  env.S.comp["quick-start"].text = "";
  env.S.comp["quick-start"].files = [{ id:"a1", name:"sketch.png", type:"image/png", path:"files/_incoming/sketch.png" }];
  await env.ctx.quickStartSubmit(view.querySelector(".qs-composer"));
  const call = env.apiCalls.find(c => /\/orchestrator$/.test(c.route));
  assert.ok(call);
  assert.equal(call.body.goal, "See the picture.");
  assert.equal(call.body.attachments.length, 1);
});

test("Switching back to Quick Start keeps the input caret and selection where they were instead of resetting to 0", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body><main id="view"></main></body></html>`);
  // Simulate Chromium/WebKit textarea selection semantics: fresh textareas start at 0,0.
  const taProto = Object.getPrototypeOf(document.createElement("textarea"));
  const selectionState = new WeakMap();
  const stateOf = el => {
    let s = selectionState.get(el);
    if (!s) { s = { start:0, end:0, dir:"none" }; selectionState.set(el, s); }
    return s;
  };
  Object.defineProperties(taProto, {
    selectionStart:{ configurable:true, get() { return stateOf(this).start; }, set(v) { stateOf(this).start = Number(v) || 0; } },
    selectionEnd:{ configurable:true, get() { return stateOf(this).end; }, set(v) { stateOf(this).end = Number(v) || 0; } },
    selectionDirection:{ configurable:true, get() { return stateOf(this).dir; }, set(v) { stateOf(this).dir = v || "none"; } },
  });
  taProto.setSelectionRange = function (start, end, dir = "none") {
    const len = String(this.value || "").length;
    const s = stateOf(this);
    s.start = Math.max(0, Math.min(len, Number(start) || 0));
    s.end = Math.max(0, Math.min(len, Number(end) || 0));
    s.dir = dir || "none";
  };

  let activeEl = document.body;
  Object.defineProperty(document, "activeElement", { configurable:true, get() { return activeEl; } });
  const origFocus = taProto.focus;
  taProto.focus = function () { activeEl = this; return origFocus?.apply(this, arguments); };

  const proj = { id:"p1", name:"PenEcho", color:"#2563eb", code:"/tmp/penecho", docsPath:"/tmp/docs", lastOpenedAt:100 };
  const S = {
    projects:[proj],
    data:{ p1:{ ...proj, git:false, lines:[], landed:[], backlog:[], branches:{} } },
    cur:"p1",
    route:{ view:"home" },
    comp:{},
    quickStart:true,
    shelfPage:false,
    thisComputer:true,
  };
  const sessionMap = new Map();
  const ctx = vm.createContext({
    window, document, S, ACT:{}, HOSTED:false, EMBED:null, COMMANDS:[], TOPIC_TEMPLATES:[], KIND:{},
    navigator:{ platform:"MacIntel", userAgent:"Mac" },
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? ""),
    ic:() => "",
    glyph:() => "",
    brandMark:() => "",
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    uid:p => `${p}-1`,
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"8px", paddingBottom:"8px" }),
    project:id => S.data[id || S.cur] || null,
    can:() => true,
    pathFor:id => `/projects/${id}`,
    assetUrl:(p, rel) => `/api/file/${p.id}/${rel}`,
    listsFiles:() => false,
    fileEntry:() => null,
    targetBody:() => ({}),
    uploadFiles:async () => [],
    orchPresets:() => [{ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }],
    orchChosen:() => ({ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }),
    orchAgentLabel:p => p.name,
    orchAgentInnerHTML:(p, label) => `<span>${label}</span>`,
    orchGearHTML:() => "",
    orchSettings:() => ({}),
    api:async () => ({ line:"line-1", status:"working" }),
    loadProjects:async () => {},
    loadState:async () => {},
    switchProject:async () => {},
    closeMenu:() => {},
    closeSwitcher:() => {},
    refreshChrome:() => {},
    unmountLine:() => {},
    SHEET:null,
    toast:() => {},
    location:{ hash:"#start/p1" },
    history:{ replaceState:() => {} },
    localStorage:{ getItem:() => null, setItem:() => {} },
    sessionStorage:{
      getItem:k => (sessionMap.has(k) ? sessionMap.get(k) : null),
      setItem:(k, v) => { sessionMap.set(k, String(v)); },
      removeItem:k => { sessionMap.delete(k); },
    },
    URL,
    setTimeout:() => 0,
    clearTimeout,
    Date, JSON, Math, Object, Array, Set, Map, WeakMap, Promise, Boolean, String, Number,
    encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/composer.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/lines/quick-line.js"), "utf8"), ctx);

  const view = document.getElementById("view");
  ctx.renderQuickStart(view);
  let ta = view.querySelector(".qs-input");

  // 1. User types text; caret stays at the end (21) when switching away and back.
  ta.value = "if switch back to new";
  ta.setSelectionRange(21, 21, "forward");
  ta.dispatchEvent(new window.Event("input", { bubbles:true }));

  // Switch away to another page (destroys #qsRoot).
  ctx.saveComposerCarets(view);
  S.quickStart = false;
  view.innerHTML = `<div class="page">Other page</div>`;
  activeEl = document.body;

  // Switch back to Quick Start.
  S.quickStart = true;
  ctx.renderQuickStart(view);
  ta = view.querySelector(".qs-input");
  assert.equal(ta.value, "if switch back to new");
  assert.equal(document.activeElement, ta);
  assert.equal(ta.selectionStart, 21, "caret stays at end instead of resetting to 0");
  assert.equal(ta.selectionEnd, 21);

  // 2. User moves caret to the middle (index 9) and scrolls; switching away and back restores exact position.
  ta.setSelectionRange(9, 9, "none");
  ta.scrollTop = 24;
  ta.dispatchEvent(new window.Event("keyup", { bubbles:true }));
  ta.dispatchEvent(new window.Event("blur"));

  S.quickStart = false;
  view.innerHTML = `<div class="page">Other page</div>`;
  S.quickStart = true;
  ctx.renderQuickStart(view);
  ta = view.querySelector(".qs-input");
  assert.equal(ta.selectionStart, 9, "caret stays in the middle where it was");
  assert.equal(ta.selectionEnd, 9);
  assert.equal(ta.scrollTop, 24, "scrollTop is preserved too");

  // 3. User selects a range (3..9 backward); switching away without blur (e.g. shortcut) still restores the range.
  ta.setSelectionRange(3, 9, "backward");
  ctx.saveComposerCarets(view);
  S.quickStart = false;
  view.innerHTML = `<div class="page">Other page</div>`;
  S.quickStart = true;
  ctx.renderQuickStart(view);
  ta = view.querySelector(".qs-input");
  assert.equal(ta.selectionStart, 3);
  assert.equal(ta.selectionEnd, 9);
  assert.equal(ta.selectionDirection, "backward");

  // 4. Explicit cursor placement at 0 is respected (stays at 0).
  ta.setSelectionRange(0, 0, "none");
  ta.dispatchEvent(new window.Event("mouseup", { bubbles:true }));
  S.quickStart = false;
  view.innerHTML = `<div class="page">Other page</div>`;
  S.quickStart = true;
  ctx.renderQuickStart(view);
  ta = view.querySelector(".qs-input");
  assert.equal(ta.selectionStart, 0);
  assert.equal(ta.selectionEnd, 0);

  // 5. Saved draft in sessionStorage preserves caret across reload via rememberBoxes / restoreBoxes.
  ta.setSelectionRange(14, 14, "none");
  ta.dispatchEvent(new window.Event("keyup", { bubbles:true }));
  ctx.rememberBoxes();
  S.comp = {};
  await ctx.restoreBoxes();
  S.quickStart = false;
  view.innerHTML = `<div class="page">Other page</div>`;
  S.quickStart = true;
  ctx.renderQuickStart(view);
  ta = view.querySelector(".qs-input");
  assert.equal(ta.selectionStart, 14, "sessionStorage restore keeps saved caret");
  assert.equal(ta.selectionEnd, 14);

  // 6. Draft text with no recorded caret defaults to the end of the text, not 0.
  delete S.comp["quick-start"].caret;
  S.quickStart = false;
  view.innerHTML = `<div class="page">Other page</div>`;
  S.quickStart = true;
  ctx.renderQuickStart(view);
  ta = view.querySelector(".qs-input");
  assert.equal(ta.selectionStart, 21, "fallback without saved caret places cursor at end of text");
  assert.equal(ta.selectionEnd, 21);

  // 7. Submitting clears the saved caret so a fresh draft does not inherit stale offsets.
  await ctx.quickStartSubmit(view.querySelector(".qs-composer"));
  assert.equal(S.comp["quick-start"].text, "");
  assert.equal(S.comp["quick-start"].caret, undefined);
});

test("Quick Start uses the current project (not last dropdown selection) while remembering Orchestrator/Direct Line across visits and reloads", async () => {
  const projA = { id:"p1", name:"Alpha App", color:"#2563eb", code:"/Users/me/alpha", docsPath:"/Users/me/Docs/Alpha", lastOpenedAt:500 };
  const projB = { id:"p2", name:"Beta App", color:"#10b981", code:"/Users/me/beta", docsPath:"/Users/me/Docs/Beta", lastOpenedAt:100 };
  const sharedStorage = new Map([["penecho-quick-start-project-v1", "p:p2"]]);

  const env = loadQuickStartEnv({
    projects:[projA, projB],
    agents:testAgents,
    presets:testPresets,
    states:{ p1:gitStateFor(projA), p2:gitStateFor(projB) },
    orchestration:{},
    storage:sharedStorage,
  });
  env.S.cur = "p1";
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);

  // Uses current project (Alpha App), ignoring any stale penecho-quick-start-project-v1 key, with Orchestrator ON by default.
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Alpha App/);
  assert.equal(view.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "true");

  // Pick Beta App in the dropdown and switch to Direct Line -> only Orchestrator/Direct Line is persisted.
  env.ACT["qs-pick-project"](view.querySelector(".qs-project-pick"));
  env.document.getElementById("menu").querySelector('[data-pick-proj="p2"]').click();
  env.ACT["qs-mode-direct"](view.querySelector('[data-act="qs-mode-direct"]'));
  assert.equal(sharedStorage.get("penecho-quick-start-orch-v1"), "0");
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Beta App/);
  assert.equal(view.querySelector('[data-act="qs-mode-direct"]').getAttribute("aria-selected"), "true");

  // Opening Project A's line (S.cur = p1) and entering New line selects Project A (not Beta App), while keeping Direct Line.
  env.S.quickStart = false;
  env.S.cur = "p1";
  await env.ctx.openQuickStart();
  assert.equal(env.ctx.location.hash, "start/p1");
  assert.equal(vm.runInContext("QS.projectId", env.ctx), "p1");
  assert.equal(vm.runInContext("QS.explicitNone", env.ctx), false);
  assert.equal(vm.runInContext("QS.orchOn", env.ctx), false);

  // Opening Project B's line (S.cur = p2) and entering New line selects Project B even though Project A has a newer lastOpenedAt.
  env.S.quickStart = false;
  env.S.cur = "p2";
  await env.ctx.openQuickStart();
  assert.equal(env.ctx.location.hash, "start/p2");
  assert.equal(vm.runInContext("QS.projectId", env.ctx), "p2");
  assert.equal(vm.runInContext("QS.orchOn", env.ctx), false);

  // Selecting No project in Quick Start does not override the current project on the next visit.
  env.S.quickStart = true;
  env.ctx.renderQuickStart(view);
  env.ACT["qs-pick-project"](view.querySelector(".qs-project-pick"));
  env.document.getElementById("menu").querySelector('[data-pick-proj=""]').click();
  assert.match(view.querySelector("#qsProjectSlot").textContent, /Quick Line/);
  assert.equal(sharedStorage.get("penecho-quick-start-orch-v1"), "0");

  env.S.quickStart = false;
  env.S.cur = "p1";
  await env.ctx.openQuickStart();
  assert.equal(env.ctx.location.hash, "start/p1");
  assert.equal(vm.runInContext("QS.projectId", env.ctx), "p1");
  assert.equal(vm.runInContext("QS.explicitNone", env.ctx), false);

  // Explicit openQuickStart({ projectId: "p2" }) or { noProject: true } honors that explicit target without overriding later visits from Project A.
  await env.ctx.openQuickStart({ projectId:"p2" });
  assert.equal(env.ctx.location.hash, "start/p2");
  await env.ctx.openQuickStart({ noProject:true });
  assert.equal(env.ctx.location.hash, "start");
  assert.equal(vm.runInContext("QS.projectId", env.ctx), "");
  assert.equal(vm.runInContext("QS.explicitNone", env.ctx), true);

  env.S.quickStart = false;
  env.S.cur = "p1";
  await env.ctx.openQuickStart();
  assert.equal(env.ctx.location.hash, "start/p1");
  assert.equal(vm.runInContext("QS.projectId", env.ctx), "p1");

  // Fresh reload while on Project A restores Project A + saved Direct Line selection.
  const envReload = loadQuickStartEnv({
    projects:[projA, projB],
    agents:testAgents,
    presets:testPresets,
    states:{ p1:gitStateFor(projA), p2:gitStateFor(projB) },
    orchestration:{},
    storage:sharedStorage,
  });
  envReload.S.cur = "p1";
  const viewReload = envReload.document.getElementById("view");
  envReload.ctx.renderQuickStart(viewReload);
  assert.match(viewReload.querySelector("#qsProjectSlot").textContent, /Alpha App/);
  assert.equal(viewReload.querySelector('[data-act="qs-mode-direct"]').getAttribute("aria-selected"), "true");
  assert.equal(viewReload.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "false");

  // Switching back to Orchestrator persists across reloads and survives temporary No project selection.
  envReload.ACT["qs-mode-orch"](viewReload.querySelector('[data-act="qs-mode-orch"]'));
  assert.equal(sharedStorage.get("penecho-quick-start-orch-v1"), "1");
  envReload.ACT["qs-clear-project"]();
  assert.equal(sharedStorage.get("penecho-quick-start-orch-v1"), "1");

  // Re-rendering an already-mounted Quick Start syncs Orchestrator/Direct Line from localStorage.
  envReload.ACT["qs-pick-project"](viewReload.querySelector(".qs-project-pick"));
  envReload.document.getElementById("menu").querySelector('[data-pick-proj="p1"]').click();
  assert.equal(viewReload.querySelector('[data-act="qs-mode-orch"]').getAttribute("aria-selected"), "true");
  sharedStorage.set("penecho-quick-start-orch-v1", "0");
  envReload.ctx.renderQuickStart(viewReload);
  assert.equal(viewReload.querySelector('[data-act="qs-mode-direct"]').getAttribute("aria-selected"), "true");

  // If S.cur is not an eligible project (e.g. null), fall back to the most recently opened eligible project.
  const envFallback = loadQuickStartEnv({
    projects:[projA, projB],
    agents:testAgents,
    presets:testPresets,
    states:{ p1:gitStateFor(projA), p2:gitStateFor(projB) },
    orchestration:{},
    storage:sharedStorage,
  });
  const viewFallback = envFallback.document.getElementById("view");
  envFallback.ctx.renderQuickStart(viewFallback);
  assert.match(viewFallback.querySelector("#qsProjectSlot").textContent, /Alpha App/);
  assert.equal(viewFallback.querySelector('[data-act="qs-mode-direct"]').getAttribute("aria-selected"), "true");

  // Desktop Cmd+N (new-line) uses ACT['open-quick-start'] so it uses the current project consistently with the sidebar button.
  const desktopMenuSrc = fs.readFileSync(path.join(__dirname, "../public/lines/desktop-menu.js"), "utf8");
  assert.match(desktopMenuSrc, /case 'new-line':\s*leaveOverlays\(\);\s*ACT\['open-quick-start'\]\?\.\(\);\s*return;/);
});
