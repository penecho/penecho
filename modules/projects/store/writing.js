"use strict";
// Writing a project's files, with a copy of what was there before.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../format.js");
const L = require("../layout.js");
const { trackLineWrite } = require("../import-state.js");
const { failure } = require("../../../packages/platform/failure.js");
const { FILE_NAME, HISTORY_KEEP, MAX_TEXT, safeName } = require("./names.js");
const { lstatStable, retryWindowsRead, writeAtomic } = require("./write-whole.js");
const { keepArchiveTime } = require("./archived-at.js");

module.exports = class Writing {
  writeText(project, relative, text, { history = false, baseHash = null, generatedStatus = false, createOnly = false } = {}) {
    const normalized = path.posix.normalize(String(relative).replace(/\\/g, "/")), topic = normalized.match(/^lines\/([^/]+)\.md$/);
    if (topic && this.isDeleted(project, topic[1])) throw failure("DELETED", "This Task was deleted. Create a new Task to continue.", 410);
    if (!String(relative).endsWith(".md") && !String(relative).endsWith(".json")) throw failure("BAD_PATH", "Only Markdown can be edited as text.");
    const file = this.resolve(project, relative, { forWrite:true });
    let previous = null;
    if (!createOnly && lstatStable(file)) previous = this.readText(project, relative);
    if (generatedStatus && !previous) throw failure("CONFLICT", "The Task was removed during its status refresh.", 409);
    if (baseHash && previous && previous.hash !== baseHash) throw Object.assign(failure("CONFLICT", "This file changed while you were editing it.", 409), { current:previous.text, currentHash:previous.hash });
    if (topic && previous?.text !== text) text = keepArchiveTime(text, previous);
    if (previous?.text === text) return previous;
    if (history && previous) this.keepHistory(project, relative, previous.text);
    const expected = baseHash || generatedStatus ? (previous || { missing:true }) : null;
    const updateNumber = topic && trackLineWrite(project, file);
    let written;
    try {
      written = writeAtomic(file, text, { expected, generatedStatus, createOnly });
    }
    catch (error) {
      if (error.code === "CONFLICT" && lstatStable(file)) {
        this.cache.delete(file);
        try { const fresh = this.readText(project, relative); error.current = fresh.text; error.currentHash = fresh.hash; } catch {}
      }
      throw error;
    }
    text = typeof text === "string" ? text.toWellFormed() : Buffer.from(text).toString("utf8");
    const stat = retryWindowsRead(() => fs.statSync(file));
    // Never seed this.cache under a post-rename stat whose ctime could belong to a concurrent same-inode edit;
    // return the written entry directly (avoiding an eager readFileSync on write) and let the next readText() verify from disk.
    this.cache.delete(file);
    if (written.ino !== stat.ino || written.dev !== stat.dev || written.size !== stat.size || written.mtimeMs !== stat.mtimeMs) {
      this.onWrite?.(project, [this.place(project, normalized)]);
      return this.readText(project, relative);
    }
    const entry = { text, mtime:stat.mtimeMs, ctime:stat.ctimeMs, size:stat.size, ino:stat.ino, dev:stat.dev, hash:F.hashText(text) };
    const doc = topic ? (entry.doc = F.parseLine(text)) : null;
    if (doc?.isLine) updateNumber?.(doc.front.id);
    if (doc?.isLine && this.placeLine(project, topic[1], L.ARCHIVED.has(doc.status))) return this.readText(project, relative);
    this.onWrite?.(project, [this.place(project, normalized)]);
    return stat.size > MAX_TEXT ? this.readText(project, relative) : entry;
  }
  keepHistory(project, relative, text) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-"), name = String(relative).replace(/\//g, "__");
    const dir = path.dirname(this.resolve(project, ".history/x", { forWrite:true }));
    try {
      writeAtomic(path.join(dir, `${stamp}__${name}`), text);
      const same = fs.readdirSync(dir).filter(file => file.endsWith(`__${name}`)).sort();
      const removed = same.slice(0, Math.max(0, same.length - HISTORY_KEEP));
      for (const old of removed) fs.unlinkSync(path.join(dir, old));
      this.onWrite?.(project, [`${stamp}__${name}`, ...removed].map(file => `.history/${file}`));
    } catch (error) { this.onWrite?.(project); throw error; }
  }
  writeBytes(project, relative, bytes, { expected = null } = {}) {
    const file = this.resolve(project, relative, { forWrite:true });
    writeAtomic(file, bytes, { expected });
    this.cache.delete(file);
    this.onWrite?.(project, [this.place(project, String(relative).replace(/\\/g, "/"))]);
  }
  uniquePath(project, dir, name) {
    const clean = safeName(name), ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
    if (!FILE_NAME.test(clean)) throw failure("BAD_NAME", "That file name is not allowed.");
    let candidate = `${dir}/${clean}`, n = 2;
    while (this.exists(project, candidate)) candidate = `${dir}/${stem}-${n++}${ext}`;
    return candidate;
  }
};
