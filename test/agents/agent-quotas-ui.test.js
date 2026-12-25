"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const ROOT = path.resolve(__dirname, "../..");

function makeSandbox({ snapshot = null, apiHandler = null, agents = [] } = {}) {
  const { window, document } = parseHTML("<!doctype html><html><body><div class='topbar'></div><button id='anchor'>Run</button></body></html>");
  // Minimal geometry shims for menu/popover placement
  const rect = (left = 40, top = 80, width = 360, height = 40) => ({
    left, top, right: left + width, bottom: top + height, width, height,
  });
  window.innerWidth = 1280;
  window.innerHeight = 800;
  for (const el of [document.body, document.getElementById("anchor"), document.querySelector(".topbar")]) {
    if (el) el.getBoundingClientRect = () => rect(0, 0, el.className === "topbar" ? 1280 : 120, el.className === "topbar" ? 44 : 32);
  }
  const origCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = origCreate(tag);
    el.getBoundingClientRect = () => rect(40, 90, 420, 260);
    return el;
  };

  const apiCalls = [];
  const S = {
    agents: agents.length ? agents : [
      { id: "antigravity", name: "Antigravity", available: true },
      { id: "codex", name: "Codex", available: true },
      { id: "claude", name: "Claude Code", available: true },
      { id: "kimi", name: "Kimi", available: true },
      { id: "pi", name: "Pi", available: true },
      { id: "penecho", name: "PenEcho", available: true },
    ],
    agentQuotas: snapshot,
    agentCheck: null,
  };
  const ACT = {};
  let placeMenuCount = 0;
  let settingsRenderCount = 0;

  const ctx = vm.createContext({
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Set,
    Map,
    JSON,
    HOSTED: false,
    S,
    ACT,
    $: (sel, root = document) => root.querySelector(sel),
    $$: (sel, root = document) => [...root.querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c])),
    av: (id, size = 20) => `<span class="av" data-av="${id}" style="width:${size}px;height:${size}px">${id.slice(0, 2)}</span>`,
    agentInfo: id => S.agents.find(a => a.id === id) || { id, name: id },
    placeMenu: () => { placeMenuCount++; },
    pageViewport: () => ({ width: 1280, height: 800 }),
    pageRect: el => el.getBoundingClientRect(),
    agentsLimitsUp: () => false,
    settingsRender: () => { settingsRenderCount++; },
    toast: () => {},
    api: async (url, opts) => {
      apiCalls.push({ url, opts });
      if (apiHandler) return apiHandler(url, opts);
      return S.agentQuotas;
    },
  });

  const code = require("../helpers/source.js").source("apps/web/lines/quotas.js");
  vm.runInContext(code, ctx, { filename: "apps/web/lines/quotas.js" });

  return {
    ctx,
    window,
    document,
    S,
    ACT,
    apiCalls,
    getPlaceMenuCount: () => placeMenuCount,
    getSettingsRenderCount: () => settingsRenderCount,
  };
}

