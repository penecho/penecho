"use strict";

const { readProjectForStats } = require("../projects/store.js");
const { finishSteps, runSteps } = require("./stats-view.js");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../projects/format.js");
const Workflows = require("../workflows/workflows.js");
const { givenHelpersOf } = require("../workflows/workflow-run.js");
const { fixReportOf, declineWords } = require("../workflows/run/fix-report.js");
const AgentIndex = require("../ratings/agent-index.js");
const ExperienceSignal = require("../ratings/experience-signal.js");
const ExperienceRating = require("../../packages/shared/experience-rating.cjs");
const { canonicalKind, jobKind } = require("../../packages/language/job-kind.js");
const { normalizeScope } = require("../../packages/language/job-scope.js");
const { isWork } = require("../../packages/shared/line-status.js");
const { modelOf } = require("../../packages/shared/work-pricing.js");
const { outcomeOf, tookMs, labelMs, median, FAILS } = require("../../packages/shared/work-times.js");

const HOME_WORK = Symbol("Home Work facts");
const HOUR = 3600000;
const PERIODS = [1, 3, 7, 30];
const MAX_RECENT_JOBS = 50;
const MAX_FINDING_CHARS = 220;
const cache = new WeakMap();

const ISSUE_CATEGORIES = [
  { id:"code", name:"Code / Bug" },
  { id:"ui", name:"UI / UX" },
  { id:"data", name:"Data" },
  { id:"acceptance", name:"Acceptance" },
  { id:"security", name:"Security" },
];
const CATEGORY_BY_ID = new Map(ISSUE_CATEGORIES.map(c => [c.id, c]));
const CATEGORY_ORDER = new Map(ISSUE_CATEGORIES.map((c, i) => [c.id, i]));
const CATEGORY_PRIORITY = ["security", "data", "ui", "code", "acceptance"];

const TAG_TO_CATEGORY = new Map([
  ["security", "security"], ["privacy", "security"], ["auth", "security"],
  ["data", "data"], ["math", "data"], ["numbers", "data"], ["spreadsheet", "data"], ["source", "data"], ["sources", "data"], ["citation", "data"], ["citations", "data"],
  ["ui", "ui"], ["ux", "ui"], ["ui/ux", "ui"], ["a11y", "ui"], ["accessibility", "ui"], ["design", "ui"], ["layout", "ui"],
  ["code", "code"], ["bug", "code"], ["code/bug", "code"], ["perf", "code"], ["performance", "code"], ["regression", "code"],
  ["acceptance", "acceptance"], ["plan", "acceptance"], ["docs", "acceptance"], ["doc", "acceptance"],
]);

const CHALLENGER_TO_CATEGORY = new Map([
  ["security", "security"], ["data-privacy", "security"],
  ["spreadsheet-audit", "data"], ["chart-accuracy", "data"], ["numbers-tie-out", "data"], ["financial-figures", "data"],
  ["source-verification", "data"], ["source-check", "data"], ["citation-check", "data"], ["claim-strength", "data"], ["counter-evidence", "data"],
  ["screen-walkthrough", "ui"], ["ui-walk-through", "ui"], ["ui-review", "ui"], ["ui-design", "ui"],
  ["accessibility-check", "ui"], ["matches-drawing", "ui"], ["slides-design", "ui"], ["story-check", "ui"], ["every-language", "ui"],
  ["code-review", "code"], ["bug-fix-review", "code"], ["code-correctness", "code"], ["regression-review", "code"],
  ["upgrade-compatibility", "code"], ["ready-to-ship", "code"], ["simpler-way", "code"],
  ["acceptance-review", "acceptance"], ["plan-review", "acceptance"], ["devils-advocate", "acceptance"],
  ["handover-check", "acceptance"], ["document-proofread", "acceptance"], ["learner-test", "acceptance"],
]);

const WORKFLOW_TO_CATEGORY = new Map([
  ["data", "data"], ["finance", "data"], ["research", "data"],
  ["ui-design", "ui"], ["quick-design", "ui"], ["art", "ui"], ["slides", "ui"],
  ["coding", "code"], ["small-bug-fix", "code"], ["quick-bug-fix", "code"], ["large-feature", "code"],
]);

const ROLES = ["All roles", "Coding", "Design", "Research", "Planning", "Review", "Writing"];
const ROLE_KEYS = ["Coding", "Design", "Research", "Planning", "Review", "Writing"];
const KIND_TO_ROLE = {
  build:"Coding",
  design:"Design",
  research:"Research",
  plan:"Planning",
  check:"Review",
  write:"Writing",
};
const WF_ROLE_TO_ROLE = {
  coding:"Coding",
  "easy-coding":"Coding",
  design:"Design",
  research:"Research",
  data:"Research",
  planning:"Planning",
  review:"Review",
  "second-opinion":"Review",
  challenger:"Review",
  writing:"Writing",
};
const WORKFLOW_FALLBACK_ROLE = {
  coding:"Coding",
  "small-bug-fix":"Coding",
  "quick-bug-fix":"Coding",
  "large-feature":"Coding",
  "ui-design":"Design",
  "quick-design":"Design",
  art:"Design",
  slides:"Design",
  research:"Research",
  data:"Research",
  finance:"Research",
  document:"Writing",
  study:"Writing",
  "goal-loop":"Planning",
  "round-table":"Planning",
};

const SEV_ORDER = { P0:0, P1:1, P2:2, P3:3 };
const OWN_RATING = { good:4.5, bad:2.0 };
const round = (value, places = 1) => Math.round((value + 1e-12) * 10 ** places) / 10 ** places;

function inlineCodeRanges(line) {
  const spans = [];
  const ticks = /`+/g;
  let m;
  while ((m = ticks.exec(line))) {
    const close = line.indexOf(m[0], m.index + m[0].length);
    if (close < 0 || line[close + m[0].length] === "`") continue;
    spans.push([m.index, close + m[0].length]);
    ticks.lastIndex = close + m[0].length;
  }
  return spans;
}

function parseReviewFindingLines(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const items = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const fm = raw.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !raw.slice(raw.indexOf(fm[1]) + fm[1].length).trim()) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inFence) continue;
    if (!/\[P[0-3]\]/i.test(raw)) continue;

    const codeSpans = raw.includes("`") ? inlineCodeRanges(raw) : [];
    const inInlineCode = idx => codeSpans.some(([a, b]) => idx >= a && idx < b);

    const tagRe = /\[(P[0-3])\](?:\s*\[([A-Za-z0-9/ _-]{2,32})\])?/gi;
    let hit = null;
    let m;
    while ((m = tagRe.exec(raw))) {
      if (!inInlineCode(m.index)) { hit = m; break; }
    }
    if (!hit) continue;

    const sev = hit[1].toUpperCase();
    const rawTag = String(hit[2] || "").trim();
    const recognizedCat = rawTag ? TAG_TO_CATEGORY.get(rawTag.toLowerCase()) || "" : "";

    // Remove the matched [P0]-[P3] (and recognized adjacent [Category] tag) from the text.
    const removeLen = recognizedCat ? hit[0].length : hit[1].length + 2;
    let cleaned = raw.slice(0, hit.index) + " " + raw.slice(hit.index + removeLen);
    cleaned = cleaned
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+•]\s+|\d+[.)]\s+)*/, "")
      .replace(/\*\*|__/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[:—–\-]+\s*/, "")
      .trim();

    if (cleaned.length < 3) continue;
    if (cleaned.length > MAX_FINDING_CHARS) {
      cleaned = cleaned.slice(0, MAX_FINDING_CHARS - 1).trimEnd() + "…";
    }
    items.push({ sev, text:cleaned, tag:recognizedCat ? rawTag : "", idx:i });
  }
  return items;
}

function extractReviewFindings(text, max = 4) {
  const cap = Math.max(0, Math.trunc(Number(max) || 0));
  if (!cap) return [];
  const items = parseReviewFindingLines(text);
  items.sort((a, b) => (SEV_ORDER[a.sev] ?? 9) - (SEV_ORDER[b.sev] ?? 9) || a.idx - b.idx);
  return items.slice(0, cap).map(({ sev, text:t }) => ({ sev, text:t }));
}

