"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Projects are folders you own. The registry only remembers which folders PenEcho knows about;
// everything that matters lives in the docs folder as ordinary files.
const { failure } = require("../../packages/platform/failure.js");
const { MAX_ENTRIES, MY_CANVASES_ID, QUICK_LINES, QUICK_LINES_ID, clip, defaultBase, leftOut, safeName, shortFolder, toolsFolder } = require("./store/names.js");
const { writeAtomic } = require("./store/write-whole.js");

const { projectReadCancelled, readProjectForStats } = require("./store/statistics-read.js");
const { withParts } = require("../../packages/platform/class-parts.js");
// Two-tier bounded LRU text cache: keeps frequently read Line/index files hot (up to 16M chars)
// while keeping cold Work detail files tightly bounded (up to 4M chars / 400 files), so scanning
// 20,000+ Work files never evicts Line files and never pins hundreds of MB of raw Markdown in RAM.
const MAX_HOT_ENTRIES = 4000;
const MAX_HOT_CHARS = 16 * 1024 * 1024;
const MAX_WORK_ENTRIES = 400;
const MAX_WORK_CHARS = 4 * 1024 * 1024;
const isWorkCacheKey = key => typeof key === "string" && (key.includes("/works/") || key.includes("\\works\\"));
class TextCache extends Map {
  constructor({ maxEntries = MAX_HOT_ENTRIES, maxChars = MAX_HOT_CHARS, maxWorkEntries = MAX_WORK_ENTRIES, maxWorkChars = MAX_WORK_CHARS } = {}) {
    super();
    this.known = new Map();
    this.hot = new Map();
    this.work = new Map();
    this.maxEntries = maxEntries;
    this.maxChars = maxChars;
    this.maxWorkEntries = maxWorkEntries;
    this.maxWorkChars = maxWorkChars;
    this.hotChars = 0;
    this.workChars = 0;
  }
  get totalChars() { return this.hotChars + this.workChars; }
  entryChars(entry) { return typeof entry?.text === "string" ? entry.text.length : 0; }
  get(key) {
    const val = super.get(key);
    if (val !== undefined) {
      const work = isWorkCacheKey(key);
      const tier = work ? this.work : this.hot;
      const maxE = work ? this.maxWorkEntries : this.maxEntries;
      const maxC = work ? this.maxWorkChars : this.maxChars;
      const curC = work ? this.workChars : this.hotChars;
      if (tier.size > (maxE >> 1) || curC > (maxC >> 1)) {
        tier.delete(key);
        tier.set(key, val);
      }
    }
    return val;
  }
  set(key, val) {
    const chars = this.entryChars(val);
    const work = isWorkCacheKey(key);
    const tier = work ? this.work : this.hot;
    const maxE = work ? this.maxWorkEntries : this.maxEntries;
    const maxC = work ? this.maxWorkChars : this.maxChars;
    const prev = super.get(key);
    if (prev !== undefined) {
      const prevChars = this.entryChars(prev);
      if (this.work.delete(key)) this.workChars -= prevChars;
      else if (this.hot.delete(key)) this.hotChars -= prevChars;
      super.delete(key);
    }
    // A single giant file (>50% of its tier budget) is returned uncached rather than thrashing the tier.
    if (chars > (maxC >> 1)) return this;
    let curC = work ? this.workChars : this.hotChars;
    while (tier.size > 0 && (tier.size >= maxE || curC + chars > maxC)) {
      const oldestKey = tier.keys().next().value;
      const oldestVal = tier.get(oldestKey);
      const dropped = this.entryChars(oldestVal);
      tier.delete(oldestKey);
      super.delete(oldestKey);
      curC -= dropped;
    }
    if (work) this.workChars = curC + chars;
    else this.hotChars = curC + chars;
    tier.set(key, val);
    return super.set(key, val);
  }
  delete(key) {
    const prev = super.get(key);
    if (prev !== undefined) {
      const prevChars = this.entryChars(prev);
      if (this.work.delete(key)) this.workChars -= prevChars;
      else if (this.hot.delete(key)) this.hotChars -= prevChars;
    }
    return super.delete(key);
  }
  clear() {
    this.known.clear();
    this.hot.clear();
    this.work.clear();
    this.hotChars = 0;
    this.workChars = 0;
    super.clear();
  }
}

class Store {
  constructor({ directory, docsBase = null, maxEntries = MAX_ENTRIES, reconcile = true, uiTemplates = null, slideTemplates = null }) {
    this.directory = directory;
    this.uiTemplates = uiTemplates;
    this.slideTemplates = slideTemplates;
    this.maxEntries = maxEntries;
    // Where a project goes when nobody chose a folder for it.
    this.docsBase = docsBase || path.join(os.homedir(), "Documents", "PenEcho");
    this.file = path.join(directory, "projects.json");
    this.projects = [];
    this.cache = new TextCache();
    // Compared before and after one synchronous refresh to detect changes outside the everyday list.
    this.besideGeneration = 0;
    this.layouts = new Map();
    // { mark(folder), still(folder, names, at) } from the folders' watcher (service.js); without it every read looks at the disk.
    this.watch = null;
    this.deletedFile = path.join(directory, "deleted-lines.json");
    this.saveTimer = null;
    this.saveDirty = false;
    this.reload();
    if (reconcile) this.reconcileDeleted();
  }
  reload() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.saveDirty = false;
    this.cache.clear();
    this.layouts.clear();
    try { this.deleted = JSON.parse(fs.readFileSync(this.deletedFile, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; this.deleted = {}; }
    const prevById = new Map(this.projects.map(p => [p.id, p]));
    this.fresh = false;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (Array.isArray(saved.projects)) {
        // Update matching project objects in place so callers holding a project reference across takeover/reload never diverge from store.projects.
        this.projects = saved.projects.map(fresh => {
          const normalized = fresh && fresh.quickLines === true && fresh.name === "Quick Lines" ? { ...fresh, name:QUICK_LINES } : fresh;
          const existing = normalized?.id && prevById.get(normalized.id);
          if (!existing) return normalized;
          for (const k of Object.keys(existing)) if (!(k in normalized)) delete existing[k];
          return Object.assign(existing, normalized);
        });
      } else {
        this.projects = [];
      }
      // Which version of the example projects this computer was given (examples.js), and whether an upgrade offer is pending.
      this.examples = Number.isInteger(saved.examples) ? saved.examples : 0;
      this.examplesPrompt = Number.isInteger(saved.examplesPrompt) ? saved.examplesPrompt : 0;
    } catch (error) { if (error.code !== "ENOENT") throw failure("BAD_REGISTRY", "The project list could not be read.", 500); this.projects = []; this.fresh = true; this.examples = 0; this.examplesPrompt = 0; }
  }
}

// The rest of the class, by subject. Every part works on the same service.
withParts(Store, [
  require("./store/deleted.js"),
  require("./store/lines-kept.js"),
  require("./store/project-list.js"),
  require("./store/reading.js"),
  require("./store/writing.js"),
  require("./store/walking.js"),
  require("./store/relisting.js"),
  require("./store/generated.js"),
]);

module.exports = { Store, failure, projectReadCancelled, readProjectForStats, writeAtomic, safeName, clip, shortFolder, defaultBase, toolsFolder, leftOut, MY_CANVASES_ID, QUICK_LINES, QUICK_LINES_ID };
