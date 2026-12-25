"use strict";
// Page and slide templates of the person's own.
const fs = require("node:fs");
const path = require("node:path");
const { NEXT } = require("./next.js");
const { failure } = require("../../projects/store.js");

// A copy made with Customize still names the sample pictures as media/<name>.webp, like the built-in page it came from.
// Its preview gets them from that page's folder, and the page may load nothing else.
function withSamplePictures(html, folder, req) {
  const host = String(req.headers.host || ""), from = `/lines/${folder}/media/`;
  if (!/^[\w.:[\]-]+$/.test(host)) return { html, pictures:"" };
  const page = html.replace(/(["'`(=])media\/(?=[\w$])/g, (_, before) => before + from);
  return { html:page, pictures:page === html ? "" : ` ${host}${from}` };
}

function addTemplates(door) {
  // Page and slide templates of the person's own.
  async function templateRoutes(req, res, url, parts, method) {
    // Custom UI Design templates (<stateDir>/ui-templates/): per-instance CRUD, sandboxed preview HTML, and thumbnails.
    if (parts[0] === "ui-templates") {
      const tpls = door.service.uiTemplates, id = parts[1] ? decodeURIComponent(parts[1]) : "", sub = parts[2] || "";
      if (parts.length === 1 && method === "GET") {
        return door.send(res, 200, tpls ? { templates:tpls.views(), canRun:true } : { templates:[], canRun:false });
      }
      if (!tpls) throw failure("NO_UI_TEMPLATES", "Custom UI templates are only available in PenEcho on a computer.", 409);
      const syncProjects = () => {
        for (const p of door.store.projects || []) {
          if (p?.docsPath && fs.existsSync(p.docsPath)) {
            try { tpls.installRules(path.join(p.docsPath, ".penecho")); } catch { /* Best effort. */ }
          }
        }
        door.service.changedState?.();
      };
      const done = body => { syncProjects(); return door.send(res, 200, { ...body, templates:tpls.views(), canRun:true }); };
      if (parts.length === 3 && sub === "preview" && (method === "GET" || method === "HEAD")) {
        const html = tpls.readHtml(id);
        if (html === null) throw failure("NOT_FOUND", "That custom UI template was not found.", 404);
        const page = withSamplePictures(require("../../design/ui-templates.js").injectPreviewPaletteBridge(html), "ui-templates", req);
        const buf = Buffer.from(page.html, "utf8");
        res.writeHead(200, {
          "Content-Type":"text/html; charset=utf-8",
          "Content-Length":buf.length,
          "Cache-Control":"no-store",
          "Content-Security-Policy":`sandbox allow-scripts; default-src 'none'; img-src${page.pictures} data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
          "Referrer-Policy":"no-referrer",
          "X-Content-Type-Options":"nosniff",
          "Cross-Origin-Resource-Policy":"same-origin",
        });
        res.end(method === "HEAD" ? undefined : buf);
        return true;
      }
      if (parts.length === 3 && sub === "thumb" && (method === "GET" || method === "HEAD")) {
        const thumb = tpls.readThumb(id);
        if (!thumb) throw failure("NOT_FOUND", "No thumbnail for that custom UI template.", 404);
        res.writeHead(200, {
          "Content-Type":thumb.mime,
          "Content-Length":thumb.buffer.length,
          "Cache-Control":"no-cache",
          "X-Content-Type-Options":"nosniff",
          "Cross-Origin-Resource-Policy":"same-origin",
        });
        res.end(method === "HEAD" ? undefined : thumb.buffer);
        return true;
      }
      if (parts.length === 2 && method === "GET") {
        const item = tpls.views().find(t => t.id === id.toLowerCase());
        if (!item) throw failure("NOT_FOUND", "That custom UI template was not found.", 404);
        return door.send(res, 200, { template:{ ...item, html:tpls.readHtml(item.id) || "" }, canRun:true });
      }
      if (parts.length === 1 && method === "POST") {
        const body = await door.readJson(req, 5 * 1024 * 1024) || {};
        return done({ template:tpls.create(body) });
      }
      if (parts.length === 2 && method === "PATCH") {
        const body = await door.readJson(req, 5 * 1024 * 1024) || {};
        return done({ template:tpls.update(id, body) });
      }
      if (parts.length === 2 && method === "DELETE") {
        if (!tpls.remove(id)) throw failure("NOT_FOUND", "That custom UI template was removed already.", 404);
        return done({ ok:true });
      }
      return false;
    }
    // Custom Slide templates (<stateDir>/slide-templates/): per-instance CRUD, sandboxed preview HTML, and thumbnails.
    if (parts[0] === "slide-templates") {
      const tpls = door.service.slideTemplates, id = parts[1] ? decodeURIComponent(parts[1]) : "", sub = parts[2] || "";
      if (parts.length === 1 && method === "GET") {
        return door.send(res, 200, tpls ? { templates:tpls.views(), canRun:true } : { templates:[], canRun:false });
      }
      if (!tpls) throw failure("NO_SLIDE_TEMPLATES", "Custom slide templates are only available in PenEcho on a computer.", 409);
      const syncProjects = () => {
        for (const p of door.store.projects || []) {
          if (p?.docsPath && fs.existsSync(p.docsPath)) {
            try { tpls.installRules(path.join(p.docsPath, ".penecho")); } catch { /* Best effort. */ }
          }
        }
        door.service.changedState?.();
      };
      const done = body => { syncProjects(); return door.send(res, 200, { ...body, templates:tpls.views(), canRun:true }); };
      if (parts.length === 3 && sub === "preview" && (method === "GET" || method === "HEAD")) {
        const html = tpls.readHtml(id);
        if (html === null) throw failure("NOT_FOUND", "That custom slide template was not found.", 404);
        const page = withSamplePictures(require("../../design/slide-templates-catalog.js").injectSlidePreviewBridge(html), "ppt", req);
        const buf = Buffer.from(page.html, "utf8");
        res.writeHead(200, {
          "Content-Type":"text/html; charset=utf-8",
          "Content-Length":buf.length,
          "Cache-Control":"no-store",
          "Content-Security-Policy":`sandbox allow-scripts; default-src 'none'; img-src${page.pictures} data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
          "Referrer-Policy":"no-referrer",
          "X-Content-Type-Options":"nosniff",
          "Cross-Origin-Resource-Policy":"same-origin",
        });
        res.end(method === "HEAD" ? undefined : buf);
        return true;
      }
      if (parts.length === 3 && sub === "thumb" && (method === "GET" || method === "HEAD")) {
        const thumb = tpls.readThumb(id);
        if (!thumb) throw failure("NOT_FOUND", "No thumbnail for that custom slide template.", 404);
        res.writeHead(200, {
          "Content-Type":thumb.mime,
          "Content-Length":thumb.buffer.length,
          "Cache-Control":"no-cache",
          "X-Content-Type-Options":"nosniff",
          "Cross-Origin-Resource-Policy":"same-origin",
        });
        res.end(method === "HEAD" ? undefined : thumb.buffer);
        return true;
      }
      if (parts.length === 2 && method === "GET") {
        const item = tpls.views().find(t => t.id === id.toLowerCase());
        if (!item) throw failure("NOT_FOUND", "That custom slide template was not found.", 404);
        return door.send(res, 200, { template:{ ...item, html:tpls.readHtml(item.id) || "" }, canRun:true });
      }
      if (parts.length === 1 && method === "POST") {
        const body = await door.readJson(req, 5 * 1024 * 1024) || {};
        return done({ template:tpls.create(body) });
      }
      if (parts.length === 2 && method === "PATCH") {
        const body = await door.readJson(req, 5 * 1024 * 1024) || {};
        return done({ template:tpls.update(id, body) });
      }
      if (parts.length === 2 && method === "DELETE") {
        if (!tpls.remove(id)) throw failure("NOT_FOUND", "That custom slide template was removed already.", 404);
        return done({ ok:true });
      }
      return false;
    }
    return NEXT;
  }
  Object.assign(door, { templateRoutes });
}

module.exports = { addTemplates };
