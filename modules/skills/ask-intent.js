"use strict";
// Unified ask classification spine (ask-intent.js):
// Single cached entry point for playbook classification (`classify`) and workflow step kind (`kind`),
// shared across route preview, Line lifecycle, Autopilot summary, Challenger try, Orchestrator routing,
// and visual/taste checks. Works cleanly with or without SQLite (`cloudOnly` mode).

const T = require("../../packages/language/helper-text.js");
const { classifyPlaybook } = require("./playbooks.js");
const { jobKind, canonicalKind } = require("../../packages/language/job-kind.js");

const LRU_MAX = 256;

const PLAYBOOK_TO_JOB_KIND = {
  feature:"build",
  fix:"build",
  design:"design",
  slides:"design",
  research:"research",
  data:"research",
  document:"write",
  learning:"write",
};

function createAskIntent({ playbooks = null, helperDb = null } = {}) {
  const cache = new Map();

  function cacheKey(op, text, { make = null, files = [], usual = "", semantic = true, note = false } = {}) {
    const fileKey = Array.isArray(files)
      ? files.map(f => String(f?.name || f?.path || f || "").toLowerCase()).sort().join(",")
      : "";
    const makeKey = make?.kind ? `${make.kind}:${make.sub || ""}:${make.canvas ? 1 : 0}` : "";
    const pbVer = typeof playbooks?.version === "function" ? playbooks.version() : 0;
    const dbHash = helperDb?.sourceHash ? helperDb.sourceHash() : "";
    const modelId = semantic && helperDb?.semanticModelId ? helperDb.semanticModelId() : "";
    return `${op}|${pbVer}|${dbHash}|${modelId}|${semantic ? 1 : 0}|${note ? 1 : 0}|${usual}|${makeKey}|${fileKey}|${String(text || "").slice(0, T.SLICE_MAX)}`;
  }

  function lruGet(key) {
    if (!cache.has(key)) return undefined;
    const val = cache.get(key);
    cache.delete(key);
    cache.set(key, val);
    return val;
  }

  function lruSet(key, val) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, val);
    if (cache.size > LRU_MAX) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
    return val;
  }

  // Classify an ask into its Auto Playbook + substance/negation metadata.
  // When `semantic: false` is passed, output is strictly deterministic (unaffected by optional pack toggle).
  function classify(text, { make = null, files = [], usual = "", semantic = true, note = false } = {}) {
    const key = cacheKey("cls", text, { make, files, usual, semantic, note });
    const hit = lruGet(key);
    if (hit) return hit;

    let result;
    if (helperDb?.classify) {
      const out = helperDb.classify({ text, make, files, usual, note, semantic });
      result = out.classified;
    } else {
      const q = T.prepareQuery(text, { files, make, note });
      if (!q.substance.ok) {
        result = {
          id:"general",
          name:"General task",
          kind:"any",
          baseKind:"plan",
          scope:"light",
          formsLine:false,
          touchesUi:false,
          hasPdf:false,
          hasSheet:false,
          hasCanvas:false,
          facts:{ paper:false, finance:false, figures:false, factcheck:false },
          from:[],
          substance:q.substance,
          negatesCode:q.negatesCode,
          promotedByDb:false,
          promotedBySemantic:false,
        };
      } else {
        const classifyInput = q.negatesCode ? (q.positiveFolded || q.cleanedText) : q.cleanedText;
        const fn = playbooks?.classifyPlaybook || classifyPlaybook;
        let cls = fn(classifyInput, { make, files, usual });
        if (q.negatesCode && (cls.id === "feature" || cls.id === "fix")) {
          cls = { ...cls, id:"general", name:"General task", kind:"any", baseKind:"plan", formsLine:false };
        }
        result = {
          ...cls,
          substance:q.substance,
          negatesCode:q.negatesCode,
          promotedByDb:false,
          promotedBySemantic:false,
        };
      }
    }
    return lruSet(key, result);
  }

  // Resolve canonical 6-way workflow step kind (`plan`, `research`, `design`, `build`, `check`, `write`):
  // 1. Pure lexical/multilingual `jobKind()` on the ask words alone (without `usual`).
  // 2. If words yielded no kind and `helperDb` is present, fall back to SQLite playbook exemplar promotion.
  // 3. Only then apply the project's `usual` habit.
  function kind(text, { make = null, files = [], usual = "", semantic = false } = {}) {
    const key = cacheKey("kind", text, { make, files, usual, semantic });
    const hit = lruGet(key);
    if (hit) return hit;

    const direct = jobKind(text, { make, usual:"" });
    if (direct.kind) return lruSet(key, direct);

    if (helperDb?.classify) {
      const cls = classify(text, { make, files, usual:"", semantic });
      if (cls.promotedByDb && PLAYBOOK_TO_JOB_KIND[cls.id]) {
        const mapped = PLAYBOOK_TO_JOB_KIND[cls.id];
        return lruSet(key, {
          kind:mapped,
          from:[...(cls.from || []), `playbook: ${cls.id}`].slice(0, 3),
          scores:direct.scores,
          promotedByDb:true,
        });
      }
    }

    const withUsual = usual ? jobKind(text, { make, usual:canonicalKind(usual) || usual }) : direct;
    return lruSet(key, withUsual);
  }

  function clear() {
    cache.clear();
  }

  return { classify, kind, clear };
}

module.exports = { createAskIntent, PLAYBOOK_TO_JOB_KIND };
