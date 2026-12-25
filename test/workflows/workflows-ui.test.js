"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const read = name => require("../helpers/source.js").page(name);
const optTabsOf = html => [...html.matchAll(/data-act="wf-set-tab" data-tab="([^"]+)"/g)].map(m => m[1]);

function sampleWorkflows() {
  return [
    {
      id:"small-bug-fix", name:"Small bug fix", version:"1.0.0",
      description:"One clear fault fixed cleanly.", notFor:"New capabilities.",
      author:"PenEcho", license:"", source:"shipped", customised:false,
      enabled:true, valid:true, error:"",
      chain:[
        { id:"fix", name:"Fix", type:"normal", role:"coding", when:"always" },
        { id:"review", name:"Review", type:"review", role:"review", when:"always" },
        { id:"fix-findings", name:"Fix what the review found", type:"normal", role:"coding", when:"review found P0 or P1" },
      ],
      update:null,
    },
    {
      id:"my-release", name:"Release check", version:"1.2.0",
      description:"Checks before release.", notFor:"Quick typos.",
      author:"Me", license:"MIT", source:"mine", customised:false,
      enabled:true, valid:true, error:"",
      chain:[{ id:"check", name:"Check", type:"normal", role:"coding", when:"always" }],
      update:null,
    },
  ];
}

test("Workflows page renders Yours + Market mount point, editor 4 tabs + raw Markdown, and field validation errors", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const calls = [], toasts = [];
  const ACT = {};
  const S = { route:{ view:"workflows" }, quickStart:false, newPage:false, shelfPage:"", presets:{ presets:[{ id:"p-codex", name:"Codex · gpt-6", agent:"codex", available:true }] } };
  const wfs = sampleWorkflows();
  const detailMd = `---\nformat: 1\nid: small-bug-fix\nname: Small bug fix\nversion: 1.0.0\ndescription: One clear fault.\nnot for: New features.\nauthor: PenEcho\n---\n\n# Small bug fix\n\nSummary.\n\n## Step 1 · Fix\n- id: fix\n- type: normal\n- role: coding\n- skills: prove-it\n\nFix it.\n\n## Step 2 · Review\n- id: review\n- type: review\n- role: review\n- checks: fix\n- second opinions: bug-fix-review\n`;
  let failNextSave = false;
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url === "/workflows" && (!opts.method || opts.method === "GET")) {
      return { canRun:true, rules:{ enabled:true, reviewSteps:true, autoFix:"p0p1", differentReviewer:true, switchOnLimit:true, autoSteps:true, nextFromFindings:true, checkUpdates:true }, roles:{}, customRoles:[], roleNames:{}, workflows:wfs, shownToAgent:2, limits:{ most:16, chars:4000 } };
    }
    if (url === "/workflows/small-bug-fix" && (!opts.method || opts.method === "GET")) {
      return { workflow:{ ...wfs[0], files:[{ path:"workflow.md", text:detailMd }] } };
    }
    if (url === "/workflows" && opts.method === "POST") {
      const created = { id:"new-wf", name:"New workflow", source:"mine", enabled:true, valid:true, files:[{ path:"workflow.md", text:detailMd.replace(/small-bug-fix/g, "new-wf") }] };
      return { workflow:created, workflows:[...wfs, created] };
    }
    if (url === "/workflows/small-bug-fix" && opts.method === "PUT") {
      if (failNextSave) {
        const err = new Error("Validation failed");
        err.status = 400;
        err.data = { errors:[{ path:"workflow.md", key:"description", message:"Description is required." }] };
        throw err;
      }
      return { workflow:{ ...wfs[0], customised:true, files:opts.body.files }, workflows:wfs };
    }
    if (url === "/workflows/small-bug-fix" && opts.method === "PATCH") return { workflows:wfs };
    if (url === "/skills") return { skills:[{ id:"prove-it", name:"Prove it", text:"Prove it." }], missing:0, canRun:true };
    if (url === "/challengers") return { challengers:[{ id:"bug-fix-review", name:"Bug fix review", brief:"Check fix." }], missing:0, canRun:true };
    return { ok:true };
  };
  let marketMounted = false;
  window.wfMarketTabHTML = () => '<div class="market-stub">Market catalog</div>';
  window.wfMarketMount = el => { marketMounted = Boolean(el && el.id === "wfMarketHost"); };

  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, S, ACT, HOSTED:false, EMBED:false,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    api, toast:m => toasts.push(m), go:r => { S.route = r; }, syncHash:() => {},
    render:() => { document.querySelector("#view").innerHTML = ctx.workflowsPageHTML({}, S.route); ctx.mountWorkflowsPage(); },
    challengerConfirm:({ run }) => run(),
    openMenu:() => {}, closeMenu:() => {}, comp:() => ({ flags:{} }),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  await ctx.loadWorkflows({ force:true });
  ctx.render();

  const html = document.querySelector("#view").innerHTML;
  assert.match(html, /Small bug fix/);
  assert.match(html, /Release check/);
  assert.match(html, /data-act="wf-new"/);
  assert.match(html, /data-act="wf-import"/);
  assert.doesNotMatch(html, /Auto playbooks/i);

  // Market tab uses window.wfMarketTabHTML / window.wfMarketMount.
  ACT["wf-tab"]({ dataset:{ tab:"market" } });
  assert.match(document.querySelector("#view").innerHTML, /Market catalog/);
  assert.equal(marketMounted, true);

  // Open workflow editor -> 4 tabs + raw toggle + field validation error beside field.
  ACT["wf-tab"]({ dataset:{ tab:"yours" } });
  S.route = { view:"workflows", workflow:"small-bug-fix" };
  await ctx.wfLoadDetail("small-bug-fix");
  const edHtml = document.querySelector("#view").innerHTML;
  assert.match(edHtml, /data-tab="steps"/);
  assert.match(edHtml, /data-tab="skills"/);
  assert.match(edHtml, /data-tab="challengers"/);
  assert.match(edHtml, /data-tab="about"/);
  const toggle = () => document.querySelector('[data-act="wf-step-toggle-op"]');
  assert.equal(toggle()?.getAttribute("aria-pressed"), "true");
  await ACT["wf-step-toggle-op"](toggle());
  assert.equal(toggle().getAttribute("aria-pressed"), "false");
  assert.equal(calls.at(-1).method, "PATCH");
  assert.deepEqual(Array.from(calls.at(-1).body.steps.review.disabledChallengers), ["bug-fix-review"]);
  await ctx.wfSaveDraft();
  assert.equal(calls.some(c => c.method === "PUT"), false);
  await ACT["wf-step-toggle-op"](toggle());
  assert.equal(toggle().getAttribute("aria-pressed"), "true");
  await Promise.all([ACT["wf-step-toggle-op"](toggle()), ACT["wf-step-toggle-op"](toggle())]);
  assert.equal(toggle().getAttribute("aria-pressed"), "true");
  assert.match(edHtml, /Edit as text/);

  // Toggle raw Markdown editor.
  ACT["wf-toggle-raw"]();
  assert.match(document.querySelector("#view").innerHTML, /id="wfRawMd"/);
  ACT["wf-toggle-raw"]();

  // Opening a legacy file still selects and renders its Challenger, and subsequent saves use the new names.
  const legacy = detailMd.replace("- role: review", "- role: second-opinion");
  const newMd = legacy.replace("- role: second-opinion", "- role: challenger").replace("- second opinions:", "- challengers:");
  for (const [md, folder] of [[legacy, "second-opinions"], [newMd, "challengers"]]) {
    const bundle = ctx.wfBuildDraft({ files:[
      { path:"workflow.md", text:md },
      { path:`${folder}/bug-fix-review.md`, text:"---\nid: bug-fix-review\nname: Bug fix review\n---\n\nFind regressions." },
    ] });
    assert.match(ctx.wfEditorStepsHTML(bundle), /value="second-opinion" selected>Challenger/);
    assert.match(ctx.wfEditorStepsHTML(bundle), /Add challenger/);
    assert.ok(ctx.wfDraftFiles(bundle).some(file => file.path === `${folder}/bug-fix-review.md`));
    assert.match(ctx.wfSerializeMarkdown(bundle.meta), /^- challengers: bug-fix-review$/m);
  }
  for (const key of ["secondOpinions", "challengers"]) {
    const json = ctx.wfBuildDraft({ steps:[{ id:"check", name:"Check", type:"review", role:"challenger", [key]:["bug-fix-review"] }] });
    assert.equal(json.meta.steps[0].secondOpinions[0], "bug-fix-review");
  }

  // Trigger validation error on description (api() throws err.data.errors) -> switches to About tab and shows error beside field.
  ACT["wf-loop-add"]();
  assert.ok(document.querySelector('[data-act="wf-step-toggle-op"][data-id="memory"]'));
  failNextSave = true;
  await ctx.wfSaveDraft();
  const errHtml = document.querySelector("#view").innerHTML;
  assert.match(errHtml, /wf-err-banner[^>]*>Description is required\./);
  assert.match(errHtml, /wf-field-err[^>]*>Description is required\./);
  assert.match(errHtml, /id="wfAboutDesc"/);

  failNextSave = false;
  ACT["wf-ed-tab"]({ dataset:{ tab:"steps" } });
  await ACT["wf-step-toggle-op"](toggle());
  await ctx.wfSaveDraft();
  assert.equal(calls.at(-1).method, "PATCH");
  assert.deepEqual(Array.from(calls.at(-1).body.steps.review.disabledChallengers), ["bug-fix-review"]);
  assert.equal(toggle().getAttribute("aria-pressed"), "false");

  // Creating a new workflow clears WF.busy before rendering the editor so Save is enabled immediately.
  S.route = { view:"workflows" };
  await ctx.wfCreateNew("blank");
  assert.equal(vm.runInContext("WF.busy", ctx), false);
  assert.equal(S.route.workflow, "new-wf");
  const newEdHtml = document.querySelector("#view").innerHTML;
  assert.match(newEdHtml, /id="wfSaveBtn"[^>]*>Save/);
  assert.doesNotMatch(newEdHtml, /id="wfSaveBtn"[^>]*disabled/);
});