function sampleSnapshot(now = Date.now()) {
  return {
    updatedAt: now - 120000,
    prefs: { showInPickers: true, autoSkipExhausted: true, autoSkipCredits: true },
    providers: {
      antigravity: {
        status: "ok",
        checkedAt: now - 120000,
        freshMs: 1800000,
        stale: false,
        source: "poll",
        sourceLabel: "agy usage --json",
        refreshing: false,
        error: "",
        pools: [
          {
            id: "gemini",
            label: "Gemini Models",
            models: ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen"],
            modelMatchers: ["gemini", "gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen"],
            windows: {
              "5h": { left: 0.61, resetsAt: now + 2 * 3600000, observedAt: now - 120000 },
              week: { left: 0.27, resetsAt: now + 3 * 86400000, observedAt: now - 120000 },
            },
          },
          {
            id: "3p",
            label: "Claude and GPT models",
            models: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
            modelMatchers: ["claude", "gpt", "claude-opus-5-5", "claude-sonnet-5-5"],
            windows: {
              "5h": { left: 0.14, resetsAt: now + 59 * 60000, observedAt: now - 120000 },
              week: { left: 0.25, resetsAt: now + 4 * 86400000, observedAt: now - 120000 },
            },
          },
        ],
      },
      codex: {
        status: "ok",
        checkedAt: now - 60000,
        freshMs: 900000,
        stale: false,
        source: "poll",
        sourceLabel: "codex app-server (account/rateLimits/read)",
        refreshing: false,
        error: "",
        pools: [
          {
            id: "codex",
            label: "Codex (Plus)",
            planType: "plus",
            models: ["*"],
            ordinaryUsageAllowed: false,
            rateLimitReachedType: "rate_limit_reached",
            credits: { hasCredits: true, unlimited: false, balance: 8214.03, resetCreditsAvailable: 1 },
            windows: {
              "5h": { left: 1.0, resetsAt: now + 5 * 3600000, observedAt: now - 60000 },
              week: { left: 0.0, resetsAt: now + 2 * 86400000, observedAt: now - 60000 },
            },
          },
        ],
      },
      claude: {
        status: "partial",
        checkedAt: now - 600000,
        freshMs: null,
        stale: false,
        source: "stream",
        sourceLabel: "stream-json rate_limit_event (PenEcho runs)",
        refreshing: false,
        error: "",
        pools: [
          {
            id: "default",
            label: "Claude Code",
            models: ["*"],
            windows: {
              "5h": { left: 0.72, resetsAt: now + 3 * 3600000, observedAt: now - 600000 },
              week: null,
            },
            buckets: {
              five_hour: { left: 0.72, resetsAt: now + 3 * 3600000, observedAt: now - 600000 },
              seven_day: { left: 0.4, resetsAt: now - 60000, observedAt: now - 7200000 }, // expired!
            },
          },
        ],
      },
      kimi: {
        status: "unsupported",
        checkedAt: 0,
        freshMs: null,
        stale: false,
        source: "reactive",
        sourceLabel: "Reactive limit-hit tracking",
        refreshing: false,
        error: "",
        pools: [],
      },
    },
    reactiveLimits: {
      kimi: { hitAt: now - 300000, resetsAt: now + 3600000, model: "", reason: "5h limit hit" },
    },
  };
}

function buildRunMenu(document) {
  const menu = document.createElement("div");
  menu.id = "menu";
  menu.className = "menu run-menu";
  menu.innerHTML = `
    <div class="menu-head">Run with</div>
    <button type="button" data-i="1"><span>PenEcho Auto<small>Model and effort chosen automatically</small></span></button>
    <button type="button" data-i="2"><span>Antigravity · claude-opus-5-5 · high effort<small>Runs next</small></span></button>
    <button type="button" data-i="3" class="on"><span>Antigravity · gemini-4-neon · high effort<small>Steers in</small></span><svg width="15" height="15"></svg></button>
    <button type="button" data-i="4"><span>Claude Code · claude-opus-5-5 · high effort · full access<small>Runs next</small></span></button>
    <button type="button" data-i="5"><span>Codex · medium effort<small>Runs next</small></span></button>
    <button type="button" data-i="6"><span>Kimi · kimi-k3.1-pro<small>Runs next</small></span></button>
    <button type="button" data-i="7"><span>Pi · magpie/moonshot-cn/kimi-k3.1-pro<small>Runs next</small></span></button>
    <button type="button" data-i="8"><span>PenEcho<small>PenEcho Cloud · 1,240 credits</small></span></button>
    <hr>
    <button type="button" data-i="10"><span>Manage agents…</span></button>
  `;
  document.body.append(menu);
  return menu;
}

