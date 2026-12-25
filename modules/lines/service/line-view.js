"use strict";
// The first answer for a page that opens: one Line, or the start of a project.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Light = require("../../projects/light-state.js");
const { replaceCache, startupChunks } = require("./read-cache.js");
const { WATCH_MS } = require("./run-output.js");
const { LIST_FRESH_MS, STARTUP_MIN_LINES, STATE_FRESH_MS, WARM_STATE_LRU, singleFlight } = require("./state-inputs.js");
const { filesSince } = require("./state-views.js");
const { stateSince } = require("../../projects/state-delta.js");

module.exports = class LineView {
  constructor(source) {
    this.source = source;
    this.sent = new Map();
  }
  forget(id) {
    this.sent.delete(id);
    this.sent.delete(id + "\u0001light");
  }
  stateFor(project, view, { line = "", full = "", parts = "" } = {}) {
    const wants = view === "light" ? Light.wantsOf({ full, parts }) : null;
    const kept = this.source.loadSync(project), name = view === "line" ? `line\u0001${line}` : wants ? `light\u0001${wants.full}\u0001${wants.parts}` : view;
    // The page that lists the folder's files is given every one of them; the others are made from the everyday list.
    // So is a project small enough to be sent whole by its everyday list alone (a few Lines beside a big folder of files).
    const entry = kept.everyday && wants && (wants.parts.includes("files") || (kept.small ??= Light.isSentWhole(kept.state))) ? this.source.whole(project, kept, STATE_FRESH_MS) : kept;
    return this.source.shape(project, kept, entry, view, wants, name, line);
  }
  scheduleStartupHydration(project, opening) {
    if (!opening || opening.hydrating || opening.hydrationScheduled || this.source.closing()) return;
    opening.hydrationScheduled = true;
    setImmediate(() => {
      if (this.source.closing() || this.source.previews.get(project.id) !== opening || opening.hydrating) return;
      opening.hydrating = true;
      this.source.load(project).then(entry => {
        if (this.source.closing() || this.source.current(project) !== entry) return;
        this.source.changed(project);
        // Keep the next launch's sidebar fast even when the list was
        // requested only once, before the full state was available.
        return this.source.refresh(project);
      }).catch(() => { this.source.previews.delete(project.id); });
    });
  }
  // Only the first, unexpanded local page may use provisional rows. Never put
  // them in states, the project index, the shelf, or the full-line memo.
  async startupView(project, { summaryOnly = false } = {}) {
    if (!this.source.canPreview() || this.source.closing() || this.source.current(project)?.state) return null;
    return singleFlight(this.source.inflight, project.id, async () => {
      const startLineWriteVersion = this.source.writes();
      const folder = await this.source.folder(project, STATE_FRESH_MS);
      const version = this.source.version(project);
      const files = folder.listed;
      if (this.source.current(project)?.state || this.source.closing() || files.length >= this.source.maxEntries()
        || files.filter(f => L.isLinePath(f.path)).length < STARTUP_MIN_LINES) return null;
      // The list can arrive before /state checks the current checkout. Use
      // the same branch information for both reads so they can share a view.
      if (!project.trunkCache) await this.source.branch(project);
      const memory = this.source.memory(project);
      const key = folder.key + "\u0002" + memory;
      const prior = this.source.previews.get(project.id), now = Date.now();
      const deadlineOk = Boolean(prior && now < (prior.reviewDeadline ?? Infinity));
      const hydratingNow = Boolean(prior && ((prior.hydrationScheduled && !prior.hydrating) || (prior.hydrating && this.source.hydrating(project))));
      // Background work may change the in-memory key while the first page is
      // being filled in. A changed inventory must still invalidate that page.
      if (prior?.folderKey === folder.key && deadlineOk && prior.lineWriteVersion === this.source.writes()) {
        if (prior.key === key && (prior.until > now || hydratingNow)) return prior;
        if (hydratingNow && (summaryOnly || now - prior.createdAt < 60_000)) return prior;
      }
      // A later sidebar-only poll also gets the complete summary, even if
      // nobody opened this project to start background hydration.
      if (prior?.hydrating || prior?.until <= now || this.source.hydrating(project)) return null;
      const file = path.join(this.source.directory, "startup-" + F.hashText(project.id) + ".json");
      const startup = { saved:new Map(), rows:new Map() };
      try {
        const data = JSON.parse(await fs.promises.readFile(file, "utf8"));
        if (data.version === 1 && data.id === project.id) startup.saved = new Map(data.rows);
      } catch { /* First launch, or a damaged projection. Rebuild from Markdown. */ }
      if (this.source.closing()) return null;
      const made = await this.source.build(project, files, { startup });
      if (this.source.closing() || this.source.current(project)?.state || Light.isSentWhole(made.state)) return null;
      try {
        // Each row is individually keyed by its full line dependency hash, so persisting unchanged
        // finished rows stays safe even if another Task wrote a file during startup (PE-2608).
        if (startup.rows.size !== startup.saved.size || [...startup.rows].some(([id, row]) => startup.saved.get(id) !== row)) {
          await replaceCache(file, startupChunks(project.id, startup.rows));
        }
      } catch { /* A read-only cache should not prevent startup. */ }
      if (this.source.closing() || this.source.current(project)?.state) return null;
      const changed = version !== this.source.version(project) || memory !== this.source.memory(project);
      if (this.source.writes() !== startLineWriteVersion) return null;
      if (version !== this.source.version(project)) {
        const latest = await this.source.folder(project, STATE_FRESH_MS);
        if (latest.key !== folder.key || this.source.closing() || this.source.current(project)?.state) return null;
      }
      const state = Light.lightState(made.state, {}, startup.rows);
      // A poll must replace the preview when token totals and file references arrive.
      state.rev = "startup-" + made.state.rev;
      const reviewDeadline = made.nextReviewDeadline ?? Infinity;
      const builtAt = Date.now();
      const view = { key, folderKey:folder.key, state, summary:this.source.summary(project, made.state), reviewDeadline, lineWriteVersion:this.source.writes(), createdAt:builtAt,
        watchAfter:prior?.watchAfter || builtAt + WATCH_MS, until:changed ? builtAt : Math.min(reviewDeadline, builtAt + LIST_FRESH_MS) };
      this.source.previews.set(project.id, view);
      if (this.source.previews.size > WARM_STATE_LRU) this.source.previews.delete(this.source.previews.keys().next().value);
      if (changed) this.scheduleStartupHydration(project, view);
      return view;
    });
  }
  async stateForAsync(project, view, { line = "", full = "", parts = "" } = {}) {
    const wants = view === "light" ? Light.wantsOf({ full, parts }) : null;
    if (wants && !wants.parts.length && !wants.full.length) {
      const opening = await this.startupView(project);
      if (opening) {
        this.scheduleStartupHydration(project, opening);
        return opening.state;
      }
    }
    const kept = await this.source.load(project), name = view === "line" ? `line\u0001${line}` : wants ? `light\u0001${wants.full}\u0001${wants.parts}` : view;
    const entry = kept.everyday && wants && (wants.parts.includes("files") || (kept.small ??= Light.isSentWhole(kept.state))) ? await this.source.wholeAsync(project, kept, STATE_FRESH_MS) : kept;
    return this.source.shape(project, kept, entry, view, wants, name, line);
  }
  filesSince(state, key, since) { return filesSince(state, key, since); }
  stateSince(project, state, base, { rev = "" } = {}) {
    return stateSince(this.sent, project.id, state, base, { rev, shelfRev:this.source.shelfRevision(project) });
  }
};
