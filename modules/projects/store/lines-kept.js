"use strict";
// Where each Line's files are, and keeping the list of projects on disk.
const fs = require("node:fs");
const path = require("node:path");
const L = require("../layout.js");
const { MOST_KNOWN, TRUST_MS } = require("./names.js");
const { lstatOf, writeAtomic } = require("./write-whole.js");
const { FOLDER_MS } = require("./folders.js");

module.exports = class LinesKept {
  // ---------- Layout: which place on disk a name has (layout.js) ----------
  layoutOf(project, { strict = false } = {}) {
    const hit = this.layouts.get(project.docsPath), now = Date.now();
    if (!strict && hit && now - hit.at < FOLDER_MS) return hit.version;
    const version = strict ? L.versionOf(project.docsPath, { strict:true }) : (fs.existsSync(project.docsPath) ? L.versionOf(project.docsPath) : L.VERSION);
    this.layouts.set(project.docsPath, { version, at:now });
    return version;
  }
  forgetLayout(project) { this.layouts.delete(project.docsPath); this.cache.clear(); }
  // Is this line in the Archive folder? Only in layout 2.
  inArchive(project, slug, { trust = false } = {}) {
    const docs = project.docsPath, names = trust ? [L.linePath(slug), `${L.ARCHIVE}/${L.linePath(slug)}`] : null;
    const key = `${docs}\0archived\0${slug}`, known = trust ? this.cache.known.get(key) : null;
    if (known && this.watch && Date.now() - known.at < TRUST_MS && this.watch.still(docs, names, known.mark)) return known.archived;
    const mark = trust ? this.watch?.mark(docs) ?? null : null;
    const archived = Boolean(lstatOf(path.join(docs, L.ARCHIVE, L.linePath(slug)))) && !lstatOf(path.join(docs, L.linePath(slug)));
    if (mark !== null) this.remember(key, { archived, mark, at:Date.now() });
    return archived;
  }
  remember(key, known) {
    if (this.cache.known.size >= MOST_KNOWN) this.cache.known.clear();
    this.cache.known.set(key, known);
  }
  place(project, rel, { trust = false } = {}) {
    if (this.layoutOf(project) === 1) return L.toV1(rel);
    // A Work linked the way layout 1 linked it from its Line ("<slug>/work-1.md", as PenEcho Cloud still writes it) is in works/.
    if (/^lines\/[^/]+\/./.test(rel)) rel = `${L.WORKS}/${rel.slice(L.LINES.length + 1)}`;
    // A Line named the way layout 1 named it (an old link, a bookmark, a Canvas opened from one) is found where it is now.
    if (rel.startsWith(`${L.TOPICS}/`) && !lstatOf(path.join(project.docsPath, rel))) {
      const now = L.fromV1(rel), slug = L.ownerOf(now);
      if (slug && (lstatOf(path.join(project.docsPath, L.linePath(slug))) || this.inArchive(project, slug))) rel = now;
    }
    const slug = L.ownerOf(rel);
    return slug && !L.SHARED_FILES.has(slug) && this.inArchive(project, slug, { trust }) ? `${L.ARCHIVE}/${rel}` : rel;
  }
  // The full path of a name, for an agent or a program that is handed a path.
  full(project, rel, options) { return path.join(project.docsPath, this.place(project, String(rel).replace(/\\/g, "/"), options)); }
  // Archiving a line moves it, its Works and its files into archive/, in the same layout, so the folder and an agent's search
  // show only current work; unarchiving moves them back. Links in Topics and understanding.md follow. Nothing taken is overwritten.
  // `trust`: where the line is may be taken from what is known (TRUST_MS); a move still looks at every part on disk first.
  placeLine(project, slug, archived, { trust = false } = {}) {
    if (this.layoutOf(project) !== 2 || L.SHARED_FILES.has(slug) || this.inArchive(project, slug, { trust }) === archived) return false;
    const docs = project.docsPath, from = archived ? "" : `${L.ARCHIVE}/`, to = archived ? `${L.ARCHIVE}/` : "";
    if (!lstatOf(path.join(docs, from + L.linePath(slug)))) return false;
    const moves = [L.linePath(slug), L.worksDir(slug), L.filesDir(slug)].filter(name => lstatOf(path.join(docs, from + name))).map(name => [from + name, to + name]);
    if (moves.some(([, b]) => lstatOf(path.join(docs, b)))) return false;
    const done = [];
    try {
      for (const [a, b] of moves) { fs.mkdirSync(path.dirname(path.join(docs, b)), { recursive:true }); fs.renameSync(path.join(docs, a), path.join(docs, b)); done.push([a, b]); }
    } catch {
      for (const [a, b] of done.reverse()) { try { fs.renameSync(path.join(docs, b), path.join(docs, a)); } catch { /* Left where it is; nothing is lost. */ } }
      this.cache.clear(); this.onWrite?.(project);
      return false;
    }
    this.cache.clear();
    // Links to it in the Topics and understanding.md follow it. The line itself, its Works and other Lines are not rewritten: a Line
    // is the person's record, and archiving one changes no other. Its links to its own Works and files still hold (they moved with it);
    // PenEcho reads every link as a name either way (layout.js resolveFrom).
    const where = name => { for (const [a, b] of moves) { if (name === a) return b; if (name.startsWith(`${a}/`)) return b + name.slice(a.length); } return null; };
    const listMd = dir => { try { return fs.readdirSync(path.join(docs, dir)).filter(n => n.endsWith(".md")).map(n => `${dir}/${n}`); } catch { return []; } };
    for (const rel of [L.UNDERSTANDING, ...listMd(L.TOPICS)]) {
      try {
        const file = path.join(docs, rel), text = fs.readFileSync(file, "utf8"), next = L.rewriteLinks(text, rel, rel, where);
        if (next !== text) writeAtomic(file, next);
      } catch { /* Not there. */ }
    }
    this.onWrite?.(project, null);
    return true;
  }
  save() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.saveDirty = false;
    writeAtomic(this.file, JSON.stringify({ version:1, ...(this.examples ? { examples:this.examples } : {}), ...(this.examplesPrompt ? { examplesPrompt:this.examplesPrompt } : {}), projects:this.projects }, null, 2));
  }
  saveSoon(delayMs = 250) {
    this.saveDirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.saveDirty) this.save();
    }, delayMs);
    this.saveTimer.unref?.();
  }
  flush() {
    if (this.saveTimer || this.saveDirty) this.save();
  }
};
