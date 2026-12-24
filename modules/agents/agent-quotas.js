"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { writeAtomic } = require("../projects/store.js");
const { runCommand } = require("./agent-process.js");
const { CodexServer } = require("./codex-server.js");
const { prepareAgentEnv } = require("../../packages/providers/agent-env.js");

const AGY_FRESH_MS = 30 * 60 * 1000;
const CODEX_FRESH_MS = 15 * 60 * 1000;
const AGY_TIMEOUT_MS = 60 * 1000;
const CODEX_TIMEOUT_MS = 15 * 1000;
const CODEX_STALE_REFRESH_MS = 2 * 60 * 1000;
const AGY_STALE_REFRESH_MS = 5 * 60 * 1000;
const CODEX_STARTUP_DELAY_MS = 30 * 1000;
const AGY_STARTUP_DELAY_MS = 60 * 1000;
const CODEX_POLL_INTERVAL_MS = 10 * 60 * 1000;
const AGY_POLL_INTERVAL_MS = 15 * 60 * 1000;
const CODEX_POST_RUN_DELAY_MS = 2 * 1000;
const AGY_POST_RUN_DELAY_MS = 5 * 1000;
const CODEX_BACKOFF_MS = 30 * 60 * 1000;
const AGY_BACKOFF_MS = 60 * 60 * 1000;
const BACKOFF_THRESHOLD = 3;
const REACTIVE_DEFAULT_TTL_MS = 5 * 3600 * 1000;
const RECENT_USE_WINDOW_MS = 7 * 24 * 3600 * 1000;
const POLLABLE_PROVIDERS = ["antigravity", "codex"];

const DEFAULT_PREFS = Object.freeze({
  showInPickers: true,
  autoSkipExhausted: true,
  autoSkipCredits: true,
});

function quotaOverrideKey(runner, poolId = "") {
  const r = String(runner || "").trim().toLowerCase();
  if (!r) return "";
  const p = String(poolId || "").trim().toLowerCase();
  if (!p || p === "default" || p === r) return r;
  return `${r}:${p}`;
}

function normalizeManualAllowKey(raw) {
  const text = String(raw || "").trim().toLowerCase();
  if (!text || !/^[a-z0-9][a-z0-9._:-]{0,80}$/.test(text)) return "";
  const idx = text.indexOf(":");
  if (idx < 0) return text;
  const runner = text.slice(0, idx).trim();
  const poolId = text.slice(idx + 1).trim();
  if (!runner) return "";
  return quotaOverrideKey(runner, poolId);
}

function normalizeManualAllowMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, val] of Object.entries(raw)) {
    if (!val) continue;
    const key = normalizeManualAllowKey(k);
    if (!key) continue;
    const allowedAt = typeof val === "object"
      ? (Number(val.allowedAt) || 0)
      : (typeof val === "number" ? val : 0);
    out[key] = { allowedAt };
  }
  return out;
}

function isManualAllowActive(manualAllow, runner, poolId = "") {
  if (!manualAllow || typeof manualAllow !== "object") return false;
  const r = String(runner || "").trim().toLowerCase();
  if (!r) return false;
  const key = quotaOverrideKey(r, poolId);
  return Boolean(manualAllow[key] || (key !== r && manualAllow[r]));
}

function clampFraction(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n));
}

function normalizeResetsAt(raw) {
  if (raw === null || raw === undefined || raw === "" || raw === 0) return 0;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.round(raw < 1e12 ? raw * 1000 : raw);
  }
  const text = String(raw).trim();
  if (!text) return 0;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n < 1e12 ? n * 1000 : n);
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function capitalize(word) {
  const s = String(word || "").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

function slugify(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeModelToken(model) {
  return String(model || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function modelTokenVariants(model) {
  const norm = normalizeModelToken(model);
  if (!norm) return [];
  const out = new Set([norm]);
  const slug = slugify(norm);
  if (slug) out.add(slug);
  const dotPreserved = norm.replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");
  if (dotPreserved) out.add(dotPreserved);
  const noDots = norm.replace(/\./g, "-").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (noDots) out.add(noDots);
  return [...out];
}

function modelsMatch(a, b) {
  const va = modelTokenVariants(a);
  const vb = modelTokenVariants(b);
  if (!va.length || !vb.length) return false;
  const setB = new Set(vb);
  return va.some(token => setB.has(token));
}

function parseJsonLoose(raw) {
  if (raw && typeof raw === "object") return raw;
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
    }
    return null;
  }
}

function parseAntigravityModels(description) {
  const text = String(description || "");
  const match = text.match(/models\s+within\s+this\s+group\s*:\s*(.+)$/i);
  if (!match) return [];
  return match[1]
    .replace(/\.$/, "")
    .split(",")
    .map(part => part.trim())
    .filter(Boolean);
}

function parseAntigravityUsage(raw, observedAt = Date.now()) {
  const data = parseJsonLoose(raw);
  if (!data || typeof data !== "object") {
    return { ok: false, error: "Invalid agy usage JSON output.", pools: [] };
  }
  if (data.status && String(data.status).toUpperCase() !== "SUCCESS") {
    return { ok: false, error: String(data.message || data.error || `agy usage returned ${data.status}`), pools: [] };
  }
  const groups = Array.isArray(data?.command?.data?.groups)
    ? data.command.data.groups
    : Array.isArray(data?.data?.groups)
      ? data.data.groups
      : Array.isArray(data?.groups)
        ? data.groups
        : null;
  if (!groups) {
    return { ok: false, error: "Missing usage groups in agy usage output.", pools: [] };
  }
  const pools = groups.map(group => {
    const name = String(group?.name || "").trim();
    const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
    const isGemini = /gemini/i.test(name) || buckets.some(b => /^gemini/i.test(String(b?.id || "")));
    const is3p = !isGemini && (/claude|gpt/i.test(name) || buckets.some(b => /^3p/i.test(String(b?.id || ""))));
    const id = isGemini ? "gemini" : is3p ? "3p" : (slugify(name) || "default");
    const models = parseAntigravityModels(group?.description);
    const matchers = new Set();
    for (const m of models) {
      for (const variant of modelTokenVariants(m)) matchers.add(variant);
    }
    if (id === "gemini") matchers.add("gemini");
    if (id === "3p") {
      matchers.add("claude");
      matchers.add("gpt");
    }
    const windows = { "5h": null, week: null };
    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== "object") continue;
      const winRaw = String(bucket.window || "").trim().toLowerCase();
      let key = null;
      if (winRaw === "5h" || /^5\s*h/i.test(winRaw)) key = "5h";
      else if (winRaw === "weekly" || winRaw === "week" || /week|7\s*d/i.test(winRaw)) key = "week";
      else if (/5h|5_hour/i.test(String(bucket.id || bucket.name || ""))) key = "5h";
      else if (/week|7d|7_day/i.test(String(bucket.id || bucket.name || ""))) key = "week";
      if (!key) continue;
      const left = clampFraction(bucket.remaining_fraction);
      if (left === null) continue;
      const resetsAt = normalizeResetsAt(bucket.reset_time);
      windows[key] = { left, resetsAt, observedAt };
    }
    return {
      id,
      label: name || id,
      models,
      modelMatchers: [...matchers],
      windows,
    };
  });
  return { ok: true, error: "", pools };
}