test("Settings -> Workflows has 2 tabs (Options, Workflows), Models has its own tab, round-trips rules and roles, and General drops Auto-fill", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const calls = [], toasts = [];
  const ACT = {};
  const rules = { enabled:true, reviewSteps:true, autoFix:"p0p1", differentReviewer:true, switchOnLimit:true, autoSteps:true, nextFromFindings:true, checkUpdates:true };
  const roles = { coding:["p1", "p2"] };
  const S = {
    cur:"p1", projects:[], data:{}, route:{ view:"home" }, shelfPage:"settings", thisComputer:true,
    presets:{ presets:[
      { id:"p1", name:"Claude Code · opus", agent:"claude", model:"opus", available:true },
      { id:"p2", name:"Codex · gpt-6", agent:"codex", model:"gpt-6", available:true },
    ] },
    agentQuotas:{ providers:{ claude:{ pools:[{ windows:{ "5h":{ left:0, resetsAt:Date.now() + 3600000 } } }] } } },
  };
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url === "/workflows/rules" && opts.method === "PATCH") {
      Object.assign(rules, opts.body);
      return { canRun:true, rules:{ ...rules }, roles, customRoles:[], workflows:sampleWorkflows(), shownToAgent:2, limits:{ most:16, chars:4000 } };
    }
    if (url === "/workflows/roles" && opts.method === "PUT") {
      return { canRun:true, rules:{ ...rules }, roles:opts.body.roles, customRoles:opts.body.customRoles, workflows:sampleWorkflows(), shownToAgent:2, limits:{ most:16, chars:4000 } };
    }
    if (url === "/playbooks") return { playbooks:[], rules:{ relevantDocs:true, suggestTemplates:true }, canRun:true };
    if (url === "/workflows") return { canRun:true, rules:{ ...rules }, roles, customRoles:[], workflows:sampleWorkflows(), shownToAgent:2, limits:{ most:16, chars:4000 } };
    return { ok:true };
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(),
    localStorage:{ getItem:() => null, setItem:() => {} },
    location:{ hash:"#settings/workflows" },
    history:{ replaceState:() => {} },
    navigator:{ platform:"MacIntel" },
    S, ACT, HOSTED:false, EMBED:false, ICONS:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    agentInfo:id => ({ id, name:id }),
    api, toast:m => toasts.push(m), render:() => {}, closeSwitcher:() => {}, openMenu:() => {},
    themeRow:() => "", cloudAsksSectionHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("quotas.js"), ctx, { filename:"quotas.js" });
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  vm.runInContext(`takeWorkflows(${JSON.stringify({ canRun:true, rules, roles, customRoles:[], workflows:sampleWorkflows(), shownToAgent:2, limits:{ most:16, chars:4000 } })});`, ctx);

  // Models has its own tab after Preset agents (model-rule-plan Part 4), then Workflows.
  const tabIds = vm.runInContext("SYS_TABS.map(t => t.id)", ctx);
  assert.equal(tabIds[tabIds.indexOf("agents") + 1], "models");
  assert.equal(tabIds[tabIds.indexOf("models") + 1], "workflows");
  assert.deepEqual([...optTabsOf(vm.runInContext("workflowsSettingsHTML()", ctx))], ["options", "workflows"]);

  // Options tab: all 8 rules rendered with zero <small> lines under controls.
  const optHtml = vm.runInContext("workflowsSettingsHTML()", ctx);
  assert.match(optHtml, /Use workflows/);
  assert.match(optHtml, /Review the work/);
  assert.match(optHtml, /Fix automatically/);
  assert.match(optHtml, /Review with a different model/);
  assert.doesNotMatch(optHtml, /Switch model/, "the switch rule moved to Settings → Autopilot");
  assert.match(optHtml, /Split large steps into subtasks/);
  assert.match(optHtml, /Offer smaller findings as Next/);
  assert.match(optHtml, /Check penecho\.ai for updates/);
  assert.doesNotMatch(optHtml, /<small>/, "no secondary grey label lines under workflow options");

  // Autopilot has its own tab next to Workflows, numbered after it.
  assert.equal(tabIds[tabIds.indexOf("workflows") + 1], "autopilot");
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("SYS_TABS.filter(t => t.group === 'agents').map(t => [t.label, t.domain])", ctx))), [
    ["Local providers", "Project agents · Step 1"], ["Preset agents", "Project agents · Step 2"], ["Models", "Project agents · Step 3"], ["Workflows", "Project agents · Step 4"], ["Autopilot", "Project agents · Step 5"],
  ]);
  const autoHtml = vm.runInContext("autopilotSettingsHTML()", ctx);
  assert.match(autoHtml, /Switch model when one stops/);
  assert.match(autoHtml, /data-rule="switchOnLimit"/);
  assert.match(autoHtml, /data-act="autopilot-models">Open Models</);
  assert.match(autoHtml, /data-act="orch-how-models"/);
  assert.doesNotMatch(autoHtml, /<small>/, "no secondary grey label lines on the Autopilot tab");

  // Round-trip a switch through PATCH /workflows/rules.
  await ACT["wf-set-rule"]({ dataset:{ rule:"reviewSteps" }, disabled:false });
  const patchCall = calls.find(c => c.url === "/workflows/rules" && c.method === "PATCH");
  assert.deepEqual(JSON.parse(JSON.stringify(patchCall.body)), { reviewSteps:false });

  // Models tab: all 8 built-in roles under their Agent index names + quota "Back about HH:MM" on out-of-usage preset.
  ACT["wf-set-tab"]({ dataset:{ tab:"models" } });
  assert.equal(vm.runInContext("sysTabNow()", ctx), "models", "an old Workflows → Models link opens the Models tab");
  const modHtml = vm.runInContext("modelsSettingsHTML()", ctx);
  for (const name of ["Plan", "Research", "Design", "Build", "Check", "Write", "Data", "Challenger"]) assert.match(modHtml, new RegExp(`<strong>${name}</strong>`));
  assert.doesNotMatch(modHtml, /<strong>(Planning|Coding|Review|Writing)<\/strong>/);
  assert.match(modHtml, /Claude Code · opus/);
  assert.match(modHtml, /Back about \d\d:\d\d/);
  assert.match(modHtml, /Uses Check/);
  assert.match(modHtml, /Uses Research/);
  vm.runInContext("openSettings('workflows')", ctx);

  // Workflows tab: lists workflows with source badges and New workflow / Get more buttons.
  ACT["wf-set-tab"]({ dataset:{ tab:"workflows" } });
  const listHtml = vm.runInContext("workflowsSettingsHTML()", ctx);
  assert.match(listHtml, /New workflow/);
  assert.match(listHtml, /Get more/);
  assert.match(listHtml, /Small bug fix/);
  assert.match(listHtml, /PenEcho/);

  // General tab: keeps Relevant docs & Suggest templates, removes Auto-fill & semantic pack.
  const genHtml = vm.runInContext("generalSectionHTML()", ctx);
  assert.match(genHtml, /Point agents to matching docs/);
  assert.match(genHtml, /Suggest a template/);
  assert.doesNotMatch(genHtml, /Fill in automatically|Learn from my choices|Match in any language|Suggest while typing/);
});

