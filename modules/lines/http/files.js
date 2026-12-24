"use strict";
// A project's files as they are opened in the browser.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { failure } = require("../../projects/store.js");
const F = require("../../projects/format.js");
const { linkedFilePath, workSourceFile } = require("../../../packages/shared/line-status.js");
const { getThumbnail, thumbnailWidth } = require("../../../packages/platform/file-thumb.js");
const { INLINE, PAGE_TYPES, TYPES } = require("./limits.js");

function addFiles(door) {
  // Resolve only links written in this Work. Look up code when its detail is read or a link is followed, never on a project poll.
  function workCodeLinks(project, detail, onlyHref, workResult) {
    const found = new Map(), work = /^works\/([^/]+)\/[^/]+\.md$/.exec(detail || "");
    if (!work || !project.codePaths.length || !door.store.exists(project, detail)) return found;
    const links = workResult ? F.resultOf(workResult.text).links : door.service.detailOf(project, detail).result.links;
    const roots = [door.service.worktreeFor(project, work[1]), ...project.codePaths];
    const inside = (root, file) => {
      const rel = path.relative(root, file);
      return rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
    };
    for (const { image, href } of links) {
      if (image || (onlyHref !== undefined && href !== onlyHref) || found.has(href)) continue;
      let file = linkedFilePath(href);
      if (!file) continue;
      if (file.startsWith("~/")) file = path.join(os.homedir(), file.slice(2));
      // Markdown paths are relative to the Work. Agents also cite source relative to the code folder.
      const candidates = path.isAbsolute(file) ? [file] : [path.resolve(path.dirname(door.store.full(project, detail)), file), ...roots.map(root => path.resolve(root, file))];
      for (const candidate of candidates) {
        const root = roots.find(root => inside(root, candidate));
        if (!root) continue;
        try {
          const real = fs.realpathSync(candidate);
          if (inside(fs.realpathSync(root), real) && fs.statSync(real).isFile()) { found.set(href, real); break; }
        } catch { /* Moved, missing, or outside the Work's code folder. */ }
      }
    }
    return found;
  }
  async function sendFile(req, res, project, url) {
    const relative = url.searchParams.get("path"), download = url.searchParams.get("download") === "1";
    const version = url.searchParams.get("v"), width = thumbnailWidth(url.searchParams.get("w"));
    let file = door.store.resolve(project, relative);
    let stat;
    try { stat = fs.statSync(file); } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") throw failure("NOT_FOUND", "That file is not in the docs folder.", 404);
      throw error;
    }
    const pending = req.method !== "HEAD" && !download && stat.isFile() && getThumbnail(file, stat, width);
    const thumbnail = pending ? await pending : null;
    if (res.destroyed) return;
    if (pending && !thumbnail) {
      // Check the path again before opening the original after an asynchronous resize attempt.
      file = door.store.resolve(project, relative);
      try { stat = fs.statSync(file); } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") throw failure("NOT_FOUND", "That file is not in the docs folder.", 404);
        throw error;
      }
    }
    return serveFile(req, res, file, { stat, download, version, width, thumbnail });
  }
  function serveFile(req, res, file, { code = false, download = false, version = null, width = 0, thumbnail = null, stat = fs.statSync(file) }) {
    if (!stat.isFile()) throw failure("NOT_FOUND", "That is not a file.", 404);
    const ext = path.extname(file).toLowerCase(), source = code && workSourceFile(file);
    const etag = `W/"${stat.mtimeMs}-${stat.size}${thumbnail ? `-${width}` : ""}"`;
    const headers = {
      "ETag":etag,
      "Last-Modified":stat.mtime.toUTCString(),
      "Cache-Control":!download && version === String(Math.round(stat.mtimeMs)) ? "private, max-age=31536000, immutable" : "no-cache",
      "Content-Disposition":`${download || (!source && !INLINE.has(ext)) ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`,
      // A result link previews the file. Active content cannot execute in a code preview.
      "Content-Security-Policy":code ? "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'" : "sandbox allow-scripts; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer", "Cross-Origin-Resource-Policy":"same-origin",
    };
    const condition = req.headers["if-none-match"];
    // If-None-Match uses weak comparison, and a quoted tag can contain a comma.
    if (condition?.trim() === "*" || condition?.match(/"[^"]*"/g)?.includes(etag.slice(2))) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, {
      ...headers,
      "Content-Type":thumbnail ? "image/webp" : source ? "text/plain; charset=utf-8" : TYPES[ext] || "application/octet-stream",
      "Content-Length":thumbnail ? thumbnail.length : stat.size,
    });
    if (req.method === "HEAD") return res.end();
    if (thumbnail) return res.end(thumbnail);
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
  // Only from the project's files folder, still sandboxed, and never calling anywhere (no fetch, not even to PenEcho): it loads its own folder's files, and pictures and videos from https addresses, as a Canvas widget may.
  function sendPage(req, res, project, relative, url = null) {
    const rel = path.posix.normalize(String(relative || ""));
    if (!rel.startsWith("files/") || rel.split("/").includes("..")) throw failure("BAD_PATH", "Pages open from the files folder.");
    const file = door.store.resolve(project, rel), stat = fs.statSync(file);
    if (!stat.isFile()) throw failure("NOT_FOUND", "That is not a file.", 404);
    const ext = path.extname(file).toLowerCase(), version = url?.searchParams?.get("v") || null;
    const etag = `W/"${stat.mtimeMs}-${stat.size}"`;
    const headers = {
      "ETag":etag, "Cache-Control":version === String(Math.round(stat.mtimeMs)) ? "private, max-age=31536000, immutable" : "no-cache",
      "Content-Security-Policy":"sandbox allow-scripts; default-src 'none'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer",
      // Read by its own sandboxed page, whose origin is opaque: a same-origin rule would refuse it its own stylesheet.
      "Cross-Origin-Resource-Policy":"cross-origin",
    };
    const condition = req.headers?.["if-none-match"];
    if (condition?.trim() === "*" || condition?.match(/"[^"]*"/g)?.includes(etag.slice(2))) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, {
      ...headers,
      "Content-Type":PAGE_TYPES[ext] || TYPES[ext] || "application/octet-stream",
      "Content-Length":stat.size,
    });
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
  Object.assign(door, { workCodeLinks, sendFile, serveFile, sendPage });
}

module.exports = { addFiles };