function mapCodexWindow(raw, observedAt) {
  if (!raw || typeof raw !== "object") return null;
  const used = Number(raw.usedPercent);
  if (!Number.isFinite(used)) return null;
  const left = clampFraction(1 - used / 100);
  if (left === null) return null;
  const resetsAt = normalizeResetsAt(raw.resetsAt);
  const mins = Number(raw.windowDurationMins);
  return {
    left,
    resetsAt,
    observedAt,
    windowDurationMins: Number.isFinite(mins) && mins > 0 ? mins : 0,
  };
}

function classifyCodexWindows(entry, observedAt) {
  const windows = { "5h": null, week: null };
  const primary = mapCodexWindow(entry?.primary, observedAt);
  const secondary = mapCodexWindow(entry?.secondary, observedAt);
  const assign = (win, fallbackKey) => {
    if (!win) return;
    let key = null;
    if (win.windowDurationMins > 0 && win.windowDurationMins <= 480) key = "5h";
    else if (win.windowDurationMins >= 4320) key = "week";
    else key = fallbackKey;
    if (key && !windows[key]) {
      windows[key] = { left: win.left, resetsAt: win.resetsAt, observedAt: win.observedAt };
    }
  };
  assign(primary, "5h");
  assign(secondary, "week");
  return windows;
}

function parseCodexRateLimits(raw, observedAt = Date.now()) {
  const payload = raw?.method === "account/rateLimits/updated" && raw?.params && typeof raw.params === "object"
    ? raw.params
    : raw;
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Invalid Codex rateLimits payload.", pools: [] };
  }
  const resetCreditsAvailable = Number(payload?.rateLimitResetCredits?.availableCount) || 0;
  const entries = new Map();

  const addEntry = (fallbackId, entry) => {
    if (!entry || typeof entry !== "object") return;
    const id = String(entry.limitId || fallbackId || "codex").trim() || "codex";
    const existing = entries.get(id);
    entries.set(id, existing ? { ...existing, ...entry } : entry);
  };

  if (payload.rateLimits && typeof payload.rateLimits === "object") {
    addEntry(payload.rateLimits.limitId || "codex", payload.rateLimits);
  }
  if (payload.rateLimitsByLimitId && typeof payload.rateLimitsByLimitId === "object") {
    for (const [key, entry] of Object.entries(payload.rateLimitsByLimitId)) {
      addEntry(key, entry);
    }
  }
  if (!entries.size && (payload.primary || payload.secondary)) {
    addEntry(payload.limitId || "codex", payload);
  }
  if (!entries.size) {
    return { ok: false, error: "No rate limits found in Codex response.", pools: [] };
  }

  const pools = [];
  for (const [id, entry] of entries.entries()) {
    const planType = String(entry.planType || payload.rateLimits?.planType || "").trim();
    const isDefault = id === "codex" || entries.size === 1 && !entry.limitName;
    const label = isDefault
      ? (planType ? `Codex (${capitalize(planType)})` : "Codex")
      : (String(entry.limitName || "").trim() || (planType ? `${id} (${capitalize(planType)})` : id));
    const modelSlug = String(entry.normalModelSlug || "").trim();
    const models = modelSlug && !isDefault ? [modelSlug] : ["*"];
    const modelMatchers = modelSlug && !isDefault ? modelTokenVariants(modelSlug) : ["*"];
    const ordinaryUsageAllowed = typeof entry.ordinaryUsageAllowed === "boolean"
      ? entry.ordinaryUsageAllowed
      : typeof payload.ordinaryUsageAllowed === "boolean"
        ? payload.ordinaryUsageAllowed
        : undefined;
    const rateLimitReachedType = entry.rateLimitReachedType || payload.rateLimitReachedType || null;
    const rawCredits = entry.credits || payload.credits || null;
    let credits = null;
    if (rawCredits && typeof rawCredits === "object") {
      const parsedBal = rawCredits.balance !== undefined && rawCredits.balance !== null && rawCredits.balance !== ""
        ? Number(rawCredits.balance)
        : NaN;
      credits = {
        hasCredits: Boolean(rawCredits.hasCredits),
        unlimited: Boolean(rawCredits.unlimited),
        balance: Number.isFinite(parsedBal) ? parsedBal : null,
        resetCreditsAvailable,
      };
    } else if (resetCreditsAvailable > 0) {
      credits = {
        hasCredits: false,
        unlimited: false,
        balance: null,
        resetCreditsAvailable,
      };
    }
    const pool = {
      id,
      label,
      models,
      modelMatchers,
      ...(planType ? { planType } : {}),
      ...(ordinaryUsageAllowed !== undefined ? { ordinaryUsageAllowed } : {}),
      ...(rateLimitReachedType ? { rateLimitReachedType } : {}),
      ...(credits ? { credits } : {}),
      windows: classifyCodexWindows(entry, observedAt),
    };
    pools.push(pool);
  }
  return { ok: pools.length > 0, error: "", pools };
}