function extractFindingTags(text) {
  const tags = [];
  for (const item of parseReviewFindingLines(text)) {
    if ((item.sev === "P0" || item.sev === "P1") && item.tag) {
      tags.push({ sev:item.sev, tag:item.tag });
    }
  }
  return tags;
}

function classifyCheckCategory({ challengerIds = [], workflowId = "", findingTags = [] } = {}) {
  const pickHighest = matched => {
    for (const id of CATEGORY_PRIORITY) {
      if (matched.has(id)) return { ...CATEGORY_BY_ID.get(id) };
    }
    return null;
  };

  // 1. Explicit [P0][Tag] / [P1][Tag] override
  if (Array.isArray(findingTags) && findingTags.length) {
    const matched = new Set();
    for (const entry of findingTags) {
      if (!entry) continue;
      let rawTag = "";
      if (typeof entry === "string") {
        rawTag = entry;
      } else if (typeof entry === "object") {
        const sev = String(entry.sev || "P0").toUpperCase();
        if (sev !== "P0" && sev !== "P1") continue;
        rawTag = String(entry.tag || "");
      }
      const catId = TAG_TO_CATEGORY.get(rawTag.trim().toLowerCase());
      if (catId) matched.add(catId);
    }
    const found = pickHighest(matched);
    if (found) return found;
  }

  // 2. Challenger IDs priority: security > data > ui > code > acceptance
  if (Array.isArray(challengerIds) && challengerIds.length) {
    const matched = new Set();
    for (const entry of challengerIds) {
      const id = String(typeof entry === "string" ? entry : entry?.id || "").trim().toLowerCase();
      if (!id) continue;
      const catId = CHALLENGER_TO_CATEGORY.get(id);
      if (catId) matched.add(catId);
    }
    const found = pickHighest(matched);
    if (found) return found;
  }

  // 3. Workflow ID fallback
  const wfId = String(workflowId || "").trim().toLowerCase();
  if (wfId && WORKFLOW_TO_CATEGORY.has(wfId)) {
    return { ...CATEGORY_BY_ID.get(WORKFLOW_TO_CATEGORY.get(wfId)) };
  }

  return { ...CATEGORY_BY_ID.get("acceptance") };
}

// The Work's detail has already been read when the service builds its station.
function homeWorkFacts(steps, work, front, bodyText = "") {
  const asks = F.asksFor(steps, work);
  const ask = asks.findLast(a => a.workflow);
  const workflow = ask?.workflow;
  const marker = Workflows.markerOf(front?.["workflow marker"]);
  const hasTags = typeof bodyText === "string" && /\[P[0-3]\]/i.test(bodyText);
  return {
    workflowId:marker?.id === "none" ? "" : marker?.id || "",
    run:Number(front?.["workflow run"]) || workflow?.run || 0,
    step:String(front?.["workflow step"] || workflow?.step || ""),
    automatic:ask?.via === F.WORKFLOW_VIA,
    review:Workflows.parseVerdictFront(front?.review),
    skills:asks.flatMap(a => a.skills || []),
    findings:hasTags ? extractReviewFindings(bodyText, 4) : [],
    findingTags:hasTags ? extractFindingTags(bodyText) : [],
    declines:declineWords(bodyText),
    autopilot:String(front?.autopilot || "").trim().toLowerCase(),
    autopilotCategory:String(front?.["autopilot category"] || "").trim().toLowerCase(),
    autoPick:asks.some(a => Boolean(a.autoPick)),
  };
}

function localDay(at, offset = 0) {
  const date = new Date(at);
  return +new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}
function localHour(now) {
  const day = localDay(now);
  return day + Math.floor((now - day) / HOUR) * HOUR;
}
function buckets(days, now) {
  const first = localDay(now, 1 - days);
  const starts = days === 1
    ? Array.from({ length:Math.floor((now - first) / HOUR) + 1 }, (_, i) => first + i * HOUR)
    : Array.from({ length:days }, (_, i) => localDay(first, i));
  const hourly = days === 1;
  const { label, detail } = bucketFormats(hourly);
  return new Map(starts.map(start => [start, { label:label.format(start), detail:detail.format(start), count:0 }]));
}

const formats = new Map();
function bucketFormats(hourly) {
  const zone = process.env.TZ;
  const kept = formats.get(hourly);
  if (kept && kept.zone === zone) return kept;
  const label = new Intl.DateTimeFormat("en-GB", hourly
    ? { hour:"numeric", minute:"numeric", hourCycle:"h23" }
    : { day:"numeric", month:"short" });
  const detail = new Intl.DateTimeFormat("en-GB", hourly
    ? { day:"numeric", month:"short", hour:"numeric", minute:"numeric", timeZoneName:"short" }
    : { weekday:"long", day:"numeric", month:"long" });
  const value = { zone, label, detail };
  formats.set(hourly, value);
  return value;
}

function increment(map, name, id = "", key = name.toLowerCase()) {
  const row = map.get(key) || { ...(id ? { id } : {}), name, count:0 };
  row.count++;
  map.set(key, row);
}
const byCount = (a, b) => b.count - a.count || a.name.localeCompare(b.name);
const top = map => [...map.values()].sort(byCount).slice(0, 5);

