"use strict";
const { concreteModel } = require("../../packages/shared/work-pricing.js");
const Rating = require("../../packages/shared/experience-rating.cjs");
const { SCOPES, ALL_SCOPES } = require("../../packages/language/job-scope.js");

// The Statistics page's Agent index: Your Experience Rate (method 7.0, rule M15, Section 5 of model-rating-rule.md) per
// model × effort over every non-demo project on this computer. Agent apps running the same model and effort are pooled
// (each row lists them). Only the person's own signal counts (marks, what their next Ask said, whether they kept the
// model); reviewer scores, defects and finish rate never do. On this computer a setting is Rated (ranked, top group where
// the 95% ranges overlap the leader's) once 5 of its Works have a signal; under 5 it is listed without a number. penecho.ai
// keeps the shared rule's own thresholds (Preliminary from 10, Rated from 30): packages/shared/experience-rating.cjs is unchanged.

const { canonicalKind, KINDS: STEP_KINDS } = require("../../packages/language/job-kind.js");

const METHOD_VERSION = Rating.METHOD_VERSION;
const RULE_ID = Rating.RULE_ID;
const KINDS = ["all", ...STEP_KINDS];
// Local thresholds: 5 Runs with the person's feedback is enough for a normal (Rated) row here; 0-4 stay Collecting.
const MIN_PRELIMINARY = 5, MIN_RATED = 5, MIN_WORKS = 5;
const LOCAL_THRESHOLDS = Object.freeze({ minPreliminary:MIN_PRELIMINARY, minRated:MIN_RATED });
const AGENT_NAMES = { claude:"Claude Code", codex:"Codex", kimi:"Kimi Code", opencode:"OpenCode", pi:"Pi", omp:"omp", antigravity:"Antigravity", dsh:"dsh", penecho:"PenEcho Agent" };
const PROVIDERS = [[/^claude|^anthropic/, "Anthropic"], [/^gpt|^o\d|^codex|^openai/, "OpenAI"], [/^gemini|^gemma/, "Google"], [/^deepseek/, "DeepSeek"],
  [/^kimi|^moonshot/, "Moonshot AI"], [/^glm|^zhipu|^z-ai/, "Zhipu AI"], [/^qwen/, "Alibaba"], [/^grok/, "xAI"], [/^mistral|^codestral|^devstral/, "Mistral"], [/^llama/, "Meta"], [/^minimax/, "MiniMax"]];

const modelKeyOf = model => concreteModel(concreteModel(model).toLowerCase().replace(/^(?:(?:us|eu|apac)\.)?anthropic\./, ""));
// Starting a Work compares every saved agent's model with every past Work's: a few names, asked about millions of times on a big
// project, which held the server for seconds. Each name is worked out once.
const MOST_MODEL_KEYS = 2000, modelKeys = new Map();
function modelKey(model) {
  if (typeof model !== "string") return modelKeyOf(model);
  let key = modelKeys.get(model);
  if (key === undefined) {
    if (modelKeys.size >= MOST_MODEL_KEYS) modelKeys.clear();
    modelKeys.set(model, key = modelKeyOf(model));
  }
  return key;
}
/** Default/blank effort is not an explicit, comparable effort level. */
function isDefaultEffort(effort) {
  if (effort == null) return true;
  if (typeof effort !== "string") return false;
  const normalized = effort.trim();
  return !normalized || normalized.toLowerCase() === "default";
}
// Built-in PenEcho Agent ratings, unspecified default effort, and review assignments stay out of the Agent index.
const kindKey = value => String(value || "").trim().toLowerCase();
const isExcludedRunner = runner => String(runner || "").trim().toLowerCase() === "penecho";
const isExcludedRating = row => isExcludedRunner(row?.runner)
  || kindKey(row?.kind) === "review"
  || isDefaultEffort(row?.effort);
const providerOf = model => PROVIDERS.find(([test]) => test.test(model))?.[1] || "";
const round = (value, places = 1) => value == null ? null : Math.round((value + 1e-12) * 10 ** places) / 10 ** places;
const count = value => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0);
// The named strata of a row's exp (never "u": local rows always know their stratum). Anything malformed counts as none.
function namedExp(raw) {
  const exp = raw == null ? {} : Rating.normalizeExpCounts(raw);
  if (!exp) return {};
  delete exp[Rating.UNKNOWN_STRATUM];
  return exp;
}