test("runMenuQuotas renders dual 5h/Week columns, credit overage, expired window guard, reactive hit, and live patching", async () => {
  const now = Date.now();
  const snap = sampleSnapshot(now);
  let resolveRefresh;
  const { ctx, document } = makeSandbox({
    snapshot: snap,
    apiHandler: url => {
      if (url === "/agents/quotas?refresh=1") {
        return new Promise(r => { resolveRefresh = r; });
      }
      return snap;
    },
  });

  const menu = buildRunMenu(document);
  const entries = [
    { isAuto: true },
    { agent: "antigravity", model: "claude-opus-5-5", effectiveModel: "claude-opus-5-5" },
    { agent: "antigravity", model: "gemini-4-neon", effectiveModel: "gemini-4-neon" },
    { agent: "claude", model: "claude-opus-5-5", effectiveModel: "claude-opus-5-5" },
    { agent: "codex", model: "", effectiveModel: "" },
    { agent: "kimi", model: "kimi-k3.1-pro", effectiveModel: "kimi-k3.1-pro" },
    { agent: "pi", model: "magpie/moonshot-cn/kimi-k3.1-pro", effectiveModel: "" },
    { agent: "penecho", model: "", effectiveModel: "", isPenecho: true },
  ];

  ctx.runMenuQuotas(menu, entries, { startIndex: 1, headLabel: "Run with" });

  assert.equal(menu.classList.contains("has-quotas"), true);
  assert.ok(menu.querySelector(".q-menu-head .q-cols-head"), "menu header has 5h/Week columns");
  assert.ok(menu.querySelector("[data-quota-refresh]"), "menu header has refresh button");

  // Auto, Pi, PenEcho stay clean (no meters)
  assert.equal(menu.querySelector('button[data-i="1"] .q-cols'), null);
  assert.equal(menu.querySelector('button[data-i="7"] .q-cols'), null);
  assert.equal(menu.querySelector('button[data-i="8"] .q-cols'), null);

  // Antigravity 3p pool -> 14% / 25% (both amber is-low)
  const agy3p = [...menu.querySelectorAll('button[data-i="2"] .q-cell')];
  assert.equal(agy3p.length, 2);
  assert.equal(agy3p[0].textContent.trim(), "14%");
  assert.equal(agy3p[0].classList.contains("is-low"), true);
  assert.equal(agy3p[1].textContent.trim(), "25%");
  assert.equal(agy3p[1].classList.contains("is-low"), true);
  assert.match(menu.querySelector('button[data-i="2"]').getAttribute("aria-label"), /14 percent left.*25 percent left/);

  // Antigravity Gemini pool -> 61% / 27% (both slate is-ok)
  const agyGem = [...menu.querySelectorAll('button[data-i="3"] .q-cell')];
  assert.equal(agyGem[0].textContent.trim(), "61%");
  assert.equal(agyGem[0].classList.contains("is-ok"), true);
  assert.equal(agyGem[1].textContent.trim(), "27%");
  assert.equal(agyGem[1].classList.contains("is-ok"), true);

  // Claude -> 72% 5h, expired seven_day guarded to "—"
  const cl = [...menu.querySelectorAll('button[data-i="4"] .q-cell')];
  assert.equal(cl[0].textContent.trim(), "72%");
  assert.equal(cl[1].textContent.trim(), "—");
  assert.equal(cl[1].classList.contains("is-none"), true);

  // Codex -> 100% 5h, 0% week with hollow amber is-credit + inline note
  const cxBtn = menu.querySelector('button[data-i="5"]');
  const cx = [...cxBtn.querySelectorAll(".q-cell")];
  assert.equal(cx[0].textContent.trim(), "100%");
  assert.equal(cx[1].textContent.trim(), "0%");
  assert.equal(cx[1].classList.contains("is-credit"), true);
  assert.match(cxBtn.textContent, /Weekly limit reached · using credits \(8,214 left\)/);

  // Kimi -> reactive limit hit note, no meter columns
  const kiBtn = menu.querySelector('button[data-i="6"]');
  assert.equal(kiBtn.querySelector(".q-cols"), null);
  assert.match(kiBtn.textContent, /Limit hit · resets/);

  // Footer freshness age beside Manage agents…
  assert.match(menu.querySelector('button[data-i="10"] .q-foot-age').textContent, /Updated/);

  // Hover/focus popover opens and closes cleanly
  ctx.showQuotaPopover(menu, cxBtn, entries[4]);
  const pop = document.getElementById("quotaPop");
  assert.ok(pop, "popover rendered");
  assert.match(pop.textContent, /Codex \(Plus\)/);
  assert.match(pop.textContent, /8,214/);
  assert.match(pop.textContent, /1 free reset available/);
  ctx.closeQuotaPopover();
  assert.equal(document.getElementById("quotaPop"), null);

  // Live in-place patch when background refresh completes
  const updated = sampleSnapshot(now);
  updated.providers.antigravity.pools[1].windows["5h"].left = 0.05; // drops to critical red
  resolveRefresh(updated);
  await new Promise(r => setTimeout(r, 20));
  const patchedCell = menu.querySelector('button[data-i="2"] .q-cell');
  assert.equal(patchedCell.textContent.trim(), "5%");
  assert.equal(patchedCell.classList.contains("is-crit"), true);
  const patchedAria = menu.querySelector('button[data-i="2"]').getAttribute("aria-label");
  assert.equal((patchedAria.match(/5-hour limit/g) || []).length, 1, "aria-label must not duplicate on live patch");
});

