"use strict";
// PenEcho's own skills in the folders agents read.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const Git = require("../../../packages/platform/git.js");
const Memory = require("../../projects/memory.js");
const UserSkill = require("../../canvas/draw.js");
const { DROP, MEMORY_EXCLUDES, SKILL_EXCLUDES, SKILL_HOMES, SKILL_KEEP_MS } = require("./names.js");

module.exports = class SkillFiles {
  // ---------- User-level drawing and memory skills ----------
  // Only the one-time migration asks for Git worktrees. Afterwards no project folder is scanned or changed for skills.
  async skillRoots(project) {
    let own = path.join(this.directory, "worktrees");
    try { own = fs.realpathSync(own); } catch { /* None yet. */ }
    const roots = new Set();
    for (const root of await this.conversations.rootsOf(project)) {
      let real; try { real = fs.realpathSync(root); } catch { continue; }
      if (real !== own && !real.startsWith(own + path.sep)) roots.add(real);
    }
    return [...roots];
  }
  canonicalFolder(folder) {
    let resolved = path.resolve(folder || ".");
    try { resolved = fs.realpathSync(folder); } catch { /* May not exist yet. */ }
    return process.platform === "darwin" || process.platform === "win32" ? resolved.toLowerCase() : resolved;
  }
  insideCanonical(child, parent) {
    if (!child || !parent) return false;
    if (child === parent) return true;
    const prefix = parent.endsWith(path.sep) ? parent : parent + path.sep;
    return child.startsWith(prefix);
  }
  sameFolder(a, b) {
    return this.canonicalFolder(a) === this.canonicalFolder(b);
  }
  // Reject symlinked ancestors or escape targets before reading markers, collecting drops, or removing legacy skill directories.
  safeDescendant(root, segments) {
    let realRoot;
    try { realRoot = fs.realpathSync(root); } catch (error) { return { ok:false, missing:error.code === "ENOENT", error }; }
    const canonRoot = process.platform === "darwin" || process.platform === "win32" ? realRoot.toLowerCase() : realRoot;
    let cur = realRoot;
    for (const seg of segments) {
      cur = path.join(cur, seg);
      let stat;
      try { stat = fs.lstatSync(cur); } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return { ok:true, exists:false, path:cur };
        return { ok:false, error };
      }
      if (stat.isSymbolicLink()) return { ok:false, symlink:true, path:cur };
    }
    let realCur;
    try { realCur = fs.realpathSync(cur); } catch (error) { return { ok:false, error }; }
    const canonCur = process.platform === "darwin" || process.platform === "win32" ? realCur.toLowerCase() : realCur;
    if (!this.insideCanonical(canonCur, canonRoot)) return { ok:false, escaped:true, path:cur };
    return { ok:true, exists:true, path:cur, realPath:realCur };
  }
  removeSkillFrom(root, { docsPath = "" } = {}) {
    let failed = false;
    for (const home of SKILL_HOMES) {
      const parts = home.split("/");
      const check = this.safeDescendant(root, [...parts, F.SKILL_NAME, "SKILL.md"]);
      if (!check.ok) { if (!check.missing) failed = true; continue; }
      if (!check.exists) continue;
      let now = "";
      try { now = fs.readFileSync(check.path, "utf8"); } catch { failed = true; continue; }
      if (!now.includes(F.SKILL_MARK)) continue;
      const dirCheck = this.safeDescendant(root, [...parts, F.SKILL_NAME]);
      if (!dirCheck.ok || !dirCheck.exists) { failed = true; continue; }
      try {
        fs.rmSync(dirCheck.path, { recursive:true, force:true });
        for (const parentParts of [parts, [parts[0]]]) {
          const parent = this.safeDescendant(root, parentParts);
          if (!parent.ok || !parent.exists) break;
          try { fs.rmdirSync(parent.path); } catch { break; }
        }
      } catch { failed = true; }
    }
    const dropCheck = this.safeDescendant(root, DROP);
    if (!dropCheck.ok) { if (!dropCheck.missing) failed = true; }
    else if (dropCheck.exists) {
      try {
        for (const entry of fs.readdirSync(dropCheck.path, { withFileTypes:true })) {
          if (entry.name.endsWith(".error.txt") && !entry.isSymbolicLink() && entry.isFile()) {
            fs.rmSync(path.join(dropCheck.path, entry.name), { force:true });
          }
        }
      } catch { failed = true; }
      try { fs.rmdirSync(dropCheck.path); } catch { /* A file that was not collected stays. */ }
      // The docs folder's .penecho holds the memory command and other agent tools and is never removed.
      if (!docsPath || !this.sameFolder(root, docsPath)) {
        const dotCheck = this.safeDescendant(root, [DROP[0]]);
        if (dotCheck.ok && dotCheck.exists) { try { fs.rmdirSync(dotCheck.path); } catch { /* Not empty, or not ours. */ } }
      }
    }
    return !failed;
  }
  excludeSkill(root, on) { return this.excludeLines(root, SKILL_EXCLUDES, on); }
  async excludeFile(root) {
    const found = await Git.git(root, ["rev-parse", "--git-path", "info/exclude"]);
    if (!found.ok) return "";
    const file = path.resolve(root, found.stdout.trim());
    const common = await Git.commonDir(root).catch(() => "");
    if (!common) return "";
    let realCommon;
    try { realCommon = fs.realpathSync(common); } catch { return ""; }
    const canonCommon = process.platform === "darwin" || process.platform === "win32" ? realCommon.toLowerCase() : realCommon;
    const infoDir = path.dirname(file);
    try {
      const infoStat = fs.lstatSync(infoDir);
      if (infoStat.isSymbolicLink()) return "";
      const realInfo = fs.realpathSync(infoDir);
      const canonInfo = process.platform === "darwin" || process.platform === "win32" ? realInfo.toLowerCase() : realInfo;
      if (!this.insideCanonical(canonInfo, canonCommon)) return "";
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    try {
      if (fs.lstatSync(file).isSymbolicLink()) return "";
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return file;
  }
  async excludeLines(root, lines, on) {
    const file = await this.excludeFile(root);
    if (!file) return;
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch (error) {
      if (error.code !== "ENOENT") throw error;
      /* Git has not made one yet. */
    }
    const eol = /\r\n/.test(text) ? "\r\n" : "\n";
    const header = lines[0], patterns = new Set(lines.slice(1));
    const rawLines = text ? text.split(/\r?\n/) : [];
    const kept = [];
    let inBlock = false;
    // Remove only patterns inside a PenEcho-marked block, preserving matching hand-maintained rules elsewhere.
    for (const line of rawLines) {
      if (line === header) { inBlock = true; continue; }
      if (inBlock) {
        if (patterns.has(line)) continue;
        inBlock = false;
      }
      kept.push(line);
    }
    while (kept.length && kept[kept.length - 1] === "") kept.pop();
    const rest = kept.join(eol);
    const next = on ? `${rest ? `${rest}${eol}` : ""}${lines.join(eol)}${eol}` : rest ? `${rest}${eol}` : "";
    if (next !== text) { fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, next); }
  }
  removeMemorySkillFrom(root) {
    let failed = false;
    for (const home of SKILL_HOMES) {
      const parts = home.split("/");
      const check = this.safeDescendant(root, [...parts, Memory.SKILL_NAME, "SKILL.md"]);
      if (!check.ok) { if (!check.missing) failed = true; continue; }
      if (!check.exists) continue;
      let now = "";
      try { now = fs.readFileSync(check.path, "utf8"); } catch { failed = true; continue; }
      if (!now.includes(Memory.SKILL_MARK)) continue;
      const dirCheck = this.safeDescendant(root, [...parts, Memory.SKILL_NAME]);
      if (!dirCheck.ok || !dirCheck.exists) { failed = true; continue; }
      try {
        fs.rmSync(dirCheck.path, { recursive:true, force:true });
        for (const parentParts of [parts, [parts[0]]]) {
          const parent = this.safeDescendant(root, parentParts);
          if (!parent.ok || !parent.exists) break;
          try { fs.rmdirSync(parent.path); } catch { break; }
        }
      } catch { failed = true; }
    }
    return !failed;
  }
  // Decide which non-archived project owns a candidate root so migration never steals another project's drops or skills.
  async ownerOfRoot(root) {
    const projects = this.store.projects.filter(p => !p.archived);
    const where = this.canonicalFolder(root);
    let best = null, depth = -1, ambiguous = false;
    for (const p of projects) {
      for (const base of [p.docsPath, ...(p.codePaths || [])]) {
        const b = this.canonicalFolder(base);
        if (!this.insideCanonical(where, b)) continue;
        if (b.length > depth) { best = p; depth = b.length; ambiguous = false; }
        else if (b.length === depth && best && best.id !== p.id) ambiguous = true;
      }
    }
    if (ambiguous) return { owner:null, ambiguous:true };
    if (best) return { owner:best, ambiguous:false };
    const common = await Git.commonDir(root).catch(() => "");
    if (!common) return { owner:null, ambiguous:false };
    const canonCommon = this.canonicalFolder(common);
    const matches = [];
    for (const p of projects) {
      let claimed = false;
      for (const code of p.codePaths || []) {
        const c = await Git.commonDir(code).catch(() => "");
        if (c && this.canonicalFolder(c) === canonCommon) { claimed = true; break; }
      }
      if (claimed) matches.push(p);
    }
    if (matches.length > 1) return { owner:null, ambiguous:true };
    return { owner:matches[0] || null, ambiguous:false };
  }
  async legacySkillRoots(project) {
    const roots = new Set([project.docsPath, ...project.codePaths, ...(project.canvasSkillFolders || []), ...(project.memorySkillFolders || [])].filter(Boolean));
    for (const root of await this.skillRoots(project).catch(() => [])) roots.add(root);
    return [...roots];
  }
  hasLegacySkillFiles(root, { drawing = false, memory = false } = {}) {
    if (drawing) {
      for (const home of SKILL_HOMES) {
        const check = this.safeDescendant(root, [...home.split("/"), F.SKILL_NAME, "SKILL.md"]);
        if (check.ok && check.exists) {
          try { if (fs.readFileSync(check.path, "utf8").includes(F.SKILL_MARK)) return true; } catch { return true; }
        }
      }
      const drop = this.safeDescendant(root, DROP);
      if (drop.ok && drop.exists) return true;
    }
    if (memory) {
      for (const home of SKILL_HOMES) {
        const check = this.safeDescendant(root, [...home.split("/"), Memory.SKILL_NAME, "SKILL.md"]);
        if (check.ok && check.exists) {
          try { if (fs.readFileSync(check.path, "utf8").includes(Memory.SKILL_MARK)) return true; } catch { return true; }
        }
      }
    }
    return false;
  }
  async migrateLegacySkills(project, { force = false, forceDrawing = false } = {}) {
    if (!this.home) return;
    const inflight = this.migratingSkills.get(project.id);
    if (inflight) return inflight;
    const run = this._migrateLegacySkills(project, { force, forceDrawing }).finally(() => {
      if (this.migratingSkills.get(project.id) === run) this.migratingSkills.delete(project.id);
    });
    this.migratingSkills.set(project.id, run);
    return run;
  }
  async _migrateLegacySkills(project, { force = false, forceDrawing = false } = {}) {
    if (project.skillsMigrated === 1 && !(project.canvasSkillFolders || []).length && !(project.memorySkillFolders || []).length) return;
    if (!force && Date.now() < (this.migrationRetryAt.get(project.id) || 0)) return;
    // Cut over in two steps: verify the replacement is installed before retiring any old copy.
    // Only explicit Drawing enable (forceDrawing) clears a user's global Drawing uninstall opt-out.
    let canvasReady = !project.canvasSkill;
    if (project.canvasSkill) {
      try { canvasReady = Boolean(UserSkill.installUserSkill(this.home, { force:forceDrawing }).installed); } catch { canvasReady = false; }
    }
    let memoryReady = project.memorySkill === false || project.projectMemory === false;
    if (!memoryReady) {
      try { memoryReady = Boolean(Memory.installUserSkill(this.home, [this.store.file]).installed); } catch { memoryReady = false; }
    }
    const candidates = await this.legacySkillRoots(project);
    const ownedRoots = [], skippedRoots = [];
    for (const root of candidates) {
      const claim = await this.ownerOfRoot(root);
      if (claim.ambiguous || (claim.owner && claim.owner.id !== project.id)) { skippedRoots.push(root); continue; }
      ownedRoots.push(root);
    }
    const failedCanvasRoots = new Set(), failedMemoryRoots = new Set();
    if (!canvasReady) {
      for (const root of (project.canvasSkillFolders || []).length ? project.canvasSkillFolders : ownedRoots) failedCanvasRoots.add(root);
    } else {
      // Valid pending drawings move into the docs folder with collision-safe names before drop folders can disappear.
      const collected = await this.collectDrawings(project, { now:true, roots:ownedRoots, force:true, uniqueFallback:true });
      for (const root of collected.failedRoots) failedCanvasRoots.add(root);
    }
    if (!memoryReady) {
      for (const root of (project.memorySkillFolders || []).length ? project.memorySkillFolders : ownedRoots) failedMemoryRoots.add(root);
    }
    // Worktrees of different projects can share one info/exclude. Keep memory-tool ignores for any docs Git root,
    // and keep drawing/memory skill ignores if a skipped sibling worktree still holds legacy skill or drop files.
    const docsExcludes = [], protectedDrawingExcludes = [], protectedMemoryExcludes = [];
    for (const other of this.store.projects) {
      const top = await Git.git(other.docsPath, ["rev-parse", "--show-toplevel"]).catch(() => ({ ok:false }));
      if (!top.ok || !this.sameFolder(top.stdout.trim(), other.docsPath)) continue;
      const file = await this.excludeFile(other.docsPath).catch(() => "");
      if (file && !docsExcludes.some(kept => this.sameFolder(kept, file))) docsExcludes.push(file);
    }
    for (const skipped of skippedRoots) {
      const file = await this.excludeFile(skipped).catch(() => "");
      if (!file) continue;
      if (this.hasLegacySkillFiles(skipped, { drawing:true }) && !protectedDrawingExcludes.some(kept => this.sameFolder(kept, file))) protectedDrawingExcludes.push(file);
      if (this.hasLegacySkillFiles(skipped, { memory:true }) && !protectedMemoryExcludes.some(kept => this.sameFolder(kept, file))) protectedMemoryExcludes.push(file);
    }
    for (const root of ownedRoots) {
      let stat;
      try { stat = fs.statSync(root); } catch (error) {
        if (error.code !== "ENOENT") {
          if (canvasReady) failedCanvasRoots.add(root);
          if (memoryReady) failedMemoryRoots.add(root);
        }
        continue;
      }
      if (!stat.isDirectory()) continue;
      const exclude = await this.excludeFile(root).catch(() => "");
      if (canvasReady && !failedCanvasRoots.has(root)) {
        try { if (!this.removeSkillFrom(root, { docsPath:project.docsPath })) failedCanvasRoots.add(root); } catch { failedCanvasRoots.add(root); }
        const keepDrawExclude = Boolean(exclude && protectedDrawingExcludes.some(kept => this.sameFolder(kept, exclude)));
        if (!keepDrawExclude) { try { await this.excludeSkill(root, false); } catch { failedCanvasRoots.add(root); } }
      }
      if (memoryReady) {
        try { if (!this.removeMemorySkillFrom(root)) failedMemoryRoots.add(root); } catch { failedMemoryRoots.add(root); }
        const keepMemExclude = Boolean(exclude && (docsExcludes.some(kept => this.sameFolder(kept, exclude)) || protectedMemoryExcludes.some(kept => this.sameFolder(kept, exclude))));
        if (!keepMemExclude) { try { await this.excludeLines(root, MEMORY_EXCLUDES, false); } catch { failedMemoryRoots.add(root); } }
      }
    }
    project.canvasSkillFolders = [...failedCanvasRoots];
    project.memorySkillFolders = [...failedMemoryRoots];
    if (canvasReady && memoryReady && !failedCanvasRoots.size && !failedMemoryRoots.size) {
      project.skillsMigrated = 1;
      this.migrationRetryAt.delete(project.id);
    } else {
      project.skillsMigrated = 0;
      this.migrationRetryAt.set(project.id, Date.now() + SKILL_KEEP_MS);
    }
    this.store.save();
  }
  async addSkill(project) {
    if (this.home) UserSkill.installUserSkill(this.home, { force:true });
    // The persisted switch and the new skill are live before migration retires any legacy copy.
    project.canvasSkill = true; project.offerSkill = false;
    this.store.save();
    await this.migrateLegacySkills(project, { force:true, forceDrawing:true });
    this.sync(project);
    return { folders:(project.canvasSkillFolders || []).length };
  }
  async removeSkill(project) {
    project.canvasSkill = false; project.offerSkill = false;
    this.store.save();
    await this.migrateLegacySkills(project, { force:true });
    this.sync(project);
  }
  async keepSkill(project) {
    if (!this.home || !project.canvasSkill || Date.now() - (this.skillKept.get(project.id) || 0) < SKILL_KEEP_MS) return;
    this.skillKept.set(project.id, Date.now());
    UserSkill.installUserSkill(this.home, { force:false });
  }
  drawingSkillInstalled() {
    if (!this.home) return false;
    const stamp = UserSkill.userSkillPlaces(this.home).map(file => {
      try {
        const stat = fs.statSync(file, { throwIfNoEntry:false });
        return stat ? `${stat.ino}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}` : "";
      } catch { return "err"; }
    }).join("|");
    if (this._userSkillCache?.home === this.home && this._userSkillCache.stamp === stamp) return this._userSkillCache.installed;
    const installed = UserSkill.userSkillStatus(this.home).installed;
    this._userSkillCache = { home:this.home, stamp, installed };
    return installed;
  }
  offerSkillFor(project) {
    return Boolean(project.offerSkill) && !this.drawingSkillInstalled();
  }
  async keepMemorySkill(project, { now = false } = {}) {
    if (!this.home || project.memorySkill === false || project.projectMemory === false) return [];
    if (!now && Date.now() - (this.memoryKept.get(project.id) || 0) < SKILL_KEEP_MS) return [];
    this.memoryKept.set(project.id, Date.now());
    Memory.installUserSkill(this.home, [this.store.file]);
    return [];
  }
  async addMemorySkill(project) {
    if (this.home) Memory.installUserSkill(this.home, [this.store.file]);
    // The offline helper reads projects.json, so enable it there before removing the old skill copies.
    project.memorySkill = true;
    this.store.save();
    await this.migrateLegacySkills(project, { force:true });
    this.sync(project);
    return { folders:(project.memorySkillFolders || []).length };
  }
  async memorySwitched(project) {
    if (this.home && project.projectMemory !== false && project.memorySkill !== false) Memory.installUserSkill(this.home, [this.store.file]);
    await this.migrateLegacySkills(project, { force:true });
    this.store.save();
  }
  async removeMemorySkill(project) {
    project.memorySkill = false;
    this.store.save();
    await this.migrateLegacySkills(project, { force:true });
    this.sync(project);
  }
};
