"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const {
  createAgentQuotas,
  parseAntigravityUsage,
  parseCodexRateLimits,
  parseClaudeRateLimitEvent,
  resolveQuotaForPreset,
  isPresetQuotaBlocked,
  normalizeSnapshotForNow,
} = require("../../modules/agents/agent-quotas.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-agent-quotas-"));
after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

function makeDir(name) {
  const dir = path.join(tempRoot, `${name}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const SAMPLE_AGY_JSON = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          description: "Quota shared by Gemini models. Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen.",
          buckets: [
            { id: "gemini_5h", name: "5-hour", window: "5h", remaining_fraction: 1.0 },
            { id: "gemini_weekly", name: "Weekly", window: "weekly", remaining_fraction: 0.2711, reset_time: "2026-12-14T07:42:00Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          description: "Quota shared by 3P models. Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT 5.2.",
          buckets: [
            { id: "3p_5h", name: "5-hour", window: "5h", remaining_fraction: 0.1377, reset_time: "2026-12-09T13:31:00Z" },
            { id: "3p_weekly", name: "Weekly", window: "weekly", remaining_fraction: 0.2486, reset_time: "2026-12-15T07:42:00Z" },
          ],
        },
      ],
    },
  },
};

const SAMPLE_CODEX_READ = {
  ordinaryUsageAllowed: false,
  rateLimits: {
    limitId: "codex",
    limitName: "Codex",
    normalModelSlug: null,
    primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1796818633 },
    secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1796895531 },
    credits: { hasCredits: true, unlimited: false, balance: "8241.53" },
    planType: "plus",
    rateLimitReachedType: "rate_limit_reached",
  },
  rateLimitsByLimitId: {
    codex: {
      limitId: "codex",
      limitName: "Codex",
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1796818633 },
      secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1796895531 },
      credits: { hasCredits: true, unlimited: false, balance: "8241.53" },
      planType: "plus",
      rateLimitReachedType: "rate_limit_reached",
    },
  },
  rateLimitResetCredits: { availableCount: 1, credits: [] },
};

test("parseAntigravityUsage parses 2 pools, models, matchers, and omitted reset_time", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const parsed = parseAntigravityUsage(JSON.stringify(SAMPLE_AGY_JSON), now);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.pools.length, 2);

  const gemini = parsed.pools.find(p => p.id === "gemini");
  assert.ok(gemini);
  assert.equal(gemini.label, "Gemini Models");
  assert.deepEqual(gemini.models, ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen"]);
  assert.ok(gemini.modelMatchers.includes("gemini-4-neon"));
  assert.ok(gemini.modelMatchers.includes("gemini"));
  assert.equal(gemini.windows["5h"].left, 1);
  assert.equal(gemini.windows["5h"].resetsAt, 0);
  assert.equal(gemini.windows["5h"].observedAt, now);
  assert.equal(gemini.windows.week.left, 0.2711);
  assert.equal(gemini.windows.week.resetsAt, Date.parse("2026-12-14T07:42:00Z"));

  const thirdParty = parsed.pools.find(p => p.id === "3p");
  assert.ok(thirdParty);
  assert.equal(thirdParty.label, "Claude and GPT models");
  assert.ok(thirdParty.modelMatchers.includes("claude-opus-5-5"));
  assert.ok(thirdParty.modelMatchers.includes("claude"));
  assert.ok(thirdParty.modelMatchers.includes("gpt"));
  assert.equal(thirdParty.windows["5h"].left, 0.1377);
  assert.equal(thirdParty.windows["5h"].resetsAt, Date.parse("2026-12-09T13:31:00Z"));
  assert.equal(thirdParty.windows.week.left, 0.2486);
});

test("parseCodexRateLimits converts usedPercent, Unix seconds, credits, and ordinaryUsageAllowed", () => {
  const now = 1796808980000;
  const parsed = parseCodexRateLimits(SAMPLE_CODEX_READ, now);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.pools.length, 1);

  const pool = parsed.pools[0];
  assert.equal(pool.id, "codex");
  assert.equal(pool.label, "Codex (Plus)");
  assert.equal(pool.ordinaryUsageAllowed, false);
  assert.equal(pool.rateLimitReachedType, "rate_limit_reached");
  assert.deepEqual(pool.credits, {
    hasCredits: true,
    unlimited: false,
    balance: 8241.53,
    resetCreditsAvailable: 1,
  });
  assert.equal(pool.windows["5h"].left, 1);
  assert.equal(pool.windows["5h"].resetsAt, 1796818633000);
  assert.equal(pool.windows.week.left, 0);
  assert.equal(pool.windows.week.resetsAt, 1796895531000);

  // Also unwraps passive account/rateLimits/updated notification envelope
  const fromNote = parseCodexRateLimits({
    method: "account/rateLimits/updated",
    params: {
      ordinaryUsageAllowed: true,
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1796819000 },
        secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1796900000 },
        planType: "pro",
      },
    },
  }, now);
  assert.equal(fromNote.ok, true);
  assert.equal(fromNote.pools[0].label, "Codex (Pro)");
  assert.equal(fromNote.pools[0].windows["5h"].left, 0.75);
  assert.equal(fromNote.pools[0].windows.week.left, 0.6);
});

test("parseClaudeRateLimitEvent & observeClaudeEvent handle buckets, rejected status, and expired resetsAt", () => {
  let clock = 1796800000000;
  const quotas = createAgentQuotas({ directory: makeDir("claude"), now: () => clock, disableBackground: true });

  const parsed5h = parseClaudeRateLimitEvent({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      rateLimitType: "five_hour",
      utilization: 0.28,
      resetsAt: Math.floor((clock + 3600000) / 1000),
      isUsingOverage: false,
    },
  }, { model: "claude-opus-4-6" }, clock);
  assert.equal(parsed5h.bucket, "five_hour");
  assert.equal(Number(parsed5h.left.toFixed(2)), 0.72);
  assert.equal(parsed5h.resetsAt, clock + 3600000);

  quotas.observeClaudeEvent({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      rateLimitType: "five_hour",
      utilization: 0.28,
      resetsAt: clock + 3600000,
    },
  }, { model: "claude-opus-4-6" });

  let snap = quotas.snapshot(clock);
  assert.equal(snap.providers.claude.status, "partial");
  assert.equal(Number(snap.providers.claude.pools[0].windows["5h"].left.toFixed(2)), 0.72);
  assert.equal(snap.providers.claude.pools[0].windows.week, null);

  // Snake-case + model-specific opus & sonnet buckets + rejected status
  quotas.observeClaudeEvent({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "rejected",
      rate_limit_type: "seven_day_opus",
      utilization: 1.0,
      resets_at: Math.floor((clock + 7200000) / 1000),
    },
  }, { model: "claude-opus-4-6" });
  quotas.observeClaudeEvent({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      rate_limit_type: "seven_day_sonnet",
      utilization: 0.4,
      resets_at: Math.floor((clock + 7200000) / 1000),
    },
  }, { model: "claude-sonnet-4-6" });
  quotas.observeClaudeEvent({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      rateLimitType: "seven_day",
      utilization: 0.2,
      resetsAt: clock + 7200000,
    },
  });

  snap = quotas.snapshot(clock);
  assert.equal(snap.providers.claude.status, "ok");

  const opus = resolveQuotaForPreset({ agent: "claude", model: "claude-opus-4-6" }, snap, clock);
  assert.equal(opus.windows.week.left, 0);
  const opusBlock = isPresetQuotaBlocked({ agent: "claude", model: "claude-opus-4-6" }, snap, snap.prefs, clock);
  assert.equal(opusBlock.blocked, true);
  assert.equal(opusBlock.kind, "limit");

  const sonnet = resolveQuotaForPreset({ agent: "claude", model: "claude-sonnet-4-6" }, snap, clock);
  assert.equal(Number(sonnet.windows.week.left.toFixed(2)), 0.6);
  assert.equal(isPresetQuotaBlocked({ agent: "claude", model: "claude-sonnet-4-6" }, snap, snap.prefs, clock).blocked, false);

  const generic = resolveQuotaForPreset({ agent: "claude", model: "claude-haiku-4-5" }, snap, clock);
  assert.equal(Number(generic.windows.week.left.toFixed(2)), 0.8);

  // Expired resetsAt guard -> treated as null, never guessed 100%
  const afterReset = clock + 7200001;
  const normalizedAfter = normalizeSnapshotForNow(snap, afterReset);
  assert.equal(normalizedAfter.providers.claude.pools[0].windows["5h"], null);
  assert.equal(normalizedAfter.providers.claude.pools[0].windows.week, null);
  assert.equal(normalizedAfter.providers.claude.status, "idle");
  assert.equal(isPresetQuotaBlocked({ agent: "claude", model: "claude-opus-4-6" }, snap, snap.prefs, afterReset).blocked, false);
  quotas.close();
});

test("reactive limit-hit recording & expiration for Kimi and model-scoped runners", () => {
  let clock = 1796800000000;
  const quotas = createAgentQuotas({ directory: makeDir("reactive"), now: () => clock, disableBackground: true });

  quotas.recordLimitHit({ runner: "kimi", resetsAt: clock + 1800000, reason: "Kimi 5h quota hit" });
  quotas.recordLimitHit({ runner: "antigravity", model: "claude-opus-5-5", resetsAt: 0, reason: "rate limit" });

  let snap = quotas.snapshot(clock);
  assert.ok(snap.reactiveLimits.kimi);
  assert.equal(isPresetQuotaBlocked({ agent: "kimi" }, snap, snap.prefs, clock).blocked, true);
  assert.equal(isPresetQuotaBlocked({ agent: "antigravity", model: "claude-opus-5-5" }, snap, snap.prefs, clock).blocked, true);
  // Model-scoped hit does not falsely block a different model
  assert.equal(isPresetQuotaBlocked({ agent: "antigravity", model: "gemini-4-neon" }, snap, snap.prefs, clock).blocked, false);

  // Kimi expires once resetsAt passes
  const afterKimi = clock + 1800001;
  snap = quotas.snapshot(afterKimi);
  assert.equal(snap.reactiveLimits.kimi, undefined);
  assert.equal(isPresetQuotaBlocked({ agent: "kimi" }, snap, snap.prefs, afterKimi).blocked, false);

  // Default 5h TTL expires entry without resetsAt
  const after5h = clock + 5 * 3600000 + 1;
  snap = quotas.snapshot(after5h);
  assert.equal(Object.keys(snap.reactiveLimits).length, 0);
  quotas.close();
});

test("single-flight deduplication, backoff + manual bypass, Codex server reuse, and disk persistence", async () => {
  const dir = makeDir("persist");
  let clock = 1796809000000;
  let agyCalls = 0;
  let agyFail = false;
  let codexProbesSpawned = 0;
  let codexProbesClosed = 0;
  let activeServerCalls = 0;

  const agents = {
    launch(id) {
      if (id === "antigravity") return { command: "/bin/agy", prefixArgs: [], env: {} };
      if (id === "codex") return { command: "/bin/codex", prefixArgs: [], env: {} };
      return null;
    },
  };

  let resolveAgy;
  const runCommandFn = async () => {
    agyCalls++;
    if (agyFail) return { status: 1, stdout: "", stderr: "temporary outage", timedOut: false, missing: false };
    await new Promise(r => { resolveAgy = r; });
    return { status: 0, stdout: JSON.stringify(SAMPLE_AGY_JSON), stderr: "", timedOut: false, missing: false };
  };

  let activeServer = null;
  const createCodexServerFn = () => {
    codexProbesSpawned++;
    return {
      alive: true,
      detached: false,
      ready: Promise.resolve({}),
      async call(method) {
        assert.equal(method, "account/rateLimits/read");
        return SAMPLE_CODEX_READ;
      },
      close() { codexProbesClosed++; },
    };
  };

  const q1 = createAgentQuotas({
    directory: dir,
    agents,
    getActiveCodexServer: () => activeServer,
    now: () => clock,
    runCommandFn,
    createCodexServerFn,
    disableBackground: true,
  });

  // Single-flight: two concurrent refreshes for antigravity invoke agy only once
  const p1 = q1.refresh({ providers: ["antigravity"], wait: true, manual: true });
  const p2 = q1.refresh({ providers: ["antigravity"], wait: true, manual: true });
  assert.equal(q1.snapshot(clock).providers.antigravity.refreshing, true);
  resolveAgy();
  await Promise.all([p1, p2]);
  assert.equal(agyCalls, 1);

  // Codex probe spawns & closes in finally when no active server
  await q1.refresh({ providers: ["codex"], wait: true, manual: true });
  assert.equal(codexProbesSpawned, 1);
  assert.equal(codexProbesClosed, 1);

  // Codex reuses active server when alive & ready (and does NOT close it)
  let activeClosed = false;
  activeServer = {
    alive: true,
    detached: false,
    ready: Promise.resolve({}),
    async call(method) {
      activeServerCalls++;
      assert.equal(method, "account/rateLimits/read");
      return SAMPLE_CODEX_READ;
    },
    close() { activeClosed = true; },
  };
  await q1.refresh({ providers: ["codex"], wait: true, manual: true });
  assert.equal(activeServerCalls, 1);
  assert.equal(codexProbesSpawned, 1);
  assert.equal(activeClosed, false);

  // Backoff after 3 consecutive errors; automatic refresh skipped, manual bypasses
  agyFail = true;
  await q1.refresh({ providers: ["antigravity"], wait: true, manual: false });
  await q1.refresh({ providers: ["antigravity"], wait: true, manual: false });
  await q1.refresh({ providers: ["antigravity"], wait: true, manual: false });
  assert.equal(agyCalls, 4);
  // 4th automatic call is skipped due to backoff
  await q1.refresh({ providers: ["antigravity"], wait: true, manual: false });
  assert.equal(agyCalls, 4);
  // Manual call bypasses backoff
  await q1.refresh({ providers: ["antigravity"], wait: true, manual: true });
  assert.equal(agyCalls, 5);

  // Update prefs and verify persistence across restart
  q1.updatePrefs({ autoSkipCredits: false, showInPickers: false });
  q1.close();

  const q2 = createAgentQuotas({ directory: dir, agents, now: () => clock, disableBackground: true });
  const restored = q2.snapshot(clock);
  assert.equal(restored.prefs.autoSkipCredits, false);
  assert.equal(restored.prefs.showInPickers, false);
  assert.equal(restored.prefs.autoSkipExhausted, true);
  assert.equal(restored.providers.antigravity.pools.length, 2);
  assert.equal(restored.providers.codex.pools.length, 1);
  assert.equal(restored.providers.codex.pools[0].credits.balance, 8241.53);
  q2.close();
});

test("HTTP routes GET /agents/quotas, POST /agents/quotas/refresh, and PATCH /agents/quotas/prefs", async () => {
  const dir = makeDir("http");
  const readJson = req => new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => { raw += c; });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const api = createProjectLines({
    directory: dir,
    agents: createAgents({ env: { PATH: "" } }),
    authorizeRead: () => null,
    authorizeWrite: () => null,
    readJson,
    send,
    holdFolders: true,
    serviceOptions: { schedules: false, autoWatch: false, recoverOnStart: false },
  });

  const server = http.createServer(async (req, res) => {
    if (!await api.handle(req, res, new URL(req.url, "http://127.0.0.1"))) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/lines`;

  try {
    // GET /agents/quotas works even while folders are held
    const r1 = await fetch(`${base}/agents/quotas`);
    assert.equal(r1.status, 200);
    assert.equal(api.service.foldersHeld, true);
    const s1 = await r1.json();
    assert.equal(s1.prefs.showInPickers, true);
    assert.equal(s1.prefs.autoSkipExhausted, true);
    assert.equal(s1.prefs.autoSkipCredits, true);
    assert.ok(s1.providers.antigravity);
    assert.ok(s1.providers.codex);
    assert.ok(s1.providers.claude);
    assert.ok(s1.providers.kimi);

    // Open folders so write routes (PATCH/POST) succeed
    await api.openFolders();

    // PATCH /agents/quotas/prefs
    const r2 = await fetch(`${base}/agents/quotas/prefs`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoSkipCredits: false }),
    });
    assert.equal(r2.status, 200);
    const s2 = await r2.json();
    assert.equal(s2.prefs.autoSkipCredits, false);

    // POST /agents/quotas/refresh (non-blocking empty body)
    const r3 = await fetch(`${base}/agents/quotas/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providers: [] }),
    });
    assert.equal(r3.status, 200);
    const s3 = await r3.json();
    assert.equal(s3.prefs.autoSkipCredits, false);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    api.close();
  }
});

test("Orchestrator autoPreset() & subAgents() skip exhausted Antigravity 3p pool and Codex credits pool", () => {
  const dir = makeDir("orch");
  const now = Date.parse("2026-12-09T12:00:00Z");

  // Seed agent-quotas with:
  // - Antigravity 3p pool exhausted (0% 5h), Gemini pool healthy (61% 5h / 27% week)
  // - Codex weekly 0% with ordinaryUsageAllowed: false and credits.hasCredits: true
  const quotas = createAgentQuotas({ directory: dir, now: () => now, disableBackground: true });
  const exhaustedAgy = structuredClone(SAMPLE_AGY_JSON);
  exhaustedAgy.command.data.groups[1].buckets[0].remaining_fraction = 0; // 3p 5h = 0%
  exhaustedAgy.command.data.groups[0].buckets[0].remaining_fraction = 0.61; // gemini 5h = 61%

  // Load via disk + passive observation
  const parsedAgy = parseAntigravityUsage(exhaustedAgy, now);
  fs.writeFileSync(path.join(dir, "agent-quotas.json"), JSON.stringify({
    updatedAt: now,
    prefs: { showInPickers: true, autoSkipExhausted: true, autoSkipCredits: true },
    providers: {
      antigravity: {
        status: "ok",
        checkedAt: now,
        freshMs: 1800000,
        stale: false,
        source: "poll",
        sourceLabel: "agy usage",
        refreshing: false,
        error: "",
        pools: parsedAgy.pools,
      },
      codex: {
        status: "ok",
        checkedAt: now,
        freshMs: 900000,
        stale: false,
        source: "poll",
        sourceLabel: "codex app-server",
        refreshing: false,
        error: "",
        pools: parseCodexRateLimits(SAMPLE_CODEX_READ, now).pools,
      },
    },
    reactiveLimits: {},
  }));
  quotas.close();
  const loadedQuotas = createAgentQuotas({ directory: dir, now: () => now, disableBackground: true });

  const presetList = [
    { id: "agy-claude", name: "Antigravity · claude-opus-5-5", agent: "antigravity", model: "claude-opus-5-5", effort: "high", available: true, showInPicker: true, allowDelegation: true },
    { id: "codex-main", name: "Codex · gpt-5.4", agent: "codex", model: "gpt-5.4", effort: "medium", available: true, showInPicker: true, allowDelegation: true },
    { id: "agy-gemini", name: "Antigravity · gemini-4-neon", agent: "antigravity", model: "gemini-4-neon", effort: "high", available: true, showInPicker: true, allowDelegation: true },
  ];

  const fakeProject = { id: "proj1", name: "Demo", docsPath: dir, codePaths: [] };
  const fakeService = {
    store: { projects: [fakeProject], readIfThere: () => null },
    presets: {
      list: () => ({ presets: presetList, default: "agy-claude", jobs: {} }),
      get: id => presetList.find(p => p.id === id) || null,
      nameFor: p => p.name,
    },
    agents: {
      available: () => [
        { id: "antigravity", name: "Antigravity", available: true },
        { id: "codex", name: "Codex", available: true },
      ],
      configuredModel: () => "",
      configuredEffort: () => "",
    },
    stateOf: () => ({ lines: [], landed: [], backlog: [] }),
    localRunEntries: () => [],
    agentQuotas: loadedQuotas,
  };

  const orch = createOrchestrator({ service: fakeService, directory: dir });

  // 1. autoPreset skips exhausted agy-claude (3p) and Codex (credits), picks healthy agy-gemini!
  const pick1 = orch.autoPreset(fakeProject, { text: "Implement a new feature in backend" });
  assert.equal(pick1.id, "agy-gemini");

  // 2. subAgents (via rankFor / internal delegation) also excludes exhausted 3p and credits Codex
  // When only agy-claude and codex-main are available (everyone out), fallback prefers Codex credits over hard limit!
  const twoOnly = presetList.slice(0, 2);
  fakeService.presets.list = () => ({ presets: twoOnly, default: "agy-claude", jobs: {} });
  const pickFallback = orch.autoPreset(fakeProject, { text: "Implement a new feature in backend" });
  assert.equal(pickFallback.id, "codex-main");

  // 3. When autoSkipCredits is toggled false, Codex is no longer blocked and wins over exhausted agy-claude
  loadedQuotas.updatePrefs({ autoSkipCredits: false });
  const pickCreditsAllowed = orch.autoPreset(fakeProject, { text: "Implement a new feature in backend" });
  assert.equal(pickCreditsAllowed.id, "codex-main");
  assert.match(pickCreditsAllowed.why, /Codex/);
  assert.doesNotMatch(pickCreditsAllowed.why, /Every agent reached/);

  // 4. Verify subAgents() (via orch.brief -> subNow) skips exhausted 3p and credits Codex while keeping healthy Gemini
  loadedQuotas.updatePrefs({ autoSkipCredits: true });
  const claudeSelf = { id: "claude-self", name: "Claude · sonnet", agent: "claude", model: "claude-sonnet-4-6", effort: "medium", available: true, showInPicker: true, allowDelegation: true };
  fakeService.presets.list = () => ({ presets: [claudeSelf, ...presetList], default: "agy-claude", jobs: {} });
  fakeService.presets.get = id => [claudeSelf, ...presetList].find(p => p.id === id) || null;
  const fakeDoc = { front: { orchestrator: "yes", who: "@claude" }, steps: [] };
  const briefArgs = { agent: "claude", preset: claudeSelf, askText: "Implement a multi-module backend feature and write comprehensive tests" };
  const briefBlocked = orch.brief(fakeProject, "sess-1", fakeDoc, briefArgs);
  assert.match(briefBlocked, /Antigravity · gemini-4-neon/);
  assert.doesNotMatch(briefBlocked, /Antigravity · claude-opus-5-5/);
  assert.doesNotMatch(briefBlocked, /Codex · gpt-5\.4/);

  // Toggling autoSkipCredits: false allows Codex in subAgents() delegation too
  fakeService.presets.list = () => ({ presets: [claudeSelf, ...twoOnly], default: "agy-claude", jobs: {} });
  fakeService.presets.get = id => [claudeSelf, ...twoOnly].find(p => p.id === id) || null;
  const briefNoFree = orch.brief(fakeProject, "sess-1", fakeDoc, briefArgs);
  assert.doesNotMatch(briefNoFree, /Codex · gpt-5\.4/);
  assert.doesNotMatch(briefNoFree, /Antigravity · claude-opus-5-5/);

  loadedQuotas.updatePrefs({ autoSkipCredits: false });
  const briefCreditsOk = orch.brief(fakeProject, "sess-1", fakeDoc, briefArgs);
  assert.match(briefCreditsOk, /Codex · gpt-5\.4/);
  assert.doesNotMatch(briefCreditsOk, /Antigravity · claude-opus-5-5/);

  orch.close();
  loadedQuotas.close();
});

test("manualAllow unblocks a single pool/agent across exhausted windows, credits, reactive limits, and persists across restart", () => {
  const dir = makeDir("manual-allow");
  const now = Date.parse("2026-12-09T12:00:00Z");

  const exhaustedAgy = structuredClone(SAMPLE_AGY_JSON);
  exhaustedAgy.command.data.groups[0].buckets[0].remaining_fraction = 0; // gemini 5h = 0%
  exhaustedAgy.command.data.groups[1].buckets[0].remaining_fraction = 0; // 3p 5h = 0%

  fs.writeFileSync(path.join(dir, "agent-quotas.json"), JSON.stringify({
    updatedAt: now,
    prefs: { showInPickers: true, autoSkipExhausted: true, autoSkipCredits: true },
    providers: {
      antigravity: {
        status: "ok",
        checkedAt: now,
        freshMs: 1800000,
        stale: false,
        source: "poll",
        sourceLabel: "agy usage",
        refreshing: false,
        error: "",
        pools: parseAntigravityUsage(exhaustedAgy, now).pools,
      },
      codex: {
        status: "ok",
        checkedAt: now,
        freshMs: 900000,
        stale: false,
        source: "poll",
        sourceLabel: "codex app-server",
        refreshing: false,
        error: "",
        pools: parseCodexRateLimits(SAMPLE_CODEX_READ, now).pools,
      },
    },
    reactiveLimits: {},
  }));

  const q1 = createAgentQuotas({ directory: dir, now: () => now, disableBackground: true });
  q1.observeClaudeEvent({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", rateLimitType: "five_hour", utilization: 1, resetsAt: now + 3600000 },
  }, { model: "claude-opus-5-5" });
  q1.recordLimitHit({ runner: "kimi", resetsAt: now + 1800000, reason: "Kimi 5h limit" });

  const agyGem = { agent: "antigravity", model: "gemini-4-neon" };
  const agy3p = { agent: "antigravity", model: "claude-opus-5-5" };
  const codex = { agent: "codex", model: "gpt-5.4" };
  const claude = { agent: "claude", model: "claude-opus-5-5" };
  const kimi = { agent: "kimi", model: "kimi-k3.1-pro" };

  // Initially all five are blocked
  assert.equal(q1.quotaBlockForPreset(agyGem, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(agy3p, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(codex, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(claude, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(kimi, now).blocked, true);

  // Manually allowing Claude unblocks ONLY Claude
  q1.setManualAllow("claude", true);
  assert.equal(q1.quotaBlockForPreset(claude, now).blocked, false);
  assert.equal(q1.quotaBlockForPreset(claude, now).manualAllow, true);
  assert.equal(q1.quotaBlockForPreset(agyGem, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(agy3p, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(codex, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(kimi, now).blocked, true);

  // Manually allowing Antigravity 3p pool unblocks ONLY 3p, leaving Gemini blocked
  q1.setManualAllow("antigravity:3p", true);
  assert.equal(q1.quotaBlockForPreset(agy3p, now).blocked, false);
  assert.equal(q1.quotaBlockForPreset(agy3p, now).manualAllow, true);
  assert.equal(q1.quotaBlockForPreset(agyGem, now).blocked, true);

  // Manually allowing Codex bypasses autoSkipCredits even while global autoSkipCredits stays true
  q1.setManualAllow("codex", true);
  assert.equal(q1.snapshot(now).prefs.autoSkipCredits, true);
  assert.equal(q1.quotaBlockForPreset(codex, now).blocked, false);
  assert.equal(q1.quotaBlockForPreset(codex, now).manualAllow, true);

  // Manually allowing Kimi bypasses reactive limit hit
  q1.setManualAllow("kimi", true);
  assert.equal(q1.quotaBlockForPreset(kimi, now).blocked, false);
  assert.equal(q1.quotaBlockForPreset(kimi, now).manualAllow, true);

  // Provider-wide antigravity override splits cleanly if one pool is later turned off
  q1.setManualAllow("antigravity", true);
  assert.equal(q1.quotaBlockForPreset(agyGem, now).blocked, false);
  assert.equal(q1.quotaBlockForPreset(agy3p, now).blocked, false);
  q1.setManualAllow("antigravity:3p", false);
  assert.equal(q1.quotaBlockForPreset(agy3p, now).blocked, true);
  assert.equal(q1.quotaBlockForPreset(agyGem, now).blocked, false);

  // Persists across restart
  q1.close();
  const q2 = createAgentQuotas({ directory: dir, now: () => now, disableBackground: true });
  const restored = q2.snapshot(now);
  assert.ok(restored.manualAllow.claude);
  assert.ok(restored.manualAllow.codex);
  assert.ok(restored.manualAllow.kimi);
  assert.ok(restored.manualAllow["antigravity:gemini"]);
  assert.equal(restored.manualAllow["antigravity:3p"], undefined);
  assert.equal(q2.quotaBlockForPreset(claude, now).blocked, false);
  assert.equal(q2.quotaBlockForPreset(agy3p, now).blocked, true);

  // Turning off Claude restores normal blocking
  q2.setManualAllow("claude", false);
  assert.equal(q2.quotaBlockForPreset(claude, now).blocked, true);
  q2.close();
});

test("HTTP route PATCH /agents/quotas/manual-allow validates input and persists per-agent manual allow", async () => {
  const dir = makeDir("http-manual-allow");
  const readJson = req => new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => { raw += c; });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const api = createProjectLines({
    directory: dir,
    agents: createAgents({ env: { PATH: "" } }),
    authorizeRead: () => null,
    authorizeWrite: () => null,
    readJson,
    send,
    holdFolders: false,
    serviceOptions: { schedules: false, autoWatch: false, recoverOnStart: false },
  });

  const server = http.createServer(async (req, res) => {
    if (!await api.handle(req, res, new URL(req.url, "http://127.0.0.1"))) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/lines`;

  try {
    const rBad = await fetch(`${base}/agents/quotas/manual-allow`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "", allowed: true }),
    });
    assert.equal(rBad.status, 400);

    const rBadBool = await fetch(`${base}/agents/quotas/manual-allow`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "claude", allowed: "yes" }),
    });
    assert.equal(rBadBool.status, 400);

    const rOn = await fetch(`${base}/agents/quotas/manual-allow`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "claude", allowed: true }),
    });
    assert.equal(rOn.status, 200);
    const sOn = await rOn.json();
    assert.ok(sOn.manualAllow?.claude?.allowedAt > 0);

    const rGet = await fetch(`${base}/agents/quotas`);
    assert.equal(rGet.status, 200);
    const sGet = await rGet.json();
    assert.ok(sGet.manualAllow?.claude?.allowedAt > 0);

    const rOff = await fetch(`${base}/agents/quotas/manual-allow`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "claude", allowed: false }),
    });
    assert.equal(rOff.status, 200);
    const sOff = await rOff.json();
    assert.equal(sOff.manualAllow?.claude, undefined);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    api.close();
  }
});

