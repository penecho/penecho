"use strict";
// The Workflows a project can use, written in its folder.
const fs = require("node:fs");
const path = require("node:path");
const Challengers = require("../../skills/challengers.js");
const { ALL_FILE } = require("./rules.js");
const { activeFileContent, allFileContent } = require("./says.js");
const { readDirSafe, readFileSafe, writeAtomic } = require("./files.js");

function addInProject(flows) {
  function resolveStepHelpers(wfRecord, step, opts = null) {
    const stepSkills = (step.skills || []).map(sid => flows.resolveHelper(wfRecord.dir, "skill", sid)).filter(Boolean);
    const soIds = [...new Set([...(step.challengers || []), ...(step.secondOpinions || [])])];
    const stepSO = [];
    const disabled = flows.disabledChallengers(wfRecord, step);
    for (const soid of soIds) {
      if (disabled.includes(soid)) continue;
      if (String(soid || "").trim().toLowerCase() === "memory" && opts?.project) {
        const composed = Challengers.composeMemoryChallenger(opts.project, {
          store:opts.store || null,
          ...(opts.maxChars ? { maxChars:opts.maxChars } : {}),
        });
        if (composed) {
          stepSO.push({
            id:composed.id,
            name:composed.name,
            source:"dynamic",
            dynamic:true,
            rulesCount:composed.rulesCount,
            brief:composed.brief,
            text:composed.brief,
          });
        }
        continue;
      }
      const resolved = flows.resolveHelper(wfRecord.dir, "second-opinion", soid);
      if (resolved) stepSO.push(resolved);
    }
    return { skills:stepSkills, secondOpinions:stepSO };
  }

  // Writes <docsPath>/.penecho/workflows/<id>.md (brief-common.md decision #1).
  function syncActiveForProject(docsPath, onlyId = "") {
    if (!docsPath) return;
    const activeDir = path.join(docsPath, ".penecho", "workflows");
    const all = flows.loadAll();
    const targets = onlyId ? all.filter(r => r.id === onlyId) : all;
    const enabledIds = new Set();
    for (const rec of targets) {
      if (!rec.valid || !rec.enabled || !rec.workflow) continue;
      if (!onlyId && rec.workflow.auto === false) continue;
      enabledIds.add(rec.id);
      const step1 = rec.workflow.steps[0];
      const step1Skills = step1 ? resolveStepHelpers(rec, step1).skills : [];
      const content = activeFileContent(rec.workflow, step1Skills, { market:rec.source === "market" });
      const file = path.join(activeDir, `${rec.id}.md`);
      const prev = readFileSafe(file);
      if (prev !== content) {
        try { writeAtomic(file, content); } catch { /* Docs folder may be read-only. */ }
      }
    }
    if (!onlyId) {
      const content = allFileContent(all.map(flows.viewOf)), file = path.join(activeDir, ALL_FILE);
      if (content && readFileSafe(file) !== content) {
        try { writeAtomic(file, content); } catch { /* Docs folder may be read-only. */ }
      }
      if (content) enabledIds.add(ALL_FILE.slice(0, -3));
    }
    if (!onlyId && fs.existsSync(activeDir)) {
      for (const ent of readDirSafe(activeDir)) {
        if (!ent.isFile() || !ent.name.endsWith(".md")) continue;
        const id = ent.name.slice(0, -3);
        if (!enabledIds.has(id)) {
          try { fs.unlinkSync(path.join(activeDir, ent.name)); } catch { /* Ignore. */ }
        }
      }
    }
  }

  function setUpdates(updates = {}) {
    flows.updatesMap = new Map();
    if (updates && typeof updates === "object") {
      for (const [id, info] of Object.entries(updates)) {
        if (info) flows.updatesMap.set(id, typeof info === "string" ? { version:info } : info);
      }
    }
    flows.version += 1;
    flows.allCache = null;
  }

  function getUpdates() {
    return Object.fromEntries(flows.updatesMap.entries());
  }
  Object.assign(flows, { resolveStepHelpers, syncActiveForProject, setUpdates, getUpdates });
}

module.exports = { addInProject };
