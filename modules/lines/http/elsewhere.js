"use strict";
// Schedules, meetings, the old Library, and what was read.
const { NEXT } = require("./next.js");
const { failure } = require("../../projects/store.js");

function addElsewhere(door) {
  // Schedules, meetings, the old Library, and what was read.
  async function elsewhereRoutes(req, res, url, parts, method) {
    // Schedules (schedules.js): the page's list, New and Edit, Turn off, and Run now.
    if (parts[0] === "schedules") {
      const id = parts[1] || "";
      if (parts.length === 1 && method === "GET") return door.send(res, 200, { schedules:door.schedules.views(), canRun:!door.service.cloudOnly });
      if (door.service.cloudOnly) throw failure("NO_SCHEDULES", "Schedules run in PenEcho on a computer.", 409);
      if (parts.length === 1 && method === "POST") {
        const body = await door.readJson(req, 64 * 1024);
        const made = door.schedules.create(body || {});
        if (made.mode === "continue" && made.line) door.tagScheduleLine(made);
        return door.send(res, 200, { schedule:door.schedules.view(made) });
      }
      if (parts.length === 2 && method === "PATCH") return door.send(res, 200, { schedule:door.schedules.view(door.schedules.update(id, await door.readJson(req, 64 * 1024) || {})) });
      if (parts.length === 2 && method === "DELETE") {
        if (!door.schedules.remove(id)) throw failure("NOT_FOUND", "That schedule was turned off already.", 404);
        door.service.changedState?.();
        return door.send(res, 200, { ok:true });
      }
      if (parts.length === 3 && parts[2] === "run" && method === "POST") {
        try {
          const run = await door.schedules.trigger(id);
          return door.send(res, 200, { schedule:door.schedules.view(door.schedules.get(id)), run });
        } catch (error) {
          if (error.code === "ACTIVE") return door.send(res, 409, { error:error.message, code:"ACTIVE", run:error.run });
          throw error;
        }
      }
      return false;
    }
    if (parts[0] === "meetcue" && (method === "GET" || method === "DELETE")) {
      const answer = await door.meetcue.passThrough(method, parts.slice(1).map(encodeURIComponent).join("/"), url.search);
      return door.send(res, answer.status, answer.body);
    }
    // Every Canvas of the old Library that this server can reach, and whether it is already in a project.
    if (parts[0] === "library" && parts.length === 1 && method === "GET") return door.send(res, 200, await door.service.libraryList());
    // What has been read, for every project on this computer (line-reads.js). ?stamp= answers { same:true } while no file changed.
    if (parts[0] === "reads" && parts.length === 1 && method === "GET") {
      // Before the desktop app has opened the folders nothing in them is looked at; the page keeps its own marks until then.
      if (door.service.foldersHeld) return door.send(res, 200, { stamp:"held", projects:{} });
      const projects = {}, stamps = [];
      for (const p of door.store.projects) {
        if (!p.docsPath || p.missing) continue;
        const kept = door.lineReads.read(p);
        projects[p.id] = kept;
        stamps.push(`${p.id}=${kept.stamp}`);
      }
      const stamp = stamps.join(",");
      return door.send(res, 200, url.searchParams.get("stamp") === stamp ? { same:true, stamp } : { stamp, projects });
    }
    if (method === "GET" && parts[0] === "orchestrator" && parts[1] === "index" && parts.length === 2) {
      return door.send(res, 200, await door.orchestrator.indexAsync({ days:Number(url.searchParams.get("days")) || 0, scope:url.searchParams.get("scope") || "all" }));
    }
    return NEXT;
  }
  Object.assign(door, { elsewhereRoutes });
}

module.exports = { addElsewhere };