function parseClaudeRateLimitEvent(event, { model = "" } = {}, observedAt = Date.now()) {
  if (!event || typeof event !== "object" || event.type !== "rate_limit_event") return null;
  const info = event.rate_limit_info || event.rateLimitInfo;
  if (!info || typeof info !== "object") return null;
  const status = String(info.status || "").trim().toLowerCase();
  const rateLimitType = String(info.rateLimitType || info.rate_limit_type || "").trim();
  const resetsAt = normalizeResetsAt(info.resetsAt ?? info.resets_at);
  const isUsingOverage = Boolean(info.isUsingOverage ?? info.is_using_overage);
  let left = null;
  if (status === "rejected") {
    left = 0;
  } else if (info.utilization !== undefined && info.utilization !== null && info.utilization !== "") {
    const rawUtil = Number(info.utilization);
    if (Number.isFinite(rawUtil)) {
      const normalizedUtil = rawUtil > 1 ? rawUtil / 100 : rawUtil;
      left = clampFraction(1 - normalizedUtil);
    }
  }
  return {
    bucket: rateLimitType || "five_hour",
    rateLimitType: rateLimitType || "five_hour",
    status,
    left,
    resetsAt,
    observedAt,
    isUsingOverage,
    model: String(model || "").trim(),
  };
}

function activeWindow(win, now) {
  if (!win || typeof win !== "object") return null;
  const resetsAt = normalizeResetsAt(win.resetsAt);
  if (resetsAt > 0 && resetsAt <= now) return null;
  const left = clampFraction(win.left);
  if (left === null) return null;
  return {
    left,
    resetsAt,
    observedAt: Number(win.observedAt) || 0,
    ...(win.status ? { status: win.status } : {}),
    ...(win.isUsingOverage !== undefined ? { isUsingOverage: Boolean(win.isUsingOverage) } : {}),
  };
}

function isReactiveActive(entry, now) {
  if (!entry || typeof entry !== "object") return false;
  const resetsAt = normalizeResetsAt(entry.resetsAt);
  const hitAt = Number(entry.hitAt) || 0;
  if (resetsAt > 0 && resetsAt <= now) return false;
  if (!resetsAt && (!hitAt || now - hitAt > REACTIVE_DEFAULT_TTL_MS)) return false;
  return true;
}

function normalizeProviderForNow(id, provider, now) {
  const base = provider && typeof provider === "object" ? provider : {};
  const freshMs = base.freshMs === null || base.freshMs === undefined ? null : Number(base.freshMs);
  const checkedAt = Number(base.checkedAt) || 0;
  const pools = (Array.isArray(base.pools) ? base.pools : []).map(pool => {
    const next = {
      ...pool,
      windows: {
        "5h": activeWindow(pool?.windows?.["5h"], now),
        week: activeWindow(pool?.windows?.week, now),
      },
    };
    if (pool?.buckets && typeof pool.buckets === "object") {
      const nextBuckets = {};
      for (const [bKey, bVal] of Object.entries(pool.buckets)) {
        const valid = activeWindow(bVal, now);
        if (valid) nextBuckets[bKey] = valid;
      }
      next.buckets = nextBuckets;
      if (id === "claude") {
        next.windows["5h"] = nextBuckets.five_hour || next.windows["5h"] || null;
        next.windows.week = nextBuckets.seven_day || next.windows.week || null;
      }
    }
    return next;
  });

  let status = base.status || "idle";
  if (id === "claude" && status !== "error" && status !== "unsupported") {
    const p0 = pools[0];
    const has5h = Boolean(p0?.windows?.["5h"]);
    const hasWeek = Boolean(p0?.windows?.week || p0?.buckets?.seven_day_opus || p0?.buckets?.seven_day_sonnet);
    const hasAny = has5h || hasWeek || Object.keys(p0?.buckets || {}).length > 0;
    status = has5h && hasWeek ? "ok" : hasAny ? "partial" : "idle";
  }

  const stale = Boolean(freshMs && checkedAt > 0 && (now - checkedAt) > freshMs);
  return {
    status,
    checkedAt,
    freshMs,
    stale,
    source: base.source || "",
    sourceLabel: base.sourceLabel || "",
    refreshing: Boolean(base.refreshing),
    error: String(base.error || ""),
    pools,
  };
}

function normalizeSnapshotForNow(snap, now = Date.now()) {
  const src = snap && typeof snap === "object" ? snap : {};
  const prefs = {
    ...DEFAULT_PREFS,
    ...(src.prefs && typeof src.prefs === "object" ? {
      ...(typeof src.prefs.showInPickers === "boolean" ? { showInPickers: src.prefs.showInPickers } : {}),
      ...(typeof src.prefs.autoSkipExhausted === "boolean" ? { autoSkipExhausted: src.prefs.autoSkipExhausted } : {}),
      ...(typeof src.prefs.autoSkipCredits === "boolean" ? { autoSkipCredits: src.prefs.autoSkipCredits } : {}),
    } : {}),
  };
  const providers = {};
  const rawProviders = src.providers && typeof src.providers === "object" ? src.providers : {};
  for (const id of Object.keys(rawProviders)) {
    providers[id] = normalizeProviderForNow(id, rawProviders[id], now);
  }
  const reactiveLimits = {};
  const rawReactive = src.reactiveLimits && typeof src.reactiveLimits === "object" ? src.reactiveLimits : {};
  for (const [key, entry] of Object.entries(rawReactive)) {
    if (isReactiveActive(entry, now)) {
      reactiveLimits[key] = {
        hitAt: Number(entry.hitAt) || 0,
        resetsAt: normalizeResetsAt(entry.resetsAt),
        model: String(entry.model || ""),
        reason: String(entry.reason || ""),
      };
    }
  }
  const manualAllow = normalizeManualAllowMap(src.manualAllow);
  return {
    updatedAt: Number(src.updatedAt) || 0,
    prefs,
    providers,
    reactiveLimits,
    manualAllow,
  };
}

