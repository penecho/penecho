"use strict";
// A project in Cloud, shared, archived or as a zip.
const fs = require("node:fs");
const path = require("node:path");
const { NEXT } = require("./next.js");
const { failure } = require("../../projects/store.js");
const { zip } = require("./zip.js");

function addSharing(door) {
  // A project in Cloud, shared, archived or as a zip.
  async function sharingRoutes(req, res, url, parts, action, method, project) {
    // The project's copy in PenEcho Cloud: a read-only link to share, and Sync to keep it there.
    if (action === "cloud") {
      if (method === "GET") return door.send(res, 200, url.searchParams.get("activity") === "1" ? door.requireCloud().activity(project) : await door.requireCloud().status(project));
      if (method === "POST") {
        if (project.quickLines) throw failure("KEPT", "Quick Tasks stays on this computer. Move a Task to a project to sync or share it.");
        const body = await door.readJson(req, 4096);
        return door.send(res, 200, await door.requireCloud().setSync(project, Boolean(body?.sync), { syncDays:body?.syncDays, takeover:Boolean(body?.takeover) }));
      }
      return false;
    }
    if (action === "share") {
      if (method === "POST") {
        if (project.quickLines) throw failure("KEPT", "Quick Tasks stays on this computer. Move a Task to a project to share it.");
        const hasBody = Number(req.headers["content-length"]) > 0 || Boolean(req.headers["transfer-encoding"]);
        const body = hasBody ? await door.readJson(req, 4096) : {};
        return door.send(res, 200, await door.requireCloud().share(project, { syncDays:body?.syncDays, takeover:Boolean(body?.takeover) }));
      }
      if (method === "DELETE") return door.send(res, 200, await door.requireCloud().stopSharing(project));
      return false;
    }
    if (action === "archive" && method === "GET") {
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 50));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      const search = String(url.searchParams.get("q") || "").trim();
      door.service.projection?.ensureProjectIndexed(project);
      if (door.service.projectIndex) {
        return door.send(res, 200, door.service.projectIndex.queryLines(project.id, { archived:true, search, limit, offset }));
      }
      const st = door.service.stateOf(project);
      const all = (st.landed || []).filter(l => !search || String(l.title || l.slug || "").toLowerCase().includes(search.toLowerCase()));
      return door.send(res, 200, { items:all.slice(offset, offset + limit), total:all.length, hasMore:offset + limit < all.length });
    }
    if (action === "zip" && method === "GET") {
      const list = url.searchParams.getAll("path");
      const all = door.store.walk(project).filter(f => !f.path.startsWith(".history/"));
      const wanted = list.length ? all.filter(f => list.some(p => f.path === p || f.path.startsWith(`${p}/`))) : all;
      const folder = path.basename(project.docsPath);
      const body = zip(wanted.map(f => ({ name:`${folder}/${f.path}`, data:fs.readFileSync(door.store.resolve(project, f.path)) })));
      const name = (url.searchParams.get("name") || folder).replace(/[^\p{L}\p{N} ._-]+/gu, "-");
      res.writeHead(200, { "Content-Type":"application/zip", "Content-Disposition":`attachment; filename*=UTF-8''${encodeURIComponent(name)}.zip`, "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff" });
      return res.end(body);
    }
    return NEXT;
  }
  Object.assign(door, { sharingRoutes });
}

module.exports = { addSharing };