test("Settings -> Models 'Add a model' menu lists available presets in alphabetical order", () => {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const ACT = {};
  let menuItems = null, menuOptions = null;
  const S = {
    cur:"p1", projects:[], data:{}, route:{ view:"home" }, shelfPage:"settings", thisComputer:true,
    presets:{ presets:[
      { id:"p-pi", name:"Pi · kimi", agent:"pi", available:true },
      { id:"p-claude", name:"Claude Code · opus", agent:"claude", available:true },
      { id:"p-dsh", name:"dsh · flash", agent:"dsh", available:true },
      { id:"p-antigravity-10", name:"Antigravity · model-10", agent:"antigravity", available:true },
      { id:"p-antigravity-2", name:"Antigravity · model-2", agent:"antigravity", available:true },
      { id:"p-assigned", name:"Assigned Model", agent:"codex", available:true },
      { id:"p-off", name:"Disabled Model", agent:"codex", available:false },
      { id:"bare-id", agent:"codex", available:true },
      { id:"p-omp", name:"omp", agent:"omp", available:true },
    ] },
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(),
    localStorage:{ getItem:() => null, setItem:() => {} },
    location:{ hash:"#settings/workflows" },
    history:{ replaceState:() => {} },
    navigator:{ platform:"MacIntel" },
    S, ACT, HOSTED:false, EMBED:false, ICONS:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    agentInfo:id => ({ id, name:id }),
    api:async () => ({ ok:true }), toast:() => {}, render:() => {}, closeSwitcher:() => {},
    openMenu:(_el, items, options) => { menuItems = items; menuOptions = options; },
    themeRow:() => "", cloudAsksSectionHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  vm.runInContext(`takeWorkflows(${JSON.stringify({ canRun:true, rules:{}, roles:{ coding:["p-assigned"] }, customRoles:[], workflows:sampleWorkflows(), shownToAgent:2, limits:{ most:16, chars:4000 } })});`, ctx);

  ACT["wf-role-add-model"]({ dataset:{ role:"coding" } });
  assert.ok(Array.isArray(menuItems), "expected openMenu to receive items");
  assert.deepEqual(menuItems.map(i => i.label), [
    "Antigravity · model-2",
    "Antigravity · model-10",
    "bare-id",
    "Claude Code · opus",
    "dsh · flash",
    "omp",
    "Pi · kimi",
  ]);

  // Long model names are not cut short with "...": the menu sizes to them and wraps on a narrow window.
  assert.equal(menuOptions.className, "preset-menu", "the add-a-model menu asks for the preset menu");
  const css = read("skills.css"), bundleCss = require("../../tooling/build/web.cjs").readable("lines.css");
  const menuRule = css.match(/\.menu\.preset-menu \{[^}]*\}/);
  assert.ok(menuRule, "the preset menu has a rule of its own");
  assert.match(menuRule[0], /width: max-content;/);
  assert.match(menuRule[0], /max-width: min\(580px,/);
  const rowRule = css.match(/\.menu\.preset-menu button \{[^}]*\}/);
  assert.ok(rowRule, "wrapped rows grow taller");
  assert.match(rowRule[0], /height: auto;/);
  const labelRule = css.match(/\.menu\.preset-menu button > span:not\(\.av\) \{[^}]*\}/);
  assert.ok(labelRule, "the label can wrap instead of clipping");
  assert.match(labelRule[0], /overflow: visible;/);
  assert.match(labelRule[0], /white-space: normal;/);
  assert.match(bundleCss, /\.menu\.preset-menu\s*\{\s*width:\s*max-content;\s*max-width:\s*min\(580px,/, "the served bundle carries the wide preset menu");
  assert.match(bundleCss, /\.menu\.preset-menu button\s*>\s*span:not\(\.av\)\s*\{\s*overflow:\s*visible;\s*white-space:\s*normal;/, "the served bundle lets the names wrap");
});

test("Settings -> Models shows the agent's default model on presets left on Default", () => {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const ACT = {};
  let menuItems = null;
  const S = {
    cur:"p1", projects:[], data:{}, route:{ view:"home" }, shelfPage:"settings", thisComputer:true,
    agentCheck:{ agents:[
      { id:"codex", name:"Codex", state:"ready", model:{ name:"gpt-6.2-sol", effort:"xhigh", efforts:["low", "medium", "high", "xhigh"], effortsFor:{} } },
      { id:"omp", name:"omp", state:"ready", model:{ name:"magpie/qwen-local/qwen4-35b-a3b", effort:"high", efforts:["low", "medium", "high"], effortsFor:{} } },
    ] },
    // As /agent-presets returns them: a preset left on Default carries no model in its name, but says what the agent will run.
    presets:{ presets:[
      { id:"codex-default", name:"Codex", agent:"codex", available:true, model:"", effort:"", effectiveModel:"gpt-6.2-sol", effectiveEffort:"xhigh" },
      { id:"codex-medium", name:"Codex · medium effort", agent:"codex", available:true, model:"", effort:"medium", effectiveModel:"gpt-6.2-sol", effectiveEffort:"medium" },
      { id:"codex-astra", name:"Codex · gpt-6.2-astra · high effort", agent:"codex", available:true, model:"gpt-6.2-astra", effort:"high", effectiveModel:"gpt-6.2-astra", effectiveEffort:"high" },
      { id:"codex-mine", name:"My fast one", agent:"codex", available:true, model:"", effort:"", effectiveModel:"gpt-6.2-sol", effectiveEffort:"xhigh" },
      { id:"omp-default", name:"omp", agent:"omp", available:true, model:"", effort:"", effectiveModel:"magpie/qwen-local/qwen4-35b-a3b", effectiveEffort:"high" },
    ] },
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(),
    localStorage:{ getItem:() => null, setItem:() => {} },
    location:{ hash:"#settings/workflows" },
    history:{ replaceState:() => {} },
    navigator:{ platform:"MacIntel" },
    S, ACT, HOSTED:false, EMBED:false, ICONS:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    agentInfo:id => ({ id, name:{ codex:"Codex", omp:"omp" }[id] || id }),
    api:async () => ({ ok:true }), toast:() => {}, render:() => {}, closeSwitcher:() => {},
    openMenu:(_el, items) => { menuItems = items; },
    themeRow:() => "", cloudAsksSectionHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  vm.runInContext(`takeWorkflows(${JSON.stringify({ canRun:true, rules:{}, roles:{ coding:["codex-default"] }, customRoles:[], workflows:sampleWorkflows(), shownToAgent:2, limits:{ most:16, chars:4000 } })});`, ctx);

  // The chip in the Build row names the model too, even though the preset itself leaves it to Codex.
  const html = vm.runInContext("modelsSettingsHTML()", ctx);
  assert.match(html, /<span class="wf-role-chip-name" data-no-i18n>Codex · gpt-6\.2-sol<\/span>/);

  ACT["wf-role-add-model"]({ dataset:{ role:"coding" } });
  assert.deepEqual(menuItems.map(i => i.label), [
    "Codex · gpt-6.2-astra · high effort",
    "Codex · gpt-6.2-sol · medium effort",
    "My fast one",
    "omp · magpie/qwen-local/qwen4-35b-a3b",
  ]);
});

test("Line workflow step bar renders done/running/skipped/waiting/stopped states, fallback model note, and review link", () => {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  const ACT = {};
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    S:{ route:{ view:"line", line:"l1" } }, ACT, HOSTED:false, EMBED:false,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    agentInfo:id => ({ id, name:id === "codex" ? "Codex · gpt-6" : id }),
    isWork:s => s && s.kind === "work",
    stationById:(l, id) => (l.stations || []).find(s => s.id === id) || null,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  // Extract only the pure workflow helpers from line.js so we test them directly.
  const lineSrc = read("line.js");
  const start = lineSrc.indexOf("function wfFallbackNoteHTML");
  const end = lineSrc.indexOf("const workSubHTML =");
  assert.ok(start > 0 && end > start, "workflow helpers exist in line.js");
  vm.runInContext(lineSrc.slice(start, end), ctx, { filename:"line-wf-helpers.js" });

  // Running state with done, running, next, and skipped steps.
  const lineRunning = {
    id:"l1",
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", run:1, state:"running",
      steps:[
        { id:"fix", name:"Fix", state:"done", workId:"w1" },
        { id:"review", name:"Review", state:"running", workId:"w2", agent:"Codex · gpt-6" },
        { id:"fix-findings", name:"Fix if serious", state:"skipped", why:"Not needed: the review found nothing serious" },
      ],
    },
  };
  const barRunning = ctx.lineWorkflowBarHTML({}, lineRunning);
  assert.match(barRunning, /Small bug fix/);
  assert.match(barRunning, /is-done.*Fix/);
  assert.match(barRunning, /is-running.*Review · Codex · gpt-6/);
  assert.match(barRunning, /is-skipped.*title="Not needed: the review found nothing serious".*aria-label="Fix if serious: Not needed: the review found nothing serious"/);
  assert.match(barRunning, /data-act="wf-line-stop"[^>]*>Stop workflow/);

  const stalled = ctx.lineWorkflowBarHTML({}, { ...lineRunning, workflow:{ ...lineRunning.workflow, stalledReason:"Timed out" } });
  assert.match(stalled, /is-stalled.*Stalled/);
  assert.match(stalled, /wf-line-retry-step.*Retry step/);

  // Waiting state with retryAt and Try now button.
  const lineWaiting = {
    id:"l1",
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", run:1, state:"waiting",
      retryAt:new Date(2026, 11, 9, 15, 40).getTime(),
      steps:[{ id:"review", name:"Review", state:"waiting", agent:"Claude Code · opus" }],
    },
  };
  const barWaiting = ctx.lineWorkflowBarHTML({}, lineWaiting);
  assert.match(barWaiting, /Waiting for Claude Code · opus, back about 15:40/);
  assert.match(barWaiting, /data-act="wf-line-try-now"[^>]*>Try now/);

  // Fallback model line and review summary line.
  assert.match(
    ctx.wfFallbackNoteHTML({ ranWith:"Codex · gpt-6", insteadOf:"Claude Code · opus (out of usage until 15:40)" }),
    /Ran on Codex · gpt-6: Claude Code · opus \(out of usage until 15:40\)/,
  );
  const lineDone = {
    id:"l1",
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", run:1, state:"done",
      steps:[
        { id:"fix", name:"Fix", state:"done", workId:"w1" },
        { id:"review", name:"Review", state:"done", workId:"w2", agent:"Codex · gpt-6" },
      ],
    },
    stations:[
      { id:"w1", kind:"work", state:"done", agent:"claude" },
      { id:"w2", kind:"work", state:"done", agent:"codex", review:{ p0:0, p1:0, p2:2, p3:1 } },
    ],
  };
  const revLine = ctx.wfReviewLineHTML(lineDone, lineDone.stations[0]);
  assert.match(revLine, /Reviewed by Codex · gpt-6: nothing serious, 3 smaller findings/);
  assert.match(revLine, /data-step="w2"/);

  // A talk Line shows the workflow it made or is changing, with Open; before one is made, or once it is gone, nothing.
  const made = ctx.lineWorkflowTalkBarHTML({}, { workflowTalk:{ id:"weekly-report", name:"Weekly report", valid:true, enabled:true } });
  assert.match(made, /class="lp-wf-bar lp-wf-talk"/);
  assert.match(made, /Weekly report/);
  assert.match(made, /data-act="wf-edit" data-wf="weekly-report"[^>]*>Open</);
  assert.equal(ctx.lineWorkflowTalkBarHTML({}, { workflowTalk:{} }), "");
  assert.equal(ctx.lineWorkflowTalkBarHTML({}, { workflowTalk:{ id:"x", name:"x", gone:true } }), "");
  assert.equal(ctx.lineWorkflowTalkBarHTML({}, {}), "");
});