test("agentsLimitsSectionHTML renders provider cards and working preference switches", () => {
  const { ctx, document } = makeSandbox({ snapshot: sampleSnapshot() });
  const host = document.createElement("div");
  host.innerHTML = ctx.agentsLimitsSectionHTML();
  assert.match(host.textContent, /Usage & Limits by Provider/);
  assert.match(host.textContent, /Antigravity · Gemini Models/);
  assert.match(host.textContent, /Antigravity · Claude and GPT models/);
  assert.match(host.textContent, /Codex \(Plus\)/);
  assert.match(host.textContent, /8,214/);
  assert.match(host.textContent, /Claude Code/);
  assert.match(host.textContent, /Kimi/);
  const switches = [...host.querySelectorAll('button[role="switch"]')];
  assert.equal(switches.length, 3);
  assert.deepEqual(switches.map(s => s.dataset.pref), ["showInPickers", "autoSkipExhausted", "autoSkipCredits"]);
  assert.deepEqual(switches.map(s => s.getAttribute("aria-checked")), ["true", "true", "true"]);
});

test("CSS enforces no-ellipsis wrapping on run-menu labels and defines light & dark meter tokens", () => {
  const lineCss = require("../helpers/source.js").source("apps/web/lines/line.css");
  const quotasCss = require("../helpers/source.js").source("apps/web/lines/quotas.css");
  const darkCss = require("../helpers/source.js").source("apps/web/lines/dark.css");
  assert.match(lineCss, /\.menu\.run-menu button > span:not\(\.av\) \{[^}]*white-space:\s*normal[^}]*text-overflow:\s*clip/);
  assert.doesNotMatch(quotasCss, /text-overflow:\s*ellipsis/);
  assert.match(quotasCss, /--meter-track:/);
  assert.match(quotasCss, /--meter-ok:/);
  assert.match(darkCss, /--meter-track:/);
  assert.match(darkCss, /--meter-ok:/);
});