function findReactiveLimit(reactiveLimits, runner, model) {
  if (!reactiveLimits || typeof reactiveLimits !== "object" || !runner) return null;
  const normModel = normalizeModelToken(model);
  if (normModel) {
    const exact = reactiveLimits[`${runner}:${normModel}`];
    if (exact) return exact;
    const slugKey = `${runner}:${slugify(normModel)}`;
    if (reactiveLimits[slugKey]) return reactiveLimits[slugKey];
    for (const [k, entry] of Object.entries(reactiveLimits)) {
      if (!k.startsWith(`${runner}:`)) continue;
      if (entry?.model && modelsMatch(entry.model, model)) return entry;
    }
  }
  const runnerEntry = reactiveLimits[runner];
  if (runnerEntry) {
    if (!runnerEntry.model || !normModel || modelsMatch(runnerEntry.model, model)) {
      return runnerEntry;
    }
  }
  return null;
}

function matchAntigravityPool(pools, model) {
  if (!Array.isArray(pools) || !pools.length) return null;
  const normModel = normalizeModelToken(model);
  if (normModel) {
    const variants = modelTokenVariants(normModel);
    // 1. Direct token / slug match against pool.modelMatchers or pool.models
    for (const pool of pools) {
      const matchers = new Set([
        ...(Array.isArray(pool.modelMatchers) ? pool.modelMatchers.map(normalizeModelToken) : []),
        ...(Array.isArray(pool.models) ? pool.models.flatMap(modelTokenVariants) : []),
      ]);
      if (variants.some(v => matchers.has(v))) return pool;
    }
    // 2. Prefix / family match
    if (/claude|gpt|opus|sonnet|haiku/i.test(normModel)) {
      const p3 = pools.find(p => p.id === "3p" || /claude|gpt/i.test(p.label || ""));
      if (p3) return p3;
    }
    if (/gemini/i.test(normModel)) {
      const pg = pools.find(p => p.id === "gemini" || /gemini/i.test(p.label || ""));
      if (pg) return pg;
    }
    for (const pool of pools) {
      const matchers = Array.isArray(pool.modelMatchers) ? pool.modelMatchers : [];
      if (matchers.some(m => m && m !== "*" && normModel.includes(m))) return pool;
    }
  }
  return pools.find(p => p.id === "gemini") || pools[0] || null;
}

function matchCodexPool(pools, model) {
  if (!Array.isArray(pools) || !pools.length) return null;
  const normModel = normalizeModelToken(model);
  if (normModel && pools.length > 1) {
    const variants = modelTokenVariants(normModel);
    for (const pool of pools) {
      if (pool.id && variants.includes(normalizeModelToken(pool.id))) return pool;
      const nonWildcardModels = (Array.isArray(pool.models) ? pool.models : []).filter(m => m && m !== "*");
      const nonWildcardMatchers = (Array.isArray(pool.modelMatchers) ? pool.modelMatchers : []).filter(m => m && m !== "*");
      const matchers = new Set([
        ...nonWildcardMatchers.map(normalizeModelToken),
        ...nonWildcardModels.flatMap(modelTokenVariants),
      ]);
      if (variants.some(v => matchers.has(v))) return pool;
    }
  }
  return pools.find(p => p.id === "codex") || pools[0] || null;
}

function resolveQuotaForPreset(preset, snap, now = Date.now()) {
  if (!preset || typeof preset !== "object") return null;
  const runner = String(preset.agent || preset.runner || "").trim().toLowerCase();
  if (!runner) return null;
  const model = String(preset.model || preset.effectiveModel || "").trim();
  const normalized = normalizeSnapshotForNow(snap, now);
  const provider = normalized.providers?.[runner] || null;
  const reactiveLimit = findReactiveLimit(normalized.reactiveLimits, runner, model);

  if (!provider) {
    if (!reactiveLimit) return null;
    return {
      runner,
      status: "unsupported",
      checkedAt: 0,
      freshMs: null,
      stale: false,
      source: "reactive",
      sourceLabel: "Reactive only",
      refreshing: false,
      pool: null,
      windows: { "5h": null, week: null },
      ordinaryUsageAllowed: undefined,
      rateLimitReachedType: null,
      credits: null,
      reactiveLimit,
      manualAllow: isManualAllowActive(normalized.manualAllow, runner, ""),
    };
  }

  let pool = null;
  let windows = { "5h": null, week: null };
  if (runner === "antigravity") {
    pool = matchAntigravityPool(provider.pools, model);
    if (pool) windows = { "5h": pool.windows?.["5h"] || null, week: pool.windows?.week || null };
  } else if (runner === "codex") {
    pool = matchCodexPool(provider.pools, model);
    if (pool) windows = { "5h": pool.windows?.["5h"] || null, week: pool.windows?.week || null };
  } else if (runner === "claude") {
    pool = provider.pools[0] || null;
    if (pool) {
      const buckets = pool.buckets || {};
      const w5 = activeWindow(buckets.five_hour, now) || activeWindow(pool.windows?.["5h"], now);
      let wWeek = null;
      if (/opus/i.test(model)) {
        wWeek = activeWindow(buckets.seven_day_opus, now) || activeWindow(buckets.seven_day, now) || activeWindow(pool.windows?.week, now);
      } else if (/sonnet/i.test(model)) {
        wWeek = activeWindow(buckets.seven_day_sonnet, now) || activeWindow(buckets.seven_day, now) || activeWindow(pool.windows?.week, now);
      } else {
        wWeek = activeWindow(buckets.seven_day, now) || activeWindow(pool.windows?.week, now);
      }
      windows = { "5h": w5, week: wWeek };
    }
  } else {
    pool = provider.pools[0] || null;
    if (pool) windows = { "5h": pool.windows?.["5h"] || null, week: pool.windows?.week || null };
  }

  return {
    runner,
    status: provider.status,
    checkedAt: provider.checkedAt,
    freshMs: provider.freshMs,
    stale: provider.stale,
    source: provider.source,
    sourceLabel: provider.sourceLabel,
    refreshing: provider.refreshing,
    pool,
    windows,
    ordinaryUsageAllowed: pool?.ordinaryUsageAllowed,
    rateLimitReachedType: pool?.rateLimitReachedType || null,
    credits: pool?.credits || null,
    reactiveLimit,
    manualAllow: isManualAllowActive(normalized.manualAllow, runner, pool?.id || ""),
  };
}

