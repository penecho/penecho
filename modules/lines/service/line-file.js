"use strict";
// Reading and writing a Line's own file.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const AskGuard = require("../../projects/ask-guard.js");

module.exports = class LineFile {
  readDoc(project, slug) { return this.store.readText(project, L.linePath(slug)).text; }
  writeDoc(project, slug, md, options) {
    // Starting or reopening work ends the previous Todo disposition. Archive preserves it for Undo/Reopen.
    if (/^todo:/m.test(md)) {
      const { front } = F.splitFront(md);
      if (front.todo && !["ready", "done", "closed", "landed"].includes(front.status)) md = F.setFront(md, { todo:null });
    }
    const key = this.key(project, slug);
    // No Work holds the Line any more: the watch is over, and a person's own edit to the file stands.
    if (this.askKeep.has(key) && !this.heldWorks(project, slug).length) this.askKeep.delete(key);
    const kept = this.askKeep.get(key);
    if (kept) {
      let disk = md;
      try { disk = this.readDoc(project, slug); } catch { /* No file yet: nothing changed outside. */ }
      md = AskGuard.keep(md, kept, disk).md;
    }
    const written = this.store.writeText(project, L.linePath(slug), md, options);
    if (kept) this.askKeep.set(key, AskGuard.snapshot(md));
    return written;
  }
  // From a Work's start until the Line's last Work ends, its sent Asks are kept as the person wrote them.
  watchAsks(project, slug) {
    try { this.askKeep.set(this.key(project, slug), AskGuard.snapshot(this.readDoc(project, slug))); } catch { /* The Line is gone. */ }
  }
  // An Ask an agent rewrote or removed while it worked goes back as it was. The watch ends with the Line's last running Work.
  keepAsks(project, slug, { done = false } = {}) {
    const key = this.key(project, slug), kept = this.askKeep.get(key);
    if (kept) {
      try {
        const md = this.readDoc(project, slug), back = AskGuard.keep(md, kept, md);
        if (back.restored) this.writeDoc(project, slug, back.md);
      } catch { /* The Line is gone, or busy: the next write checks again. */ }
    }
    if (done && !this.heldWorks(project, slug).length) this.askKeep.delete(key);
  }
  isLine(project, slug) {
    if (this.store.isDeleted(project, slug)) return false;
    if (!this.store.exists(project, L.linePath(slug))) return false;
    return this.parsedDoc(project, slug).isLine;
  }
  // A line's file, parsed once for each time it changes. For reading only.
  parsedDoc(project, slug) { return this.store.parsed(project, L.linePath(slug)); }
  // Like parsedDoc(), returning null when absent, deleted, or not a Line. For reading only.
  parsedDocIfThere(project, slug) {
    if (!project || !slug || this.store.isDeleted(project, slug)) return null;
    const doc = this.store.parsedIfThere(project, L.linePath(slug));
    return doc?.isLine ? doc : null;
  }
  // The piece of work anything happening now belongs to.
  currentStep(project, slug) {
    const run = this.runs.get(this.key(project, slug));
    if (run) return run.stepId;
    try {
      const steps = F.parseLine(this.readDoc(project, slug)).steps;
      return ([...steps].reverse().find(s => !s.done && F.AGENT_LIKE(s)) || [...steps].reverse().find(F.AGENT_LIKE))?.id || "";
    } catch { return ""; }
  }
  sync(project, { changedLine = "" } = {}) {
    this.changedState(project);
    // During a local send the Task and its status must be durable now. The existing
    // watcher rebuilds the project README and memory cooperatively on its next pass.
    // Offline services without that pass still need the complete synchronous sync.
    const single = changedLine && this.timer && !this.cloudOnly && !this.ownerLost();
    const scan = single
      ? this.store.syncGenerated(project, this.trunkOf(project), [{ path:L.linePath(changedLine) }], { statusOnly:true })
      : this.store.syncGenerated(project, this.trunkOf(project), this.folderList(project));
    this.onChange(project.id);
    if (!this.foldersHeld && !this.closing && !this.closed) {
      this.eventBus?.emitProjectChange?.(project.id, { rev:this.stateVersion });
    }
    return scan;
  }
  // Immediate (non-coalesced) single-line push when workflow choosing settles on a Task, so an open Task Detail page flips instantly.
  emitWorkflowSync(project, slug, extra = {}) {
    if (!project?.id || !slug || this.foldersHeld || this.closing || this.closed) return false;
    return Boolean(this.eventBus?.publish?.("line-updated", {
      projectId:project.id,
      slug,
      workflowSync:true,
      ts:Date.now(),
      ...(extra && typeof extra === "object" ? extra : {}),
    }, { projectId:project.id }));
  }
  stopAll(project) {
    try { for (const topic of this.store.scan(project).topics) this.stopRun(project, topic.slug); } catch { /* Its folder may be gone already. */ }
  }
};
