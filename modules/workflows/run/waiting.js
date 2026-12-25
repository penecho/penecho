"use strict";
// A run that waits: for a time, or for other Lines to finish.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { MAX_TIMER_MS } = require("./limits.js");
const { parseWorkflowFront } = require("./front.js");
const { clearRetryTimer } = require("./timer.js");
const { isBlockedCanvasWorkflowRun, isEnabledForLine } = require("./picks.js");
const { stateOf } = require("./state.js");
const { finalizeRun } = require("./finish.js");

// Schedule a wake-up timer for a waiting workflow Line.
function scheduleRetryTimer(service, project, slug, retryAt) {
  const key = service.key(project, slug);
  const timers = (service.workflowTimers ||= new Map());
  const prev = timers.get(key);
  if (prev) clearTimeout(prev);

  const nowFn = typeof service.now === "function" ? service.now : () => Date.now();
  const delay = Math.max(10, Math.min(MAX_TIMER_MS, Number(retryAt) - nowFn()));
  const timer = setTimeout(() => {
    timers.delete(key);
    if (service.closing || service.closed) return;
    wakeIfDue(service, project, slug).catch(() => {});
  }, delay);
  timer.unref?.();
  timers.set(key, timer);
}
async function wakeIfDue(service, project, slug, { force = false } = {}) {
  if (!service.workflows || service.closing || service.closed) return false;
  if (!service.store.exists(project, L.linePath(slug))) return false;
  const doc = F.parseLine(service.readDoc(project, slug));
  const header = parseWorkflowFront(doc.front);
  if (!header || header.state !== "waiting") return false;
  if (!isEnabledForLine(service, doc)) {
    clearRetryTimer(service, project, slug);
    const runState = stateOf(doc, { service, project, slug });
    finalizeRun(service, project, slug, doc, runState, { finalState:"stopped" });
    if (doc.status === "waiting") {
      service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"done", why:null }));
      service.sync(project);
    }
    return false;
  }
  const waitingState = stateOf(doc, { service, project, slug });
  if (isBlockedCanvasWorkflowRun(service, project, slug, doc, waitingState)) {
    clearRetryTimer(service, project, slug);
    finalizeRun(service, project, slug, doc, waitingState, { finalState:"done", skipNextButtons:true });
    if (doc.status === "waiting") {
      service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"done", why:null }));
      service.sync(project);
    }
    return false;
  }
  const nowFn = typeof service.now === "function" ? service.now : () => Date.now();
  if (!force && header.retryAt && nowFn() < header.retryAt) {
    scheduleRetryTimer(service, project, slug, header.retryAt);
    return false;
  }
  clearRetryTimer(service, project, slug);
  const md = F.setFront(thisDocText(service, project, slug), {
    status:"working",
    why:null,
    finished:null,
    "workflow state":"running",
    "workflow retry":null,
    "workflow wait":null,
  });
  service.writeDoc(project, slug, md);
  service.sync(project);
  await service.next(project, slug);
  return true;
}
function thisDocText(service, project, slug) {
  return service.readDoc(project, slug);
}
// The Lines of a project whose workflow waits, found again only for the Lines whose own file changed. Walking every project's whole
// folder every 3 s took a quarter of the server's time on a folder of 14,000 files (2026-12-09), and reading every Line a second on the
// same folder after each change anywhere in it, so:
//   - the folder's list comes from the cooperative walk (folder-watch.js keyAsync), which yields to the server and, once it has the
//     list, is not walked again for a notification that changed nothing;
//   - a change that moved the list's key but no Line's file (an agent's output, a picture) reads no Line, and a Line's file that changed
//     is the only one read again, each Line's file being known by its entry in the list (path, time, size, change time);
//   - the Lines to read are read in pieces, the server's other work between them.
// A service without a folder watcher is read as it was, all at once.
const LINE_PIECE = 40;
const LINE_FILES = new WeakMap();
const toTheLoop = () => new Promise(resolve => setImmediate(resolve));
// The Line files of a list (a list is not changed once made, so each is sorted out once).
function lineFilesOf(listed) {
  let files = LINE_FILES.get(listed);
  if (!files) LINE_FILES.set(listed, files = listed.filter(f => L.isLinePath(f.path) && !f.path.endsWith(".tasks.md")));
  return files;
}
const waitsAt = t => parseWorkflowFront(t.doc?.front)?.state === "waiting" || Boolean(t.doc?.front?.["autopilot retry"]);
// The slugs of the project's waiting Lines, or null when the service closed meanwhile.
async function waitingSlugs(service, project) {
  const folder = typeof service.folderKeyAsync === "function" ? await service.folderKeyAsync(project, 3000) : null;
  if (service.closing || service.closed) return null;
  const known = service.waitingWorkflowLines || (service.waitingWorkflowLines = new Map());
  const was = known.get(project.id), listed = folder ? folder.listed || folder.files : null;
  const deleted = service.store.deletedVersion || 0;
  if (folder && was?.key === folder.key && was.deleted === deleted) return was.slugs;
  if (!listed) return service.store.scan(project, null, { trust:true }).topics.filter(waitsAt).map(t => t.slug);
  // What is known of each Line's file stands while its entry in the list does; a Line put away or brought back changes what a name
  // means, so then all are read again.
  const files = lineFilesOf(listed), before = was?.deleted === deleted ? was.lines : null;
  const lines = new Map(), unread = [];
  for (const f of files) {
    const sig = `${f.mtime}\u0001${f.size}\u0001${f.gen || ""}`, kept = before?.get(f.path);
    if (kept?.sig === sig) lines.set(f.path, kept); else unread.push({ f, sig });
  }
  for (let at = 0; at < unread.length; at += LINE_PIECE) {
    const piece = unread.slice(at, at + LINE_PIECE), read = new Map(service.store.scan(project, piece.map(x => x.f), { trust:true }).topics.map(t => [t.path, t]));
    for (const { f, sig } of piece) { const t = read.get(f.path); lines.set(f.path, { sig, slug:t && waitsAt(t) ? t.slug : "" }); }
    if (at + LINE_PIECE < unread.length) { await toTheLoop(); if (service.closing || service.closed) return null; }
  }
  const slugs = [];
  for (const f of files) { const slug = lines.get(f.path)?.slug; if (slug) slugs.push(slug); }
  known.set(project.id, { key:folder.key, deleted, lines, slugs });
  return slugs;
}
async function checkWaitingPass(service, force) {
  for (const project of [...(service.store?.projects || [])]) {
    if (service.closing || service.closed) return;
    // Do not race a project's first startup preview or initial cold hydration; the periodic pass or
    // an explicit forced check picks it up right after (PE-2608).
    if (!force && (service.inflightStartup?.has?.(project.id) || (!service.states?.get?.(project.id)?.state && service.inflightState?.has?.(project.id)))) continue;
    let slugs;
    try { slugs = await waitingSlugs(service, project); } catch { continue; }
    if (!slugs || service.closing || service.closed) return;
    if (!service.store.projects.includes(project)) continue;
    for (const slug of slugs) {
      wakeIfDue(service, project, slug, { force }).catch(() => {});
      service.autopilotWake?.(project, slug, { force });
    }
  }
}
// Looks at every project's waiting Lines and wakes those whose time has come (`force`: whatever the time). It never rejects, and
// gives back a promise that is done when the check is. One check runs at a time: one asked for meanwhile (a quota that came back, the
// next 3 s) is joined into one more pass after this one, forced if any of them was, so what it was asked for is never missed.
function checkWaitingWorkflows(service, { force = false } = {}) {
  if (!service.workflows || service.closing || service.closed) return Promise.resolve();
  const gate = service.waitingWorkflowCheck || (service.waitingWorkflowCheck = { running:null, again:false, force:false });
  if (gate.running) { gate.again = true; gate.force ||= force; return gate.running; }
  gate.running = (async () => {
    try {
      let now = force;
      for (;;) {
        await checkWaitingPass(service, now);
        if (!gate.again || service.closing || service.closed) break;
        now = gate.force; gate.again = false; gate.force = false;
      }
    } catch { /* Checked again at the next one. */ } finally { gate.running = null; gate.again = false; gate.force = false; }
  })();
  return gate.running;
}

module.exports = { scheduleRetryTimer, wakeIfDue, lineFilesOf, checkWaitingWorkflows };