function isPresetManuallyAllowed(preset, snap, now = Date.now()) {
  if (!preset || typeof preset !== "object") return false;
  const runner = String(preset.agent || preset.runner || "").trim().toLowerCase();
  if (!runner) return false;
  const normalized = normalizeSnapshotForNow(snap, now);
  const map = normalized.manualAllow;
  if (!map || !Object.keys(map).length) return false;
  if (map[runner]) return true;
  const resolved = resolveQuotaForPreset(preset, normalized, now);
  return isManualAllowActive(map, runner, resolved?.pool?.id || "");
}

function earliestPositive(values) {
  const pos = values.map(v => Number(v) || 0).filter(v => v > 0);
  return pos.length ? Math.min(...pos) : 0;
}

function isPresetQuotaBlocked(preset, snap, prefs = snap?.prefs, now = Date.now()) {
  const unblocked = { blocked: false, kind: "", resetsAt: 0, reason: "", manualAllow: false };
  if (isPresetManuallyAllowed(preset, snap, now)) {
    return { blocked: false, kind: "", resetsAt: 0, reason: "", manualAllow: true };
  }
  const resolved = resolveQuotaForPreset(preset, snap, now);
  if (!resolved) return unblocked;
  const effectivePrefs = {
    ...DEFAULT_PREFS,
    ...(snap?.prefs && typeof snap.prefs === "object" ? snap.prefs : {}),
    ...(prefs && typeof prefs === "object" ? prefs : {}),
  };

  const w5 = resolved.windows?.["5h"] || null;
  const wWeek = resolved.windows?.week || null;
  const exhausted = [w5, wWeek].filter(w => w && w.left <= 0);

  const isCreditOverage = Boolean(
    resolved.ordinaryUsageAllowed === false &&
    resolved.credits?.hasCredits &&
    !resolved.credits?.unlimited
  );
  if (isCreditOverage) {
    if (effectivePrefs.autoSkipCredits !== false) {
      const resetsAt = earliestPositive(exhausted.map(w => w.resetsAt)) || earliestPositive([w5?.resetsAt, wWeek?.resetsAt]);
      return {
        blocked: true,
        kind: "credits",
        resetsAt,
        reason: "weekly limit reached (using extra credits)",
      };
    }
    return unblocked;
  }

  if (effectivePrefs.autoSkipExhausted !== false) {
    if (exhausted.length > 0 && !resolved.credits?.unlimited) {
      const resetsAt = earliestPositive(exhausted.map(w => w.resetsAt));
      return {
        blocked: true,
        kind: "limit",
        resetsAt,
        reason: "5h/weekly quota exhausted",
      };
    }
    if (resolved.reactiveLimit) {
      return {
        blocked: true,
        kind: "limit",
        resetsAt: resolved.reactiveLimit.resetsAt || 0,
        reason: resolved.reactiveLimit.reason || "5h/weekly quota exhausted",
      };
    }
  }

  return unblocked;
}

function defaultProviders() {
  return {
    antigravity: {
      status: "idle",
      checkedAt: 0,
      freshMs: AGY_FRESH_MS,
      stale: false,
      source: "poll",
      sourceLabel: "agy usage",
      refreshing: false,
      error: "",
      pools: [],
    },
    codex: {
      status: "idle",
      checkedAt: 0,
      freshMs: CODEX_FRESH_MS,
      stale: false,
      source: "poll",
      sourceLabel: "codex app-server",
      refreshing: false,
      error: "",
      pools: [],
    },
    claude: {
      status: "idle",
      checkedAt: 0,
      freshMs: null,
      stale: false,
      source: "stream",
      sourceLabel: "Claude stream",
      refreshing: false,
      error: "",
      pools: [],
    },
    kimi: {
      status: "unsupported",
      checkedAt: 0,
      freshMs: null,
      stale: false,
      source: "reactive",
      sourceLabel: "Reactive only",
      refreshing: false,
      error: "",
      pools: [],
    },
  };
}

function withTimeout(promise, ms, message) {
  let timer = null;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message || `Timed out after ${ms} ms`)), ms);
    timer.unref?.();
    Promise.resolve(promise).then(
      val => { clearTimeout(timer); resolve(val); },
      err => { clearTimeout(timer); reject(err); }
    );
  });
}

