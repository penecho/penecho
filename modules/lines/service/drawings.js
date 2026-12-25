"use strict";
// Pictures an agent drew, taken into the Line.
const fs = require("node:fs");
const path = require("node:path");
const { safeName, clip } = require("../../projects/store.js");
const { checkPicture, relaxPicture } = require("../../projects/canvas-file.js");
const { writesFile } = require("./steps.js");
const { DROP, PICTURE_WAIT_MS, WRITING_VERBS } = require("./names.js");

module.exports = class Drawings {
  // Two agents can share a folder and a line, so the newest Work is not always the one that drew a picture. The one that wrote the file is, and its tool calls say so.
  // A Work that only ran a command naming it (cat, ls) counts only when no Work was heard writing it: one reading another's drawing did not draw it.
  whoWrote(project, slug, name) {
    const rows = this.activity.load(project, slug).rows;
    let named = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i], target = String(row.target || "");
      if (!row.step || !WRITING_VERBS.has(row.verb) || !target.includes(name)) continue;
      if (row.verb !== "Ran" || writesFile(target, name)) return row;
      named ||= row;
    }
    return named;
  }
  // What an agent drew goes to the Topic of the conversation that wrote it, or of the one at work in that folder, and from there becomes a picture like any other.
  async collectDrawings(project, { now = false, roots = null, force = false, uniqueFallback = false } = {}) {
    const failedRoots = [];
    if (!force && !project.canvasSkill) return { failedRoots };
    for (const root of roots || await this.skillRoots(project)) {
      const check = this.safeDescendant(root, DROP);
      if (!check.ok) { if (!check.missing) failedRoots.push(root); continue; }
      if (!check.exists) continue;
      const drop = check.path;
      let entries;
      try { entries = fs.readdirSync(drop, { withFileTypes:true }); } catch (error) {
        if (error.code !== "ENOENT") failedRoots.push(root);
        continue;
      }
      let rootFailed = false;
      for (const entry of entries) {
        if (!/\.(diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/.test(entry.name)) continue;
        if (entry.isSymbolicLink()) { rootFailed = true; continue; }
        if (!entry.isFile()) continue;
        try {
          if (!this.takeDrawing(project, root, drop, entry.name, now, { uniqueFallback })) rootFailed = true;
        } catch {
          rootFailed = true;
        }
      }
      if (rootFailed) failedRoots.push(root);
    }
    return { failedRoots };
  }
  takeDrawing(project, root, drop, name, now, { uniqueFallback = false } = {}) {
    const file = path.join(drop, name), mistake = `${file}.error.txt`, stat = fs.lstatSync(file), age = Date.now() - stat.mtimeMs;
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
    if (!now && age < 1000) return false;
    let told = 0;
    try {
      const mistakeStat = fs.lstatSync(mistake);
      if (mistakeStat.isSymbolicLink()) return false;
      told = mistakeStat.mtimeMs;
    } catch (error) {
      if (error.code !== "ENOENT") return false;
      /* It has said nothing about this file yet. */
    }
    if (told >= stat.mtimeMs) return false;
    let text = fs.readFileSync(file, "utf8");
    const lines = this.conversations.topicsWorkingIn(project, root);
    const wrote = lines.map(line => ({ line, row:this.whoWrote(project, line, name) })).filter(x => x.row).sort((a, b) => (b.row.at || 0) - (a.row.at || 0))[0];
    const slug = wrote?.line || lines[0] || "";
    const baseDir = slug ? path.join(project.docsPath, "files", slug) : path.dirname(file);
    const pptxCacheDir = this.pptxCacheDir();
    try { checkPicture(name, text, { baseDir, pptxCacheDir }); }
    catch (error) {
      const relaxed = name.endsWith(".diagram.json") ? relaxPicture(text) : null;
      try { if (!relaxed) throw error; checkPicture(name, relaxed, { baseDir, pptxCacheDir }); text = relaxed; }
      catch (still) {
        // The agent may already have finished, so you are told as well. Never follow a symlinked sidecar.
        try { if (fs.lstatSync(mistake).isSymbolicLink()) return false; } catch (e) { if (e.code !== "ENOENT") return false; }
        fs.writeFileSync(mistake, `${clip(still.message, 2000)}\n`);
        if (slug) this.activity.add(project, slug, { kind:"note", text:`Could not make a picture from ${name}: ${clip(still.message, 300)}`, step:wrote?.row.step || this.currentStep(project, slug) });
        return false;
      }
    }
    // Its conversation may not have reached its Topic yet, or two lines are at work in this folder and neither has been heard writing it yet.
    if (!now && age < PICTURE_WAIT_MS && (!slug || (lines.length > 1 && !wrote))) return false;
    const clean = safeName(name);
    let target = `files/${slug || "drawings"}/${clean}`;
    if (!slug && uniqueFallback && this.store.exists(project, target)) {
      const extMatch = /\.(diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/.exec(clean);
      const stem = extMatch ? clean.slice(0, extMatch.index) : path.basename(clean, path.extname(clean));
      const ext = extMatch ? extMatch[0] : path.extname(clean);
      for (let n = 2; this.store.exists(project, target); n++) target = `files/drawings/${stem}-${n}${ext}`;
    }
    this.store.writeBytes(project, target, Buffer.from(text));
    fs.rmSync(file, { force:true });
    try { if (!fs.lstatSync(mistake).isSymbolicLink()) fs.rmSync(mistake, { force:true }); } catch { /* Already gone. */ }
    return true;
  }
};
