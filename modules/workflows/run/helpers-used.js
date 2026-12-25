"use strict";
// The helpers a step had, for its row and its Helpers tab.

// An agent chooses a workflow only by its marker (Workflows.listSays); reading a workflow file never chooses one.
// After NAME_CALLS tool calls without a marker the Line stops showing "Choosing a workflow"; a later marker still counts.
const NAME_CALLS = 3;
// ---------- The helpers a step had, for its row and its Helpers tab ----------
// A step's Skills and challengers are the ones its prompt gave (resolveStepHelpers), read once per workflow record. PenEcho only knows a
// Skill was given; what it changed is what the agent said in its hidden `helper` line, kept in the Work's file (service.js closeDetail) and
// shown only for a Skill really given. A checking step's findings are read from its own result, tagged [P0] to [P3] by the review rules.
const helperKey = value => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const helperCache = new WeakMap();
function givenHelpersOf(wfStore, wfRec, stepDef) {
  if (!wfRec || typeof wfStore?.resolveStepHelpers !== "function" || !(stepDef.skills?.length || stepDef.challengers?.length || stepDef.secondOpinions?.length)) return null;
  let byStep = helperCache.get(wfRec);
  // Frozen runs can share a catalog record and step id but have different helpers.
  if (!byStep) helperCache.set(wfRec, byStep = new WeakMap());
  if (!byStep.has(stepDef)) {
    let got = null;
    try { got = wfStore.resolveStepHelpers(wfRec, stepDef); } catch { got = null; }
    const view = list => (list || []).map(h => {
      const desc = String(h.description || "").replace(/\s+/g, " ").trim().slice(0, 220);
      return { id:String(h.id || ""), name:String(h.name || h.id || ""), ...(desc ? { description:desc } : {}) };
    }).filter(h => h.name);
    byStep.set(stepDef, got ? { skills:view(got.skills), opinions:view(got.secondOpinions) } : null);
  }
  return byStep.get(stepDef);
}
function stepHelpersView(wfStore, wfRec, stepDef, det) {
  const given = givenHelpersOf(wfStore, wfRec, stepDef);
  if (!given || (!given.skills.length && !given.opinions.length)) return null;
  const notes = [];
  if (given.skills.length && det?.front?.["helper notes"]) {
    let said = [];
    try { said = JSON.parse(String(det.front["helper notes"])); } catch { said = []; }
    for (const n of Array.isArray(said) ? said : []) {
      const key = helperKey(n?.name), text = String(n?.text || "").replace(/\s+/g, " ").trim().slice(0, 200);
      const skill = key && text ? given.skills.find(h => helperKey(h.name) === key || helperKey(h.id) === key) : null;
      if (skill && !notes.some(x => x.id === skill.id && x.name === skill.name)) notes.push({ id:skill.id, name:skill.name, text });
    }
  }
  return { skills:given.skills, opinions:given.opinions, ...(notes.length ? { notes } : {}) };
}

module.exports = { NAME_CALLS, helperKey, givenHelpersOf, stepHelpersView };