test("i18n translates all new Workflows strings in zh and contains no Auto playbooks label", () => {
  const i18nSrc = read("i18n.js");
  assert.doesNotMatch(i18nSrc, /'Auto playbooks'/);
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage:{ getItem:k => (k === "penecho-language" ? "zh" : null), setItem:() => {} },
    MutationObserver:class { observe() {} disconnect() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(i18nSrc, ctx, { filename:"i18n.js" });

  for (const phrase of [
    "Workflows", "New workflow", "Use workflows", "Review the work", "Fix automatically",
    "P0 and P1", "P0 only", "Never", "Review with a different model",
    "Switch model when usage runs out",
    "Offer smaller findings as Next", "Check penecho.ai for updates",
    "Add a model", "Add a role", "Get more", "Import file", "Restore original",
    "Edit as text", "Stop workflow", "Try now", "Finish without it",
    "The agent sees the first 16.", "Back about 15:40",
    "Waiting for Claude Code · opus, back about 15:40",
    "Reviewed by Codex · gpt-6: nothing serious, 3 smaller findings",
  ]) {
    const zh = ctx.linesT(phrase);
    assert.notEqual(zh, phrase, `Expected Chinese translation for "${phrase}"`);
  }
  assert.ok(
    ctx.linesT("Split large steps into subtasks") !== "Split large steps into subtasks"
    || ctx.linesT("Split large steps into sub-Lines") !== "Split large steps into sub-Lines",
    'Expected Chinese translation for "Split large steps into subtasks"'
  );
});

test("workflow creation opens an unsent Quick Start draft, with Start blank available separately", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const calls = [], toasts = [], opened = [];
  const ACT = {}, box = { text:"", flags:{} };
  const S = { route:{ view:"workflows" }, quickStart:false, newPage:false, shelfPage:"", projects:[] };
  const wfs = sampleWorkflows();
  let closedSettings = 0, language = "en";
  const detailMd = `---\nformat: 1\nid: small-bug-fix\nname: Small bug fix\nversion: 1.0.0\ndescription: One clear fault.\nnot for: New features.\nauthor: PenEcho\n---\n\n# Small bug fix\n\nSummary.\n\n## Step 1 · Fix\n- id: fix\n- type: normal\n- role: coding\n\nFix it.\n`;
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url === "/workflows" && (!opts.method || opts.method === "GET")) return { canRun:true, rules:{}, roles:{}, customRoles:[], roleNames:{}, workflows:wfs, shownToAgent:2, limits:{ most:16 } };
    if (url === "/workflows" && opts.method === "POST") { const created = { id:"new-wf", name:"New workflow", source:"mine", enabled:true, valid:true, files:[{ path:"workflow.md", text:detailMd }] }; return { workflow:created, workflows:wfs }; }
    if (url === "/workflows/small-bug-fix") return { workflow:{ ...wfs[0], files:[{ path:"workflow.md", text:detailMd }] } };
    if (url === "/skills") return { skills:[], missing:0, canRun:true };
    if (url === "/challengers") return { challengers:[], missing:0, canRun:true };
    return { ok:true };
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, S, ACT, HOSTED:false, EMBED:false,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    api, toast:m => toasts.push(m), go:r => { S.route = r; }, syncHash:() => {},
    render:() => { document.querySelector("#view").innerHTML = ctx.workflowsPageHTML({}, S.route); ctx.mountWorkflowsPage(); },
    challengerConfirm:({ run }) => run(), openMenu:() => {}, closeMenu:() => {},
    comp:key => { assert.equal(key, "quick-start"); return box; },
    QS:{ wfOverride:null }, QS_KEY:"quick-start",
    openQuickStart:() => { opened.push(box.text); },
    closeSettings:() => { closedSettings++; },
    localStorage:{ getItem:() => language, setItem:() => {} },
    MutationObserver:class { observe() {} disconnect() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  const page = () => document.querySelector("#view").innerHTML;
  const workflowChip = () => ctx.wfStripChipHTML({ on:true, pickedId:box.flags.workflow });

  ACT["wf-new"]();
  assert.equal(opened.length, 1);
  assert.match(opened[0], /^Create a new PenEcho workflow:/);
  assert.match(opened[0], /\[When should it be used[^\]]+\]\n\[What steps, reviews, and outputs/);
  assert.match(opened[0], /Grill me with clarifying questions.+before creating or updating/);
  assert.equal(box.text.slice(box.caret.start, box.caret.end), "[What should the workflow do?]");
  assert.equal(ctx.QS.wfOverride, true);
  assert.equal(box.flags.workflow, "create-workflow");
  assert.match(workflowChip(), /Create workflow/, "the picked workflow has a label before the list loads");
  assert.match(ctx.wfStripChipHTML({ on:true }), /Workflows · Auto/);
  assert.equal(calls.length, 0, "opening the draft makes no request");
  assert.equal(document.querySelector("dialog"), null);

  await ctx.loadWorkflows({ force:true });
  ctx.render();
  assert.match(page(), /class="wf-head-acts"[\s\S]*data-act="wf-new-blank">Start blank/);
  ctx.takeWorkflows({ workflows:[] });
  ctx.render();
  assert.match(page(), /class="wf-empty-acts"[\s\S]*data-act="wf-new-blank">Start blank/);
  await ACT["wf-new-blank"]();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(c => c.method === "POST").map(c => ({ url:c.url, body:c.body })))), [
    { url:"/workflows", body:{ from:"blank", name:"New workflow" } },
  ]);
  assert.equal(S.route.workflow, "new-wf");

  S.route = { view:"workflows", workflow:"small-bug-fix" };
  await ctx.wfLoadDetail("small-bug-fix");
  assert.match(page(), /data-act="wf-ai" data-wf="small-bug-fix"[^>]*>.*Change with AI/);
  box.text = "";
  ACT["wf-ai"]({ dataset:{ wf:"small-bug-fix" } });
  assert.match(opened.at(-1), /^Change the PenEcho workflow "Small bug fix" \(id: small-bug-fix\):/);
  assert.equal(box.text.slice(box.caret.start, box.caret.end), "[What should change?]");
  const beforeGuard = opened.length;
  vm.runInContext("WF.draft.dirty = true", ctx);
  ACT["wf-ai"]({ dataset:{ wf:"small-bug-fix" } });
  assert.equal(opened.length, beforeGuard);
  assert.equal(toasts.at(-1), "Save your changes first.");

  const settings = read("settings.js");
  vm.runInContext(settings.slice(settings.indexOf("ACT['wf-set-new']"), settings.indexOf("ACT['wf-set-market']")), ctx);
  ACT["wf-set-new"]();
  assert.equal(closedSettings, 1);
  assert.match(opened.at(-1), /^Create a new PenEcho workflow:/);
  assert.equal(calls.filter(c => c.method === "POST").length, 1, "only Start blank posted");

  language = "zh";
  vm.runInContext(read("i18n.js"), ctx, { filename:"i18n.js" });
  box.text = "";
  ACT["kit-ask"]({ dataset:{ kit:"workflows", id:"small-bug-fix" } });
  assert.match(box.text, /^修改 PenEcho 工作流“Small bug fix”（ID：small-bug-fix）：/);
  assert.match(box.text, /在创建或修改工作流前，请向我逐项追问，澄清需求。/);
  assert.equal(box.text.slice(box.caret.start, box.caret.end), "[要修改什么？]");
  assert.match(workflowChip(), /创建工作流/);
  assert.match(ctx.wfStripChipHTML({ on:true }), /工作流 · 自动/);
});