test("Orchestrator autoPreset() & subAgents() honor manualAllow over misrecognized recent limit/error and respect allowDelegation:false", () => {
  const dir = makeDir("orch-manual-allow");
  const now = Date.now();
  const quotas = createAgentQuotas({ directory: dir, now: () => now, disableBackground: true });
  quotas.observeClaudeEvent({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", rateLimitType: "five_hour", utilization: 1, resetsAt: now + 3600000 },
  }, { model: "claude-opus-5-5" });

  const presetList = [
    { id: "claude-main", name: "Claude Code · claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", effort: "high", available: true, showInPicker: true, allowDelegation: true },
    { id: "agy-gemini", name: "Antigravity · gemini-4-neon", agent: "antigravity", model: "gemini-4-neon", effort: "high", available: true, showInPicker: true, allowDelegation: true },
    { id: "codex-excluded", name: "Codex · excluded", agent: "codex", model: "gpt-5.4", effort: "high", available: true, showInPicker: true, allowDelegation: false },
  ];

  // Simulate a recent Claude Work misrecognized as stopWhy: "limit"
  const fakeProject = { id: "proj1", name: "Demo", docsPath: dir, codePaths: [] };
  const fakeState = {
    lines: [{
      stations: [{
        id: "work-1",
        kind: "work",
        agent: "claude",
        model: "claude-opus-5-5",
        state: "off",
        stopWhy: "limit",
        endedAt: now - 600000,
        resetsAt: now + 3600000,
      }],
    }],
    landed: [],
    backlog: [],
  };
  const fakeService = {
    store: { projects: [fakeProject], readIfThere: () => null },
    presets: {
      list: () => ({ presets: presetList, default: "claude-main", jobs: {} }),
      get: id => presetList.find(p => p.id === id) || null,
      nameFor: p => p.name,
    },
    agents: {
      available: () => [
        { id: "claude", name: "Claude Code", available: true },
        { id: "antigravity", name: "Antigravity", available: true },
        { id: "codex", name: "Codex", available: true },
      ],
      configuredModel: () => "",
      configuredEffort: () => "",
    },
    stateOf: () => fakeState,
    localRunEntries: () => [],
    agentQuotas: quotas,
  };

  const orch = createOrchestrator({ service: fakeService, directory: dir });

  // Initially Claude is skipped (both quota 0% and recent limit Work), so Gemini wins
  const pickBlocked = orch.autoPreset(fakeProject, { text: "Implement a backend feature" });
  assert.equal(pickBlocked.id, "agy-gemini");

  // Manually allow Claude -> Claude is now eligible and wins as default (bypassing both 0% quota and recent limit Work)
  quotas.setManualAllow("claude", true);
  const pickAllowed = orch.autoPreset(fakeProject, { text: "Implement a backend feature" });
  assert.equal(pickAllowed.id, "claude-main");
  assert.doesNotMatch(pickAllowed.why, /Every agent reached/);

  // Manually allowing Codex must NOT override allowDelegation: false (PE-1270)
  quotas.setManualAllow("codex", true);
  quotas.setManualAllow("claude", false);
  const pickAfterOff = orch.autoPreset(fakeProject, { text: "Implement a backend feature" });
  assert.equal(pickAfterOff.id, "agy-gemini");
  assert.notEqual(pickAfterOff.id, "codex-excluded");

  orch.close();
  quotas.close();
});