test("Usage & Limits renders per-card Allow manually toggles, calls PATCH /agents/quotas/manual-allow, and updates pickers/popovers", async () => {
  const now = Date.now();
  const snap = sampleSnapshot(now);
  // Make Claude 5h 0% like a passive-stream exhaustion
  snap.providers.claude.pools[0].windows["5h"].left = 0;
  snap.providers.claude.pools[0].buckets.five_hour.left = 0;

  let lastSnapshot = structuredClone(snap);
  const { ctx, document, ACT, apiCalls, S } = makeSandbox({
    snapshot: lastSnapshot,
    apiHandler: (url, opts) => {
      if (url === "/agents/quotas/manual-allow" && opts?.method === "PATCH") {
        const next = structuredClone(S.agentQuotas);
        next.manualAllow = { ...(next.manualAllow || {}) };
        if (opts.body.allowed) next.manualAllow[opts.body.key] = { allowedAt: now };
        else delete next.manualAllow[opts.body.key];
        lastSnapshot = next;
        return next;
      }
      return lastSnapshot;
    },
  });

  const host = document.createElement("div");
  host.innerHTML = ctx.agentsLimitsSectionHTML();

  const allowBtns = [...host.querySelectorAll('button[data-act="quota-manual-allow"]')];
  assert.deepEqual(
    allowBtns.map(b => b.dataset.allowKey),
    ["antigravity:gemini", "antigravity:3p", "codex", "claude", "kimi"]
  );
  assert.ok(allowBtns.every(b => b.getAttribute("aria-pressed") === "false"));

  // Blocked cards highlight their manual allow button with .is-needed; healthy ones stay calm
  const byKey = key => allowBtns.find(b => b.dataset.allowKey === key);
  assert.equal(byKey("antigravity:gemini").classList.contains("is-needed"), false);
  assert.equal(byKey("antigravity:3p").classList.contains("is-needed"), false);
  assert.equal(byKey("codex").classList.contains("is-needed"), true);
  assert.equal(byKey("claude").classList.contains("is-needed"), true);
  assert.equal(byKey("kimi").classList.contains("is-needed"), true);

  // Clicking Claude's button sends PATCH /agents/quotas/manual-allow
  ACT["quota-manual-allow"](byKey("claude"));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].url, "/agents/quotas/manual-allow");
  assert.equal(apiCalls[0].opts.method, "PATCH");
  assert.deepEqual({ ...apiCalls[0].opts.body }, { key: "claude", allowed: true });

  // Also allow Codex and re-render settings
  ACT["quota-manual-allow"](byKey("codex"));
  await new Promise(r => setTimeout(r, 15));
  host.innerHTML = ctx.agentsLimitsSectionHTML();

  const claudeBtn = host.querySelector('button[data-act="quota-manual-allow"][data-allow-key="claude"]');
  const codexBtn = host.querySelector('button[data-act="quota-manual-allow"][data-allow-key="codex"]');
  assert.equal(claudeBtn.getAttribute("aria-pressed"), "true");
  assert.equal(claudeBtn.hasAttribute("disabled"), false);
  assert.equal(codexBtn.getAttribute("aria-pressed"), "true");
  assert.equal(codexBtn.hasAttribute("disabled"), false);
  assert.match(host.textContent, /Manually allowed/);

  // Existing 3 global preference switches remain untouched
  const switches = [...host.querySelectorAll('button[role="switch"]')];
  assert.equal(switches.length, 3);

  // Picker menu & hover popover reflect manual allow (do not say Auto skips this pool)
  const menu = buildRunMenu(document);
  const entries = [
    { isAuto: true },
    { agent: "antigravity", model: "claude-opus-5-5", effectiveModel: "claude-opus-5-5" },
    { agent: "antigravity", model: "gemini-4-neon", effectiveModel: "gemini-4-neon" },
    { agent: "claude", model: "claude-opus-5-5", effectiveModel: "claude-opus-5-5" },
    { agent: "codex", model: "", effectiveModel: "" },
    { agent: "kimi", model: "kimi-k3.1-pro", effectiveModel: "kimi-k3.1-pro" },
    { agent: "pi", model: "magpie/moonshot-cn/kimi-k3.1-pro", effectiveModel: "" },
    { agent: "penecho", model: "", effectiveModel: "", isPenecho: true },
  ];
  ctx.runMenuQuotas(menu, entries, { startIndex: 1, headLabel: "Run with" });

  const clBtn = menu.querySelector('button[data-i="4"]');
  const cxBtn = menu.querySelector('button[data-i="5"]');
  assert.match(clBtn.textContent, /Manually allowed/);
  assert.match(cxBtn.textContent, /Manually allowed/);

  ctx.showQuotaPopover(menu, clBtn, entries[3]);
  const clPop = document.getElementById("quotaPop");
  assert.match(clPop.textContent, /Manually allowed/);
  assert.doesNotMatch(clPop.textContent, /PenEcho Auto skips this pool/);
  ctx.closeQuotaPopover();

  ctx.showQuotaPopover(menu, cxBtn, entries[4]);
  const cxPop = document.getElementById("quotaPop");
  assert.match(cxPop.textContent, /Manually allowed/);
  assert.doesNotMatch(cxPop.textContent, /PenEcho Auto skips this pool/);
  ctx.closeQuotaPopover();

  // Clicking Claude's button again turns manual allow back OFF
  ACT["quota-manual-allow"](claudeBtn);
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual({ ...apiCalls.at(-1).opts.body }, { key: "claude", allowed: false });
  host.innerHTML = ctx.agentsLimitsSectionHTML();
  assert.equal(host.querySelector('button[data-act="quota-manual-allow"][data-allow-key="claude"]').getAttribute("aria-pressed"), "false");
});