test("P1-6: Settings -> Autopilot works on fresh installs (no projects or only virtual my-canvases) via computer-wide routes", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const calls = [];
  const ACT = {};
  const settingsData = {
    reader:"auto",
    readers:[{ id:"p1", name:"Claude Code · opus", agent:"claude", model:"opus" }],
    review:false,
    autoReviewHidden:true,
    reviewer:"auto",
    reviewers:[{ id:"p1", name:"Claude Code · opus", agent:"claude", model:"opus" }],
    agents:1,
    seen:true,
    sync:null,
  };
  const S = {
    cur:null,
    projects:[{ id:"my-canvases", name:"My Canvases", myCanvases:true, archived:false }],
    data:{},
    comp:{},
    route:{ view:"home" },
    shelfPage:"settings",
    thisComputer:true,
    presets:{ presets:[{ id:"p1", name:"Claude Code · opus", agent:"claude", model:"opus", available:true }] },
  };
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url.startsWith("/projects/my-canvases/")) {
      throw Object.assign(new Error("Not found"), { status:404 });
    }
    if (url === "/orchestrator/settings" && (!opts.method || opts.method === "GET")) return { ...settingsData };
    if (url === "/orchestrator/settings" && opts.method === "POST") {
      Object.assign(settingsData, opts.body);
      return { ...settingsData };
    }
    if (url === "/orchestrator/sync" && opts.method === "POST") {
      settingsData.sync = { at:Date.now(), ratings:5, prices:0 };
      return { sync:settingsData.sync, settings:{ ...settingsData }, missed:[] };
    }
    if (url === "/workflows") return { canRun:true, rules:{ switchOnLimit:true }, roles:{}, customRoles:[], workflows:[] };
    return { ok:true };
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(), addEventListener:() => {},
    localStorage:{ getItem:() => null, setItem:() => {} },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    location:{ hash:"#settings/autopilot" },
    history:{ replaceState:() => {} },
    navigator:{ platform:"MacIntel" },
    S, ACT, HOSTED:false, EMBED:false, ICONS:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:() => "", fmtSize:n => `${n} B`, FILE_ICON:() => "file", uid:p => `${p}1`,
    agentInfo:id => ({ id, name:id, mono:"AA", color:"#000" }),
    project:() => null, pathFor:id => `/projects/${id}`, can:() => true,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    allLines:() => [], lineById:() => null, shownState:() => "done", STATE_TEXT:{}, plainOut:String,
    api, toast:() => {}, render:() => {}, closeSwitcher:() => {}, openMenu:() => {}, go:() => {},
    themeRow:() => "", cloudAsksSectionHTML:() => "", settingsUp:() => true, sysTabNow:() => "autopilot", settingsRender:() => {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("composer.js"), ctx, { filename:"composer.js" });
  vm.runInContext(read("make.js"), ctx, { filename:"make.js" });
  vm.runInContext(read("orchestrator.js"), ctx, { filename:"orchestrator.js" });
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  vm.runInContext(`takeWorkflows(${JSON.stringify({ canRun:true, rules:{ switchOnLimit:true }, roles:{}, customRoles:[], workflows:[] })});`, ctx);

  // 1. Only virtual my-canvases exists: must call /orchestrator/settings (never /projects/my-canvases/...), never mark ORCHSET.missing.
  vm.runInContext("autopilotSettingsHTML()", ctx);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(calls.some(c => c.url.includes("my-canvases")), false, "never queries virtual my-canvases");
  assert.ok(calls.some(c => c.url === "/orchestrator/settings" && c.method === "GET"));
  assert.equal(vm.runInContext("ORCHSET.missing", ctx), false);
  const htmlWithVirtual = vm.runInContext("autopilotSettingsHTML()", ctx);
  assert.doesNotMatch(htmlWithVirtual, /id="apSetReader"|Default agent/, "Default agent selector is removed from Settings → Autopilot");
  assert.match(htmlWithVirtual, /Starting ratings/, "Starting ratings row renders");
  assert.doesNotMatch(htmlWithVirtual, /id="apSetReviewer"|Review first jobs/, "legacy review preferences never add Autopilot controls");
  assert.doesNotMatch(htmlWithVirtual, /Restart PenEcho/);

  // 2. Zero projects at all (fresh install): Starting ratings still loads and syncs without Default agent or review controls.
  S.projects = [];
  vm.runInContext("ORCHSET.data = null; ORCHSET.missing = false;", ctx);
  vm.runInContext("autopilotSettingsHTML()", ctx);
  await new Promise(r => setTimeout(r, 10));
  const htmlEmpty = vm.runInContext("autopilotSettingsHTML()", ctx);
  assert.doesNotMatch(htmlEmpty, /id="apSetReader"|Default agent/);
  assert.match(htmlEmpty, /Starting ratings/);
  assert.doesNotMatch(htmlEmpty, /id="apSetReviewer"|Review first jobs/);

  await vm.runInContext("orchSync('panel')", ctx);
  assert.ok(calls.some(c => c.url === "/orchestrator/sync" && c.method === "POST"));
});

