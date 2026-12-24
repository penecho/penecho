"use strict";
// Notes & Cards.
const { isJsonRequest, readJson, send } = require("../reply.js");
const { browserRequestError, publicFetchRequestError } = require("../access.js");
const { noteLibrary, syncNotes } = require("../notes.js");
const { NEXT } = require("./next.js");

// Notes & Cards.
async function noteRoutes(req, res, url) {
  if (url.pathname === "/api/notes" || url.pathname === "/api/notes/sync" || url.pathname.startsWith("/api/notes/")) {
    const error = req.method === "GET" ? publicFetchRequestError(req) : browserRequestError(req);
    if (error) return send(res, 403, { error });
    try {
      if (req.method === "GET" && url.pathname === "/api/notes") return send(res, 200, url.searchParams.has("limit")
        ? await noteLibrary.page(Object.fromEntries(url.searchParams)) : { notes:await noteLibrary.list() });
      if (req.method === "GET" && url.pathname.startsWith("/api/notes/") && url.pathname !== "/api/notes/sync") {
        return send(res, 200, { note:await noteLibrary.get(decodeURIComponent(url.pathname.slice("/api/notes/".length))) });
      }
      if (req.method === "POST" && url.pathname === "/api/notes/sync") { await noteLibrary.syncCloud(); return send(res, 200, { notes:await noteLibrary.list() }); }
      if (req.method === "PUT" && url.pathname.startsWith("/api/notes/")) {
        if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json." });
        const body = await readJson(req, 2 * 1024 * 1024), id = decodeURIComponent(url.pathname.slice("/api/notes/".length));
        if (body.entry?.id !== id || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 0) return send(res, 400, { error:"A note and its expected version are required." });
        const note = await noteLibrary.put(body.entry, body.expectedVersion);
        void syncNotes();
        return send(res, 200, { note });
      }
      return send(res, 405, { error:"Method Not Allowed" });
    } catch (error) { return send(res, error.status || (error.code === "INVALID_NOTE_CARD" ? 400 : 500), { error:error.status === 409 ? error.message : "Notes & Cards could not be saved or synchronized. The existing backup is retained.", code:error.code || "notes_storage_failed" }); }
  }
  return NEXT;
}

module.exports = { noteRoutes };
