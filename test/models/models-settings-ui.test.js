"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const read = name => require("../helpers/source.js").page(name);
const plain = v => JSON.parse(JSON.stringify(v));

function settingsCtx({ snapshot = {}, presets } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const ACT = {}, calls = [];
  const S = {
    cur:"p1", projects:[], data:{}, route:{ view:"home" }, shelfPage:"settings", thisComputer:true,
    presets:{ presets:presets || [
      { id:"p1", name:"Claude Code · opus", agent:"claude", model:"opus", available:true },
      { id:"p2", name:"Codex · gpt-6", agent:"codex", model:"gpt-6", available:true },
    ] },
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(),
    localStorage:{ getItem:() => null, setItem:() => {} },
    location:{ hash:"#settings/workflows" },
    history:{ replaceState:() => {}, pushState:() => {} },
    navigator:{ platform:"MacIntel" },
    S, ACT, HOSTED:false, EMBED:false, ICONS:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    agentInfo:id => ({ id, name:id }),
    api:async (url, opts = {}) => { calls.push({ url, method:opts.method || "GET" }); return { ok:true }; },
    toast:() => {}, render:() => {}, closeSwitcher:() => {}, openMenu:() => {},
    themeRow:() => "", cloudAsksSectionHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("quotas.js"), ctx, { filename:"quotas.js" });
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  const snap = { canRun:true, rules:{}, roles:{}, customRoles:[], workflows:[], shownToAgent:0, limits:{ most:16, chars:4000 }, ...snapshot };
  vm.runInContext(`takeWorkflows(${JSON.stringify(snap)});`, ctx);
  return { ctx, ACT, S, document, calls };
}

function zhTree(html) {
  const zhDom = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const zhCtx = {
    window:zhDom.window, document:zhDom.document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage:{ getItem:k => (k === "penecho-language" ? "zh" : null), setItem:() => {} },
    MutationObserver:class { observe() {} disconnect() {} },
  };
  zhCtx.globalThis = zhCtx;
  vm.createContext(zhCtx);
  vm.runInContext(read("i18n.js"), zhCtx, { filename:"i18n.js" });
  zhCtx.linesTranslateTree(zhDom.document.body);
  return { body:zhDom.document.body, t:zhCtx.linesT };
}

test("Settings has a Models tab after Preset agents at #settings/models; Workflows and Autopilot move to Steps 4 and 5", () => {
  const { ctx, S } = settingsCtx();
  const agentsTabs = plain(vm.runInContext("SYS_TABS.filter(t => t.group === 'agents').map(t => [t.id, t.label, t.hash, t.domain])", ctx));
  assert.deepEqual(agentsTabs, [
    ["setup", "Local providers", "#setup", "Project agents · Step 1"],
    ["agents", "Preset agents", "#agents", "Project agents · Step 2"],
    ["models", "Models", "#settings/models", "Project agents · Step 3"],
    ["workflows", "Workflows", "#settings/workflows", "Project agents · Step 4"],
    ["autopilot", "Autopilot", "#settings/autopilot", "Project agents · Step 5"],
  ]);
  assert.equal(vm.runInContext("SETTINGS_TAB_IDS.has('models')", ctx), true, "#settings/models opens directly");
  vm.runInContext("openSettingsTab('models')", ctx);
  assert.equal(S.shelfPage, "settings");
  assert.equal(vm.runInContext("SET.tab", ctx), "models");
  assert.equal(vm.runInContext("sysTabNow()", ctx), "models");
  const body = vm.runInContext("sysBodyHTML('models')", ctx);
  assert.match(body, /Who runs each kind of work/);
});