test("canvas sidebar UI allows manual Workflow selection, categorizes the + dropdown, and skips workflow fields when unpicked", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><form class="composer" data-comp="c1" data-on="step" data-preview="1"><div class="cmp-files" id="files-c1" hidden></div><textarea class="cmp-input"></textarea><button type="button" class="cmp-plus"></button></form></body></html>');
  let openedMenu = null;
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout,
    S:{ route:{ view:"line", line:"canvas-107" }, projects:[], cur:"", comp:{ c1:{ text:"add clock for london", files:[], refers:[], flags:{ topic:"canvas-107" }, defaults:{} } } },
    ACT:{}, HOSTED:false, EMBED:{ rail:false, canvas:"files/canvas-107/canvas.penecho.json", project:"p1", line:"canvas-107" },
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    can:() => true,
    api:async () => ({ canRun:true, rules:{ enabled:true, allowChange:true }, workflows:sampleWorkflows() }),
    toast:() => {}, go:() => {}, syncHash:() => {}, render:() => {},
    openMenu:(anchor, items) => { openedMenu = items; }, closeMenu:() => {},
    comp:k => ctx.S.comp[k], project:() => ({ id:"p1", lines:[] }), lineById:() => null,
    syncComposer:() => {}, rememberBoxes:() => {},
    makePlusItems:() => [{ label:"UI Design", icon:"ui", fn:() => {} }, { label:"Slides", icon:"slides", fn:() => {} }],
    meetcuePlusItems:() => [{ label:"MeetCue", icon:"meetcue", fn:() => {} }],
    challengerPlusItems:() => [{ label:"Challenger", icon:"challenger", fn:() => {} }],
    skillPlusItems:() => [{ label:"Skill", icon:"skill", fn:() => {} }],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  await ctx.loadWorkflows({ force:true });

  const form = document.querySelector(".composer");
  const anchor = document.querySelector(".cmp-plus");

  // 1. Canvas sidebar + menu offers Workflow for manual selection.
  const wfRows = ctx.workflowPlusItems(form, anchor);
  assert.equal(wfRows.length, 1, "Canvas sidebar + menu exposes Workflow");
  assert.equal(wfRows[0].label, "Workflow");

  // 2. Opening the workflow menu in Canvas sidebar offers "No workflow" (never auto-choose) + enabled workflows, without Manage workflows.
  await ctx.openWorkflowMenu(anchor, form);
  assert.ok(Array.isArray(openedMenu), "Canvas sidebar opens workflow menu");
  assert.equal(openedMenu.some(x => x.label === "No workflow" && x.on === true), true, "Canvas sidebar default option is No workflow");
  assert.equal(openedMenu.some(x => x.label === "Let the agent choose"), false, "Canvas sidebar never offers Let the agent choose");
  assert.equal(openedMenu.some(x => x.label === "Small bug fix"), true, "enabled workflow is selectable");
  assert.equal(openedMenu.some(x => x.label === "Manage workflows"), false, "Manage workflows stays hidden inside EMBED");

  // 3. Categorized + dropdown groups Attach / Create / Helpers with Workflow under Helpers.
  const composerSrc = read("composer.js");
  const plusStart = composerSrc.indexOf("function composerPlusMenuItems");
  const plusEnd = composerSrc.indexOf("// Saved on the line as a note");
  assert.ok(plusStart > 0 && plusEnd > plusStart, "composerPlusMenuItems and ACT['cmp-plus'] found in composer.js");
  vm.runInContext(composerSrc.slice(plusStart, plusEnd), ctx, { filename:"composer-plus.js" });
  openedMenu = null;
  ctx.ACT["cmp-plus"](anchor);
  assert.ok(Array.isArray(openedMenu), "cmp-plus opens categorized menu");
  assert.deepEqual(Array.from(openedMenu, g => g.group), ["Attach", "Create", "Helpers"], "+ dropdown is categorized into Attach, Create, Helpers");
  assert.deepEqual(Array.from(openedMenu[0].items, i => i.label), ["Add images or files", "Add new canvas", "MeetCue"]);
  assert.deepEqual(Array.from(openedMenu[1].items, i => i.label), ["UI Design", "Slides"]);
  assert.deepEqual(Array.from(openedMenu[2].items, i => i.label), ["Workflow", "Challenger", "Skill"]);

  // Verify Chinese translations exist for all category headers and workflow picker labels.
  const i18nSrc = read("i18n.js");
  assert.match(i18nSrc, /'Attach':\s*'附加'/);
  assert.match(i18nSrc, /'Create':\s*'创建'/);
  assert.match(i18nSrc, /'Helpers':\s*'助手库'/);
  assert.match(i18nSrc, /'No workflow':\s*'不使用工作流'/);
  assert.match(i18nSrc, /'Remove workflow':\s*'移除工作流'/);

  // 4. Selecting a workflow renders the composer workflow chip and carries workflow on send; leaving it unpicked omits workflow keys.
  const takeStart = composerSrc.indexOf("const challengersSent =");
  const takeEnd = composerSrc.indexOf("// A save that failed:");
  assert.ok(takeStart > 0 && takeEnd > takeStart, "takeBox found in composer.js");
  ctx.lineBoxHelpers = () => ({ challengers:[], skills:[] });
  vm.runInContext(composerSrc.slice(takeStart, takeEnd), ctx, { filename:"composer-takebox.js" });

  // Unpicked in Canvas sidebar -> omits workflows and workflow.
  const tookUnpicked = ctx.takeBox("c1");
  assert.equal(tookUnpicked.workflows, undefined, "unpicked Canvas sidebar leaves workflows undefined");
  assert.equal(tookUnpicked.workflow, "", "unpicked Canvas sidebar keeps workflow empty");
  ctx._took = tookUnpicked;
  assert.deepEqual({ ...vm.runInContext("challengersSent(_took)", ctx) }, {}, "unpicked Canvas sidebar omits workflow keys on send");

  // Manually picked in Canvas sidebar -> shows chip and sends { workflow: "small-bug-fix" }.
  ctx.S.comp.c1.text = "build a timer widget";
  ctx.setBoxWorkflow("c1", "small-bug-fix");
  assert.equal(ctx.S.comp.c1.flags.workflow, "small-bug-fix");
  assert.match(ctx.workflowChipHTML(ctx.S.comp.c1), /data-act="wf-pick"[\s\S]*Small bug fix[\s\S]*data-act="wf-clear"/, "manual workflow pick renders removable chip");
  const tookPicked = ctx.takeBox("c1");
  assert.equal(tookPicked.workflows, undefined, "manual Canvas workflow pick does not force Line workflows flag");
  assert.equal(tookPicked.workflow, "small-bug-fix", "manual Canvas workflow pick keeps selected workflow id");
  ctx._took = tookPicked;
  assert.deepEqual({ ...vm.runInContext("challengersSent(_took)", ctx) }, { workflow:"small-bug-fix" }, "manual Canvas workflow pick sends workflow id");

  // 5. Verify line.js still suppresses workflowChoosing and workflowNone for plain canvas tasks.
  const lineSrc = read("line.js");
  assert.match(lineSrc, /const isCanvasTask = Boolean\(t\.ask\?\.canvas/, "line.js computes isCanvasTask");
  assert.match(lineSrc, /!isCanvasTask && !wfObj && l\?\.workflowChoosing/, "line.js suppresses workflowChoosing on canvas tasks");
  assert.match(lineSrc, /!isCanvasTask && !wfObj && l\?\.workflowNone/, "line.js suppresses workflowNone on canvas tasks");
});

test("canvas sidebar UI hides and blocks manual Workflow selection when Workflows are off globally or on the Task", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><form class="composer" data-comp="c1" data-on="step" data-preview="1"><div class="cmp-files" id="files-c1" hidden></div><textarea class="cmp-input"></textarea><button type="button" class="cmp-plus"></button></form></body></html>');
  let openedMenu = null;
  let rulesEnabled = false;
  let lineWorkflows = true;
  const toasts = [];
  const apiCalls = [];
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout,
    S:{ route:{ view:"line", line:"canvas-off" }, projects:[], cur:"", comp:{ c1:{ text:"fix widget", files:[], refers:[], flags:{ topic:"canvas-off" }, defaults:{} } } },
    ACT:{}, HOSTED:false, EMBED:{ rail:false, canvas:"files/canvas-off/canvas.penecho.json", project:"p1", line:"canvas-off" },
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    can:() => true,
    api:async (url, opts) => {
      apiCalls.push({ url, opts });
      return { canRun:true, rules:{ enabled:rulesEnabled, allowChange:true }, workflows:sampleWorkflows() };
    },
    toast:msg => { toasts.push(msg); }, go:() => {}, syncHash:() => {}, render:() => {},
    openMenu:(anchor, items) => { openedMenu = items; }, closeMenu:() => {},
    comp:k => ctx.S.comp[k],
    project:() => ({ id:"p1", lines:[{ id:"canvas-off", slug:"canvas-off", workflows:lineWorkflows }] }),
    lineById:(p, id) => (p?.lines || []).find(l => l.id === id || l.slug === id) || null,
    syncComposer:() => {}, rememberBoxes:() => {},
    makePlusItems:() => [{ label:"UI Design", icon:"ui", fn:() => {} }],
    meetcuePlusItems:() => [],
    challengerPlusItems:() => [{ label:"Challenger", icon:"challenger", fn:() => {} }],
    skillPlusItems:() => [{ label:"Skill", icon:"skill", fn:() => {} }],
    lineBoxHelpers:() => ({ challengers:[], skills:[] }),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  const composerSrc = read("composer.js");
  const takeStart = composerSrc.indexOf("const challengersSent =");
  const takeEnd = composerSrc.indexOf("// A save that failed:");
  vm.runInContext(composerSrc.slice(takeStart, takeEnd), ctx, { filename:"composer-takebox.js" });

  await ctx.loadWorkflows({ force:true });
  const form = document.querySelector(".composer");
  const anchor = document.querySelector(".cmp-plus");

  // 1. Global Workflows off: wfLineEnabled is false even if l.workflows === true; picker and chip are blocked.
  assert.equal(ctx.wfLineEnabled(ctx.project(), ctx.project().lines[0]), false, "global Workflows off overrides per-line workflows=true");
  assert.equal(ctx.workflowPlusItems(form, anchor).length, 0, "Workflow menu item hidden when global Workflows is off");
  await ctx.openWorkflowMenu(anchor, form);
  assert.equal(openedMenu, null, "openWorkflowMenu refuses to open when global Workflows is off");
  assert.ok(toasts.includes("Workflows are turned off."), "toasts when opening workflow picker while Workflows is off");
  ctx.setBoxWorkflow("c1", "small-bug-fix");
  assert.equal(ctx.S.comp.c1.flags.workflow, undefined, "setBoxWorkflow refuses selection when global Workflows is off");
  ctx.S.comp.c1.flags.workflow = "small-bug-fix";
  assert.equal(ctx.workflowChipHTML(ctx.S.comp.c1, form), "", "workflowChipHTML hides chip when global Workflows is off");
  const tookGlobalOff = ctx.takeBox("c1");
  assert.equal(tookGlobalOff.workflow, "", "takeBox drops workflow pick when global Workflows is off");

  // 2. Global Workflows on, but per-Line Workflows off on this Canvas Task: blocked in Canvas sidebar too.
  rulesEnabled = true;
  lineWorkflows = false;
  await ctx.loadWorkflows({ force:true });
  openedMenu = null;
  apiCalls.length = 0;
  assert.equal(ctx.workflowPlusItems(form, anchor).length, 0, "Workflow menu item hidden in Canvas sidebar when Task has workflows off");
  await ctx.openWorkflowMenu(anchor, form);
  assert.equal(openedMenu, null, "openWorkflowMenu refuses to open in Canvas sidebar when Task has workflows off");
  ctx.setBoxWorkflow("c1", "small-bug-fix");
  assert.equal(ctx.S.comp.c1.flags.workflow, undefined, "setBoxWorkflow refuses selection when Task has workflows off in Canvas sidebar");
  assert.equal(apiCalls.some(c => String(c.url || "").includes("/topics/")), false, "Canvas sidebar does not flip Task workflows back on");
});

