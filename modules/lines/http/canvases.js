"use strict";
// Canvases, files and notes of a project.
const { NEXT } = require("./next.js");
const CanvasMove = require("../../projects/canvas-move.js");
const { failure, MY_CANVASES_ID, QUICK_LINES_ID } = require("../../projects/store.js");
const { annotateUsage } = require("../../usage/usage-stats.js");
const { MAX_CANVAS } = require("./limits.js");

function addCanvases(door) {
  // Canvases, files and notes of a project.
  async function canvasRoutes(req, res, url, parts, action, method, project) {
    if (action === "canvas-slides" && method === "GET") return door.send(res, 200, door.service.canvasSlides(project, url.searchParams.get("path")));
    // What an agent drew on an open Canvas since its page read it, so the page can show it without saving.
    if (action === "canvas" && parts[3] === "pull" && method === "POST") return door.send(res, 200, await door.service.pullCanvas(project, await door.readJson(req, 512 * 1024)));
    // The open Canvas's picture of what is on its screen, asked for by an agent (GET /api/draw?view=1).
    if (action === "canvas" && parts[3] === "view" && method === "POST") return door.send(res, 200, door.service.takeView(project, await door.readJson(req, 8 * 1024 * 1024)));
    if (action === "canvas") {
      if (method === "GET") return door.send(res, 200, door.service.canvasInfo(project, url.searchParams.get("path"), { doc:url.searchParams.get("doc"), haveSha:url.searchParams.get("haveSha"), haveRev:url.searchParams.get("haveRev") }));
      if (method === "POST") return door.send(res, 200, await door.service.saveCanvas(project, await door.readJson(req, MAX_CANVAS)));
      return false;
    }
    // Canvases of their own: a new one, one copied in from the Library, and what can be done with any Canvas file in the folder.
    if (action === "canvases" && method === "POST") {
      if (!parts[3]) {
        const made = await door.service.createCanvas(project, await door.readJson(req, MAX_CANVAS));
        if (made.existing !== true) annotateUsage(res, "canvas-new");
        return door.send(res, 200, made);
      }
      const body = await door.readJson(req, 16384);
      if (parts[3] === "rename") return door.send(res, 200, await door.service.renameCanvas(project, body));
      if (parts[3] === "delete") return door.send(res, 200, await door.service.deleteCanvas(project, body));
      if (parts[3] === "restore") return door.send(res, 200, await door.service.restoreCanvas(project, body));
      if (parts[3] === "loose") return door.send(res, 200, await door.service.looseCanvas(project, body));
      if (parts[3] === "attach") return door.send(res, 200, await door.service.attachCanvasToLine(project, body));
      if (parts[3] === "detach") return door.send(res, 200, await door.service.detachCanvasFromLine(project, body));
      // A Canvas of its own to another project: copied there, then this one goes to Deleted (canvas-move.js).
      if (parts[3] === "move") {
        const target = body?.to === MY_CANVASES_ID ? door.store.myCanvases()
          : body?.to === QUICK_LINES_ID ? door.store.quickLines()
          : door.store.get(String(body?.to || ""));
        if (!target || target.id === project.id || target.missing) throw failure("NOT_FOUND", "There is no such project to move it to.", 404);
        const made = CanvasMove.importCanvas(door.service, target, CanvasMove.exportCanvas(door.service, project, body));
        await door.service.deleteCanvas(project, { path:body.path });
        return door.send(res, 200, { ...made, to:target.id });
      }
      return false;
    }
    // Any other file the Canvases & files page shows: a new name, to the project's Trash, and back.
    if (action === "files" && method === "POST") {
      if (parts[3] === "lookup" && !parts[4]) {
        const body = await door.readJson(req, 64 * 1024);
        return door.send(res, 200, door.service.lookupFiles(project, Array.isArray(body?.paths) ? body.paths : []));
      }
      const body = await door.readJson(req, 16384);
      if (parts[3] === "reveal") {
        if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Files can only be revealed on the computer running PenEcho.", 403);
        if (typeof door.folderOpener.reveal !== "function") throw failure("UNAVAILABLE", "Revealing files is not supported on this system.", 400);
        const rel = typeof body?.path === "string" ? body.path : "";
        return door.send(res, 200, await door.folderOpener.reveal(door.store.resolve(project, rel)));
      }
      if (parts[3] === "rename") return door.send(res, 200, await door.service.renameFile(project, body));
      if (parts[3] === "delete") return door.send(res, 200, await door.service.deleteFile(project, body));
      if (parts[3] === "restore") return door.send(res, 200, await door.service.restoreFile(project, body));
      return false;
    }
    if (action === "notes" && method === "POST") return door.send(res, 200, door.service.createNote(project, await door.readJson(req, 512 * 1024)));
    return NEXT;
  }
  Object.assign(door, { canvasRoutes });
}

module.exports = { addCanvases };