function groupRows(rows, kind) {
  const groups = new Map();
  for (const row of rows) {
    if (isExcludedRating(row)) continue;
    const model = modelKey(row.model);
    if (!model || (kind !== "all" && canonicalKind(row.kind) !== kind)) continue;
    const effort = String(row.effort || "").trim().toLowerCase();
    const key = Rating.settingKey(model, effort);
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, model, effort, strata:{}, fellShort:0, kept:0, moved:0, agents:new Map(), works:0, finished:0, minutes:0, costUsd:0 });
    const exp = namedExp(row.exp);
    Rating.mergeExpCounts(g.strata, exp);
    if (Object.keys(exp).length) { g.fellShort += count(row.expShort); g.kept += count(row.expKept); g.moved += count(row.expMoved); }
    const runner = String(row.runner || "").trim().toLowerCase();
    g.agents.set(runner, (g.agents.get(runner) || 0) + count(row.works));
    g.works += count(row.works);
    g.finished += count(row.finished);
    g.minutes += Number(row.minutes) > 0 ? Number(row.minutes) : 0;
    g.costUsd += Number(row.costUsd) > 0 ? Number(row.costUsd) : 0;
  }
  return groups;
}

function metaOf(g) {
  const agents = [...g.agents.keys()].filter(Boolean).sort();
  const agent = [...g.agents.entries()].filter(([a]) => a).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "";
  return {
    agents, agent, agentName:AGENT_NAMES[agent] || agent, model:g.model, provider:providerOf(g.model), effort:g.effort,
    minutes:g.finished ? round(g.minutes / g.finished) : null, costPerWork:g.costUsd > 0 && g.works ? round(g.costUsd / g.works, 3) : null, works:g.works,
  };
}

/** One kind's M15 table: { P, sd, rated, preliminary, ranked, collecting }. ranked is rated (only Rated rows have a rank). */
function table(rows, kind = "all") {
  const groups = groupRows(rows, kind);
  const scored = Rating.scoreExperience([...groups.values()].map(g => ({
    key:g.key, model:g.model, effort:g.effort, strata:g.strata, fellShort:g.fellShort, kept:g.kept, moved:g.moved, meta:metaOf(g),
  })), LOCAL_THRESHOLDS);
  const shown = row => ({
    ...row.meta, n:row.n, fellShort:row.fellShort, kept:row.kept, moved:row.moved, status:row.status,
    rank:row.rank, topGroup:row.topGroup, preliminary:row.status === "preliminary",
    score:round(row.score), low:round(row.low), high:round(row.high),
  });
  const rated = scored.rated.map(shown);
  const preliminary = scored.preliminary.map(shown);
  // Under 5 Works with a signal: no number at all, so nothing here can be read as a rating.
  const collecting = scored.insufficient.map(row => ({ ...row.meta, n:row.n, fellShort:row.fellShort, kept:row.kept, moved:row.moved, status:"insufficient" }))
    .sort((a, b) => b.n - a.n || b.works - a.works || a.model.localeCompare(b.model) || a.effort.localeCompare(b.effort));
  return { P:scored.P, sd:scored.sd, experienceWorks:scored.totalN, rated, preliminary, ranked:rated, collecting };
}

/** rows: agent rows per day (orchestrator.agentDays) from every project, with their exp counts. */
function agentIndex(rows, { from = "", to = "", projects = 0 } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const tables = Object.fromEntries(KINDS.map(kind => [kind, table(list, kind)]));
  const works = list.reduce((n, r) => n + (!isExcludedRating(r) && modelKey(r.model) ? count(r.works) : 0), 0);
  return {
    method:METHOD_VERSION, rule:RULE_ID, from, to, projects, works,
    experienceWorks:tables.all.experienceWorks, P:tables.all.P, sd:tables.all.sd,
    thresholds:{ preliminary:MIN_PRELIMINARY, rated:MIN_RATED },
    tables,
  };
}

module.exports = { agentIndex, table, modelKey, isDefaultEffort, isExcludedRunner, isExcludedRating, providerOf, METHOD_VERSION, RULE_ID, KINDS, SCOPES, ALL_SCOPES, MIN_WORKS, MIN_RATED, MIN_PRELIMINARY, LOCAL_THRESHOLDS, AGENT_NAMES };
