"use strict";
// Lines: visits, statistics, moving, unsent Asks, copies and uploads.
const path = require("node:path");
const { NEXT } = require("./next.js");
const { failure, clip } = require("../../projects/store.js");
const { fitPicture } = require("../../../packages/platform/picture-size.js");
const { annotateUsage } = require("../../usage/usage-stats.js");
const { cachedHomeStatisticsAsync } = require("../../insights/home-statistics.js");
const { MAX_UPLOAD } = require("./limits.js");

function addLines(door) {
  // Lines: visits, statistics, moving, unsent Asks, copies and uploads.
  async function lineRoutes(req, res, url, parts, action, method, project) {
    if (action === "visits" && method === "POST" && !parts[3] && !door.service.cloudOnly) {
      const body = await door.readJson(req, 64 * 1024);
      const visits = door.service.homeMetricsDb?.recordVisits(project.id, { visits:body?.visits, seed:body?.seed }) || {};
      return door.send(res, 200, { ok:true, visits });
    }
    if (action === "home-statistics" && method === "GET" && !parts[3] && !door.service.cloudOnly) {
      await new Promise(resolve => setImmediate(resolve));
      const { state } = await door.service.cachedStateAsync(project);
      return door.send(res, 200, await cachedHomeStatisticsAsync({ state, workflows:door.service.workflows, project, service:door.service, homeMetricsDb:door.service.homeMetricsDb }));
    }
    // Project-level Autopilot Home summary, silent Line formation undo, task-to-Line move learning, and Line lifecycle/Brief view.
    if (action === "autopilot-summary" && method === "GET") {
      const { state } = await door.service.cachedStateAsync(project);
      const all = [...(state.lines || []), ...(state.backlog || []), ...(state.landed || [])];
      const summary = door.service.lineGrouping
        ? door.service.lineGrouping.projectAutopilotSummary(project.id, all)
        : { ready:[], running:[], waiting:[], weekly:{ finishedAutonomously:0, autoFixed:0, askedYou:0 }, clusters:[], recentTasks:[] };
      return door.send(res, 200, summary);
    }
    if (action === "move-task" && method === "POST") {
      const body = await door.readJson(req, 16 * 1024) || {};
      const resMove = door.service.lineGrouping ? door.service.lineGrouping.learnMove(project.id, body) : { ok:true, learned:0 };
      door.service.changed(project);
      return door.send(res, 200, resMove);
    }
    if (action === "undo-auto-form" && method === "POST") {
      const body = await door.readJson(req, 8192) || {};
      const resUndo = door.service.lineGrouping
        ? (body.restore ? door.service.lineGrouping.restoreAutoForm(project.id, String(body.lineId || "")) : door.service.lineGrouping.undoAutoForm(project.id, String(body.lineId || "")))
        : { ok:true };
      door.service.changed(project);
      return door.send(res, 200, resUndo);
    }
    // One Line's Personal agent: what it answered here, its suggestions for open questions, Change, Not a problem, and turning it off here.
    if (action === "lines" && parts[3] && parts[4] === "personal") {
      const slug = decodeURIComponent(parts[3]), what = parts[5] || "";
      if (!door.service.personal) return door.send(res, 200, { available:false });
      if (!what && method === "GET") return door.send(res, 200, door.service.personalLineView(project, slug));
      const body = (await door.readJson(req, 64 * 1024).catch(() => null)) || {};
      if (!what && method === "PUT") { const view = door.service.personalSetOff(project, slug, Boolean(body.off)); door.service.changedState?.(); return door.send(res, 200, view); }
      if (what === "change" && method === "POST") { const out = await door.service.personalChange(project, slug, { answerId:String(body.answerId || ""), answer:String(body.answer ?? ""), scope:String(body.scope || "once") }); door.service.changedState?.(); return door.send(res, 200, out); }
      if (what === "not-a-problem" && method === "POST") { const out = await door.service.personalNotAProblem(project, slug, { work:String(body.work || ""), finding:String(body.finding || "") }); door.service.changedState?.(); return door.send(res, 200, out); }
      throw failure("NOT_FOUND", "No such Personal agent call.", 404);
    }
    if (action === "lines" && parts[3] && parts[4] === "open" && !parts[5] && method === "GET") {
      return door.send(res, 200, await door.service.openLineView(project, decodeURIComponent(parts[3]), { fast:url.searchParams.get("fast") === "1" }));
    }
    if (action === "lines" && parts[3] && parts[4] === "lifecycle" && method === "GET") {
      const slug = decodeURIComponent(parts[3]);
      const { state } = await door.service.cachedStateAsync(project);
      const l = [...(state.lines || []), ...(state.backlog || []), ...(state.landed || [])].find(x => x.id === slug || x.slug === slug);
      if (!l) throw failure("NOT_FOUND", "Task not found.", 404);
      const enriched = {
        ...l,
        projectId:project.id,
        stations:(l.stations || []).map(st => {
          const full = door.service.stationResult?.(project, st)?.text || door.service.stationResults?.get?.(st)?.text || "";
          return full ? { ...st, fullOut:full } : st;
        }),
      };
      const life = door.service.lineGrouping
        ? door.service.lineGrouping.projectLineLifecycle(enriched, { challengers:door.service.challengers?.views() || [], skills:door.service.skills?.views() || [] })
        : null;
      return door.send(res, 200, { lifecycle:life });
    }
    // New workflow / Change with AI: a Line whose agent interviews the person and makes the workflow (workflow-talk.js).
    if (action === "workflow-talk" && method === "POST" && !parts[3]) {
      const saved = await door.service.startWorkflowTalk(project, await door.readJson(req, 16 * 1024) || {});
      annotateUsage(res, "line-new");
      return door.send(res, 200, saved);
    }
    if (action === "unsent" && method === "POST") {
      const body = await door.readJson(req, 512 * 1024), saved = await door.service.saveUnsent(project, body);
      if (saved.lineCreated === true) annotateUsage(res, "line-new");
      // Sent to the Orchestrator from a Line's box: it starts now. If it cannot, the Ask stays on the Line, Not sent, and says why.
      if (saved.orchestrate && body.run === true && saved.step) {
        try { return door.send(res, 200, { ...saved, run:await door.service.runUnsent(project, saved.slug, { step:saved.step, preset:typeof body.preset === "string" ? body.preset : "" }) }); }
        catch (error) { return door.send(res, 200, { ...saved, runError:error.message || "The Orchestrator could not start." }); }
      }
      return door.send(res, 200, saved);
    }
    if (action === "yours" && method === "POST") {
      const body = await door.readJson(req, 512 * 1024), saved = await door.service.saveYours(project, body);
      if (saved.lineCreated === true) annotateUsage(res, "line-new");
      if (body.kind !== "canvas") annotateUsage(res, "line-note");
      return door.send(res, 200, saved);
    }
    if (action === "copy" && method === "POST") {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "This copies on the computer running PenEcho.", 403);
      const body = await door.readJson(req, 512 * 1024);
      return door.send(res, 200, Array.isArray(body?.paths) ? await door.service.copyFiles(project, body) : await door.service.copyWords(body));
    }
    if (action === "upload" && method === "POST") {
      const dir = clip(url.searchParams.get("dir"), 300) || "files/_incoming";
      if (!/^files(\/[^/]+)*$/.test(dir) || dir.split("/").includes("..")) throw failure("BAD_PATH", "Uploads go in the files folder.");
      // A picture sent with an Ask or a note is made smaller (picture-size.js); a file added on the Files page is kept as it is.
      const sent = await door.readOwnerRaw(req, MAX_UPLOAD), bytes = dir === "files/added" ? sent : await fitPicture(sent);
      const relative = door.store.uniquePath(project, dir, url.searchParams.get("name") || "file");
      door.store.writeBytes(project, relative, bytes);
      return door.send(res, 200, { path:relative, name:path.basename(relative), size:bytes.length });
    }
    return NEXT;
  }
  Object.assign(door, { lineRoutes });
}

module.exports = { addLines };