test("Workflows tab keeps only Options and Workflows; old Models entry points open the Models tab", () => {
  const { ctx, ACT } = settingsCtx();
  const html = vm.runInContext("workflowsSettingsHTML()", ctx);
  const tabs = [...html.matchAll(/data-act="wf-set-tab" data-tab="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs, ["options", "workflows"]);

  ACT["wf-set-tab"]({ dataset:{ tab:"models" } });
  assert.equal(vm.runInContext("sysTabNow()", ctx), "models", "SET.wfTab = 'models' goes to the new tab");
  assert.notEqual(vm.runInContext("SET.wfTab", ctx), "models");

  vm.runInContext("openSettings('workflows')", ctx);
  vm.runInContext("SET.wfTab = 'models'", ctx);
  assert.doesNotMatch(vm.runInContext("workflowsSettingsHTML()", ctx), /Who runs each kind of work/, "a stale wfTab falls back to Options");

  vm.runInContext("openSettings('autopilot')", ctx);
  const auto = vm.runInContext("autopilotSettingsHTML()", ctx);
  assert.match(auto, /data-act="autopilot-models">Open Models</);
  assert.doesNotMatch(auto, /Workflows → Models/);
  ACT["autopilot-models"]();
  assert.equal(vm.runInContext("sysTabNow()", ctx), "models");
});

test("Models tab: three-point rule at the top, six Agent index kinds in order, other workflow roles grouped below", () => {
  const { ctx } = settingsCtx({ snapshot:{
    roles:{ coding:["p1", "p2"] },
    customRoles:[{ id:"legal", name:"Legal" }],
    roleFallback:{ planning:{ id:"p2", name:"Codex · gpt-6" }, legal:{ id:"p1", name:"Claude Code · opus" } },
  } });
  const html = vm.runInContext("modelsSettingsHTML()", ctx);
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const intro = document.querySelector(".models-rule").textContent.replace(/\s+/g, " ");
  assert.match(intro, /Who runs each kind of work\. PenEcho uses these for Autopilot's Auto, a workflow's Step 1 and later steps, and Subtasks an orchestrator hands out\./);
  assert.match(intro, /A model you pick for a Task or a step always wins\./);
  assert.match(intro, /Otherwise the models set here for that kind, in your order: a model already running a job is passed for the next free one; when all are busy, the first again, then on down the list\./);
  assert.match(intro, /With none set, PenEcho uses the Agent index for that kind: of the models within 5 points of the best, the fastest one not running a job\./);
  assert.equal(document.querySelectorAll(".models-rule ol > li").length, 3);
  assert.doesNotMatch(html, /2 or more jobs running/, "the old two-job rule is gone");

  const main = [...document.querySelectorAll('.models-main [data-role-row]')].map(r => [r.dataset.roleRow, r.querySelector("strong").textContent]);
  assert.deepEqual(main, [["planning", "Plan"], ["research", "Research"], ["design", "Design"], ["coding", "Build"], ["review", "Check"], ["writing", "Write"]]);
  const other = document.querySelector(".models-other");
  assert.ok(other, "other roles have their own group");
  assert.match(other.textContent, /Other roles used by workflows/);
  const rest = [...other.querySelectorAll("[data-role-row]")].map(r => [r.dataset.roleRow, r.querySelector("strong").textContent]);
  assert.deepEqual(rest, [["data", "Data"], ["second-opinion", "Challenger"], ["legal", "Legal"]]);
  assert.ok(other.querySelector('[data-act="wf-role-add-start"]'), "Add a role sits with the other roles");

  const row = id => document.querySelector(`[data-role-row="${id}"]`);
  assert.match(row("coding").textContent, /Claude Code · opus/);
  assert.match(row("coding").textContent, /Codex · gpt-6/);
  assert.equal(row("coding").querySelector(".wf-role-empty"), null);
  assert.match(row("planning").querySelector(".wf-role-empty").textContent.replace(/\s+/g, " "), /^Agent index now: Codex · gpt-6$/);
  assert.match(row("data").querySelector(".wf-role-empty").textContent, /^Uses Research$/);
  assert.match(row("second-opinion").querySelector(".wf-role-empty").textContent, /^Uses Check$/);
  assert.match(row("legal").querySelector(".wf-role-empty").textContent.replace(/\s+/g, " "), /^Agent index · All steps: Claude Code · opus$/);
  // No fallback known for Research: the row says where its model comes from, without a model name.
  assert.match(row("research").querySelector(".wf-role-empty").textContent, /^Agent index$/);
  assert.doesNotMatch(html, /The Task’s own agent|A different model, chosen by PenEcho/);
  assert.doesNotMatch(html, /…|···/, "no cut text or bare dots");
  assert.match(html, /data-act="open-agents"/, "the Preset agents link to add a new model stays");
});

test("Models tab with no roleFallback (fallbacker not ready) shows no 'Agent index now' line", () => {
  const { ctx } = settingsCtx();
  const html = vm.runInContext("modelsSettingsHTML()", ctx);
  assert.doesNotMatch(html, /Agent index now/);
});

test("Models tab and the Open Models button read in Chinese", () => {
  const { ctx } = settingsCtx({ snapshot:{ roleFallback:{ planning:{ id:"p2", name:"Codex · gpt-6" } } } });
  const { body, t } = zhTree(vm.runInContext("modelsSettingsHTML()", ctx));
  const text = body.textContent.replace(/\s+/g, " ");
  assert.doesNotMatch(text, /Who runs each kind of work|A model you pick|Otherwise the models set here|With none set|Other roles used by workflows|Uses Research|Uses Check|Agent index now/);
  assert.match(text, /Agent 指数当前：/);
  assert.match(text, /Codex · gpt-6/, "model names stay as they are");
  assert.match(text, /5 分/);
  for (const phrase of ["Autopilot uses your pick, else the first free model set for that kind in Settings → Models, else the Agent index's fastest free model within 5 points of the best.", "Open Models", "Project agents · Step 5", "Uses Research", "Uses Check", "Agent index · All steps:", "Other roles used by workflows"]) {
    assert.notEqual(t(phrase), phrase, `Chinese for "${phrase}"`);
  }
});

test("server: snapshot().roleFallback names the Agent index pick for empty roles only, {} without a fallbacker", t => {
  const Workflows = require("../../modules/workflows/workflows.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "models-settings-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const store = Workflows.createWorkflows({ directory:dir });
  store.setRoles({ roles:{ coding:["p1"] }, customRoles:[{ id:"legal", name:"Legal" }] });
  assert.deepEqual(plain(store.snapshot().roleFallback), {}, "no fallbacker → {}");

  assert.equal(typeof store.setRoleFallbacker, "function");
  const asked = [];
  store.setRoleFallbacker(kind => { asked.push(kind); return kind === "write" ? null : { preset:{}, id:`idx-${kind || "all"}`, name:`Index ${kind || "all"}`, why:"x" }; });
  const fb = plain(store.snapshot().roleFallback);
  assert.equal(fb.coding, undefined, "a role with models has no fallback");
  assert.deepEqual(fb.planning, { id:"idx-plan", name:"Index plan" });
  assert.deepEqual(fb.review, { id:"idx-check", name:"Index check" });
  assert.deepEqual(fb.data, { id:"idx-research", name:"Index research" }, "data uses the research kind");
  assert.deepEqual(fb["second-opinion"], { id:"idx-check", name:"Index check" });
  assert.deepEqual(fb.legal, { id:"idx-all", name:"Index all" }, "custom roles use All steps");
  assert.equal(fb.writing, undefined, "no pick → no entry");
  assert.equal(new Set(asked).size, asked.length, "each kind is asked once per snapshot");

  store.setRoleFallbacker(() => { throw new Error("not ready"); });
  assert.deepEqual(plain(store.snapshot().roleFallback), {}, "a failing fallbacker leaves {}");
  assert.deepEqual(plain(Workflows.BUILT_IN_ROLE_NAMES), {
    planning:"Plan", research:"Research", design:"Design", coding:"Build", review:"Check", writing:"Write", data:"Data", "second-opinion":"Challenger",
  });
});

test("server: http.js wires the role fallbacker to orchestrator.indexPick, guarded until it lands", () => {
  const src = require("../helpers/source.js").source("modules/lines/http.js");
  assert.match(src, /setRoleFallbacker\(kind => \(typeof orchestrator\.indexPick === "function" \? orchestrator\.indexPick\(null, \{ kind \}\) : null\)\)/);
  assert.match(src, /roleFallback:\{\}/, "the no-workflows answer carries an empty roleFallback");
});

test("the page address #settings/models opens the Models tab", () => {
  const src = read("main.js");
  const m = src.match(/const SETTINGS_TABS = new Set\((\[[^\]]*\])\)/);
  assert.ok(m, "main.js keeps its Settings hash tabs");
  assert.ok(JSON.parse(m[1].replace(/'/g, '"')).includes("models"));
});
