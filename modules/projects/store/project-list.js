"use strict";
// The list of projects: making, opening, changing and forgetting one.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../format.js");
const Memory = require("../memory.js");
const L = require("../layout.js");
const { failure } = require("../../../packages/platform/failure.js");
const { COLORS, MY_CANVASES, MY_CANVASES_ID, QUICK_LINES, QUICK_LINES_ID, clip } = require("./names.js");
const { lstatOf, writeAtomic } = require("./write-whole.js");
const { containsFolder, insideFolder, isProjectFolder, projectFolder, registeredFolder, sameFolder } = require("./folders.js");
const { installToolDocs } = require("./tool-docs.js");

module.exports = class ProjectList {
  // Canvases that belong to no project live in an ordinary project of their own, made the first time one is needed.
  // It is never archived or removed, so there is always somewhere for a Canvas to be.
  myCanvases({ create = true } = {}) {
    let project = this.projects.find(p => p.myCanvases);
    if (project || !create) return project || null;
    const docsPath = path.join(this.docsBase, MY_CANVASES);
    project = fs.existsSync(docsPath) && fs.readdirSync(docsPath).length ? this.importFolder({ docsPath }) : this.create({ name:MY_CANVASES, docsPath });
    Object.assign(project, { myCanvases:true, archived:false, pinned:false, offerSkill:false });
    delete project.archivedAt;
    this.save();
    return project;
  }
  // Standalone Lines started without a project live in PenEcho's own state directory
  // (like Claude's ~/.claude and Codex's ~/.codex), separate from ~/Documents and My Canvases.
  // Created lazily on first use; never archived or removed.
  quickLinesPath() {
    return path.join(this.directory, QUICK_LINES_ID);
  }
  quickLines({ create = true } = {}) {
    let project = this.projects.find(p => p.quickLines);
    if (project) {
      if (project.quickLines === true && project.name === "Quick Lines") project.name = QUICK_LINES;
      return project;
    }
    if (!create) return null;
    const docsPath = this.quickLinesPath();
    const existing = this.projectAt(docsPath);
    project = existing || this.initializeProject({ name:QUICK_LINES, docsPath, skipMemory:true });
    if (project.name === "Quick Lines") project.name = QUICK_LINES;
    if (!existing) {
      let maxSeq = 0;
      for (const dir of [L.LINES, `${L.ARCHIVE}/${L.LINES}`]) {
        try {
          for (const name of fs.readdirSync(path.join(docsPath, dir))) {
            if (!name.endsWith(".md") || name.endsWith(".tasks.md")) continue;
            const id = F.splitFront(fs.readFileSync(path.join(docsPath, dir, name), "utf8")).front.id || "";
            const m = /^QL-(\d+)$/.exec(id);
            if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
          }
        } catch { /* Folder not created yet. */ }
      }
      if (maxSeq >= (project.seq || 1)) project.seq = maxSeq + 1;
    }
    Object.assign(project, {
      quickLines:true, archived:false, pinned:false, offerSkill:false,
      follow:false, projectMemory:false, projectTopics:false, prefix:"QL",
    });
    delete project.archivedAt;
    this.save();
    return project;
  }
  get(id) {
    const project = id === MY_CANVASES_ID ? this.myCanvases({ create:false })
      : id === QUICK_LINES_ID ? this.quickLines({ create:false })
      : this.projects.find(p => p.id === id);
    if (!project) throw failure("NOT_FOUND", "This project is not in PenEcho any more.", 404);
    return project;
  }
  checkFolder(value, label) {
    const folder = String(value || "").trim().replace(/^~(?=$|[\\/])/, () => os.homedir());
    if (!path.isAbsolute(folder)) throw failure("BAD_FOLDER", `${label} must be a full path.`);
    return path.resolve(folder);
  }
  // One code folder can be in several projects: each keeps its own lines, and a conversation there is filed in one of them.
  checkCodeFolder(codePath, { docsPath = null } = {}) {
    const code = this.checkFolder(codePath, "The code folder");
    if (docsPath && sameFolder(projectFolder(code), projectFolder(this.checkFolder(docsPath, "The docs folder")))) throw failure("BAD_FOLDER", "Choose a docs folder that is not the code folder itself. A subfolder such as docs/penecho works.");
    return code;
  }
  create({ name, docsPath, codePath }) {
    if (!clip(name, 80).trim()) throw failure("BAD_NAME", "Give the project a name.");
    const docs = this.checkNewFolder(docsPath);
    return this.initializeProject({ name, docsPath:docs, codePath });
  }
  projectAt(docs) {
    const real = projectFolder(docs);
    const fold = folder => (process.platform === "darwin" || process.platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder));
    return this.projects.find(p => {
      const entry = registeredFolder(p.docsPath);
      if (!entry) return false;
      if (entry.resolved && sameFolder(entry.root, real)) return true;
      return fold(entry.root) === fold(real) || fold(p.docsPath) === fold(docs);
    });
  }
  checkProjectLocation(docs) {
    const real = projectFolder(docs);
    const fold = folder => (process.platform === "darwin" || process.platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder));
    for (const project of this.projects) {
      const entry = registeredFolder(project.docsPath);
      if (!entry) continue;
      const { root, resolved } = entry;
      if ((resolved && sameFolder(root, real)) || fold(root) === fold(real) || fold(project.docsPath) === fold(docs)) throw failure("PROJECT_EXISTS", `This folder already belongs to the project “${project.name}”. Open that project, or use “Open existing docs folder”.`, 409);
      if ((resolved && containsFolder(root, real)) || insideFolder(root, real) || insideFolder(project.docsPath, docs)) throw failure("PROJECT_OVERLAP", `This folder is inside the project “${project.name}”. Choose an empty folder outside existing PenEcho projects.`, 409);
      if ((resolved && containsFolder(real, root)) || insideFolder(real, root) || insideFolder(docs, project.docsPath)) throw failure("PROJECT_OVERLAP", `This folder contains the project “${project.name}”. Choose an empty folder outside existing PenEcho projects.`, 409);
    }
    // Also protect projects not in this computer's registry, and the selected ancestry when a link points outside it.
    for (const start of new Set([docs, real])) {
      for (let at = start; ; at = path.dirname(at)) {
        if (isProjectFolder(at)) throw failure("PROJECT_OVERLAP", "This folder is already part of a PenEcho project. Choose an empty folder outside it, or use “Open existing docs folder” to open that project.", 409);
        if (path.dirname(at) === at) break;
      }
    }
  }
  checkNewFolder(value) {
    const docs = this.checkFolder(value, "The docs folder");
    this.checkProjectLocation(docs);
    if (fs.existsSync(docs) && fs.readdirSync(docs).length) throw failure("FOLDER_NOT_EMPTY", "This docs folder is not empty. Choose an empty folder or a new folder path. To reopen a PenEcho project, use “Open existing docs folder”.", 409);
    return docs;
  }
  // Only Cloud restoration calls this, after checking the empty destination and downloading its files.
  // It is not a creation option and is never selected by request JSON.
  restoreDownloadedProject({ name, docsPath }) {
    const docs = this.checkFolder(docsPath, "The docs folder");
    return this.initializeProject({ name, docsPath:docs });
  }
  // Internal registration for an already-staged, promoted docs folder (examples.js).
  // Rejects existing or overlapping registered projects (and project ancestors) so an ordinary user project can never be adopted.
  registerPreparedProject({ name, docsPath, codePath, skipMemory = false, save = true }) {
    const title = clip(name, 80).trim();
    if (!title) throw failure("BAD_NAME", "Give the project a name.");
    const docs = this.checkFolder(docsPath, "The docs folder");
    const stat = lstatOf(docs);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw failure("BAD_FOLDER", "That docs folder does not exist.");
    const existing = this.projectAt(docs);
    if (existing) throw failure("PROJECT_EXISTS", `This folder already belongs to the project “${existing.name}”.`, 409);
    const real = projectFolder(docs);
    const fold = folder => (process.platform === "darwin" || process.platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder));
    for (const project of this.projects) {
      const entry = registeredFolder(project.docsPath);
      if (!entry) continue;
      const { root, resolved } = entry;
      if ((resolved && sameFolder(root, real)) || fold(root) === fold(real) || fold(project.docsPath) === fold(docs)) {
        throw failure("PROJECT_EXISTS", `This folder already belongs to the project “${project.name}”.`, 409);
      }
      if ((resolved && containsFolder(root, real)) || insideFolder(root, real) || insideFolder(project.docsPath, docs)) {
        throw failure("PROJECT_OVERLAP", `This folder is inside the project “${project.name}”.`, 409);
      }
      if ((resolved && containsFolder(real, root)) || insideFolder(real, root) || insideFolder(docs, project.docsPath)) {
        throw failure("PROJECT_OVERLAP", `This folder contains the project “${project.name}”.`, 409);
      }
    }
    for (const start of new Set([docs, real])) {
      for (let at = path.dirname(start); ; at = path.dirname(at)) {
        if (isProjectFolder(at)) throw failure("PROJECT_OVERLAP", "This folder is inside an existing PenEcho project.", 409);
        if (path.dirname(at) === at) break;
      }
    }
    const code = codePath ? this.checkCodeFolder(codePath, { docsPath:docs }) : null;
    if (code) {
      const codeStat = lstatOf(code);
      if (!codeStat || codeStat.isSymbolicLink() || !codeStat.isDirectory()) throw failure("BAD_FOLDER", "That code folder does not exist.");
    }
    return this.initializeProject({ name:title, docsPath:docs, codePath:code, skipMemory, save });
  }
  initializeProject({ name, docsPath, codePath, skipMemory = false, save = true }) {
    const title = clip(name, 80).trim();
    if (!title) throw failure("BAD_NAME", "Give the project a name.");
    const docs = this.checkFolder(docsPath, "The docs folder");
    if (fs.existsSync(docs) && !fs.statSync(docs).isDirectory()) throw failure("BAD_FOLDER", "The docs folder path is a file.");
    const existing = this.projectAt(docs);
    if (existing) return existing;
    const code = codePath ? this.checkCodeFolder(codePath, { docsPath:docs }) : null;
    // A new folder, or one with no Lines in it yet, starts in today's layout. One made by an older PenEcho is moved when it is opened.
    const fresh = L.versionOf(docs) === L.VERSION;
    for (const folder of fresh ? (skipMemory ? [L.LINES, L.WORKS, L.FILES] : [L.LINES, L.WORKS, L.TOPICS, L.FILES]) : [L.FILES]) fs.mkdirSync(path.join(docs, folder), { recursive:true });
    if (fresh && !L.readState(docs)) L.markVersion(docs, L.VERSION);
    // An existing folder is adopted as it is. Nothing already there is overwritten.
    const prefix = (title.match(/[A-Za-z0-9]/g) || ["T"]).slice(0, 2).join("").toUpperCase().padEnd(2, "T");
    const memory = path.join(docs, "MEMORY.md");
    if (!skipMemory && !fs.existsSync(memory)) writeAtomic(memory, Memory.initialMemory(title, prefix, L.versionOf(docs)));
    installToolDocs(docs, { skipMemory, uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
    const project = {
      id:`p${crypto.randomBytes(6).toString("hex")}`, name:title, color:COLORS[this.projects.length % COLORS.length], docsPath:docs, codePaths:code ? [code] : [],
      pinned:false, createdAt:Date.now(), lastOpenedAt:Date.now(), prefix, seq:1, defaultAgent:"", roles:{}, autoWake:true, offerSkill:true,
    };
    this.projects.unshift(project);
    if (save) this.save();
    return project;
  }
  // A docs folder PenEcho made before, on this computer or another, comes back as it was: its name, its code folder
  // if that is here, and Topic ids that carry on after the last one. A folder that was never a project is refused.
  importFolder({ docsPath }) {
    const docs = this.checkFolder(docsPath, "The docs folder");
    if (!fs.existsSync(docs) || !fs.statSync(docs).isDirectory()) throw failure("BAD_FOLDER", "That docs folder does not exist.");
    const existing = this.projectAt(docs);
    if (existing) { if (existing.archived) this.update(existing.id, { archived:false }); return existing; }
    const read = name => { try { return fs.readFileSync(path.join(docs, name), "utf8"); } catch { return ""; } };
    const field = (text, key) => F.splitFront(text).front[key] || "";
    // Lines are in lines/ and archive/lines/, or in topics/ in a folder an older PenEcho made.
    let topicFiles = [];
    for (const dir of L.versionOf(docs) === 1 ? [L.TOPICS] : [L.LINES, `${L.ARCHIVE}/${L.LINES}`]) {
      try { topicFiles.push(...fs.readdirSync(path.join(docs, dir)).filter(f => f.endsWith(".md") && !f.endsWith(".tasks.md")).map(f => `${dir}/${f}`)); } catch { /* Not there. */ }
    }
    const readme = read("README.md"), memory = read("MEMORY.md");
    const name = field(readme, "project") || field(memory, "project");
    if (!name && !topicFiles.length) throw failure("NOT_PROJECT", "This folder is not a PenEcho docs folder. Choose the folder that holds MEMORY.md and lines, or create a new project.");
    const isFolder = folder => { try { return path.isAbsolute(folder) && fs.statSync(folder).isDirectory(); } catch { return false; } };
    const ids = {}, codes = {};
    for (const file of topicFiles.slice(0, this.maxEntries)) {
      const text = read(file), id = field(text, "id").match(/^([A-Z0-9]+)-(\d+)$/), code = field(text, "code");
      if (id) ids[id[1]] = Math.max(ids[id[1]] || 0, Number(id[2]));
      if (code) codes[code] = (codes[code] || 0) + 1;
    }
    // The README says which code folder the project had; older folders only say it in their Topics.
    const named = field(readme, "code");
    const code = [named !== "none" && named, ...Object.keys(codes).sort((a, b) => codes[b] - codes[a])].find(folder => folder && folder !== docs && isFolder(folder));
    const project = this.initializeProject({ name:name || path.basename(docs), docsPath:docs, codePath:code || undefined });
    const prefix = Object.keys(ids).sort((a, b) => ids[b] - ids[a])[0];
    if (prefix) { project.prefix = prefix; project.seq = ids[prefix] + 1; this.save(); }
    return project;
  }
  setFavorite(project, file, on) {
    const kept = (project.favoriteFiles || []).filter(f => f !== file);
    project.favoriteFiles = on ? [file, ...kept].slice(0, 2000) : kept;
  }
  // A renamed file stays a favourite under its new name.
  moveFavorite(project, from, to) {
    if (!project.favoriteFiles?.includes(from)) return;
    project.favoriteFiles = project.favoriteFiles.map(f => (f === from ? to : f));
    this.save();
  }
  update(id, patch) {
    const project = this.get(id);
    if (project.quickLines && patch.docsPath) throw failure("KEPT", "Quick Tasks stays where it is.");
    if (project.quickLines && (patch.codePath || patch.addCodePath)) throw failure("KEPT", "Quick Tasks is for standalone Tasks without a project. Move a Task to a project to link a code folder.");
    // Validate folder changes before touching the in-memory project, not just before saving it.
    const nextDocs = patch.docsPath ? this.checkFolder(patch.docsPath, "The docs folder") : project.docsPath;
    if (patch.docsPath && (!fs.existsSync(nextDocs) || !fs.statSync(nextDocs).isDirectory())) throw failure("BAD_FOLDER", "That docs folder does not exist.");
    let nextCode;
    const same = (a, b) => { try { return sameFolder(projectFolder(a), projectFolder(b)); } catch { return path.resolve(a) === path.resolve(b); } };
    if (patch.codePath !== undefined && patch.codePath) nextCode = this.checkCodeFolder(patch.codePath, { docsPath:nextDocs });
    // Another code folder for the same project: its own tree on the home. One already in this project is refused; one in another project is welcome.
    let addCode = null, removeCode = null;
    if (patch.addCodePath) {
      addCode = this.checkCodeFolder(patch.addCodePath, { docsPath:nextDocs });
      if ((project.codePaths || []).some(existing => same(existing, addCode))) throw failure("CODE_FOLDER_IN_USE", "This code folder is already in this project.", 409);
      if ((project.codePaths || []).length >= 12) throw failure("TOO_MANY", "A project holds at most 12 code folders.", 409);
    }
    if (patch.removeCodePath) {
      removeCode = (project.codePaths || []).find(existing => same(existing, String(patch.removeCodePath))) || null;
      if (!removeCode) throw failure("NOT_FOUND", "That code folder is not in this project.", 404);
    }
    if (nextCode && (project.codePaths || []).slice(1).some(existing => same(existing, nextCode))) throw failure("CODE_FOLDER_IN_USE", "This code folder is already in this project.", 409);
    else if (patch.docsPath && patch.codePath === undefined) {
      const docsReal = projectFolder(nextDocs);
      for (const existing of project.codePaths || []) {
        let existingReal;
        try { existingReal = projectFolder(existing); } catch { continue; }
        if (sameFolder(existingReal, docsReal)) throw failure("BAD_FOLDER", "Choose a docs folder that is not the code folder itself. A subfolder such as docs/penecho works.");
      }
    }
    if (typeof patch.name === "string" && patch.name.trim()) project.name = clip(patch.name, 80).trim();
    if (typeof patch.pinned === "boolean") project.pinned = patch.pinned;
    // Archived: out of the sidebar and the Canvas, folders untouched, back with Restore.
    if (project.myCanvases && patch.archived === true) throw failure("KEPT", "My Canvases stays where it is. It cannot be archived.");
    if (project.quickLines && patch.archived === true) throw failure("KEPT", "Quick Tasks stays where it is. It cannot be archived.");
    if (typeof patch.archived === "boolean" && patch.archived !== Boolean(project.archived)) { project.archived = patch.archived; if (patch.archived) { project.pinned = false; project.archivedAt = Date.now(); } else delete project.archivedAt; }
    if (typeof patch.autoWake === "boolean") project.autoWake = patch.autoWake;
    // Project memory (MEMORY.md) and Topics (topics/, understanding.md): on unless switched off in the project's settings.
    if (typeof patch.projectMemory === "boolean") project.projectMemory = patch.projectMemory;
    if (typeof patch.projectTopics === "boolean") project.projectTopics = patch.projectTopics;
    // Standing instructions from the person, added to every agent prompt in this project (like AGENTS.md or CLAUDE.md).
    if (typeof patch.prompt === "string") project.prompt = clip(patch.prompt.replace(/\r\n?/g, "\n").trim(), 12000);
    if (typeof patch.offerSkill === "boolean") project.offerSkill = patch.offerSkill;
    if (typeof patch.follow === "boolean" && !project.quickLines) { if (patch.follow && project.follow === false) project.followSince = Date.now(); project.follow = patch.follow; }
    if (typeof patch.defaultAgent === "string") project.defaultAgent = clip(patch.defaultAgent, 40);
    // The order you dragged the lines into on the map, and whether the map follows it or the time each line started.
    if (Array.isArray(patch.lineOrder)) project.lineOrder = patch.lineOrder.slice(0, 1000).map(id => clip(id, 160)).filter(Boolean);
    if (["time", "mine", "topic"].includes(patch.lineSort)) project.lineSort = patch.lineSort;
    // Favourite files on Canvases & files: one is starred or unstarred at a time, so two pages starring at once keep both.
    if (patch.favorite && typeof patch.favorite.path === "string" && patch.favorite.path.trim()) this.setFavorite(project, clip(patch.favorite.path, 400), Boolean(patch.favorite.on));
    if (patch.roles && typeof patch.roles === "object") project.roles = Object.fromEntries(Object.entries(patch.roles).slice(0, 12).map(([k, v]) => [clip(k, 40), clip(v, 60)]));
    if (patch.opened) project.lastOpenedAt = Date.now();
    if (patch.codePath !== undefined) {
      // The first code folder changes; any others stay. Cleared, the next one becomes the first.
      const prevCode = (project.codePaths || [])[0] || "", rest = (project.codePaths || []).slice(1), nextList = patch.codePath ? [nextCode, ...rest] : rest;
      const unchanged = !prevCode && !nextCode ? true : Boolean(prevCode && nextCode && same(prevCode, nextCode));
      project.codePaths = nextList;
      project.followSince = Date.now();
      if (!unchanged) project.synced = false;
    }
    if (addCode) { project.codePaths = [...(project.codePaths || []), addCode]; project.followSince = Date.now(); }
    if (removeCode) project.codePaths = (project.codePaths || []).filter(existing => existing !== removeCode);
    if (patch.docsPath) project.docsPath = nextDocs;
    this.save();
    return project;
  }
  forget(id) {
    const project = this.get(id);
    if (project.myCanvases) throw failure("KEPT", "My Canvases stays where it is. It cannot be removed.");
    if (project.quickLines) throw failure("KEPT", "Quick Tasks stays where it is. It cannot be removed.");
    this.projects = this.projects.filter(p => p.id !== project.id);
    this.save();
  }
};
