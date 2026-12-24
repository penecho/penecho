"use strict";
// Reading a project's files: each kept in memory and read again once it changed.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../format.js");
const L = require("../layout.js");
const ImportState = require("../import-state.js");
const { failure } = require("../../../packages/platform/failure.js");
const { MAX_TEXT, TRUST_MS, leftOut } = require("./names.js");
const { lstatOf, lstatStable, retryWindowsRead, sameFile } = require("./write-whole.js");
const { realFolder, realpath } = require("./folders.js");

module.exports = class Reading {
  nextId(project) { const id = ImportState.nextId(project, this.watch); this.saveSoon(); return id; }

  // ---------- Files: every path stays inside the docs folder, even through links ----------
  resolve(project, relative, { forWrite = false, raw = false, trust = false } = {}) {
    const named = String(relative || "").replace(/\\/g, "/").replace(/^\.\//, "");
    if (!named || named.includes("\0") || path.isAbsolute(named) || named.split("/").some(seg => seg === ".." || seg === "")) throw failure("BAD_PATH", "That path is not inside the docs folder.");
    // A name is where layout.js says it is: in topics/ in a layout-1 folder, in archive/ for an archived line.
    const rel = raw ? named : this.place(project, named, { trust:trust && !forWrite });
    const root = realFolder(project.docsPath), full = path.resolve(root, rel);
    if (!full.startsWith(root + path.sep)) throw failure("BAD_PATH", "That path is not inside the docs folder.");
    let probe = full, kind = null;
    while (!(kind = forWrite ? lstatOf(probe) : lstatStable(probe))) { if (!forWrite) throw failure("NOT_FOUND", "That file is not in the docs folder.", 404); probe = path.dirname(probe); }
    // The file itself is looked at every time: a link is followed to where it goes. The folders it is in are known for a second.
    const real = kind.isSymbolicLink() ? realpath(probe) : kind.isDirectory() ? realFolder(probe) : path.join(realFolder(path.dirname(probe)), path.basename(probe));
    if (real !== root && !real.startsWith(root + path.sep)) throw failure("BAD_PATH", "That path leaves the docs folder.");
    return full;
  }
  // `trust`: the caller only reads, so where the file is, is not looked up again while the watcher says nothing of it; the file itself is (TRUST_MS).
  readText(project, relative, { trust = false } = {}) {
    const hit = trust ? this.trusted(project, relative) : null;
    const kept = hit?.known.isFile && hit.stat?.isFile() ? this.cache.get(hit.known.file) : null;
    if (kept && sameFile(kept, hit.stat)) return kept;
    const mark = trust ? this.watch?.mark(project.docsPath) ?? null : null;
    return retryWindowsRead(() => {
      const file = this.resolveRead(project, relative, trust), stat = fs.statSync(file);
      if (!stat.isFile()) throw failure("NOT_FOUND", "That is not a file.", 404);
      if (stat.size > MAX_TEXT) throw failure("TOO_LARGE", "That file is too large to open as text.", 413);
      const cached = this.cache.get(file);
      if (cached && cached.mtime === stat.mtimeMs && cached.ctime === stat.ctimeMs && cached.size === stat.size && cached.ino === stat.ino && cached.dev === stat.dev) {
        if (mark !== null) this.know(project, relative, file, mark, true, cached);
        return cached;
      }
      const text = fs.readFileSync(file, "utf8");
      const after = fs.statSync(file, { throwIfNoEntry:false });
      const entry = { text, mtime:stat.mtimeMs, ctime:stat.ctimeMs, size:stat.size, ino:stat.ino, dev:stat.dev, hash:F.hashText(text) };
      if (after && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs && after.size === stat.size && after.ino === stat.ino && after.dev === stat.dev) {
        this.cache.set(file, entry);
        if (mark !== null) this.know(project, relative, file, mark, true, entry);
      } else this.cache.delete(file);
      return entry;
    });
  }
  // What is known of a name for a reader that only reads, while it can still be trusted, with the file's lstat now (null: not there); else null.
  // A file known not to be there is not there in archive/ (or out of it) either: a Line moved a moment ago is found where it went.
  // Any error looking (a link loop) leaves it to the full lookup and its own handling.
  trusted(project, relative) {
    if (!this.watch) return null;
    const known = this.cache.known.get(`${project.docsPath}\0${relative}`);
    if (!known || Date.now() - known.at >= TRUST_MS || !this.watch.still(project.docsPath, known.names, known.mark)) return null;
    try {
      const stat = lstatOf(known.file);
      if (!stat && known.twin && lstatOf(known.twin)) return null;
      return { known, stat };
    } catch { return null; }
  }
  // With `trust`, whether a Line's things are in archive/ comes from what is known; a file not found there is looked for as the disk says.
  resolveRead(project, relative, trust) {
    if (!trust) return this.resolve(project, relative);
    try { return this.resolve(project, relative, { trust:true }); }
    catch (error) { if (error.code !== "NOT_FOUND") throw error; return this.resolve(project, relative); }
  }
  // `mark` was taken before the disk was asked, so a change made while asking is newer than it and the next reader looks again.
  // The names whose change could change the answer: the file where it is, the name as asked, and the Line that decides whether it is in archive/.
  // Never throws: a read that worked is never made to fail by remembering it (scan passes over a Line whose read fails).
  know(project, relative, file, mark, isFile, entry = null, stat = null) {
    try {
      if (this.layoutOf(project) !== 2) return;
      const placed = path.relative(realFolder(project.docsPath), file).split(path.sep).join("/");
      if (!placed || placed.startsWith("..") || leftOut(placed)) return;
      const names = [placed, String(relative)], slug = L.ownerOf(String(relative)), root = realFolder(project.docsPath);
      if (slug) names.push(L.linePath(slug), `${L.ARCHIVE}/${L.linePath(slug)}`);
      // Where the file would be if its Line were (or were not) archived, and no longer trusted than the archive answer it was found by.
      const twin = slug && !L.SHARED_FILES.has(slug) ? path.join(root, placed.startsWith(`${L.ARCHIVE}/`) ? placed.slice(L.ARCHIVE.length + 1) : `${L.ARCHIVE}/${placed}`) : null;
      const at = Math.min(Date.now(), (slug && this.cache.known.get(`${project.docsPath}\0archived\0${slug}`)?.at) || Infinity);
      const meta = stat ? { mtime:stat.mtimeMs, ctime:stat.ctimeMs, size:stat.size, ino:stat.ino, dev:stat.dev }
        : entry ? { mtime:entry.mtime, ctime:entry.ctime, size:entry.size, ino:entry.ino, dev:entry.dev } : null;
      // Do not store a strong reference to `entry` here: TextCache evicts cold files via LRU and looks them up by `file`.
      this.remember(`${project.docsPath}\0${relative}`, { file, twin, names, mark, at, isFile, stat:meta });
    } catch { /* Looked at again next time. */ }
  }
  // exists() then readText(), in one look at the file when it is known (`trust`): the file's entry, or null when it is not a file there.
  readIfThere(project, relative, { trust = false } = {}) {
    const hit = trust ? this.trusted(project, relative) : null;
    if (hit && !hit.known.isFile && !hit.stat) return null;
    const kept = hit?.known.isFile && hit.stat?.isFile() ? this.cache.get(hit.known.file) : null;
    if (kept && sameFile(kept, hit.stat)) return kept;
    try { return this.readText(project, relative, { trust }); }
    catch (error) {
      if (error?.code === "NOT_FOUND" || error?.code === "BAD_PATH" || error?.code === "ENOENT" || error?.code === "ENOTDIR" || error?.code === "ELOOP") {
        if (trust && error.code === "NOT_FOUND") this.exists(project, relative, { trust:true });
        return null;
      }
      throw error;
    }
  }
  // For read-only version checks (pictures): returns { file, stat } for a regular file, or null when absent.
  statIfThere(project, relative, { trust = false } = {}) {
    const hit = trust ? this.trusted(project, relative) : null;
    if (hit) {
      if (!hit.known.isFile && !hit.stat) return null;
      if (hit.known.isFile && hit.stat?.isFile() && hit.known.stat && sameFile(hit.known.stat, hit.stat)) return { file:hit.known.file, stat:hit.stat };
    }
    const mark = trust ? this.watch?.mark(project.docsPath) ?? null : null;
    let file = null, stat = null;
    try { ({ file, stat } = retryWindowsRead(() => { const f = this.resolveRead(project, relative, trust), s = fs.statSync(f); return { file:f, stat:s.isFile() ? s : null }; })); } catch { stat = null; }
    if (mark !== null && !stat) {
      try { file ||= this.resolve(project, relative, { forWrite:true }); } catch { file = null; }
    }
    if (mark !== null && file) {
      const kept = stat ? this.cache.get(file) : null, entry = kept && sameFile(kept, stat) ? kept : null;
      this.know(project, relative, file, mark, Boolean(stat), entry, stat);
    }
    return stat ? { file, stat } : null;
  }
  // A Markdown file parsed as a line, once for each time it changes. Nothing may change what it gives back. For reading only.
  parsed(project, relative) {
    const entry = this.readText(project, relative, { trust:true });
    return entry.doc || (entry.doc = F.parseLine(entry.text));
  }
  // Like parsed(), returning null when the file is not there (and remembering that while trusted). For reading only.
  parsedIfThere(project, relative) {
    const entry = this.readIfThere(project, relative, { trust:true });
    return entry ? (entry.doc || (entry.doc = F.parseLine(entry.text))) : null;
  }
  stepDetail(project, slug, step, { strict = false, trust = false } = {}) {
    const own = F.detailPath(slug, step.id);
    if (!step.detailHref) return own;
    const linked = L.fromLine(step.detailHref);
    return linked !== own && /^(?:works|lines)\/[^/]+\/[^/]+\.md$/.test(linked)
      && (strict ? this.strictExists(project, linked) : this.exists(project, linked, { trust }))
      ? linked : own;
  }
  exists(project, relative, { trust = false } = {}) {
    const hit = trust ? this.trusted(project, relative) : null;
    if (hit && (hit.known.isFile ? hit.stat?.isFile() && hit.known.stat && sameFile(hit.known.stat, hit.stat) : !hit.stat)) return hit.known.isFile;
    const mark = trust ? this.watch?.mark(project.docsPath) ?? null : null;
    let file = null, stat = null, isFile = false;
    try { ({ file, stat, isFile } = retryWindowsRead(() => { const f = this.resolveRead(project, relative, trust), s = fs.statSync(f); return { file:f, stat:s, isFile:s.isFile() }; })); } catch { /* Not there. */ }
    if (mark !== null && !isFile) {
      // Not there: known by where it would be.
      try { file ||= this.resolve(project, relative, { forWrite:true }); } catch { file = null; }
    }
    // Preserve cached text only if it still matches this exact file version.
    if (mark !== null && file) {
      const kept = isFile ? this.cache.get(file) : null, entry = kept && stat && sameFile(kept, stat) ? kept : null;
      this.know(project, relative, file, mark, isFile, entry, isFile ? stat : null);
    }
    return isFile;
  }
  // Fail-closed existence check for strict ratings scans: missing files return false, while I/O or permission errors propagate.
  strictExists(project, relative) {
    try { return fs.statSync(this.resolve(project, relative)).isFile(); }
    catch (error) {
      if (error?.code === "NOT_FOUND" || error?.code === "ENOENT" || error?.code === "ENOTDIR") return false;
      throw error;
    }
  }
};
