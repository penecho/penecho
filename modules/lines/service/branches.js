"use strict";
// The code folders of a Line and their branches.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const Git = require("../../../packages/platform/git.js");
const { tipsOf } = require("../../projects/branches.js");
const { failure, clip } = require("../../projects/store.js");
const { TRUNK_MS, gitRefsSig, noCheckout } = require("./git-state.js");
const { singleFlight } = require("./state-inputs.js");
const { offMainDoc } = require("./steps.js");
const { CLOCK_SLACK_MS } = require("./names.js");

module.exports = class Branches {
  codePath(project) { return project.codePaths[0] || null; }
  // ---------- More than one code folder ----------
  // A project may hold several code folders, each with its own trunk, branches and tree on the home. The first folder is the project
  // itself, so a project with one folder works as it always did. Another folder is seen through a stand-in (inFolder) that shares the
  // project's id, name and files but whose code is that folder and whose Git caches are its own (gitId).
  folderMatch(project, folder) {
    if (!folder) return "";
    const fold = p => {
      const s = String(p);
      if (path.isAbsolute(s)) {
        const cache = (this._foldCache ||= new Map());
        let hit = cache.get(s);
        if (hit === undefined) {
          if (cache.size >= 4096) cache.clear();
          const r = path.resolve(s);
          hit = process.platform === "darwin" || process.platform === "win32" ? r.toLowerCase() : r;
          cache.set(s, hit);
        }
        return hit;
      }
      const r = path.resolve(s);
      return process.platform === "darwin" || process.platform === "win32" ? r.toLowerCase() : r;
    };
    const want = fold(folder);
    const list = (project.gitOf || project).codePaths || [];
    if (!list.length) return "";
    const cpCache = (this._codePathsFolded ||= new WeakMap());
    let prepared = cpCache.get(list);
    if (!prepared || prepared.len !== list.length || prepared.raw.some((v, i) => v !== list[i])) {
      const sorted = [...list].filter(Boolean).sort((a, b) => b.length - a.length);
      prepared = {
        len:list.length,
        raw:list.slice(),
        items:sorted.map(c => { const f = fold(c); return { c, f, prefix:f.endsWith(path.sep) ? f : f + path.sep }; }),
      };
      cpCache.set(list, prepared);
    }
    // A folder inside another is matched first, so a conversation there belongs to the inner one.
    for (const item of prepared.items) if (want === item.f || want.startsWith(item.prefix)) return item.c;
    return "";
  }
  // The code folder a line belongs to: the one its file names, or else the first.
  folderOfDoc(project, doc) { return this.folderMatch(project, (doc?.front || doc || {}).code) || this.codePath(project.gitOf || project); }
  inFolder(project, folder) {
    const base = project.gitOf || project, match = this.folderMatch(base, folder);
    if (!match || match === this.codePath(base)) return base;
    const views = (this.folderViews ||= new Map()), key = `${base.id}\0${match}`;
    let view = views.get(key);
    if (!view || view.gitOf !== base) {
      const own = { codePaths:[match], folderKey:match, gitOf:base }, mine = k => k === "trunkCache";
      view = new Proxy(base, {
        get:(t, k) => (Object.hasOwn(own, k) ? own[k] : Reflect.get(t, k)),
        has:(t, k) => Object.hasOwn(own, k) || Reflect.has(t, k),
        set:(t, k, v) => (mine(k) ? (own[k] = v, true) : Reflect.set(t, k, v)),
        defineProperty:(t, k, d) => (mine(k) ? (own[k] = d.value, true) : Reflect.defineProperty(t, k, d)),
        deleteProperty:(t, k) => (mine(k) ? (delete own[k], true) : Reflect.deleteProperty(t, k)),
      });
      views.set(key, view);
    }
    return view;
  }
  lineGit(project, doc) { return this.inFolder(project, this.folderOfDoc(project, doc)); }
  // Every code folder's stand-in, the project itself first.
  folderGits(project) { const base = project.gitOf || project; return [base, ...(base.codePaths || []).slice(1).filter(Boolean).map(f => this.inFolder(base, f)).filter(v => v !== base)]; }
  // A project with more than one code folder: each folder's own trunk and branches, the first being the project's own.
  foldersOf(project) {
    if ((project.codePaths || []).length < 2) return {};
    return { folders:this.folderGits(project).map(g => { const code = this.codePath(g); return { path:code, name:path.basename(code) || code, trunk:this.trunkOf(g), here:this.hereOf(g), git:g.trunkCache?.git, branches:this.branchCache.get(this.gitId(g))?.tree || {} }; }) };
  }
  gitId(project) { return project.folderKey ? `${project.id}\0${project.folderKey}` : project.id; }
  // Cached, because this is asked on every poll and Git is comparatively slow. Without Git, or before a first commit, there are no branches, so the line down the page is simply the project.
  trunkOf(project) {
    const known = project.trunkCache;
    if (known?.git) return known.name;
    return known || !this.codePath(project) ? project.name || "Project" : "main";
  }
  hasBranches(project) { return Boolean(project.trunkCache?.git); }
  // The trunk is the project's main branch, so checking out another branch in the code folder moves nothing on the home (PE-520).
  // Only a repository with no main, master or remote default follows the folder. `here` is what the folder has checked out: new lines start there.
  async refreshTrunk(project) {
    const code = this.codePath(project), git = Boolean(code && await Git.isRepo(code) && await Git.hasCommits(code));
    const [here, found] = git ? await Promise.all([Git.currentBranch(code), Git.defaultBranch(code)]) : ["", { name:"", heads:null }];
    const name = git ? found.name || here || "main" : project.name || "Project";
    const prev = project.trunkCache;
    const next = { name, git, here, fixed:Boolean(found.name), heads:found.heads, headsKey:found.heads ? [...found.heads].join("\n") : "" };
    Object.defineProperty(project, "trunkCache", { value:next, enumerable:false, writable:true, configurable:true });
    this.trunkLooks.set(this.gitId(project), { code, sig:gitRefsSig(code), at:Date.now() });
    if (prev && (prev.git !== next.git || prev.name !== next.name || prev.here !== next.here || prev.headsKey !== next.headsKey)) {
      this.branchCache.delete(this.gitId(project));
      if (prev.git !== next.git) this.conversations?.rootsCache?.delete(project.id);
      this.onChange?.(project.id);
    }
    return name;
  }
  // Background readers share one immutable snapshot per repository. Explicit
  // operations still ask Git directly. A changed signature never waits for or
  // adopts an older in-flight result, even across code-folder changes.
  async watchedTips(project) {
    const code = this.codePath(project), id = this.gitId(project);
    const sig = gitRefsSig(code), cached = this.tipSnapshots.get(id);
    if (sig && cached?.code === code && cached.sig === sig && Date.now() - cached.at < TRUNK_MS) return cached.promise;
    const entry = { code, sig, at:Date.now(), promise:tipsOf(code) };
    this.tipSnapshots.set(id, entry);
    let tips;
    try { return tips = await entry.promise; }
    finally {
      if (!tips?.size && this.tipSnapshots.get(id) === entry) this.tipSnapshots.delete(id);
    }
  }
  async resetCodeFolder(project) {
    // Every folder's caches go, including those of a folder no longer linked, and its stand-in with them.
    const mine = key => key === project.id || key.startsWith(`${project.id}\0`);
    for (const cache of [this.trunkLooks, this.tipSnapshots, this.branchCache, this.gitRounds]) for (const key of [...cache.keys()]) if (mine(key)) cache.delete(key);
    for (const key of [...(this.folderViews?.keys() || [])]) if (mine(key)) this.folderViews.delete(key);
    const prefix = `${project.id}/`;
    for (const key of this.gitCache.keys()) if (key.startsWith(prefix)) this.gitCache.delete(key);
    this.conversations?.rootsCache?.delete(project.id);
    delete project.trunkCache;
    // Each folder asks Git on its own, so all of them at once: one after another, every folder a project has added made saving wait longer.
    const [, name] = await Promise.all([Promise.all(this.folderGits(project).slice(1).map(other => this.refreshTrunk(other).catch(() => {}))), this.refreshTrunk(project)]);
    return name;
  }
  // The look every 3 s asks Git again only when the repository's own files say a branch or the checkout moved, or TRUNK_MS went by:
  // asking each time ran four git commands for every project with code, about 14 a second while nothing changed.
  async watchTrunk(project) {
    if (!project.folderKey) for (const other of this.folderGits(project).slice(1)) await this.watchTrunk(other).catch(() => {});
    const code = this.codePath(project);
    if (!code && project.trunkCache && !project.trunkCache.git) return this.trunkOf(project);
    const sig = gitRefsSig(code), seen = this.trunkLooks.get(this.gitId(project));
    const id = this.gitId(project), unchanged = project.trunkCache && seen?.code === code && seen.sig === sig;
    if (unchanged && Date.now() - seen.at < TRUNK_MS) return this.trunkOf(project);
    const running = this.trunkRefreshes.get(id);
    if (running && (running.code !== code || running.sig !== sig)) {
      await running.catch(() => {});
      return this.watchTrunk(project);
    }
    const refresh = singleFlight(this.trunkRefreshes, id, async () => {
      const name = await this.refreshTrunk(project);
      this.trunkLooks.set(id, { code, sig, at:Date.now() });
      return name;
    });
    refresh.sig = sig;
    refresh.code = code;
    if (!unchanged) return refresh;
    refresh.catch(() => {});
    return this.trunkOf(project);
  }
  hereOf(project) { return project.trunkCache?.here || ""; }
  // Only the implicit base of a new Task may reuse the watcher observation.
  // Check HEAD again even on a warm hit. Explicit placements still ask Git.
  async checkoutBranch(project) {
    const code = this.codePath(project), known = project.trunkCache, seen = this.trunkLooks.get(this.gitId(project));
    if (known && seen && seen.code === code && Date.now() - seen.at < TRUNK_MS &&
        !process.env.GIT_DIR && !process.env.GIT_WORK_TREE && !process.env.GIT_COMMON_DIR) {
      if (!known.git && !seen.sig && noCheckout(code)) return null;
      const head = "ref: refs/heads/" + known.here;
      if (known.git && known.here && seen.sig?.startsWith(head + "|") &&
          gitRefsSig(code, { headOnly:true }) === head) return known.here;
    }
    return await Git.isRepo(code) ? await Git.currentBranch(code) || null : null;
  }
  // What the home is drawn from besides the files, so a checkout or a new or deleted branch is seen at once.
  trunkKey(project) {
    const one = view => { const known = view.trunkCache; return `${known?.git ? 1 : 0}\u0003${this.trunkOf(view)}\u0003${known?.here || ""}\u0003${known?.headsKey || ""}`; };
    return project.folderKey || (project.codePaths || []).length < 2 ? one(project) : this.folderGits(project).map(view => `${view.folderKey || ""}\u0004${one(view)}\u0004${this.branchCache.get(this.gitId(view))?.sig || ""}`).join("\u0005");
  }
  // The branch a line is on: the one its file names, or else the one the code folder was on when it began, which its file keeps as base.
  // What is checked out now never moves a line. A branch gone from Git leaves its lines on the trunk.
  lineBranch(project, doc) {
    const known = this.lineGit(project, doc).trunkCache;
    if (known?.git === false) return "";
    if (doc.front.branch) return doc.front.branch;
    const began = doc.front["new branch from"] || offMainDoc(doc) ? "" : String(doc.front.base || "");
    return began && known?.heads?.has(began) ? began : "";
  }
  // What the home's box can offer: every branch not merged yet.
  async branchChoices(project, folder = "") {
    const g = this.inFolder(project, folder), trunk = await this.refreshTrunk(g);
    return { trunk, branches:this.hasBranches(g) ? await Git.unmergedBranches(this.codePath(g), trunk) : [] };
  }
  // What the box chose: a branch that is there already, or a new one starting from a branch. Neither means your folder, on the branch checked out there.
  async chosenBranch(project, { branch, newFrom } = {}) {
    const code = this.codePath(project), name = clip(newFrom || branch, 300).trim();
    if (!code || !name) return {};
    const trunk = await this.refreshTrunk(project);
    if (!this.hasBranches(project) || (!newFrom && name === (this.hereOf(project) || trunk))) return {};
    if (name !== trunk && !(await Git.validBranch(code, name) && await Git.branchExists(code, name))) throw failure("NO_BRANCH", `There is no branch called "${name}" any more. Choose another.`, 409);
    return newFrom ? { newFrom:name } : { branch:name };
  }
  // The folder a branch is open in, or a new one for it. Git allows a branch only one folder.
  async checkoutOf(project, branch, base, folder) {
    const code = this.codePath(project);
    let open = await Git.worktreeOf(code, branch);
    if (open && !fs.existsSync(open)) { await Git.git(code, ["worktree", "prune"]); open = ""; }
    return open ? { ok:true, worktree:open } : Git.ensureWorktree(code, folder, branch, base);
  }
  // A branch the agent made itself during a piece of work becomes the line's, so all of a line is on one branch and the map shows it there.
  // It is the agent's if its own commands name the branch or its folder and Git's log says it was made after the work began. A branch another line has is never taken.
  // It is taken only if it holds what the line had, so no earlier work is left off it. Otherwise the work's details still say where it went.
  async followAgentBranch(project, slug, stepId, since) {
    let doc; try { doc = F.parseLine(this.readDoc(project, slug)); } catch { return null; }
    const g = this.lineGit(project, doc), code = this.codePath(g);
    if (!code || !since || offMainDoc(doc)) return null;
    await this.watchTrunk(g);
    if (!this.hasBranches(g)) return null;
    const ran = this.activity.load(project, slug).rows.filter(row => row.step === stepId && row.kind === "tool").map(row => row.target || "").join("\n");
    if (!ran) return null;
    const trunk = this.trunkOf(g) || await Git.currentBranch(code), had = this.lineBranch(g, doc), old = had && had !== trunk ? had : "";
    const others = new Set(this.store.scan(project).topics.filter(t => t.slug !== slug).map(t => t.doc.front.branch).filter(Boolean));
    const tips = await tipsOf(code), folders = await Git.worktrees(code), escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const named = name => new RegExp(`(^|[^\\w./-])${escape(name)}($|[^\\w./-])`).test(ran), inFolder = folder => new RegExp(`${escape(folder)}($|[/\\s'"\`;)])`).test(ran);
    let made = null;
    for (const name of tips.keys()) {
      if (name === trunk || name === old || others.has(name)) continue;
      const folder = folders.get(name) || "";
      if (!named(name) && !(folder && inFolder(folder))) continue;
      const when = await Git.branchMade(code, name);
      if (when && when.at >= since - CLOCK_SLACK_MS && (!made || when.at > made.at)) made = { ...when, branch:name, folder, to:tips.get(name) };
    }
    if (!made) return null;
    made.taken = !old || await Git.isAncestor(code, old, made.branch);
    if (!made.taken) return made;
    const from = made.createdFrom !== made.branch && tips.has(made.createdFrom) ? made.createdFrom : "";
    const base = old ? doc.front.base || trunk : from || doc.front.base || trunk;
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { branch:made.branch, base, "new branch from":null }));
    this.branchCache.delete(this.gitId(g));
    return made;
  }
  // What a work changed on the branch the agent made, from where it began.
  madeIn(project, made) { return made ? { workdir:made.folder || this.codePath(project), from:made.from, to:made.to, branch:made.branch } : {}; }
  // People work in these with their own agents, so unlike a background run's folder, they count as the project's checkouts.
  checkoutFolder(project, branch) { return path.join(this.directory, "checkouts", project.id, `${project.folderKey ? `${F.hashText(project.folderKey).slice(0, 6)}-` : ""}${F.hashText(branch).slice(0, 8)}-${branch.replace(/[^a-z0-9-]+/gi, "-").slice(0, 40)}`); }
  ownBranchName(slug) { return `penecho/${slug.replace(/[^\p{L}\p{N}._-]+/gu, "-")}`; }
  // A branch PenEcho would have made for this line. Any other was chosen, and is someone's own.
  isOwnBranch(slug, branch) { return branch === this.ownBranchName(slug) || branch === `penecho/topic-${F.hashText(slug).slice(0, 8)}`; }
  async freeBranchName(code, slug) {
    let first = this.ownBranchName(slug);
    if (!await Git.validBranch(code, first)) first = `penecho/topic-${F.hashText(slug).slice(0, 8)}`;
    let name = first, n = 2;
    while (await Git.branchExists(code, name)) name = `${first}-${n++}`;
    return name;
  }
  // Where a line's work goes: its branch's own folder. A new branch starts here, as you hand the Ask over, so an Ask taken back leaves nothing behind.
  async placeForLine(project, slug, doc) {
    const g = this.lineGit(project, doc);
    const code = this.codePath(g);
    if (!code) return null;
    const trunk = await this.refreshTrunk(g);
    if (!this.hasBranches(g)) return null;
    const from = doc.front["new branch from"];
    if (offMainDoc(doc)) return null;
    // A line keeps its branch: your folder while that branch is checked out there, else the branch's own folder.
    const here = this.hereOf(g) || trunk;
    let branch = doc.front.branch || (from ? "" : this.lineBranch(g, doc));
    if (!branch && !from) return { branch:here, folder:code };
    if (branch === here) return { branch, folder:code };
    if (branch && !await Git.branchExists(code, branch)) return null;
    if (!branch) branch = await this.freeBranchName(code, slug);
    const made = await this.checkoutOf(g, branch, from || doc.front.base || trunk, this.checkoutFolder(g, branch));
    if (!made.ok) throw failure("NO_CHECKOUT", `PenEcho could not open a folder for ${branch}. ${made.error}`, 409);
    if (from) {
      this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { branch, base:from, "new branch from":null, area:"Code" }));
      this.branchCache.delete(this.gitId(g));
      this.sync(project);
    }
    // So what happens in that folder is followed from the first message.
    this.conversations.rootsCache.delete(project.id);
    return { branch, folder:made.worktree };
  }
  // A first commit in the code folder, so this project can have branches. Only on your click, and nothing leaves this computer.
  async trackChanges(project, folder = "") {
    const g = this.inFolder(project, folder);
    const code = this.codePath(g);
    if (!code) throw failure("NO_CODE", "This project has no code folder to track.", 409);
    await this.refreshTrunk(g);
    if (!this.hasBranches(g)) {
      const saved = await Git.startTracking(code);
      if (!saved.ok) throw failure("TRACK_FAILED", `PenEcho could not start tracking this folder. ${saved.error}`, 409);
    }
    const trunk = await this.refreshTrunk(g);
    this.branchCache.delete(this.gitId(g));
    this.conversations.rootsCache.delete(project.id);
    this.sync(project);
    return { ok:true, trunk };
  }
};