function slugifyId(name) {
  return String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
function prettyId(id) {
  const s = String(id || "").replace(/[-_]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

function stepChallengersOf(step, helpers, station) {
  const rawStepIds = [...new Set([...(step?.challengers || []), ...(step?.secondOpinions || [])].map(x => String(x || "").trim()).filter(Boolean))];
  const opinions = Array.isArray(helpers?.opinions) ? helpers.opinions : [];
  const out = [];
  const seen = new Set();

  for (let i = 0; i < opinions.length; i++) {
    const op = opinions[i];
    const id = String(op?.id || rawStepIds[i] || slugifyId(op?.name) || "").trim();
    const name = String(op?.name || prettyId(id) || id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  for (const cid of rawStepIds) {
    if (seen.has(cid)) continue;
    seen.add(cid);
    out.push({ id:cid, name:prettyId(cid) });
  }
  if (!out.length && station?.challenge?.role === "brief" && Array.isArray(station.challenge.names)) {
    for (const rawName of station.challenge.names) {
      const name = String(rawName || "").trim();
      const id = slugifyId(name);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name });
    }
  }
  return out;
}

function workDurationMs(station) {
  const duration = station.endedAt > station.startedAt && station.startedAt
    ? station.endedAt - station.startedAt
    : tookMs(station.took);
  return duration > 0 ? Math.trunc(duration) : null;
}

function collect(...args) {
  return finishSteps(collectSteps(...args));
}

function* collectSteps(state, workflows, now, projectId = "") {
  const lines = [...(state?.lines || []), ...(state?.landed || []), ...(state?.backlog || [])];
  const works = new Map(), worksByKey = new Map(), runs = new Map(), definitions = new Map();
  for (const line of lines) {
    yield;
    for (const s of line.stations || []) {
      yield;
      if (s.unsent || !isWork(s)) continue;
      const at = s.endedAt || s.startedAt || labelMs(s.when);
      if (!at || at > now) continue;
      const key = s.detail || `${line.slug || line.id}\0${s.id}`;
      const existing = works.get(key);
      if (existing && (!existing.station.from || s.from)) continue;
      works.set(key, { line, station:s, at, outcome:outcomeOf(s), facts:s[HOME_WORK] });
    }
  }
  for (const row of works.values()) {
    yield;
    const slug = String(row.line.slug || row.line.id || "");
    const workId = String(row.station.id || "");
    worksByKey.set(`${slug}\0${workId}`, row);
  }
  for (const row of works.values()) {
    yield;
    const { line, facts, outcome } = row;
    if (!facts?.run || !facts.step) continue;
    const key = `${line.slug || line.id}\0${facts.run}`;
    const current = line.workflow;
    const run = runs.get(key) || {
      id:current?.run === facts.run ? current.id : "",
      name:current?.run === facts.run ? current.name : "",
      closed:current?.run > facts.run || (current?.run === facts.run && ["done", "stopped"].includes(current.state)),
      first:Infinity, rows:[], finished:new Map(), automatic:new Map(),
    };
    if (facts.workflowId) run.id = facts.workflowId;
    run.rows.push(row);
    if (outcome === "done") {
      run.first = Math.min(run.first, row.at);
      run.finished.set(facts.step, Math.max(run.finished.get(facts.step) || 0, row.at));
    }
    // Retrying the same step is still one automatic start.
    if (facts.automatic && (row.station.startedAt || outcome === "done" || FAILS.includes(outcome))) {
      const started = row.station.startedAt || row.at;
      run.automatic.set(facts.step, Math.min(started, run.automatic.get(facts.step) || Infinity));
    }
    runs.set(key, run);
  }
  const findingsRows = [];
  for (const run of runs.values()) {
    yield;
    if (!run.id) continue;
    if (!definitions.has(run.id)) {
      const record = workflows?.get?.(run.id);
      const steps = record?.workflow?.steps || [];
      definitions.set(run.id, { record, steps:new Map(steps.map(s => [s.id, s])), fixes:steps.filter(s => ["p0", "p0p1"].includes(s.when?.kind)) });
    }
    const { record, steps, fixes } = definitions.get(run.id);
    run.name = record?.workflow?.name || run.name || run.id;
    for (const row of run.rows) {
      yield;
      const step = steps.get(row.facts.step);
      row.workflowId = run.id;
      row.stepRole = step?.role ? (WF_ROLE_TO_ROLE[String(step.role).trim().toLowerCase()] || "") : "";
      if (step && row.outcome === "done") row.helpers = givenHelpersOf(workflows, record, step);
      const review = row.facts.review;
      if (!review || review.na || review.unknown || row.outcome !== "done") continue;
      const [p0, p1, p2, p3] = ["p0", "p1", "p2", "p3"].map(sev => Math.max(0, Number(review[sev]) || 0));
      const serious = p0 + p1 > 0;
      const fix = serious && step && fixes.find(x => x.when.step === row.facts.step && (x.when.kind !== "p0" || p0 > 0) && run.finished.get(x.id) >= row.at);
      // A finished fix step may have declined a finding. That one was not fixed.
      const declined = fix && fixReportOf(run.rows.findLast(x => x.facts.step === fix.id && x.facts.declines)?.facts.declines, row.facts.findings, fix.when.kind);
      const status = !serious ? "clean" : declined ? "declined" : fix ? "fixed" : run.closed ? "open" : "in_progress";
      const fixed = status === "fixed";
      const open = status === "open";

      row.check = { serious, fixed, open, status, p0, p1, p2, p3 };

      const challengers = stepChallengersOf(step, row.helpers, row.station);
      const challengerIds = challengers.map(c => c.id);
      const challengerName = challengers.length
        ? challengers.map(c => c.name).join(" + ")
        : (step?.name || run.name || "Review");
      const findings = Array.isArray(row.facts.findings) && row.facts.findings.length
        ? row.facts.findings.slice(0, 4)
        : (typeof row.facts.resultText === "string" ? extractReviewFindings(row.facts.resultText, 4) : []);
      const findingTags = Array.isArray(row.facts.findingTags) && row.facts.findingTags.length
        ? row.facts.findingTags
        : (typeof row.facts.resultText === "string" ? extractFindingTags(row.facts.resultText) : []);
      const category = classifyCheckCategory({ challengerIds, workflowId:run.id, findingTags });
      const slug = String(row.line.slug || row.line.id || "");
      const workId = String(row.station.id || "");
      const title = String(row.line.title || row.line.name || slug || "");
      const reviewerModel = modelOf(row.station) || String(row.station.agent || "");

      findingsRows.push({
        projectId,
        slug,
        workId,
        title,
        workflowId:run.id,
        workflowName:run.name,
        stepId:row.facts.step,
        challengerIds,
        challengerName,
        categoryId:category.id,
        categoryName:category.name,
        reviewerModel,
        p0,
        p1,
        p2,
        p3,
        serious,
        status,
        fixed,
        open,
        findings,
        checkedAt:row.at,
      });
    }
  }
  return { works, worksByKey, runs, findingsRows };
}

function validScore(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

function combineScore(orchScore, rating, userScore = null) {
  const orch = validScore(orchScore);
  const own = validScore(userScore) ?? OWN_RATING[rating] ?? null;
  if (orch == null) return own;
  if (own == null) return orch;
  return Math.round(((orch + 2 * own) / 3) * 10) / 10;
}

function normalizeVerdict(rawVerdict, score) {
  const v = String(rawVerdict || "").trim().toLowerCase();
  if (v === "ready" || v === "caveats" || v === "fix") return v;
  const s = validScore(score);
  if (s == null) return "";
  if (s >= 4.5) return "ready";
  if (s >= 3.5) return "caveats";
  return "fix";
}

function askTextForStation(line, station) {
  const stations = line?.stations || [];
  const idx = stations.indexOf(station);
  if (idx > 0) {
    for (let i = idx - 1; i >= 0; i--) {
      if (stations[i]?.kind === "ask" && !stations[i].unsent && stations[i].text) {
        return String(stations[i].text);
      }
    }
  }
  return String(line?.ask?.text || line?.title || "");
}

function routeSourceOf({ isCheck = false, facts = null, station = null, record = null, line = null } = {}) {
  if (isCheck || facts?.step || station?.workflowStep) return "workflow";
  if (
    facts?.autopilot
    || facts?.autoPick
    || record?.kindSource === "autopilot"
    || record?.picked
    || record?.by
    || line?.orchestratedBy
    || line?.orchestratedBySlug
  ) return "autopilot";
  return "manual";
}

function resolveRole({ evRow = null, explicitKind = "", facts = null, line = null, station = null, fallbackAsk = false } = {}) {
  if (evRow?.stepRole) return evRow.stepRole;
  const explicit = canonicalKind(explicitKind);
  if (explicit && KIND_TO_ROLE[explicit]) return KIND_TO_ROLE[explicit];
  const autoCat = canonicalKind(facts?.autopilotCategory || "");
  if (autoCat && KIND_TO_ROLE[autoCat]) return KIND_TO_ROLE[autoCat];
  const wfId = String(evRow?.workflowId || facts?.workflowId || line?.workflow?.id || "").trim().toLowerCase();
  if (wfId && WORKFLOW_FALLBACK_ROLE[wfId]) return WORKFLOW_FALLBACK_ROLE[wfId];
  if (fallbackAsk && line && station) {
    const askText = askTextForStation(line, station);
    if (askText) {
      const guessed = canonicalKind(jobKind(askText).kind);
      if (guessed && KIND_TO_ROLE[guessed]) return KIND_TO_ROLE[guessed];
    }
  }
  return "";
}

// A Work's M15 signal as run-row fields (home-metrics-db keeps them): y, its stratum, v, k and whether it was the person's mark.
const expFieldsOf = sig => (sig && sig.y != null && ExperienceRating.STRATUM_KEYS.includes(sig.stratum)
  ? { expY:sig.y, expStratum:sig.stratum, expV:sig.v ?? null, expK:sig.k ?? null, expMark:sig.labelSource === "mark" }
  : { expY:null, expStratum:"", expV:null, expK:null, expMark:false });

function buildModelRunRows(...args) {
  return finishSteps(buildModelRunRowsSteps(...args));
}

function* buildModelRunRowsSteps({ historyRows, getPersistedLabel:lookup, projectId = "", state, evidence, project = null, service = null, homeMetricsDb = null }) {
  const rows = [];
  const seenKeys = new Set();
  const checksByKey = new Map();
  for (const row of evidence.works.values()) {
    yield;
    if (!row.check) continue;
    const slug = String(row.line.slug || row.line.id || "");
    const workId = String(row.station.id || "");
    checksByKey.set(`${slug}\0${workId}`, row);
  }

  const pushRow = r => {
    const runner = String(r.runner || "").trim().toLowerCase();
    if (AgentIndex.isExcludedRunner(runner)) return;
    const model = AgentIndex.modelKey(r.model);
    if (!model) return;
    if (!(r.createdAt > 0)) return;
    const pk = `${r.slug}\0${r.workId}\0${r.role}`;
    if (seenKeys.has(pk)) return;
    seenKeys.add(pk);
    rows.push({
      projectId,
      slug:r.slug,
      workId:r.workId,
      runner,
      model,
      effort:String(r.effort || "").trim().toLowerCase(),
      role:r.role || "",
      scope:normalizeScope(r.scope) || "standard",
      state:String(r.state || "done"),
      score:validScore(r.score),
      verdict:String(r.verdict || ""),
      durationMs:r.durationMs != null && r.durationMs > 0 ? Math.trunc(r.durationMs) : null,
      isReview:Boolean(r.isReview),
      p0:Math.max(0, Math.trunc(Number(r.p0) || 0)),
      p1:Math.max(0, Math.trunc(Number(r.p1) || 0)),
      fixed:Boolean(r.fixed),
      routeSource:String(r.routeSource || "").trim().toLowerCase(),
      createdAt:Math.trunc(r.createdAt),
      ...expFieldsOf(r.isReview ? null : r.exp),
    });
  };

  if (service?.orchestrator?.history && project) {
    let hist = historyRows;
    if (!hist) {
      try { hist = service.orchestrator.history(project, { state }) || []; } catch { hist = []; }
    }
    for (const w of hist) {
      yield;
      const s = w.s, l = w.l, r = w.r;
      if (!s || !l) continue;
      const slug = String(l.slug || l.id || "");
      const workId = String(s.id || "");
      const runner = String(s.agent || r?.agent || "").trim().toLowerCase();
      const model = w.model || modelOf(s);
      const effort = String(w.effort || s.effort || s.selected?.effort || s.picked?.effort || "").trim().toLowerCase();
      const createdAt = s.endedAt || s.startedAt || labelMs(s.when) || Date.parse(r?.scoredAt || r?.at || "") || 0;
      const evRow = evidence.worksByKey?.get(`${slug}\0${workId}`) || null;
      const facts = evRow?.facts || s[HOME_WORK] || null;
      const checkRow = checksByKey.get(`${slug}\0${workId}`);

      if (checkRow) {
        pushRow({
          slug, workId, runner, model, effort, role:"Review", scope:"standard",
          state:s.state || "done", score:null, verdict:"", durationMs:workDurationMs(s),
          isReview:true, p0:checkRow.check.p0, p1:checkRow.check.p1, fixed:checkRow.check.fixed,
          routeSource:routeSourceOf({ isCheck:true, facts:checkRow.facts || facts, station:s, record:r, line:l }),
          createdAt:checkRow.at || createdAt,
        });
        continue;
      }
      if (w.trivial) continue;
      if (w.isReview) {
        if (s.state === "done") {
          pushRow({
            slug, workId, runner, model, effort, role:"Review", scope:"standard",
            state:s.state, score:null, verdict:"", durationMs:workDurationMs(s),
            isReview:true, p0:0, p1:0, fixed:false,
            routeSource:routeSourceOf({ isCheck:false, facts, station:s, record:r, line:l }),
            createdAt,
          });
        }
        continue;
      }
      const role = resolveRole({ evRow, explicitKind:w.kind, facts, line:l, station:s, fallbackAsk:false });
      const rawOrchScore = !r?.ignored && r?.verdict !== "unverified" ? validScore(r?.score ?? s.orchScore ?? s.review?.score) : null;
      const own = s.rating === "good" || s.rating === "bad" ? s.rating : "";
      const score = combineScore(rawOrchScore, own, s.userScore);
      const rawVerdict = r?.review?.verdict || r?.verdict || s.review?.verdict || s.diskOrchRating?.verdict || "";
      const verdict = normalizeVerdict(rawVerdict, score);
      pushRow({
        slug, workId, runner, model, effort, role, scope:w.scope || "standard",
        state:s.state || "done", score, verdict, durationMs:workDurationMs(s),
        isReview:false, p0:0, p1:0, fixed:false,
        routeSource:routeSourceOf({ isCheck:false, facts, station:s, record:r, line:l }),
        createdAt, exp:w.exp,
      });
    }
    // Ensure any workflow check not returned by history is still captured.
    for (const checkRow of checksByKey.values()) {
      yield;
      const s = checkRow.station, l = checkRow.line;
      const slug = String(l.slug || l.id || "");
      const workId = String(s.id || "");
      pushRow({
        slug, workId,
        runner:String(s.agent || "").trim().toLowerCase(),
        model:modelOf(s),
        effort:String(s.effort || s.selected?.effort || s.picked?.effort || "").trim().toLowerCase(),
        role:"Review", scope:"standard", state:s.state || "done",
        score:null, verdict:"", durationMs:workDurationMs(s),
        isReview:true, p0:checkRow.check.p0, p1:checkRow.check.p1, fixed:checkRow.check.fixed,
        routeSource:routeSourceOf({ isCheck:true, facts:checkRow.facts || s[HOME_WORK], station:s, record:null, line:l }),
        createdAt:checkRow.at,
      });
    }
    return rows;
  }

  // Standalone fallback (unit tests or no orchestrator attached). The M15 signals come from each Line's stations.
  const labelDb = homeMetricsDb || service?.homeMetricsDb || null;
  const getPersistedLabel = lookup || (projectId && labelDb?.makeBatchLabelLookup?.(projectId)) || (labelDb?.getWorkFeedbackLabel && projectId
    ? (slug, workId, hash) => labelDb.getWorkFeedbackLabel(projectId, slug, workId, hash)
    : null);
  const signalsByLine = new Map();
  const signalOf = (line, s) => {
    if (!signalsByLine.has(line)) {
      let map = new Map();
      try { map = ExperienceSignal.computeLineExperienceSignals(line, null, { getPersistedLabel }); } catch { /* No signals for an unreadable Line. */ }
      signalsByLine.set(line, map);
    }
    return signalsByLine.get(line).get(s.id) || null;
  };
  for (const row of evidence.works.values()) {
    yield;
    const { line, station:s, at, outcome, facts, check } = row;
    if (outcome !== "done" && !FAILS.includes(outcome)) continue;
    const slug = String(line.slug || line.id || "");
    const workId = String(s.id || "");
    const runner = String(s.agent || "").trim().toLowerCase();
    const model = modelOf(s);
    const effort = String(s.effort || s.selected?.effort || s.picked?.effort || "").trim().toLowerCase();

    if (check) {
      pushRow({
        slug, workId, runner, model, effort, role:"Review", scope:"standard",
        state:s.state || "done", score:null, verdict:"", durationMs:workDurationMs(s),
        isReview:true, p0:check.p0, p1:check.p1, fixed:check.fixed,
        routeSource:routeSourceOf({ isCheck:true, facts, station:s, record:null, line }),
        createdAt:at,
      });
      continue;
    }
    if (s.challenge?.role === "brief" && outcome === "done") {
      pushRow({
        slug, workId, runner, model, effort, role:"Review", scope:"standard",
        state:s.state || "done", score:null, verdict:"", durationMs:workDurationMs(s),
        isReview:true, p0:0, p1:0, fixed:false,
        routeSource:routeSourceOf({ isCheck:false, facts, station:s, record:null, line }),
        createdAt:at,
      });
      continue;
    }
    const role = resolveRole({
      evRow:row,
      explicitKind:s.jobKind || s.diskOrchRating?.kind || line?.kind || "",
      facts,
      line,
      station:s,
      fallbackAsk:true,
    });
    const ignored = Boolean(s.orchIgnored || s.review?.ignored || s.diskOrchRating?.ignored);
    const rawOrchScore = !ignored && s.review?.verdict !== "unverified"
      ? validScore(s.orchScore ?? s.review?.score ?? s.diskOrchRating?.score)
      : null;
    const own = s.rating === "good" || s.rating === "bad" ? s.rating : "";
    const score = combineScore(rawOrchScore, own, s.userScore);
    const rawVerdict = s.review?.verdict || s.diskOrchRating?.verdict || s.verdict || "";
    const verdict = normalizeVerdict(rawVerdict, score);
    const scope = normalizeScope(s.orchScope || s.diskOrchRating?.scope || s.scope) || "standard";
    pushRow({
      slug, workId, runner, model, effort, role, scope,
      state:s.state || "done", score, verdict, durationMs:workDurationMs(s),
      isReview:false, p0:0, p1:0, fixed:false,
      routeSource:routeSourceOf({ isCheck:false, facts, station:s, record:null, line }),
      createdAt:at, exp:signalOf(line, s),
    });
  }
  return rows;
}

function* buildWorkflowHelp(allFindings, since, now, automaticSteps) {
  let firstVerdictAt = null;
  const periodRows = [];
  for (const f of allFindings) {
    yield;
    if (!(f.checkedAt > 0) || f.checkedAt > now) continue;
    if (firstVerdictAt == null || f.checkedAt < firstVerdictAt) firstVerdictAt = f.checkedAt;
    if (f.checkedAt >= since) periodRows.push(f);
  }
  periodRows.sort((a, b) => b.checkedAt - a.checkedAt || a.slug.localeCompare(b.slug) || a.workId.localeCompare(b.workId));

  let seriousJobs = 0, fixedJobs = 0, openJobs = 0, inProgressJobs = 0;
  let p0 = 0, p1 = 0, p2 = 0, p3 = 0;
  const catMap = new Map(ISSUE_CATEGORIES.map(c => [c.id, { id:c.id, name:c.name, jobs:0, serious:0, p0:0, p1:0, p2:0, p3:0, fixed:0 }]));
  const chlMap = new Map();
  const wfMap = new Map();
  const allJobs = [];

  for (const f of periodRows) {
    yield;
    p0 += f.p0;
    p1 += f.p1;
    p2 += f.p2;
    p3 += f.p3;
    if (f.serious) seriousJobs++;
    if (f.status === "fixed") fixedJobs++;
    else if (f.status === "open") openJobs++;
    else if (f.status === "in_progress") inProgressJobs++;

    const cat = catMap.get(f.categoryId) || catMap.get("acceptance");
    cat.jobs++;
    if (f.serious) cat.serious++;
    cat.p0 += f.p0;
    cat.p1 += f.p1;
    cat.p2 += f.p2;
    cat.p3 += f.p3;
    if (f.fixed) cat.fixed++;

    const splitNames = String(f.challengerName || "").split(" + ").map(s => s.trim()).filter(Boolean);
    for (let i = 0; i < (f.challengerIds || []).length; i++) {
      yield;
      const cid = f.challengerIds[i];
      if (!cid) continue;
      const cname = splitNames[i] || prettyId(cid);
      const row = chlMap.get(cid) || { id:cid, name:cname, jobs:0, serious:0, p0:0, p1:0, p2:0, p3:0, fixed:0 };
      row.jobs++;
      if (f.serious) row.serious++;
      row.p0 += f.p0;
      row.p1 += f.p1;
      row.p2 += f.p2;
      row.p3 += f.p3;
      if (f.fixed) row.fixed++;
      chlMap.set(cid, row);
    }

    if (f.workflowId) {
      const wf = wfMap.get(f.workflowId) || { id:f.workflowId, name:f.workflowName || f.workflowId, jobs:0, serious:0, p0:0, p1:0, fixed:0 };
      wf.jobs++;
      if (f.serious) wf.serious++;
      wf.p0 += f.p0;
      wf.p1 += f.p1;
      if (f.fixed) wf.fixed++;
      wfMap.set(f.workflowId, wf);
    }

    allJobs.push({
      id:`${f.slug}/${f.workId}`,
      slug:f.slug,
      workId:f.workId,
      title:f.title,
      workflowId:f.workflowId,
      workflowName:f.workflowName,
      challengerIds:[...(f.challengerIds || [])],
      challengerName:f.challengerName,
      categoryId:cat.id,
      categoryName:cat.name,
      reviewer:f.reviewerModel,
      p0:f.p0,
      p1:f.p1,
      p2:f.p2,
      p3:f.p3,
      serious:Boolean(f.serious),
      status:f.status,
      fixed:Boolean(f.fixed),
      open:Boolean(f.open),
      findings:(f.findings || []).map(x => ({ sev:x.sev, text:x.text })),
      at:f.checkedAt,
    });
  }

  const categories = [...catMap.values()].sort((a, b) =>
    (b.p0 + b.p1) - (a.p0 + a.p1) || b.jobs - a.jobs || (CATEGORY_ORDER.get(a.id) ?? 99) - (CATEGORY_ORDER.get(b.id) ?? 99)
  );
  const challengers = [...chlMap.values()].sort((a, b) =>
    (b.p0 + b.p1) - (a.p0 + a.p1) || b.jobs - a.jobs || a.name.localeCompare(b.name)
  );
  const workflows = [...wfMap.values()].sort((a, b) =>
    (b.p0 + b.p1) - (a.p0 + a.p1) || b.jobs - a.jobs || a.name.localeCompare(b.name)
  );

  // Zero dead-end filters: start with top 50 newest jobs, then guarantee every non-zero category,
  // Challenger, and Workflow has at least its newest matching job included in recentJobs.
  const selected = allJobs.slice(0, MAX_RECENT_JOBS);
  const selectedIds = new Set(selected.map(j => j.id));
  const ensureOne = pred => {
    if (selected.some(pred)) return;
    const match = allJobs.find(pred);
    if (match && !selectedIds.has(match.id)) {
      selected.push(match);
      selectedIds.add(match.id);
    }
  };
  for (const c of categories) if (c.jobs > 0) ensureOne(j => j.categoryId === c.id);
  for (const c of challengers) if (c.jobs > 0) ensureOne(j => j.challengerIds.includes(c.id));
  for (const w of workflows) if (w.jobs > 0) ensureOne(j => j.workflowId === w.id);

  if (selected.length > MAX_RECENT_JOBS) {
    selected.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
    const catCount = new Map();
    const chlCount = new Map();
    const wfCount = new Map();
    for (const j of selected) {
      yield;
      catCount.set(j.categoryId, (catCount.get(j.categoryId) || 0) + 1);
      for (const cid of j.challengerIds) chlCount.set(cid, (chlCount.get(cid) || 0) + 1);
      if (j.workflowId) wfCount.set(j.workflowId, (wfCount.get(j.workflowId) || 0) + 1);
    }
    for (let i = selected.length - 1; i >= 0 && selected.length > MAX_RECENT_JOBS; i--) {
      yield;
      const j = selected[i];
      const keepsCat = (catCount.get(j.categoryId) || 0) <= 1;
      const keepsChl = j.challengerIds.some(cid => (chlCount.get(cid) || 0) <= 1);
      const keepsWf = Boolean(j.workflowId) && (wfCount.get(j.workflowId) || 0) <= 1;
      if (keepsCat || keepsChl || keepsWf) continue;
      selected.splice(i, 1);
      catCount.set(j.categoryId, (catCount.get(j.categoryId) || 1) - 1);
      for (const cid of j.challengerIds) chlCount.set(cid, (chlCount.get(cid) || 1) - 1);
      if (j.workflowId) wfCount.set(j.workflowId, (wfCount.get(j.workflowId) || 1) - 1);
    }
  }
  selected.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));

  return {
    checked:periodRows.length,
    seriousJobs,
    fixedJobs,
    openJobs,
    inProgressJobs,
    automaticSteps,
    p0,
    p1,
    p2,
    p3,
    firstVerdictAt,
    categories,
    challengers,
    workflows,
    recentJobs:selected,
  };
}

function resolveConfiguredRoles(workflows, service) {
  const out = Object.fromEntries(ROLE_KEYS.map(r => [r, []]));
  const rawRoles = workflows?.getRoles?.();
  if (!rawRoles || typeof rawRoles !== "object") return out;

  const presetsList = service?.presets?.list?.()?.presets || [];
  const byId = new Map(presetsList.map(p => [p.id, p]));

  for (const [wfRole, refs] of Object.entries(rawRoles)) {
    const roleName = WF_ROLE_TO_ROLE[String(wfRole || "").trim().toLowerCase()];
    if (!roleName || !Array.isArray(refs)) continue;
    const seen = new Set(out[roleName]);
    for (const ref of refs) {
      const id = String(ref || "").trim();
      if (!id) continue;
      const preset = byId.get(id) || service?.presets?.get?.(id) || null;
      let resolved = "";
      if (preset) {
        const rawModel = preset.model || preset.effectiveModel || service?.agents?.configuredModel?.(preset.agent) || "";
        resolved = AgentIndex.modelKey(rawModel) || preset.name || preset.agent || "";
      } else {
        resolved = AgentIndex.modelKey(id) || id;
      }
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        out[roleName].push(resolved);
      }
    }
  }
  return out;
}

function dominantKey(counts) {
  let best = "", bestCount = 0;
  for (const [k, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && (!best || k.localeCompare(best) < 0))) {
      best = k;
      bestCount = count;
    }
  }
  return best;
}

