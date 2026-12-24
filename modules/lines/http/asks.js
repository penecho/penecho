"use strict";
// Questions about a project, its files and meetings.
const fs = require("node:fs");
const path = require("node:path");
const { NEXT } = require("./next.js");
const { failure, clip } = require("../../projects/store.js");
const { find:findIn } = require("../../projects/find.js");
const { askProject } = require("../../agents/ask.js");

function addAsks(door) {
  // Questions about a project, its files and meetings.
  async function askRoutes(req, res, url, parts, action, method, project) {
    // Ask tab: one saved agent answers a question about the project. Leaving the page stops it.
    if (action === "ask" && method === "POST") {
      const body = await door.readJson(req, 8192).catch(() => ({})), stop = new AbortController();
      res.on("close", () => { if (!res.writableEnded) stop.abort(); });
      const answered = await askProject(door.service, project, { question:body?.question, preset:body?.preset, signal:stop.signal });
      return door.send(res, 200, { ...answered, id:door.asks.add(project, answered).id });
    }
    // The Asks answered before, newest first; one can be deleted.
    if (action === "asks" && method === "GET" && !parts[3]) return door.send(res, 200, { asks:door.asks.list(project) });
    if (action === "asks" && method === "DELETE" && parts[3]) return door.send(res, 200, { asks:door.asks.remove(project, clip(parts[3], 40)) });
    // Orchestrator tab: its Lines, starting one, the statistics, model prices, and any of its functions (orchestrator.js).
    if (action === "orchestrator") {
      const what = parts[3] || "";
      if (!what && method === "GET") {
        // The composer immediately requests this list after sending. Share any
        // async state build in progress instead of racing it with a sync walk.
        const entry = await door.service.cachedStateAsync(project);
        return door.send(res, 200, { sessions:door.orchestrator.sessions(project, entry), tools:door.orchestrator.TOOLS.map(([n, a, d]) => ({ do:n, args:a, does:d })), kinds:door.orchestrator.KINDS });
      }
      if (what === "save" && !parts[4] && method === "POST") return door.send(res, 200, await door.orchestrator.start(project, await door.readJson(req, 512 * 1024), { deferred:true }));
      if (!what && method === "POST") return door.send(res, 200, await door.orchestrator.start(project, await door.readJson(req, 512 * 1024)));
      if (method === "GET" && (what === "stats" || what === "agents")) await door.service.cachedStateAsync(project);
      if (what === "stats" && method === "GET") return door.send(res, 200, { ...door.orchestrator.stats(project, { kind:url.searchParams.get("kind") || "", days:Number(url.searchParams.get("days")) || 0 }), models:door.orchestrator.prices() });
      if (what === "agents" && method === "GET") return door.send(res, 200, door.orchestrator.agentRecord(project));
      // Every project on this computer, not only this one (the page says so).
      if (what === "index" && method === "GET") return door.send(res, 200, await door.orchestrator.indexAsync({ days:Number(url.searchParams.get("days")) || 0, scope:url.searchParams.get("scope") || "all" }));
      if (what === "prices" && method === "POST") return door.send(res, 200, door.orchestrator.setPrice(await door.readJson(req, 16384)));
      // The reviewer and sync settings by the input box (orch-review.js). Sync only ever runs from this click.
      if (what === "settings" && method === "GET") return door.send(res, 200, door.orchestrator.settings());
      if (what === "settings" && method === "POST") return door.send(res, 200, door.orchestrator.setSettings(await door.readJson(req, 4096)));
      if (what === "sync" && method === "POST") return door.send(res, 200, await door.syncFromCloud());
      if (what === "review" && !parts[4] && method === "POST") return door.send(res, 200, door.orchestrator.requestReview(project, await door.readJson(req, 4096)));
      if (what === "review" && parts[4] === "stop" && method === "POST") return door.send(res, 200, door.orchestrator.stopReview(project, await door.readJson(req, 4096)));
      if (what === "review" && parts[4] === "continue" && method === "POST") return door.send(res, 200, door.orchestrator.continueReview(project, await door.readJson(req, 4096)));
      if (what === "review" && parts[4] === "resend" && method === "POST") return door.send(res, 200, door.orchestrator.resendReview(project, await door.readJson(req, 4096)));
      if (what === "review" && parts[4] === "ignore" && method === "POST") return door.send(res, 200, door.orchestrator.ignoreReview(project, await door.readJson(req, 4096)));
      if (what === "call" && method === "POST") {
        const body = await door.readJson(req, 512 * 1024), stop = new AbortController();
        res.on("close", () => { if (!res.writableEnded) stop.abort(); });
        return door.send(res, 200, await door.orchestrator.call(project, body, { signal:stop.signal }));
      }
      return false;
    }
    if (action === "find" && method === "GET") {
      const { state, topics } = await door.service.cachedStateAsync(project);
      return door.send(res, 200, findIn(door.service.store, door.service.activity, project, clip(url.searchParams.get("q"), 300), { tab:url.searchParams.get("tab"), status:url.searchParams.get("status"), exact:url.searchParams.get("exact") === "1" || url.searchParams.get("exact") === "true", state, topics }));
    }
    if (action === "file" && (method === "GET" || method === "HEAD")) return door.sendFile(req, res, project, url);
    if (action === "result-file" && method === "GET") {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Open this code file on the computer running PenEcho.", 403);
      const detail = url.searchParams.get("doc"), href = url.searchParams.get("href");
      const workResult = await door.service.recoveredWorkResult(project, detail);
      const file = door.workCodeLinks(project, detail, href, workResult).get(href);
      if (!file) throw failure("NOT_FOUND", "This Run no longer links to an available project file.", 404);
      return door.serveFile(req, res, file, { code:true });
    }
    // A page folder (N3): its index.html, and what it loads by relative links, at an address that keeps the folder's shape.
    if (action === "page" && method === "GET") return door.sendPage(req, res, project, parts.slice(3).join("/"), url);
    // A code folder's own tab syncs that folder alone, named by the project's folder it matches, never by a path of the page's choosing.
    if (action === "sync" && method === "POST") {
      const body = await door.readJson(req, 4096).catch(() => ({}));
      return door.send(res, 200, await door.service.syncRecent(project, { folder:body?.folder ? door.service.folderMatch(project, String(body.folder)) : "" }));
    }
    // The project's own folders, picked by name. The path comes from the project, never from the page.
    if (action === "open-folder" && method === "POST") {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Folders can only be opened on the computer running PenEcho.", 403);
      const body = await door.readJson(req, 4096).catch(() => ({}));
      let folder = body?.which === "code" ? (body?.folder ? door.service.folderMatch(project, String(body.folder)) : project.codePaths[0]) : project.docsPath;
      if (body?.which === "canvas" && body?.path) {
        const rel = door.service.checkSource(String(body.path));
        const candidate = door.service.store.resolve(project, path.dirname(rel));
        folder = fs.existsSync(candidate) && fs.statSync(candidate).isDirectory() ? candidate : project.docsPath;
      }
      if (!folder) throw failure("NOT_FOUND", "This project has no code folder.", 404);
      return door.send(res, 200, await door.folderOpener.open(folder));
    }
    // A MeetCue meeting as a line of this project, and this project's memory and finished lines sent to MeetCue.
    if (action === "meetings" && !parts[3] && method === "POST") return door.send(res, 200, await door.meetcue.addMeeting(project, await door.readJson(req, 4096)));
    if (action === "meetcue" && !parts[3] && method === "POST") return door.send(res, 200, await door.meetcue.sendToMeetCue(project, await door.readJson(req, 65536).catch(() => ({}))));
    return NEXT;
  }
  Object.assign(door, { askRoutes });
}

module.exports = { addAsks };
