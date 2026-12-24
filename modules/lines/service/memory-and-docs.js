"use strict";
// The Memory and Docs pages.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const Git = require("../../../packages/platform/git.js");
const { tipsOf } = require("../../projects/branches.js");
const { failure } = require("../../projects/store.js");
const Memory = require("../../projects/memory.js");
const ProjectDocs = require("../../projects/project-docs.js");
const { ARCHIVED } = require("./steps.js");
const { FILE_TRASH, PROJECT_FILE_LINES, RULE_FILES } = require("./names.js");

module.exports = class MemoryAndDocs {
  // ---------- The Memory page ----------
  // Where agents keep their notes on this project. A worktree's notes are filed under its main checkout.
  async memoryFolders(project) {
    const folders = new Set([project.docsPath]);
    for (const code of (project.codePaths || []).filter(Boolean)) {
      folders.add(code);
      const common = await Git.commonDir(code);
      if (path.basename(common) === ".git") folders.add(path.dirname(common));
    }
    return [...folders];
  }
  // The rules agents read in the code folder, and the documents the lines still open are changing.
  async projectFiles(project, { local = true } = {}) {
    const code = this.codePath(project);
    if (!code) return [];
    const rules = local ? RULE_FILES.filter(name => fs.existsSync(path.join(code, name))).map(name => ({ name, path:name, rule:true })) : [];
    if (!await Git.isRepo(code)) return rules;
    const topics = this.store.scan(project, this.folderList(project), { trust:true }).topics;
    const open = topics.filter(t => t.doc.front.branch && !ARCHIVED.has(t.doc.status)).sort((a, b) => b.mtime - a.mtime).slice(0, PROJECT_FILE_LINES);
    const seen = new Set(), tasks = [];
    for (const t of open) {
      const branch = t.doc.front.branch;
      if (seen.has(branch)) continue;
      seen.add(branch);
      tasks.push({ t, base:t.doc.front.base || this.trunkOf(project), branch, paths:null, cacheKey:"" });
    }
    if (!tasks.length) return rules;
    const tips = await tipsOf(code);
    const cache = (this.projectFilesDiffCache ||= new Map());
    const uncached = [];
    for (const task of tasks) {
      const baseTip = tips.get(task.base) || "", branchTip = tips.get(task.branch) || "";
      task.cacheKey = baseTip && branchTip ? `${code}\0${task.base}\0${baseTip}\0${task.branch}\0${branchTip}` : "";
      if (task.cacheKey && cache.has(task.cacheKey)) {
        const hit = cache.get(task.cacheKey);
        cache.delete(task.cacheKey);
        cache.set(task.cacheKey, hit);
        task.paths = hit;
      } else {
        uncached.push(task);
      }
    }
    if (uncached.length) {
      let cursor = 0;
      const worker = async () => {
        while (cursor < uncached.length) {
          const task = uncached[cursor++];
          const changed = await Git.changedPaths(code, task.base, task.branch);
          task.paths = changed;
          if (task.cacheKey) {
            cache.delete(task.cacheKey);
            cache.set(task.cacheKey, changed);
            while (cache.size > 200) cache.delete(cache.keys().next().value);
          }
        }
      };
      await Promise.all(Array.from({ length:Math.min(4, uncached.length) }, worker));
    }
    const docs = [];
    for (const task of tasks) {
      for (const file of task.paths || []) if (/\.(md|markdown)$/i.test(file)) docs.push({ name:path.basename(file), path:file, branch:task.branch, line:task.t.slug });
    }
    return [...rules, ...docs];
  }
  async memoryLists(project, { local = true } = {}) {
    return { agents:local ? this.agentMemory.list(await this.memoryFolders(project)) : [], files:await this.projectFiles(project, { local }) };
  }
  // ---------- The Docs page (PE-1619) ----------
  // MEMORY.md's lines and every project doc with how often agents used them, the agent rule files in the code folder (on this
  // computer only), and what goes in every prompt.
  docsOverview(project, { local = true } = {}) {
    if (project.quickLines || !project.docsPath) throw failure("NO_DOCS", "This has no project docs.", 404);
    const code = local ? this.codePath(project) : "";
    const rules = code ? RULE_FILES.flatMap(name => { try { const stat = fs.statSync(path.join(code, name)); return stat.isFile() ? [{ name, tokens:Math.ceil(stat.size / 4) }] : []; } catch { return []; } }) : [];
    return ProjectDocs.overview(project.docsPath, { memory:project.projectMemory !== false, rules, instructions:project.prompt || "" });
  }
  setDocPrompt(project, { path:rel, on } = {}) {
    if (project.quickLines || !project.docsPath) throw failure("NO_DOCS", "This has no project docs.", 404);
    return { prompt:ProjectDocs.setPrompt(project.docsPath, rel, Boolean(on)) };
  }
  setMemoryKeep(project, { key, on } = {}) {
    if (project.quickLines || !project.docsPath) throw failure("NO_DOCS", "This has no project docs.", 404);
    return { keep:ProjectDocs.setKeep(project.docsPath, key, Boolean(on)) };
  }
  // One MEMORY.md line deleted from the Docs page, through the memory command's own change, so its history can bring it back.
  forgetMemoryLine(project, { text } = {}) {
    if (project.quickLines || !project.docsPath) throw failure("NO_DOCS", "This has no project docs.", 404);
    const line = String(text || "").trim();
    if (!line) throw failure("BAD_LINE", "Say which line to delete.");
    const done = Memory.change(path.join(project.docsPath, "MEMORY.md"), [{ op:"delete", old:line, exact:true }]);
    if (!done.ok) throw failure("MEMORY_REFUSED", String(done.errors?.[0]?.text || "MEMORY.md was not changed.").replace(/^delete: /, ""), 409);
    this.sync(project);
    return { deleted:done.applied.length };
  }
  // A new doc you write yourself: docs/<name>.md with its title, never over one that is there.
  newProjectDoc(project, { title } = {}) {
    if (project.quickLines || !project.docsPath) throw failure("NO_DOCS", "This has no project docs.", 404);
    const name = String(title || "").replace(/[\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name) throw failure("BAD_TITLE", "Give the doc a title.");
    const rel = ProjectDocs.newDocPath(project.docsPath, name), saved = this.store.writeText(project, rel, `# ${name}\n\n`, { createOnly:true });
    this.sync(project);
    return { path:rel, hash:saved.hash, mtime:saved.mtime };
  }
  // A project doc deleted from the Docs page goes to the project's Trash as a file does: Deleted lists it for a week and Restore
  // puts it back. MEMORY.md and the agent rule files are not project docs, so they cannot be deleted here.
  deleteProjectDoc(project, { path:relative } = {}) {
    if (project.quickLines || !project.docsPath) throw failure("NO_DOCS", "This has no project docs.", 404);
    const rel = String(relative || "").replace(/\\/g, "/");
    if (!ProjectDocs.isDocPath(rel)) throw failure("BAD_PATH", "Only a doc in docs/ or runbooks/ can be deleted here.");
    let from;
    try { from = this.store.resolve(project, rel); if (!fs.statSync(from).isFile()) throw new Error("not a file"); } catch { throw failure("NOT_FOUND", "That doc is not there any more.", 404); }
    const id = randomBytes(6).toString("hex"), dir = this.store.resolve(project, `${FILE_TRASH}/${id}`, { forWrite:true }), name = `0-${path.posix.basename(rel)}`;
    fs.mkdirSync(dir, { recursive:true });
    fs.writeFileSync(path.join(dir, "file.json"), JSON.stringify({ v:1, id, title:path.posix.basename(rel), path:rel, deletedAt:Date.now(), files:[{ from:rel, name }], links:[] }, null, 2));
    if (ProjectDocs.settings(project.docsPath).prompt.includes(rel)) ProjectDocs.setPrompt(project.docsPath, rel, false);
    this.changed(project);
    fs.renameSync(from, path.join(dir, name));
    this.sync(project);
    return { ok:true, removed:id };
  }
  async memoryItem(project, { agent, id, file } = {}) {
    if (file) {
      const code = this.codePath(project);
      if (!code || !RULE_FILES.includes(file)) throw failure("NOT_FOUND", "That file is not one of this project's.", 404);
      try { return { name:file, md:fs.readFileSync(path.join(code, file), "utf8") }; } catch { throw failure("NOT_FOUND", "That file is not in the code folder.", 404); }
    }
    const note = this.agentMemory.read(String(agent || ""), String(id || ""), await this.memoryFolders(project));
    if (!note) throw failure("NOT_FOUND", "That note is gone.", 404);
    return note;
  }
};
