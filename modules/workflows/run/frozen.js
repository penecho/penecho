"use strict";
// The workflow as it was when a run began. A run keeps to it, whatever is edited since.
const fs = require("node:fs");
const L = require("../../projects/layout.js");
const Workflows = require("../workflows.js");

function frozenDefPath(slug, run) {
  return `${L.worksDir(slug)}/wf-run-${Number(run) || 1}.md`;
}
// Write-once definition freeze (createOnly) so mid-run workflow edits never shift active steps or loops.
// Pass overwrite: true only when switching workflows on the same run (the agent replacing PenEcho's soft pick, or a Step 1 handover).
function freezeWorkflowDefinition(service, project, slug, run, wfRec, { overwrite = false } = {}) {
  const raw = String(wfRec?.workflow?.raw || "").trim();
  if (!service?.store || !project || !slug || !raw) return;
  const rel = frozenDefPath(slug, run);
  if (!overwrite && service.store.exists(project, rel)) return;
  try {
    service.store.writeText(project, rel, `${raw}\n`);
  } catch { /* Best effort if docs dir is read-only. */ }
}
function removeFrozenWorkflowDefinition(service, project, slug, run) {
  if (!service?.store || !project || !slug || !(Number(run) > 0)) return;
  const rel = frozenDefPath(slug, run);
  if (!service.store.exists(project, rel)) return;
  try {
    const file = service.store.resolve(project, rel, { forWrite:true });
    fs.rmSync(file, { force:true });
    service.store.cache?.delete?.(file);
  } catch { /* Best effort if docs dir is read-only. */ }
}
function readFrozenWorkflow(service, project, slug, run, expectedId = "") {
  if (!service?.store || !project || !slug) return null;
  const rel = frozenDefPath(slug, run);
  if (!service.store.exists(project, rel)) return null;
  try {
    const raw = service.store.readText(project, rel).text;
    const parsed = Workflows.parse(raw);
    const wf = parsed?.workflow || null;
    const want = String(expectedId || "").trim();
    if (wf && want && String(wf.id || "").trim() !== want) return null;
    return wf;
  } catch {
    return null;
  }
}

module.exports = { frozenDefPath, freezeWorkflowDefinition, removeFrozenWorkflowDefinition, readFrozenWorkflow };
