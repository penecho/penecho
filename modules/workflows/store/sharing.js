"use strict";
// Taking a Workflow elsewhere and bringing one in.
const path = require("node:path");
const { CHALLENGER_FOLDERS, failure } = require("./rules.js");
const { serializeHelperFile } = require("./read.js");
const { validateBundle } = require("./bundle.js");
const { listWorkflowFiles, readFileSafe } = require("./files.js");

function addSharing(flows) {
  // Offers D: self-contained bundle with every Skill and Challenger copied in.
  function exportBundle(id) {
    const rec = flows.get(id);
    if (!rec) throw failure("NOT_FOUND", `Workflow "${id}" was not found.`, 404);
    if (!rec.valid || !rec.workflow) throw failure("INVALID_WORKFLOW", rec.error || "Workflow is invalid.", 400);
    const wf = rec.workflow;
    const filesMap = new Map(listWorkflowFiles(rec.dir).map(f => [f.path, f.text]));

    const licenseRefs = new Set();
    const noteLicenseRef = helper => {
      const m = String(helper?.license || "").match(/_shared\/licenses\/([A-Za-z0-9._-]+\.txt)/);
      if (m) licenseRefs.add(m[1]);
    };

    for (const step of wf.steps) {
      for (const sid of step.skills) {
        const rel = `skills/${sid}.md`;
        if (!filesMap.has(rel)) {
          const h = flows.resolveHelper(rec.dir, "skill", sid);
          if (!h) throw failure("MISSING_HELPER", `Skill "${sid}" could not be found.`, 400);
          filesMap.set(rel, h.raw || serializeHelperFile(h, "skill"));
          noteLicenseRef(h);
        }
      }
      for (const soid of step.secondOpinions) {
        const rel = `challengers/${soid}.md`;
        if (!CHALLENGER_FOLDERS.some(folder => filesMap.has(`${folder}/${soid}.md`))) {
          const h = flows.resolveHelper(rec.dir, "second-opinion", soid);
          if (!h) throw failure("MISSING_HELPER", `Challenger "${soid}" could not be found.`, 400);
          filesMap.set(rel, h.raw || serializeHelperFile(h, "second-opinion"));
          noteLicenseRef(h);
        }
      }
    }
    for (const licFile of licenseRefs) {
      const rel = `licenses/${licFile}`;
      if (!filesMap.has(rel)) {
        const txt = readFileSafe(path.join(flows.sharedDir, "licenses", licFile));
        if (txt !== null) filesMap.set(rel, txt);
      }
    }
    const files = [...filesMap.entries()]
      .map(([p, text]) => ({ path:p, text }))
      .sort((a, b) => (a.path === "workflow.md" ? -1 : b.path === "workflow.md" ? 1 : a.path.localeCompare(b.path)));
    return {
      format:1,
      id:wf.id,
      version:wf.version,
      files,
    };
  }

  // Offers D: validate + atomic install to market/ or mine/.
  function install(bundle, { to = "market", source = null } = {}) {
    if (to !== "market" && to !== "mine") throw failure("BAD_TARGET", "Install target must be market or mine.", 400);
    const baseDir = to === "market" ? flows.marketDir : flows.mineDir;
    if (!baseDir) throw failure("NO_STORAGE", "Workflow storage is unavailable.", 409);
    const check = validateBundle(bundle);
    if (!check.ok) {
      throw failure("INVALID_BUNDLE", check.errors[0]?.message || "Invalid workflow bundle.", 400, { errors:check.errors });
    }
    const filesToWrite = bundle.files.map(f => ({ path:f.path, text:f.text }));
    if (to === "market" && source && typeof source === "object") {
      filesToWrite.push({
        path:".source.json",
        text:JSON.stringify({
          slug:String(source.slug || bundle.id),
          version:String(source.version || bundle.version),
          sha256:String(source.sha256 || ""),
          installedAt:String(source.installedAt || new Date().toISOString()),
        }, null, 2),
      });
    }
    const targetDir = path.join(baseDir, bundle.id);
    flows.writeFilesAtomically(targetDir, filesToWrite);
    const cfg = flows.loadConfig();
    cfg.workflows[bundle.id] = { ...(cfg.workflows[bundle.id] || {}), enabled:true };
    if (to === "market") flows.updatesMap.delete(bundle.id);
    flows.saveConfig();
    return flows.detail(bundle.id);
  }
  Object.assign(flows, { exportBundle, install });
}

module.exports = { addSharing };