function* buildModelsByRole(allRuns, since, now, configuredRoles) {
  const periodRuns = allRuns.filter(r => r.createdAt >= since && r.createdAt <= now);
  const pinnedRolesByModel = new Map();
  for (const role of ROLE_KEYS) {
    yield;
    for (const m of configuredRoles[role] || []) {
      yield;
      const list = pinnedRolesByModel.get(m) || [];
      if (!list.includes(role)) list.push(role);
      pinnedRolesByModel.set(m, list);
    }
  }

  const result = {};
  for (const role of ROLES) {
    yield;
    const groups = new Map();
    for (const r of periodRuns) {
      yield;
      if (AgentIndex.isExcludedRunner(r.runner)) continue;
      const model = AgentIndex.modelKey(r.model);
      if (!model) continue;
      if (role !== "All roles" && r.role !== role) continue;

      const runner = String(r.runner || "").trim().toLowerCase();
      const effort = String(r.effort || "").trim().toLowerCase();
      const key = model;
      const g = groups.get(key) || {
        key, model,
        runnerCounts:new Map(), effortCounts:new Map(),
        workflowRuns:0, autopilotRuns:0, manualRuns:0,
        runs:0, scored:0, scoreSum:0,
        verdictTotal:0, readyCount:0, passCount:0,
        reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0,
        exp:{}, expTotals:ExperienceSignal.emptyExpTotals(),
      };
      if (runner) g.runnerCounts.set(runner, (g.runnerCounts.get(runner) || 0) + 1);
      if (effort) g.effortCounts.set(effort, (g.effortCounts.get(effort) || 0) + 1);
      const routeSource = String(r.routeSource || "").trim().toLowerCase();
      if (routeSource === "workflow") g.workflowRuns++;
      else if (routeSource === "autopilot") g.autopilotRuns++;
      else g.manualRuns++;
      g.runs++;
      if (r.isReview) {
        g.reviewChecks++;
        const caught = (Number(r.p0) || 0) + (Number(r.p1) || 0);
        g.issuesCaught += caught;
        if (caught > 0) {
          g.seriousCatches++;
          if (r.fixed) g.fixedCatches++;
        }
      } else {
        // Your Experience Rate (M15): the person's own signal; reviewer scores only feed the verdict rates beside it.
        const y = r.expY;
        if ((y === 0 || y === 0.5 || y === 1) && ExperienceRating.STRATUM_KEYS.includes(r.expStratum)) {
          ExperienceSignal.addSignalToExp(g.exp, g.expTotals, { y, stratum:r.expStratum, v:r.expV, k:r.expK, labelSource:r.expMark ? "mark" : "rule" });
        }
        const s = validScore(r.score);
        const v = normalizeVerdict(r.verdict, s);
        if (v) {
          g.verdictTotal++;
          if (v === "ready") { g.readyCount++; g.passCount++; }
          else if (v === "caveats") { g.passCount++; }
        }
      }
      groups.set(key, g);
    }

    const table = ExperienceRating.scoreExperience([...groups.values()]
      .map(g => ({ key:g.key, model:g.model, effort:dominantKey(g.effortCounts), strata:g.exp,
        fellShort:g.expTotals.expShort, kept:g.expTotals.expKept, moved:g.expTotals.expMoved })), AgentIndex.LOCAL_THRESHOLDS);

    const rows = [...groups.values()].map(g => {
      const exp = table.byKey.get(g.key);
      g.scored = exp?.n || 0;
      const score = exp?.score != null ? round(exp.score, 1) : null;
      const readyRate = g.verdictTotal > 0 ? Math.round(100 * g.readyCount / g.verdictTotal) : null;
      const passRate = g.verdictTotal > 0 ? Math.round(100 * g.passCount / g.verdictTotal) : null;
      const fixRate = g.seriousCatches > 0 ? Math.round(100 * g.fixedCatches / g.seriousCatches) : null;
      const pinnedRoles = [...(pinnedRolesByModel.get(g.model) || [])];
      const pinned = role === "All roles" ? pinnedRoles.length > 0 : pinnedRoles.includes(role);
      const route = g.workflowRuns > 0 && g.autopilotRuns > 0
        ? "mixed"
        : g.workflowRuns > 0
          ? "workflow"
          : g.autopilotRuns > 0
            ? "autopilot"
            : "manual";
      const ranked = role === "Review"
        ? (exp?.status === "rated" || g.reviewChecks >= 1)
        : exp?.status === "rated";

      return {
        key:g.key,
        model:g.model,
        runner:dominantKey(g.runnerCounts),
        effort:dominantKey(g.effortCounts),
        pinned,
        pinnedRoles,
        route,
        workflowRuns:g.workflowRuns,
        autopilotRuns:g.autopilotRuns,
        manualRuns:g.manualRuns,
        runs:g.runs,
        scored:g.scored,
        ranked,
        method:ExperienceRating.METHOD_VERSION,
        score,
        low:exp?.low != null ? round(exp.low, 1) : null,
        high:exp?.high != null ? round(exp.high, 1) : null,
        status:exp?.status || "insufficient",
        rank:exp?.rank ?? null,
        topGroup:Boolean(exp?.topGroup),
        expN:g.scored,
        fellShort:exp?.fellShort || 0,
        kept:exp?.kept || 0,
        moved:exp?.moved || 0,
        readyRate,
        passRate,
        reviewChecks:g.reviewChecks,
        issuesCaught:g.issuesCaught,
        fixedCatches:g.fixedCatches,
        seriousCatches:g.seriousCatches,
        fixRate,
      };
    });

    rows.sort((a, b) => {
      if (a.ranked !== b.ranked) return Number(b.ranked) - Number(a.ranked);
      if (role === "Review" && a.ranked) {
        return b.reviewChecks - a.reviewChecks
          || b.issuesCaught - a.issuesCaught
          || (b.score ?? -1) - (a.score ?? -1)
          || b.runs - a.runs
          || a.model.localeCompare(b.model);
      }
      if (a.ranked) {
        return (a.rank ?? Infinity) - (b.rank ?? Infinity) || (b.score ?? -1) - (a.score ?? -1) || b.runs - a.runs || a.model.localeCompare(b.model);
      }
      return b.scored - a.scored || b.runs - a.runs || a.model.localeCompare(b.model);
    });
    result[role] = rows;
  }
  return result;
}