function createAgentQuotas({
  directory = "",
  agents = null,
  presets = null,
  getActiveCodexServer = null,
  env = process.env,
  now = () => Date.now(),
  runCommandFn = runCommand,
  createCodexServerFn = opts => new CodexServer(opts),
  disableBackground = false,
} = {}) {
  const file = directory ? path.join(directory, "agent-quotas.json") : "";
  const bgDisabled = Boolean(disableBackground || process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT);

  const state = {
    updatedAt: 0,
    prefs: { ...DEFAULT_PREFS },
    providers: defaultProviders(),
    reactiveLimits: {},
    manualAllow: {},
  };

  const claudeBuckets = {};
  const inflight = new Map();
  const consecutiveErrors = { antigravity: 0, codex: 0 };
  const backoffUntil = { antigravity: 0, codex: 0 };
  const recentUse = { antigravity: 0, codex: 0 };
  const timers = new Set();
  const postRunTimers = new Map();
  let closed = false;

  function loadFromDisk() {
    if (!file) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!parsed || typeof parsed !== "object") return;
      state.updatedAt = Number(parsed.updatedAt) || 0;
      if (parsed.prefs && typeof parsed.prefs === "object") {
        for (const key of Object.keys(DEFAULT_PREFS)) {
          if (typeof parsed.prefs[key] === "boolean") state.prefs[key] = parsed.prefs[key];
        }
      }
      if (parsed.providers && typeof parsed.providers === "object") {
        for (const id of Object.keys(state.providers)) {
          const saved = parsed.providers[id];
          if (!saved || typeof saved !== "object") continue;
          state.providers[id] = {
            ...state.providers[id],
            ...saved,
            refreshing: false,
            pools: Array.isArray(saved.pools) ? saved.pools : [],
          };
          if (id === "claude") {
            const buckets = saved.pools?.[0]?.buckets;
            if (buckets && typeof buckets === "object") {
              Object.assign(claudeBuckets, buckets);
            }
          }
          if (saved.checkedAt > 0 && (id === "antigravity" || id === "codex")) {
            recentUse[id] = Math.max(recentUse[id], Number(saved.checkedAt) || 0);
          }
        }
      }
      if (parsed.reactiveLimits && typeof parsed.reactiveLimits === "object") {
        state.reactiveLimits = { ...parsed.reactiveLimits };
      }
      if (parsed.manualAllow && typeof parsed.manualAllow === "object") {
        state.manualAllow = normalizeManualAllowMap(parsed.manualAllow);
      }
    } catch {
      /* Missing or unreadable cache starts fresh. */
    }
  }

  function saveToDisk() {
    if (!file) return;
    try {
      const toWrite = {
        updatedAt: state.updatedAt,
        prefs: state.prefs,
        providers: Object.fromEntries(
          Object.entries(state.providers).map(([id, p]) => [id, { ...p, refreshing: false }])
        ),
        reactiveLimits: state.reactiveLimits,
        manualAllow: state.manualAllow,
      };
      writeAtomic(file, `${JSON.stringify(toWrite, null, 2)}\n`);
    } catch {
      /* Cache persistence is best-effort. */
    }
  }

  loadFromDisk();

  function snapshot(atNow = now()) {
    return normalizeSnapshotForNow(state, atNow);
  }

  function isInstalled(id) {
    try { return Boolean(agents?.launch?.(id)); } catch { return false; }
  }

  function hasPresetOrRecentUse(id, atNow = now()) {
    try {
      const list = presets?.list?.()?.presets;
      if (Array.isArray(list) && list.some(p => p.agent === id && p.available)) return true;
    } catch { /* ignore */ }
    const last = Math.max(recentUse[id] || 0, state.providers[id]?.checkedAt || 0);
    return last > 0 && (atNow - last) <= RECENT_USE_WINDOW_MS;
  }

  function recordError(id, message, atNow) {
    consecutiveErrors[id] = (consecutiveErrors[id] || 0) + 1;
    if (consecutiveErrors[id] >= BACKOFF_THRESHOLD) {
      backoffUntil[id] = atNow + (id === "codex" ? CODEX_BACKOFF_MS : AGY_BACKOFF_MS);
    }
    const prev = state.providers[id];
    state.providers[id] = {
      ...prev,
      status: prev.pools?.length ? prev.status : "error",
      error: String(message || "Quota probe failed."),
      refreshing: false,
    };
    state.updatedAt = atNow;
    saveToDisk();
  }

  async function probeAntigravity() {
    const launch = agents?.launch?.("antigravity");
    if (!launch) {
      state.providers.antigravity = {
        ...state.providers.antigravity,
        status: "unsupported",
        refreshing: false,
        error: "",
      };
      return;
    }
    const childEnv = prepareAgentEnv(env, { ...(launch.env || {}), AGY_CLI_DISABLE_AUTO_UPDATE: "true" }, { platform: process.platform });
    const args = [...(Array.isArray(launch.prefixArgs) ? launch.prefixArgs : []), "usage", "--json"];
    const result = await runCommandFn(launch.command, args, { env: childEnv, timeout: AGY_TIMEOUT_MS });
    const ts = now();
    if (result?.timedOut) {
      recordError("antigravity", "agy usage timed out.", ts);
      return;
    }
    if (result?.missing) {
      state.providers.antigravity = {
        ...state.providers.antigravity,
        status: "unsupported",
        refreshing: false,
        error: "Antigravity CLI not found.",
      };
      return;
    }
    if (!result || result.status !== 0) {
      recordError("antigravity", (result?.stderr || result?.stdout || `agy usage exited with ${result?.status}`).trim().slice(0, 240), ts);
      return;
    }
    const parsed = parseAntigravityUsage(result.stdout, ts);
    if (!parsed.ok) {
      recordError("antigravity", parsed.error, ts);
      return;
    }
    consecutiveErrors.antigravity = 0;
    backoffUntil.antigravity = 0;
    recentUse.antigravity = ts;
    state.providers.antigravity = {
      status: "ok",
      checkedAt: ts,
      freshMs: AGY_FRESH_MS,
      stale: false,
      source: "poll",
      sourceLabel: "agy usage",
      refreshing: false,
      error: "",
      pools: parsed.pools,
    };
    state.updatedAt = ts;
    saveToDisk();
  }

  async function probeCodex() {
    const active = typeof getActiveCodexServer === "function" ? getActiveCodexServer() : null;
    const reuse = Boolean(active && active.alive && !active.detached && active.ready);
    let server = reuse ? active : null;
    let probeServer = null;
    if (!server) {
      const launch = agents?.launch?.("codex");
      if (!launch) {
        state.providers.codex = {
          ...state.providers.codex,
          status: "unsupported",
          refreshing: false,
          error: "",
        };
        return;
      }
      const childEnv = prepareAgentEnv(env, launch.env, { platform: process.platform, sandboxWindowsPath: true });
      const args = [...(Array.isArray(launch.prefixArgs) ? launch.prefixArgs : []), "app-server"];
      probeServer = createCodexServerFn({
        command: launch.command,
        args,
        cwd: directory || process.cwd(),
        env: childEnv,
        clientName: "penecho-quota",
        sandboxWindowsPath: true,
      });
      server = probeServer;
    }
    try {
      const result = await withTimeout(server.call("account/rateLimits/read", {}), CODEX_TIMEOUT_MS, "Codex rateLimits/read timed out.");
      const ts = now();
      const parsed = parseCodexRateLimits(result, ts);
      if (!parsed.ok) {
        recordError("codex", parsed.error, ts);
        return;
      }
      consecutiveErrors.codex = 0;
      backoffUntil.codex = 0;
      recentUse.codex = ts;
      state.providers.codex = {
        status: "ok",
        checkedAt: ts,
        freshMs: CODEX_FRESH_MS,
        stale: false,
        source: "poll",
        sourceLabel: "codex app-server",
        refreshing: false,
        error: "",
        pools: parsed.pools,
      };
      state.updatedAt = ts;
      saveToDisk();
    } catch (error) {
      recordError("codex", error?.message || "Codex rateLimits/read failed.", now());
    } finally {
      if (probeServer) {
        try { probeServer.close?.({ reason: "quota-probe" }); } catch { /* ignore */ }
      }
    }
  }

  function refreshProvider(id, { manual = false } = {}) {
    if (!POLLABLE_PROVIDERS.includes(id)) return Promise.resolve();
    if (closed) return Promise.resolve();
    if (inflight.has(id)) return inflight.get(id);
    const ts = now();
    if (!manual && backoffUntil[id] > ts) return Promise.resolve();

    state.providers[id].refreshing = true;
    const promise = (async () => {
      try {
        if (id === "antigravity") await probeAntigravity();
        else if (id === "codex") await probeCodex();
      } catch (error) {
        recordError(id, error?.message || "Quota probe failed.", now());
      } finally {
        state.providers[id].refreshing = false;
        inflight.delete(id);
      }
    })();
    inflight.set(id, promise);
    return promise;
  }

  async function refresh({ providers = POLLABLE_PROVIDERS, wait = false, manual = false } = {}) {
    const requested = (Array.isArray(providers) && providers.length ? providers : POLLABLE_PROVIDERS)
      .map(p => String(p || "").trim().toLowerCase())
      .filter(p => POLLABLE_PROVIDERS.includes(p));
    const promises = requested.map(id => refreshProvider(id, { manual }));
    if (wait) await Promise.allSettled(promises);
    return snapshot();
  }

  function refreshStale() {
    if (closed) return;
    const ts = now();
    const codexAge = state.providers.codex.checkedAt > 0 ? ts - state.providers.codex.checkedAt : Infinity;
    if (codexAge > CODEX_STALE_REFRESH_MS && (isInstalled("codex") || getActiveCodexServer?.())) {
      refreshProvider("codex", { manual: false }).catch(() => {});
    }
    const agyAge = state.providers.antigravity.checkedAt > 0 ? ts - state.providers.antigravity.checkedAt : Infinity;
    if (agyAge > AGY_STALE_REFRESH_MS && isInstalled("antigravity")) {
      refreshProvider("antigravity", { manual: false }).catch(() => {});
    }
  }

  function observeCodexNote(note) {
    if (!note || note.method !== "account/rateLimits/updated") return false;
    const ts = now();
    const parsed = parseCodexRateLimits(note.params || note, ts);
    if (!parsed.ok) return false;
    consecutiveErrors.codex = 0;
    backoffUntil.codex = 0;
    recentUse.codex = ts;
    state.providers.codex = {
      status: "ok",
      checkedAt: ts,
      freshMs: CODEX_FRESH_MS,
      stale: false,
      source: "stream",
      sourceLabel: "codex app-server",
      refreshing: state.providers.codex.refreshing,
      error: "",
      pools: parsed.pools,
    };
    state.updatedAt = ts;
    saveToDisk();
    return true;
  }

  function observeClaudeEvent(event, { model = "" } = {}) {
    const ts = now();
    const parsed = parseClaudeRateLimitEvent(event, { model }, ts);
    if (!parsed) return false;
    if (parsed.left !== null) {
      claudeBuckets[parsed.bucket] = {
        left: parsed.left,
        resetsAt: parsed.resetsAt,
        observedAt: parsed.observedAt,
        status: parsed.status,
        isUsingOverage: parsed.isUsingOverage,
      };
    }
    const activeBuckets = {};
    for (const [k, v] of Object.entries(claudeBuckets)) {
      const valid = activeWindow(v, ts);
      if (valid) activeBuckets[k] = valid;
    }
    const win5h = activeBuckets.five_hour || null;
    const winWeek = activeBuckets.seven_day || null;
    const hasWeekAny = Boolean(winWeek || activeBuckets.seven_day_opus || activeBuckets.seven_day_sonnet);
    const hasAny = Boolean(win5h || hasWeekAny || Object.keys(activeBuckets).length);
    state.providers.claude = {
      status: win5h && hasWeekAny ? "ok" : hasAny ? "partial" : "idle",
      checkedAt: ts,
      freshMs: null,
      stale: false,
      source: "stream",
      sourceLabel: "Claude stream",
      refreshing: false,
      error: "",
      pools: hasAny ? [{
        id: "default",
        label: "Claude Code",
        models: ["*"],
        buckets: activeBuckets,
        windows: {
          "5h": win5h,
          week: winWeek,
        },
      }] : [],
    };
    state.updatedAt = ts;
    saveToDisk();
    return true;
  }

  function recordLimitHit({ runner, model = "", resetsAt = 0, reason = "" } = {}) {
    const id = String(runner || "").trim().toLowerCase();
    if (!id) return false;
    const ts = now();
    const entry = {
      hitAt: ts,
      resetsAt: normalizeResetsAt(resetsAt),
      model: String(model || "").trim(),
      reason: String(reason || "").trim(),
    };
    const normModel = normalizeModelToken(entry.model);
    if (normModel) {
      state.reactiveLimits[`${id}:${normModel}`] = entry;
    }
    state.reactiveLimits[id] = entry;
    // Prune any expired reactive entries while updating
    for (const [key, item] of Object.entries(state.reactiveLimits)) {
      if (!isReactiveActive(item, ts)) delete state.reactiveLimits[key];
    }
    state.updatedAt = ts;
    saveToDisk();
    return true;
  }

  function updatePrefs(patch = {}) {
    if (patch && typeof patch === "object") {
      for (const key of Object.keys(DEFAULT_PREFS)) {
        if (typeof patch[key] === "boolean") state.prefs[key] = patch[key];
      }
    }
    state.updatedAt = now();
    saveToDisk();
    return snapshot();
  }

  function setManualAllow(key, allowed) {
    const canonical = normalizeManualAllowKey(key);
    if (!canonical) throw new Error("Invalid manual allow key.");
    const ts = now();
    if (allowed) {
      state.manualAllow[canonical] = { allowedAt: ts };
    } else {
      delete state.manualAllow[canonical];
      const idx = canonical.indexOf(":");
      if (idx > 0) {
        const runner = canonical.slice(0, idx);
        if (state.manualAllow[runner]) {
          const prev = { ...state.manualAllow[runner] };
          delete state.manualAllow[runner];
          const pools = state.providers[runner]?.pools;
          if (Array.isArray(pools)) {
            for (const pool of pools) {
              const otherKey = quotaOverrideKey(runner, pool?.id || "");
              if (otherKey && otherKey !== canonical && otherKey !== runner) {
                state.manualAllow[otherKey] = { ...prev };
              }
            }
          }
        }
      } else {
        const prefix = `${canonical}:`;
        for (const k of Object.keys(state.manualAllow)) {
          if (k.startsWith(prefix)) delete state.manualAllow[k];
        }
      }
    }
    state.updatedAt = ts;
    saveToDisk();
    return snapshot();
  }

  function notifyRunEnded(runner) {
    const id = String(runner || "").trim().toLowerCase();
    if (id !== "antigravity" && id !== "codex") return;
    recentUse[id] = now();
    if (bgDisabled || closed) return;
    const existing = postRunTimers.get(id);
    if (existing) clearTimeout(existing);
    const delay = id === "antigravity" ? AGY_POST_RUN_DELAY_MS : CODEX_POST_RUN_DELAY_MS;
    const t = setTimeout(() => {
      postRunTimers.delete(id);
      if (!closed && isInstalled(id)) refreshProvider(id, { manual: false }).catch(() => {});
    }, delay);
    t.unref?.();
    postRunTimers.set(id, t);
  }

  function quotaBlockForPreset(preset, atNow = now()) {
    return isPresetQuotaBlocked(preset, snapshot(atNow), state.prefs, atNow);
  }

  function startBackgroundPolling() {
    if (bgDisabled) return;
    const scheduleProvider = (id, startupMs, intervalMs) => {
      const tick = () => {
        if (closed) return;
        if (isInstalled(id) && hasPresetOrRecentUse(id, now())) {
          refreshProvider(id, { manual: false }).catch(() => {});
        }
      };
      const startup = setTimeout(() => {
        timers.delete(startup);
        tick();
      }, startupMs);
      startup.unref?.();
      timers.add(startup);

      const periodic = setInterval(tick, intervalMs);
      periodic.unref?.();
      timers.add(periodic);
    };
    scheduleProvider("codex", CODEX_STARTUP_DELAY_MS, CODEX_POLL_INTERVAL_MS);
    scheduleProvider("antigravity", AGY_STARTUP_DELAY_MS, AGY_POLL_INTERVAL_MS);
  }

  startBackgroundPolling();

  function close() {
    closed = true;
    for (const t of timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    timers.clear();
    for (const t of postRunTimers.values()) clearTimeout(t);
    postRunTimers.clear();
  }

  return {
    snapshot,
    refresh,
    refreshStale,
    observeCodexNote,
    observeClaudeEvent,
    recordLimitHit,
    updatePrefs,
    setManualAllow,
    notifyRunEnded,
    quotaBlockForPreset,
    close,
  };
}

module.exports = {
  createAgentQuotas,
  parseAntigravityUsage,
  parseCodexRateLimits,
  parseClaudeRateLimitEvent,
  resolveQuotaForPreset,
  isPresetQuotaBlocked,
  isPresetManuallyAllowed,
  quotaOverrideKey,
  normalizeManualAllowKey,
  isManualAllowActive,
  normalizeSnapshotForNow,
};