test("Settings -> Models explains the one model rule, drag-to-reorder, adding new models, and renders measured times", () => {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const ACT = {};
  const S = {
    cur:"p1", projects:[], data:{}, route:{ view:"home" }, shelfPage:"settings", thisComputer:true,
    presets:{ presets:[
      { id:"p-flash", name:"DeepSeek · deepseek-flash", agent:"dsh", model:"deepseek-flash", available:true },
      { id:"p-opus", name:"Claude Code · claude-opus-5-5", agent:"claude", model:"claude-opus-5-5", available:true },
    ] },
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(),
    localStorage:{ getItem:() => null, setItem:() => {} },
    location:{ hash:"#settings/workflows" },
    history:{ replaceState:() => {} },
    navigator:{ platform:"MacIntel" },
    S, ACT, HOSTED:false, EMBED:false, ICONS:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    agentInfo:id => ({ id, name:id }),
    api:async () => ({ ok:true }), toast:() => {}, render:() => {}, closeSwitcher:() => {}, openMenu:() => {},
    themeRow:() => "", cloudAsksSectionHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  vm.runInContext(`takeWorkflows(${JSON.stringify({
    canRun:true,
    rules:{},
    roles:{ coding:["p-flash", "p-opus"] },
    roleTimes:{ coding:{ "p-flash":1.8, "p-opus":12.6 } },
    customRoles:[],
    workflows:sampleWorkflows(),
    shownToAgent:2,
    limits:{ most:16, chars:4000 },
  })});`, ctx);

  const html = vm.runInContext("modelsSettingsHTML()", ctx);
  // The two-job split is replaced by the one model rule: next free model in your order, then the first again.
  assert.match(html, /in your order: a model already running a job is passed for the next free one; when all are busy, the first again/i);
  assert.doesNotMatch(html, /2 or more jobs running|moves new tasks to the next model/i);
  assert.match(html, /Drag to reorder\. A new model is saved in <button[^>]*data-act="open-agents"[^>]*>Preset agents<\/button> first\./);
  assert.doesNotMatch(html, /add a new model type here/i, "Add a role footer must not claim to add a model type");
  assert.match(html, /class="wf-role-chip" draggable="true" data-wf-role="coding" data-wf-role-idx="0"/, "role model chips can be dragged to reorder");
  assert.match(html, /data-wf-role-idx="1"/);
  assert.match(html, /<span class="wf-role-time" data-no-i18n>1\.8 min<\/span>/);
  assert.match(html, /<span class="wf-role-time" data-no-i18n>13 min<\/span>/);

  // Verify Chinese translations for the Models tab guidance (both plain text and rich Preset agents note).
  const i18nSrc = read("i18n.js");
  const zhDom = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const zhCtx = {
    window:zhDom.window, document:zhDom.document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage:{ getItem:k => (k === "penecho-language" ? "zh" : null), setItem:() => {} },
    MutationObserver:class { observe() {} disconnect() {} },
  };
  zhCtx.globalThis = zhCtx;
  vm.createContext(zhCtx);
  vm.runInContext(i18nSrc, zhCtx, { filename:"i18n.js" });
  zhCtx.linesTranslateTree(zhDom.document.body);
  const zhNote = zhDom.document.querySelector(".models-rule");
  assert.ok(zhNote, "Chinese note element exists");
  assert.match(zhNote.textContent, /按你的顺序/);
  assert.match(zhNote.textContent, /5 分以内/);
  assert.match(zhDom.document.querySelector(".models-add-note").innerHTML, /data-act="open-agents"[^>]*>预设 Agent<\/button>/);
});

test("Workflow Editor preserves auto: no, /goal slash command works across forms, and client submits strip /goal cleanly", async () => {
  const { window, document } = parseHTML(`<!doctype html><html><body>
    <form class="composer" data-comp="step-1" data-on="step" data-preview="1">
      <div class="cmp-files" id="files-step-1" hidden></div>
      <div id="path-step-1"></div>
      <textarea class="cmp-input"></textarea>
      <div class="slash-menu" id="slash-step-1" hidden></div>
    </form>
    <form class="orch-box composer" data-comp="orch-p1" data-on="orchestrator" data-preview="1">
      <div class="orch-files" id="orchFiles" hidden></div>
      <textarea class="cmp-input" id="orchGoal"></textarea>
      <div class="slash-menu" id="slash-orch-p1" hidden></div>
    </form>
  </body></html>`);
  const toasts = [], apiCalls = [], stored = new Map();
  let wfCanRun = true, wfEnabled = true;
  const line = { id:"l1", slug:"l1", workflows:false, status:"done", stations:[] };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    crypto:globalThis.crypto,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    addEventListener:() => {}, removeEventListener:() => {},
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    location:{ hash:"#p1/l1" }, history:{ replaceState:() => {}, pushState:() => {} },
    setTimeout, clearTimeout,
    localStorage:{
      get length() { return stored.size; },
      key:i => [...stored.keys()][i] || null,
      getItem:k => stored.has(k) ? stored.get(k) : null,
      setItem:(k, v) => stored.set(k, String(v)),
      removeItem:k => stored.delete(k),
    },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    navigator:{ platform:"MacIntel", userAgent:"MacIntel" },
    S:{ cur:"p1", projects:[], data:{ p1:{ id:"p1", lines:[line], landed:[], backlog:[] } }, route:{ view:"line", line:"l1" }, comp:{}, agents:[{ id:"claude", available:true }] },
    ACT:{}, HOSTED:false, EMBED:null,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    clamp:(v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"0px", paddingBottom:"0px" }),
    can:() => true,
    api:async () => ({ ok:true }),
    toast:msg => toasts.push(msg), go:() => {}, syncHash:() => {}, render:() => {}, openMenu:() => {}, closeMenu:() => {},
    refreshAfterChange:() => {}, scrollToItem:() => {}, loadState:async () => {}, rememberBoxes:() => {},
    project:() => ctx.S.data.p1,
    pathFor:id => `/projects/${id}`,
    lineById:(p, id) => (p?.lines || []).find(l => l.id === id || l.slug === id) || null,
    comp:k => (ctx.S.comp[k] ||= { project:"p1", text:"", files:[], refers:[], flags:{ topic:"l1" }, defaults:{} }),
    showAtOnce:(p, opts) => ({ id:"saving-1", lineId:"l1", station:{ id:"saving-1", text:opts.text }, ...opts }),
    saveBehind:(e, key, took, fn) => fn("l1"),
    uploadFiles:async () => [],
    orchChosen:() => ({ id:"auto", name:"PenEcho Auto", auto:true }),
    orchPaintFiles:() => {}, orchPaintSubmit:() => {}, orchPaintJobs:() => {}, orchReload:async () => {},
    renderMake:() => {}, lineBoxOk:() => false, renderPathPreview:() => {}, boxSends:() => ({ mode:"send" }),
    detectPath:() => ({}), homeShape:() => "work", targetBody:() => ({}), boxTarget:() => ({}), embedCanvas:() => ({}),
    savedId:x => x, makePlusItems:() => [], meetcuePlusItems:() => [], challengerPlusItems:() => [], skillPlusItems:() => [],
    challengerChipHTML:() => "", skillChipHTML: () => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("state.js"), ctx, { filename:"state.js" });
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("challengers.js"), ctx, { filename:"challengers.js" });
  vm.runInContext(read("composer.js"), ctx, { filename:"composer.js" });
  vm.runInContext(read("orchestrator.js"), ctx, { filename:"orchestrator.js" });
  // state.js / composer.js declare function bindings on the VM global object; install mocks after loading them.
  ctx.api = async (url, opts) => {
    apiCalls.push({ url, opts });
    if (opts?.method === "POST" && String(url).includes("/orchestrator")) return { line:"orch-line-1" };
    if (url === "/workflows") return { canRun:wfCanRun, rules:{ enabled:wfEnabled, allowChange:true }, workflows:[{ id:"goal-loop", name:"Goal Loop", source:"shipped", enabled:true, valid:true, auto:false, chain:[] }] };
    return { ok:true };
  };
  ctx.showAtOnce = (p, opts) => ({ id:"saving-1", lineId:"l1", station:{ id:"saving-1", text:opts.text }, ...opts });
  ctx.saveBehind = (e, key, took, fn) => fn("l1");
  ctx.orchChosen = () => ({ id:"auto", name:"PenEcho Auto", auto:true });
  ctx.orchPaintFiles = () => {};
  ctx.orchPaintSubmit = () => {};
  ctx.orchPaintJobs = () => {};
  ctx.orchReload = async () => {};
  const evalVm = code => vm.runInContext(code, ctx);
  evalVm(`
    S.cur = "p1";
    S.data = { p1:{ id:"p1", lines:[${JSON.stringify(line)}], landed:[], backlog:[] } };
    S.route = { view:"line", line:"l1" };
    S.agents = [{ id:"claude", available:true }];
  `);
  await ctx.loadWorkflows({ force:true });

  // 1. COMMANDS has /goal with workflow: 'goal-loop'.
  const goalCmd = evalVm("COMMANDS").find(c => c.cmd === "/goal");
  assert.deepEqual({ cmd:goalCmd.cmd, title:goalCmd.title, icon:goalCmd.icon, workflow:goalCmd.workflow }, { cmd:"/goal", title:"Goal Loop", icon:"workflow", workflow:"goal-loop" });

  // 2. wfParseMarkdown / wfSerializeMarkdown preserve auto: no.
  const parsed = ctx.wfParseMarkdown("---\nformat: 2\nid: goal-loop\nname: Goal Loop\nversion: 2.0.0\ndescription: Desc.\nnot for: Other.\nauto: no\n---\n\n# Goal Loop\n\n## Step 1 · Work\n- id: work\n- type: normal\n- role: coding\n\nDo it.\n");
  assert.equal(parsed.auto, false);
  const serialized = ctx.wfSerializeMarkdown(parsed);
  assert.match(serialized, /^auto: no$/m, "wfSerializeMarkdown preserves auto: no");

  // 3. renderSlash shows /goal on regular AND orchestrator forms when workflowsHere(), hides when !workflowsHere().
  const stepForm = document.querySelector('[data-comp="step-1"]');
  const orchForm = document.querySelector('[data-comp="orch-p1"]');
  evalVm('comp("step-1").text = "/go";');
  ctx.renderSlash(stepForm);
  assert.match(document.querySelector("#slash-step-1").innerHTML, /data-cmd="\/goal"/);
  evalVm('comp("orch-p1").text = "/go";');
  ctx.renderSlash(orchForm);
  assert.match(document.querySelector("#slash-orch-p1").innerHTML, /data-cmd="\/goal"/, "/goal shows on orchestrator form too");

  wfCanRun = false;
  await ctx.loadWorkflows({ force:true });
  ctx.renderSlash(orchForm);
  assert.equal(document.querySelector("#slash-orch-p1").hidden, true, "/goal hidden when workflowsHere() is false");
  wfCanRun = true;
  ctx.takeWorkflows({ canRun:true, rules:{ enabled:true, allowChange:true }, workflows:[{ id:"goal-loop", name:"Goal Loop", source:"shipped", enabled:true, valid:true, auto:false, chain:[] }] });

  // 4. applyCommand clears /goal from textarea, picks goal-loop, and turns per-Line workflows back on.
  assert.equal(evalVm('lineById(S.data.p1, "l1").workflows'), false);
  ctx.applyCommand(stepForm, "/goal");
  assert.equal(document.querySelector('[data-comp="step-1"] .cmp-input').value, "");
  assert.equal(evalVm('comp("step-1").flags.workflow'), "goal-loop");
  assert.equal(evalVm('lineById(S.data.p1, "l1").workflows'), true, "applyCommand turns per-Line workflows on when toggled off");

  // 5. Bare /goal in orchestrateOnLine & orchStart toasts and does not send.
  evalVm('comp("step-1").text = "/goal"; comp("step-1").flags = { topic:"l1" };');
  apiCalls.length = 0;
  ctx.orchestrateOnLine(stepForm);
  assert.equal(apiCalls.filter(c => c.opts?.method === "POST").length, 0);
  assert.ok(toasts.at(-1).includes("/goal"));

  // 6. orchestrateOnLine with /goal xxxxx strips /goal and sends workflows:true, workflow:'goal-loop'.
  evalVm('comp("step-1").text = "/goal Fix flaky integration test";');
  await ctx.orchestrateOnLine(stepForm);
  const orchLinePost = apiCalls.find(c => c.url === "/projects/p1/unsent");
  assert.equal(orchLinePost.opts.body.text, "Fix flaky integration test");
  assert.equal(orchLinePost.opts.body.workflows, true);
  assert.equal(orchLinePost.opts.body.workflow, "goal-loop");

  // 7. orchStart -> orchStore -> orchDeliver carries workflows & workflow and strips /goal.
  apiCalls.length = 0;
  evalVm('ORCH.draft.text = "/goal Ship the search bar"; ORCH.draft.flags = {}; ORCH.draft.files = [];');
  await ctx.orchStart();
  const orchPost = apiCalls.find(c => c.url === "/projects/p1/orchestrator");
  assert.equal(orchPost.opts.body.goal, "Ship the search bar");
  assert.equal(orchPost.opts.body.workflows, true);
  assert.equal(orchPost.opts.body.workflow, "goal-loop");

  // Quick Start takes the selected workflow, template and helpers into both the draft and the save request.
  vm.runInContext(read("quick-line.js"), ctx, { filename:"quick-line.js" });
  let optimistic;
  ctx.withFinishedStop = () => {};
  ctx.switchProject = async () => {};
  ctx.closeSwitcher = () => {};
  ctx.showAtOnce = (p, opts) => {
    const station = ctx.savingStation(opts.kind, opts.text, opts.took, opts.sent);
    optimistic = { station, line:ctx.savingLine(p, station, opts.took, opts.status) };
    return { lineId:"saving-quick-start" };
  };
  ctx.saveBehind = async (e, key, took, save) => { await save(); return null; };
  apiCalls.length = 0;
  evalVm(`
    S.projects = [{ id:"p1" }];
    QS.projectId = "p1";
    qsWriteOrchSaved(false);
    kitAsk("workflows", "");
    Object.assign(comp(QS_KEY).flags, {
      make:{ kind:"slides", sub:"auto" },
      skills:[{ id:"s1", name:"Plain words" }],
      challengers:[{ id:"c1", name:"Check facts" }],
    });
  `);
  assert.match(ctx.location.hash, /start\/p1$/);
  assert.equal(apiCalls.length, 0, "opening Quick Start did not send the draft");
  await ctx.quickStartSubmit();
  const body = apiCalls.find(c => c.url === "/projects/p1/unsent")?.opts.body;
  assert.equal(body?.workflow, "create-workflow");
  assert.equal(body.workflows, true);
  assert.equal(body.make.kind, "slides");
  assert.equal(body.skills.join(), "s1");
  assert.equal(body.challengers.join(), "c1");
  assert.equal(optimistic.line.workflows, true);
  assert.equal(optimistic.station.unsent, true);
  assert.equal(optimistic.station.workflowPick, "create-workflow");
  assert.equal(optimistic.station.make.kind, "slides");
  assert.equal(optimistic.station.skills.join(), "Plain words");
  assert.equal(optimistic.station.challengers.join(), "Check facts");

  // Editing a saved draft restores the choices from its station and Task.
  ctx.qsReceive = () => {};
  ctx.qsEditUnsent(ctx.S.data.p1, optimistic.line, optimistic.station, { text:body.text, files:[] });
  assert.deepEqual({ ...ctx.qsWorkflowBody() }, { workflows:true, workflow:"create-workflow" });
  const restored = evalVm("comp(QS_KEY).flags");
  assert.equal(restored.make.kind, "slides");
  assert.equal(restored.skills[0].name, "Plain words");
  assert.equal(restored.challengers[0].name, "Check facts");

  // Editing a saved draft with a picked workflow still enables workflows even if QS.wfOverride was previously false and l.workflows is null.
  evalVm(`
    QS.wfOverride = false;
    comp(QS_KEY).text = "";
    comp(QS_KEY).flags = {};
  `);
  ctx.qsEditUnsent(ctx.S.data.p1, { id:"l-null", workflows:null }, { id:"ask-1", kind:"ask", workflowPick:"goal-loop" }, { text:"Ship it", files:[] });
  assert.deepEqual({ ...ctx.qsWorkflowBody() }, { workflows:true, workflow:"goal-loop" });

  // Editing a draft whose workflowPick is "none" disables workflows rather than setting a bogus "none" workflow id.
  evalVm(`
    QS.wfOverride = null;
    comp(QS_KEY).text = "";
    comp(QS_KEY).flags = {};
  `);
  ctx.askIntoBox(ctx.S.data.p1, "quick-start", { id:"l-off", workflows:null }, { id:"ask-1", kind:"ask", workflowPick:"none" }, { text:"No workflow", files:[] });
  assert.equal(evalVm("comp(QS_KEY).flags.workflow"), undefined);
  assert.equal(evalVm("comp(QS_KEY).flags.workflows"), false);

  // Cloud draft save (saveCloudAsk) snapshots selected helpers and workflow via boxSnapshot without clearing the box early.
  const composerSrc = read("composer.js");
  const saveCloudBlock = composerSrc.slice(composerSrc.indexOf("async function saveCloudAsk("), composerSrc.indexOf("async function saveCloudAsk(") + 600);
  assert.match(saveCloudBlock, /const took = boxSnapshot\(key\)[;,]/, "saveCloudAsk uses boxSnapshot(key) to preserve helpers and workflow");
  evalVm(`
    comp("step-1").text = "Cloud draft";
    comp("step-1").flags = { topic:"l1", make:{ kind:"slides", sub:"auto" }, skills:[{ id:"s1", name:"Plain words" }], challengers:[{ id:"c1", name:"Check facts" }], workflow:"goal-loop" };
    lineById(S.data.p1, "l1").workflows = true;
  `);
  const snap = ctx.boxSnapshot("step-1");
  assert.equal(snap.workflow, "goal-loop");
  assert.equal(snap.workflows, true);
  assert.equal(snap.skills[0].id, "s1");
  assert.equal(snap.challengers[0].id, "c1");
  assert.equal(evalVm('comp("step-1").text'), "Cloud draft", "boxSnapshot does not clear the box");
});
