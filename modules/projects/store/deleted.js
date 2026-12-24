"use strict";
// Lines that were deleted, and bringing one back.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../format.js");
const L = require("../layout.js");
const { failure } = require("../../../packages/platform/failure.js");
const { lstatOf, writeAtomic } = require("./write-whole.js");
const { realFolder } = require("./folders.js");

module.exports = class Deleted {
  isDeleted(project, slug) { return Boolean(this.deleted[`${project.id}:${slug}`]); }
  saveDeleted() { this.deletedVersion = (this.deletedVersion || 0) + 1; writeAtomic(this.deletedFile, JSON.stringify(this.deleted, null, 2)); }
  reconcileDeleted() {
    let changed = false;
    for (const record of Object.values(this.deleted)) {
      if (record.phase !== "pending") continue;
      const project = this.projects.find(p => p.id === record.projectId);
      if (!project || !fs.existsSync(project.docsPath)) continue;
      // Preserve failed pending records for retry if a project's docs path is broken (e.g. replaced by a regular file).
      try {
        const original = fs.existsSync(this.resolve(project, record.bundle ? L.linePath(record.slug) : record.original, { forWrite:true }));
        const trash = fs.existsSync(this.resolve(project, record.bundle ? `${record.trash}/${L.linePath(record.slug)}` : record.trash, { forWrite:true }));
        if (!original && trash) record.phase = "completed";
        else if (original && !trash) { delete this.deleted[`${record.projectId}:${record.slug}`]; }
        else { record.phase = "blocked"; record.error = "Deletion recovery found conflicting files. Check the original and recovery paths before restoring."; }
        changed = true;
      } catch { continue; }
    }
    if (changed) this.saveDeleted();
  }
  // A deleted line comes back from .trash to where it was, with its Works and files (including anything pulled aside into .trash after deletion), as long as nothing has taken their place.
  restoreTopic(project, slug) {
    const key = `${project.id}:${slug}`, record = this.deleted[key];
    if (!record || record.phase !== "completed") throw failure("NOT_FOUND", "That Task is not in Deleted any more.", 404);
    const docsRoot = realFolder(project.docsPath);
    const moves = [];
    const emptyDirs = [];
    const seenFrom = new Set();
    let trashRoot = null;
    if (record.bundle) {
      trashRoot = this.resolve(project, record.trash, { forWrite:true });
      const rootStat = lstatOf(trashRoot);
      if (rootStat && rootStat.isDirectory()) {
        const walkTrash = (dir, rel) => {
          const entries = fs.readdirSync(dir, { withFileTypes:true });
          let hasChildren = false;
          for (const entry of entries) {
            if (!rel && entry.name === "deleted.json") continue;
            hasChildren = true;
            const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory() && !entry.isSymbolicLink()) {
              walkTrash(full, nextRel);
            } else {
              const to = this.resolve(project, nextRel, { forWrite:true });
              if (!seenFrom.has(full)) {
                seenFrom.add(full);
                moves.push([full, to]);
              }
            }
          }
          if (rel && !hasChildren) {
            emptyDirs.push([dir, this.resolve(project, rel, { forWrite:true })]);
          }
        };
        walkTrash(trashRoot, "");
      }
      // Belt-and-suspenders: include any recorded part not already discovered above.
      for (const name of (record.parts || [])) {
        const from = this.resolve(project, `${record.trash}/${name}`, { forWrite:true });
        if (seenFrom.has(from)) continue;
        const stat = lstatOf(from);
        if (!stat || stat.isDirectory()) continue;
        seenFrom.add(from);
        moves.push([from, this.resolve(project, name, { forWrite:true })]);
      }
    } else {
      // A line deleted before its Works and files went with it (one file in .trash) comes back alone, to the Lines of today's layout.
      const from = this.resolve(project, record.trash, { forWrite:true });
      if (lstatOf(from)) moves.push([from, this.resolve(project, L.linePath(slug), { forWrite:true })]);
    }
    if (!moves.length && !emptyDirs.length) throw failure("NOT_FOUND", "That Task is not in Deleted any more.", 404);
    const seenTo = new Set();
    const hasBlockedAncestor = target => {
      for (let dir = path.dirname(target); dir && dir !== docsRoot && dir.startsWith(docsRoot + path.sep); dir = path.dirname(dir)) {
        const st = lstatOf(dir);
        if (st) return !st.isDirectory();
      }
      return false;
    };
    for (const [, to] of [...moves, ...emptyDirs]) {
      if (seenTo.has(to) || lstatOf(to) || hasBlockedAncestor(to)) {
        throw failure("CONFLICT", "A Task with this file name is already here.", 409);
      }
      seenTo.add(to);
    }
    this.onWrite?.(project, null);
    const done = [];
    try {
      for (const [from, to] of moves) {
        fs.mkdirSync(path.dirname(to), { recursive:true });
        fs.renameSync(from, to);
        done.push([from, to]);
        this.cache.delete(to);
      }
      for (const [from, to] of emptyDirs) {
        fs.mkdirSync(path.dirname(to), { recursive:true });
        fs.renameSync(from, to);
        done.push([from, to]);
      }
    } catch (error) {
      for (const [from, to] of done.reverse()) {
        try { fs.mkdirSync(path.dirname(from), { recursive:true }); fs.renameSync(to, from); this.cache.delete(to); } catch { /* Best-effort rollback. */ }
      }
      throw error;
    }
    if (record.bundle && trashRoot) fs.rmSync(trashRoot, { recursive:true, force:true });
    delete this.deleted[key];
    this.saveDeleted();
    return { ok:true, slug };
  }
  // Deleted lines are kept for a week, then they are gone for good, with the Works and files that went with them.
  purgeDeleted(project, before) {
    let changed = false;
    for (const [key, record] of Object.entries(this.deleted)) {
      if (record.projectId !== project.id || record.phase !== "completed" || (record.deletedAt || 0) >= before) continue;
      try { fs.rmSync(this.resolve(project, record.trash, { forWrite:true }), { recursive:true, force:true }); } catch { continue; }
      delete this.deleted[key];
      changed = true;
    }
    if (changed) this.saveDeleted();
  }
  // A deleted line goes to .trash/lines/<slug>-<id>/ with its Works and its own files, in the same layout, and a note of
  // what it was, so it can be restored from the folder alone.
  deleteTopic(project, slug, { baseHash, bindings = [] } = {}) {
    if (this.isDeleted(project, slug)) throw failure("DELETED", "This Task has already been deleted.", 410);
    const original = L.linePath(slug), entry = this.readText(project, original);
    if (baseHash !== entry.hash) throw failure("CONFLICT", "This Task changed. Close this dialog and try again.", 409);
    const id = crypto.randomBytes(8).toString("hex"), trash = `${L.TRASH}/${slug}-${id}`, key = `${project.id}:${slug}`;
    const names = [original, L.worksDir(slug), ...(L.SHARED_FILES.has(slug) ? [] : [L.filesDir(slug)])].filter(name => fs.existsSync(this.resolve(project, name, { forWrite:true })));
    const record = { id, projectId:project.id, slug, deletedAt:Date.now(), original, trash, parts:names, bundle:true, bindings, phase:"pending" };
    this.deleted[key] = record;
    try { this.saveDeleted(); } catch (error) { delete this.deleted[key]; throw error; }
    this.onWrite?.(project, null);
    const done = [];
    try {
      // Every place is found before anything moves: an archived line's Works and files are in archive/ only while its line file is (PE-466).
      for (const [from, to] of names.map(name => [this.resolve(project, name, { forWrite:true }), this.resolve(project, `${trash}/${name}`, { forWrite:true })])) {
        fs.mkdirSync(path.dirname(to), { recursive:true });
        fs.renameSync(from, to);
        done.push([from, to]);
        this.cache.delete(from);
      }
      writeAtomic(path.join(this.resolve(project, trash, { forWrite:true }), "deleted.json"), JSON.stringify({ slug, title:F.parseLine(entry.text).title || slug, deletedAt:new Date(record.deletedAt).toISOString(), parts:names, restore:"Move each part back to the same place in the docs folder." }, null, 2));
    } catch (error) {
      for (const [from, to] of done.reverse()) { try { fs.renameSync(to, from); } catch { /* The note in deleted-lines.json says where it is. */ } }
      delete this.deleted[key];
      try { this.saveDeleted(); } catch { this.deleted[key] = record; throw failure("DELETE_RECOVERY", "The file could not be moved and its deletion record could not be cleared. Restart PenEcho to reconcile it.", 500); }
      throw failure("DELETE_FAILED", "The Task could not be moved. It has not been deleted.", 500);
    }
    record.phase = "completed";
    let warning = "";
    try { this.saveDeleted(); } catch { warning = "The document was moved. PenEcho will finish its deletion record on restart."; }
    return { ok:true, recoveryPath:this.resolve(project, trash, { forWrite:true }), warning };
  }
};
