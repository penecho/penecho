"use strict";
// Making, changing and removing a Workflow.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const { BLANK_DESCRIPTION, BUNDLE_FILE_MAX_BYTES, BUNDLE_MAX_BYTES, BUNDLE_PATH_RE, HELPER_ID_RE, ID_RE, STEP_ID_RE, failure } = require("./rules.js");
const { parse, parseHelperFile } = require("./read.js");
const { bundledChallengerFiles, listWorkflowFiles } = require("./files.js");

function addEditing(flows) {
  function detail(id) {
    const rec = flows.get(id);
    if (!rec) throw failure("NOT_FOUND", `Workflow "${id}" was not found.`, 404);
    const wf = rec.workflow;
    const files = listWorkflowFiles(rec.dir);
    const fullSteps = (wf?.steps || []).map(s => ({
      ...s,
      when:s.when?.raw || "always",
      disabledChallengers:flows.disabledChallengers(rec, s),
      agent:String(rec.stepAgents?.[s.id]?.agent || ""),
    }));
    return {
      workflow:{
        ...flows.viewOf(rec),
        summary:wf?.summary || "",
        maxWorks:wf?.maxWorks || fullSteps.length || 1,
        blocks:wf?.blocks || [],
        stepAgents:rec.stepAgents || {},
        next:wf?.next || [],
        errors:rec.errors,
        steps:fullSteps,
        files,
      },
    };
  }

  function uniqueMineId(baseName) {
    const existing = new Set(flows.loadAll().map(r => r.id));
    let base = String(baseName || "workflow")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56);
    if (base.length < 2) base = "my-workflow";
    if (!existing.has(base)) return base;
    for (let n = 2; n < 999; n++) {
      const candidate = `${base.slice(0, 58)}-${n}`;
      if (!existing.has(candidate)) return candidate;
    }
    return `workflow-${Date.now()}`;
  }

  function blankWorkflowMd(id, name) {
    return [
      "---",
      "format: 1",
      `id: ${id}`,
      `name: ${name}`,
      "version: 1.0.0",
      `description: ${BLANK_DESCRIPTION}`,
      "not for: Requests better handled by another workflow or a plain Task.",
      "author: You",
      "max works: 2",
      "---",
      "",
      `# ${name}`,
      "",
      "One or two sentences for people.",
      "",
      "## Step 1 · Do the work",
      "- id: work",
      "- type: normal",
      "- role: coding",
      "",
      "Complete the person's request clearly and verify the result.",
      "",
    ].join("\n");
  }

  function writeFilesAtomically(targetDir, files) {
    const parent = path.dirname(targetDir);
    fs.mkdirSync(parent, { recursive:true });
    const base = path.basename(targetDir);
    const tmpDir = path.join(parent, `.tmp-${base}-${process.pid}-${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive:true });
    try {
      for (const f of files) {
        const dest = path.join(tmpDir, f.path);
        fs.mkdirSync(path.dirname(dest), { recursive:true });
        fs.writeFileSync(dest, f.text, "utf8");
      }
      const backupDir = fs.existsSync(targetDir) ? path.join(parent, `.bak-${base}-${process.pid}-${Date.now()}`) : "";
      if (backupDir) fs.renameSync(targetDir, backupDir);
      try {
        fs.renameSync(tmpDir, targetDir);
      } catch (err) {
        if (backupDir && !fs.existsSync(targetDir)) fs.renameSync(backupDir, targetDir);
        throw err;
      }
      if (backupDir) fs.rmSync(backupDir, { recursive:true, force:true });
    } catch (err) {
      fs.rmSync(tmpDir, { recursive:true, force:true });
      throw err;
    }
    flows.invalidateCache(targetDir);
  }

  function create({ from = "blank", name = "" } = {}) {
    if (!flows.mineDir) throw failure("NO_STORAGE", "Workflow storage is unavailable.", 409);
    const cleanName = String(name || "").trim().slice(0, 40) || "New workflow";
    const id = uniqueMineId(cleanName);
    let files;
    if (!from || from === "blank") {
      files = [{ path:"workflow.md", text:blankWorkflowMd(id, cleanName) }];
    } else {
      const src = flows.get(from);
      if (!src) throw failure("NOT_FOUND", `Workflow "${from}" was not found.`, 404);
      files = listWorkflowFiles(src.dir).map(f => {
        if (f.path !== "workflow.md") return { ...f };
        let updated = F.setFront(f.text, { id, name:cleanName });
        updated = updated.replace(/^#\s+.+$/m, `# ${cleanName}`);
        return { path:"workflow.md", text:updated };
      });
    }
    const targetDir = path.join(flows.mineDir, id);
    writeFilesAtomically(targetDir, files);
    const cfg = flows.loadConfig();
    cfg.workflows[id] = { ...(cfg.workflows[id] || {}), enabled:true };
    flows.saveConfig();
    return detail(id);
  }

  function save(id, { files } = {}) {
    if (!flows.mineDir) throw failure("NO_STORAGE", "Workflow storage is unavailable.", 409);
    const cleanId = String(id || "").trim();
    if (!ID_RE.test(cleanId)) {
      throw failure("INVALID_WORKFLOW", "Invalid workflow id.", 400, { errors:[{ path:"workflow.md", key:"id", message:"Invalid workflow id." }] });
    }
    if (!Array.isArray(files) || !files.length) {
      throw failure("INVALID_WORKFLOW", "files array is required.", 400, { errors:[{ path:"workflow.md", key:"files", message:"files array is required." }] });
    }
    const errors = [];
    const seen = new Set();
    const skillFiles = new Map();
    let wfText = null;
    let totalBytes = 0;

    for (const f of files) {
      if (!f || typeof f.path !== "string" || typeof f.text !== "string") {
        errors.push({ path:"", key:"files", message:"Each file must have string path and text." });
        continue;
      }
      if (!BUNDLE_PATH_RE.test(f.path)) {
        errors.push({ path:f.path, key:"path", message:`File path "${f.path}" is not allowed.` });
        continue;
      }
      if (f.path.includes("\0") || f.text.includes("\0")) {
        errors.push({ path:f.path, key:"encoding", message:"Files must not contain NUL bytes." });
        continue;
      }
      if (seen.has(f.path)) {
        errors.push({ path:f.path, key:"path", message:`Duplicate file path "${f.path}".` });
        continue;
      }
      seen.add(f.path);
      const b = Buffer.byteLength(f.text, "utf8");
      if (b > BUNDLE_FILE_MAX_BYTES) {
        errors.push({ path:f.path, key:"size", message:`File "${f.path}" exceeds 64 KB.` });
        continue;
      }
      totalBytes += b;
      if (f.path === "workflow.md") wfText = f.text;
      else if (f.path.startsWith("skills/")) skillFiles.set(path.posix.basename(f.path, ".md"), f.text);
    }
    if (totalBytes > BUNDLE_MAX_BYTES) errors.push({ path:"", key:"size", message:"Total size exceeds 512 KB." });
    if (wfText === null) errors.push({ path:"workflow.md", key:"workflow.md", message:"workflow.md is required." });

    if (wfText !== null) {
      const soFiles = bundledChallengerFiles(files);
      const parsed = parse(wfText, {
        expectedId:cleanId,
        resolveSkill:sid => skillFiles.has(sid) ? parseHelperFile(skillFiles.get(sid), { kind:"skill", expectedId:sid }) : flows.resolveHelper("", "skill", sid),
        resolveSecondOpinion:soid => soFiles.has(soid) ? parseHelperFile(soFiles.get(soid), { kind:"second-opinion", expectedId:soid }) : flows.resolveHelper("", "second-opinion", soid),
      });
      errors.push(...parsed.errors);
    }
    if (errors.length) {
      throw failure("INVALID_WORKFLOW", errors[0].message, 400, { errors });
    }
    writeFilesAtomically(path.join(flows.mineDir, cleanId), files);
    flows.version += 1;
    return detail(cleanId);
  }

  function patch(id, body = {}) {
    const rec = flows.get(id);
    if (!rec) throw failure("NOT_FOUND", `Workflow "${id}" was not found.`, 404);
    const cfg = flows.loadConfig();
    const cur = { ...(cfg.workflows[rec.id] || {}) };
    if (body.enabled !== undefined) {
      const want = Boolean(body.enabled);
      if (want && !rec.valid) {
        throw failure("INVALID_WORKFLOW", rec.error || "Cannot enable an invalid workflow.", 400);
      }
      cur.enabled = want;
    }
    if (body.steps && typeof body.steps === "object" && !Array.isArray(body.steps)) {
      const nextSteps = { ...(cur.steps || {}) };
      for (const [stepId, conf] of Object.entries(body.steps)) {
        if (!STEP_ID_RE.test(stepId)) continue;
        const next = { ...nextSteps[stepId] };
        if (conf?.agent !== undefined || conf === null) {
          const agent = String(conf?.agent || "").trim();
          if (agent) next.agent = agent;
          else delete next.agent;
        }
        if (conf?.disabledChallengers !== undefined) {
          const ids = conf.disabledChallengers;
          if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !HELPER_ID_RE.test(id))) {
            throw failure("BAD_CHALLENGERS", "disabledChallengers must be an array of challenger IDs.", 400);
          }
          if (ids.length) next.disabledChallengers = [...new Set(ids)];
          else delete next.disabledChallengers;
        }
        if (Object.keys(next).length) nextSteps[stepId] = next;
        else delete nextSteps[stepId];
      }
      cur.steps = nextSteps;
    }
    cfg.workflows[rec.id] = cur;
    flows.saveConfig();
    return { workflow:flows.viewOf(flows.get(rec.id)), ...flows.snapshot() };
  }

  function remove(id) {
    const rec = flows.get(id);
    if (!rec) throw failure("NOT_FOUND", `Workflow "${id}" was not found.`, 404);
    if (rec.source === "shipped") {
      throw failure("CANNOT_REMOVE_SHIPPED", "Shipped workflows cannot be removed; disable it instead.", 400);
    }
    fs.rmSync(rec.dir, { recursive:true, force:true });
    flows.invalidateCache(rec.dir);
    const cfg = flows.loadConfig();
    if (!flows.get(id)) {
      delete cfg.workflows[id];
      cfg.order = cfg.order.filter(x => x !== id);
    }
    flows.saveConfig();
    return flows.snapshot();
  }

  function restore(id) {
    const rec = flows.get(id);
    if (!rec || !rec.customised) {
      throw failure("NOT_CUSTOMISED", `Workflow "${id}" has no customised copy to restore.`, 404);
    }
    const minePath = path.join(flows.mineDir, rec.id);
    fs.rmSync(minePath, { recursive:true, force:true });
    flows.invalidateCache(minePath);
    flows.version += 1;
    return flows.snapshot();
  }
  Object.assign(flows, { detail, writeFilesAtomically, create, save, patch, remove, restore });
}

module.exports = { addEditing };