function readRecordsVer(service) {
  if (!service?.directory) return "";
  try {
    const stat = fs.statSync(path.join(service.directory, "orchestrator", "records.json"), { throwIfNoEntry:false });
    if (!stat) return "";
    return `${stat.ino}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
  } catch {
    return "";
  }
}

function feedbackLabelsKey(db, projectId = "") {
  if (!db?.getWorkFeedbackLabel && !db?.feedbackLabelsVersion) return "0";
  if (typeof db.feedbackLabelsVersion === "function") return String(db.feedbackLabelsVersion(projectId));
  return "";
}

function summary(...args) {
  return finishSteps(summarySteps(...args));
}

function* summarySteps(days, now, { works, runs }, { allFindings, allRuns, configuredRoles }) {
  const columns = buckets(days, now);
  const since = columns.keys().next().value;
  const models = new Map(), opinions = new Map(), skills = new Map(), workflows = new Map();
  const durations = [], impact = { checked:0, serious:0, fixed:0, open:0, automatic:0 };
  let done = 0, stopped = 0;
  for (const { at, outcome, station, facts, helpers, check } of works.values()) {
    yield;
    if (at < since || (outcome !== "done" && !FAILS.includes(outcome))) continue;
    const duration = station.endedAt > station.startedAt && station.startedAt
      ? station.endedAt - station.startedAt : tookMs(station.took);
    if (duration > 0) durations.push(duration);
    if (outcome !== "done") { stopped++; continue; }
    done++;
    const start = days === 1 ? since + Math.floor((at - since) / HOUR) * HOUR : localDay(at);
    columns.get(start).count++;
    const name = modelOf(station), key = name.toLowerCase();
    const model = models.get(key) || { name, count:0, durationMs:null };
    model.count++;
    if (duration > 0) model.durationMs = (model.durationMs || 0) + duration;
    models.set(key, model);
    const given = new Map();
    for (const name of facts?.skills || []) given.set(name.toLowerCase(), { name });
    for (const skill of helpers?.skills || []) given.set(skill.name.toLowerCase(), skill);
    for (const skill of given.values()) increment(skills, skill.name, skill.id);
    const considered = new Map();
    if (station.challenge?.role === "brief") for (const name of station.challenge.names || []) considered.set(name.toLowerCase(), { name });
    for (const opinion of helpers?.opinions || []) considered.set(opinion.name.toLowerCase(), opinion);
    for (const opinion of considered.values()) increment(opinions, opinion.name, opinion.id);
    if (check) {
      impact.checked++;
      if (check.serious) impact.serious++;
      if (check.fixed) impact.fixed++;
      if (check.open) impact.open++;
    }
  }
  for (const run of runs.values()) {
    yield;
    if (run.id && run.first !== Infinity && run.first >= since) increment(workflows, run.name, run.id, run.id);
    for (const at of run.automatic.values()) if (at >= since) impact.automatic++;
  }
  return {
    done, stopped, typicalMs:median(durations) || null, columns:[...columns.values()],
    models:[...models.values()].sort((a, b) => Number(!a.name) - Number(!b.name) || byCount(a, b)),
    opinions:top(opinions), skills:top(skills), workflows:top(workflows),
    impact:Object.values(impact).some(Boolean) ? impact : null,
    workflowHelp:yield* buildWorkflowHelp(allFindings, since, now, impact.automatic),
    modelsByRole:yield* buildModelsByRole(allRuns, since, now, configuredRoles),
  };
}

function homeStatistics(state, workflows, now = Date.now(), { project = null, service = null, homeMetricsDb = null } = {}) {
  const projectId = String(project?.id || "");
  const evidence = collect(state, workflows, now, projectId);
  const configuredRoles = resolveConfiguredRoles(workflows, service);
  const baseRecordsVer = readRecordsVer(service);
  const labelDb = homeMetricsDb || service?.homeMetricsDb || null;
  const since30 = localDay(now, 1 - 30);

  let allFindings = evidence.findingsRows;
  let allRuns = [];

  if (homeMetricsDb && projectId) {
    const stateRev = String(state?.rev || "");
    const curLabelKey = feedbackLabelsKey(labelDb, projectId);
    const curRecordsVer = stateRev && curLabelKey !== "" ? `${baseRecordsVer}|labels:${curLabelKey}` : "";
    const existingMeta = homeMetricsDb.getSyncMeta?.(projectId);
    const currentSynced = Boolean(stateRev && curLabelKey !== "" && existingMeta && existingMeta.stateRev === stateRev && existingMeta.recordsVer === curRecordsVer);
    if (!currentSynced) {
      const currentRuns = buildModelRunRows({ projectId, state, evidence, project, service, homeMetricsDb:labelDb });
      homeMetricsDb.syncProject({
        projectId,
        stateRev,
        recordsVer:curRecordsVer,
        findingsRows:evidence.findingsRows,
        modelRunRows:currentRuns,
      });
    }

    const nonDemoProjects = (service?.store?.projects || []).filter(p => p && !p.myCanvases && !p.example);
    const targetIds = [];
    if (nonDemoProjects.length) {
      for (const p of nonDemoProjects) {
        targetIds.push(p.id);
        if (p.id === projectId) continue;
        try {
          const pLabelKey = feedbackLabelsKey(labelDb, p.id);
          const pMeta = homeMetricsDb.getSyncMeta?.(p.id);
          // Avoid synchronous sibling folder scans when projectIndex or warm state cache already proves the rev matches.
          const warmRev = String(service.states?.get?.(p.id)?.state?.rev || "");
          const indexedRev = !warmRev ? String(service.projectIndex?.getProjectMeta?.(p.id)?.rev || "") : "";
          const knownRev = warmRev || indexedRev;
          if (knownRev && pLabelKey !== "" && pMeta && pMeta.stateRev === knownRev && pMeta.recordsVer === `${baseRecordsVer}|labels:${pLabelKey}`) continue;
          const pState = service.stateOf?.(p);
          if (!pState) continue;
          const pRev = String(pState.rev || "");
          const pRecordsVer = pRev && pLabelKey !== "" ? `${baseRecordsVer}|labels:${pLabelKey}` : "";
          if (pRev && pLabelKey !== "" && pMeta && pMeta.stateRev === pRev && pMeta.recordsVer === pRecordsVer) continue;
          const pEvidence = collect(pState, workflows, now, p.id);
          const pRuns = buildModelRunRows({ projectId:p.id, state:pState, evidence:pEvidence, project:p, service, homeMetricsDb:labelDb });
          homeMetricsDb.syncProject({
            projectId:p.id,
            stateRev:pRev,
            recordsVer:pRecordsVer,
            findingsRows:pEvidence.findingsRows,
            modelRunRows:pRuns,
          });
        } catch { /* Missing or unreadable sibling project folder: skip cleanly. */ }
      }
    }
    const queryIds = targetIds.length ? targetIds : [projectId];
    allFindings = homeMetricsDb.queryWorkflowFindings(projectId, 0);
    allRuns = homeMetricsDb.queryModelRoleRuns(queryIds, since30);
  } else if (service?.store?.projects?.length) {
    const nonDemoProjects = service.store.projects.filter(p => p && !p.myCanvases && !p.example);
    const list = nonDemoProjects.length ? nonDemoProjects : (project ? [project] : []);
    for (const p of list) {
      try {
        const isCurrent = Boolean(project && p.id === project.id);
        const pState = isCurrent ? state : service.stateOf?.(p);
        if (!pState) continue;
        const pEvidence = isCurrent ? evidence : collect(pState, workflows, now, p.id);
        allRuns.push(...buildModelRunRows({ projectId:p.id, state:pState, evidence:pEvidence, project:p, service, homeMetricsDb:labelDb }));
      } catch { /* Skip unreadable sibling project. */ }
    }
  } else {
    allRuns = buildModelRunRows({ projectId, state, evidence, project, service, homeMetricsDb:labelDb });
  }

  const visits = homeMetricsDb && projectId ? homeMetricsDb.getVisits(projectId, 40) : {};
  const indexedCounts = projectId && service?.projectIndex?.getHomeCounts
    ? (() => { try { return service.projectIndex.getHomeCounts(projectId); } catch { return null; } })()
    : null;
  const periods = Object.fromEntries(
    PERIODS.map(days => [days, summary(days, now, evidence, { allFindings, allRuns, configuredRoles })])
  );
  return { visits, configuredRoles, periods, ...(indexedCounts ? { indexedCounts } : {}) };
}

function cachedHomeStatistics(state, workflows, now = Date.now(), opts = {}) {
  const { project = null, service = null, homeMetricsDb = null } = opts || {};
  const projectId = String(project?.id || "");
  const hour = localHour(now);
  const configuredRoles = resolveConfiguredRoles(workflows, service);
  const rolesKey = JSON.stringify(configuredRoles);
  const recordsVer = readRecordsVer(service);
  const labelDb = homeMetricsDb || service?.homeMetricsDb || null;
  const labelsVer = feedbackLabelsKey(labelDb);
  const siblingKey = () => service?.store?.projects?.length
    ? service.store.projects
        .filter(p => p && !p.myCanvases && !p.example && p.id !== projectId)
        .map(p => `${p.id}:${service.states?.get?.(p.id)?.state?.rev || service.projectIndex?.getProjectMeta?.(p.id)?.rev || ""}`)
        .join("|")
    : "";

  // Rebuilds can replace the state wrapper without changing its revision.
  // Bound reuse to this project's lifetime and the existing freshness inputs.
  const rev = state?.rev || "";
  const key = rev && project && service ? project : state;
  const kept = cache.get(key);
  if (
    kept
    && labelsVer !== ""
    && kept.rev === rev && kept.service === service && kept.workflows === workflows
    && kept.hour === hour
    && kept.projectId === projectId
    && kept.rolesKey === rolesKey
    && kept.recordsVer === recordsVer
    && kept.labelsVer === labelsVer
    && kept.siblingRevKey === siblingKey()
    && kept.db === homeMetricsDb
  ) {
    // Always read fresh visits from SQLite so POST /visits reflects immediately without invalidating state.rev.
    const visits = homeMetricsDb && projectId ? homeMetricsDb.getVisits(projectId, 40) : {};
    return { ...kept.value, visits };
  }
  const value = homeStatistics(state, workflows, now, opts);
  if (labelsVer !== "") {
    cache.set(key, { rev, service, workflows, hour, projectId, rolesKey, recordsVer, labelsVer, siblingRevKey:siblingKey(), db:homeMetricsDb, value });
  } else {
    cache.delete(key);
  }
  return value;
}

const asyncSnapshots = new WeakMap();
const siblingJobs = new Map();
const stoppedServices = new WeakSet();
const paused = service => !service || service.foldersHeld || service.closing || stoppedServices.has(service);
const realProjects = service => (service?.store?.projects || []).filter(p => p && !p.myCanvases && !p.example);

function syncStamp(db, id, records) {
  const labels = feedbackLabelsKey(db, id);
  return labels === "" ? "" : records + "|labels:" + labels;
}

async function updateMetrics({ project, state, service, workflows, now, db, records, evidence, cancelled }) {
  const projectId = project?.id || "";
  const stateRev = String(state.rev || "");
  const recordsVer = stateRev ? syncStamp(db, projectId, records) : "";
  const meta = db?.getSyncMeta?.(projectId);
  if (recordsVer && meta?.stateRev === stateRev && meta.recordsVer === recordsVer) return;
  evidence ||= await runSteps(collectSteps(state, workflows, now, projectId), 5, cancelled);
  if (cancelled?.()) return;
  const getPersistedLabel = service?.orchestrator?.historyAsync && service.homeMetricsDb === db ? undefined : db?.makeBatchLabelLookup?.(projectId);
  const historyRows = project && service?.orchestrator?.historyAsync
    ? await service.orchestrator.historyAsync(project, { state, getPersistedLabel }, cancelled) : undefined;
  if (cancelled?.()) return;
  const modelRunRows = await runSteps(buildModelRunRowsSteps({
    projectId, state, evidence, project, service, homeMetricsDb:db, getPersistedLabel, historyRows,
  }), 5, cancelled);
  if (cancelled?.()) return;
  if (db && projectId) {
    await new Promise(resolve => setImmediate(resolve));
    if (cancelled?.()) return;
    db.syncProject({ projectId, stateRev, recordsVer, findingsRows:evidence.findingsRows, modelRunRows });
  }
  return modelRunRows;
}

// One queue per service. No timers or database handles survive a completed pass.
function syncSiblingMetricsAsync(service, db, { activeId = "", workflows = service?.workflows, now = Date.now() } = {}) {
  if (!db || paused(service)) return Promise.resolve();
  if (siblingJobs.has(service)) return siblingJobs.get(service);
  const cancelled = () => paused(service);
  const job = (async () => {
    await new Promise(resolve => setImmediate(resolve));
    if (cancelled()) return;
    const stamps = new Map(), labels = new Map();
    const versions = db.getProjectSyncVersions(stamps, labels);
    const records = readRecordsVer(service);
    for (const project of realProjects(service)) {
      const id = project.id;
      if (id === activeId) continue;
      await new Promise(resolve => setImmediate(resolve));
      if (cancelled()) return;
      try {
        const warm = service.states?.get?.(id)?.state;
        const rev = warm?.rev || service.projectIndex?.getProjectMeta?.(id)?.rev;
        if (rev && versions.get(id) === rev && stamps.get(id) === records + "|labels:" + labels.get(id)) continue;
        const entry = warm || await readProjectForStats(service, project);
        if (cancelled()) return;
        const state = entry?.state || entry;
        if (!state) continue;
        await updateMetrics({ project, state, service, workflows, now, db, records, cancelled });
      } catch (error) {
        if (!["FOLDER_MISSING", "ENOENT", "EACCES", "EPERM"].includes(error.code)) throw error;
      }
    }
  })().catch(error => {
    if (!cancelled()) console.warn("Home sibling metrics sync failed", error.message);
  }).finally(() => siblingJobs.delete(service));
  siblingJobs.set(service, job);
  return job;
}

function drainSiblingSync(service) {
  return service ? siblingJobs.get(service) || Promise.resolve() : Promise.all([...siblingJobs.values()]);
}

function stopSiblingSync(service) {
  if (service) stoppedServices.add(service);
  else for (const owner of siblingJobs.keys()) stoppedServices.add(owner);
  return drainSiblingSync(service);
}

async function cachedHomeStatisticsAsync({ project, state, service, homeMetricsDb:db = null, workflows, pricing, now = Date.now() }) {
  const id = project?.id || "";
  const owner = service || db || state;
  let snapshots = asyncSnapshots.get(owner);
  if (!snapshots) asyncSnapshots.set(owner, snapshots = new Map());
  const raw = workflows?.getRawRoles?.() || {};
  const records = readRecordsVer(service);
  const projects = realProjects(service);
  const siblings = db && projects.some(p => p.id !== id);
  const kept = snapshots.get(id);
  const refresh = kept?.value && kept.db === db && id ? db?.homeRefresh?.(id, 40) : null;
  const labels = refresh ? String(refresh.labels) : feedbackLabelsKey(db);
  const inputs = JSON.stringify([id, state.rev, raw, localHour(now), records, labels,
    service?.presets?.list?.()?.presets, pricing?.key, !!service?.foldersHeld,
    projects.map(p => [p.id, service.states?.get?.(p.id)?.state?.rev])]);
  const fresh = (value, visits = db && id ? db.getVisits(id, 40) : {}) => ({
    ...value, visits,
    ...(siblings ? { syncingSiblings:siblingJobs.has(service) } : {}),
  });
  if (kept && kept.db === db && kept.workflows === workflows && kept.inputs === inputs
    && (state.rev || kept.state === state) && (!kept.value || kept.version === db?.version?.())) {
    return fresh(kept.value || await kept.pending, refresh?.visits);
  }
  const slot = { db, workflows, inputs, state:state.rev ? null : state, version:db?.version?.() };
  snapshots.set(id, slot);
  slot.pending = (async () => {
    // SQLite may have opened and migrated the database during the version read.
    // Give I/O a turn before starting the active project's CPU work.
    await new Promise(resolve => setImmediate(resolve));
    const evidence = await runSteps(collectSteps(state, workflows, now, id));
    const runs = await updateMetrics({ project, state, service, workflows, now, db, records, evidence });
    if (workflows?.getRawRoles) await service?.orchestrator?.orderRoleModelsAsync?.(raw);
    const configuredRoles = resolveConfiguredRoles(workflows, service);
    const ids = projects.length ? projects.map(p => p.id) : [id];
    const allFindings = db && id ? db.queryWorkflowFindings(id, 0) : evidence.findingsRows;
    const allRuns = db && id ? db.queryModelRoleRuns(ids, localDay(now, 1 - 30)) : runs;
    slot.version = db?.version?.();
    await new Promise(resolve => setImmediate(resolve));
    const periods = {};
    for (const days of PERIODS) {
      periods[days] = await runSteps(summarySteps(days, now, evidence, { allFindings, allRuns, configuredRoles }));
    }
    let indexedCounts;
    try { indexedCounts = service?.projectIndex?.getHomeCounts?.(id); } catch { /* Optional index. */ }
    // A refresh caused solely by the completed queue already has its rows.
    if (siblings && (!kept || kept.inputs !== inputs || kept.db !== db)) {
      syncSiblingMetricsAsync(service, db, { activeId:id, workflows, now });
    }
    return { configuredRoles, periods, ...(indexedCounts ? { indexedCounts } : {}) };
  })();
  try {
    slot.value = await slot.pending;
    return fresh(slot.value);
  } catch (error) {
    if (snapshots.get(id) === slot) snapshots.delete(id);
    throw error;
  }
}

module.exports = {
  HOME_WORK,
  homeWorkFacts,
  homeStatistics,
  cachedHomeStatistics,
  cachedHomeStatisticsAsync,
  syncSiblingMetricsAsync,
  drainSiblingSync,
  stopSiblingSync,
  ISSUE_CATEGORIES,
  classifyCheckCategory,
  extractReviewFindings,
};
