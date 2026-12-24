"use strict";
// How much may be sent, the kinds of files that open in the browser, and reading what was sent.
const { failure } = require("../../projects/store.js");

// The local API for project folders. Every read and write goes through the same origin and access
// checks as the Canvas agent, and every path is checked against the project's docs folder.
const MAX_UPLOAD = 64 * 1024 * 1024, MAX_CANVAS = 96 * 1024 * 1024;
const TYPES = { ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".gif":"image/gif", ".webp":"image/webp", ".svg":"image/svg+xml", ".pdf":"application/pdf", ".md":"text/plain; charset=utf-8", ".txt":"text/plain; charset=utf-8", ".json":"application/json; charset=utf-8", ".csv":"text/plain; charset=utf-8", ".html":"text/html; charset=utf-8" };
const PAGE_TYPES = { ".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".mjs":"text/javascript; charset=utf-8", ".htm":"text/html; charset=utf-8", ".woff2":"font/woff2", ".woff":"font/woff", ".mp4":"video/mp4", ".mp3":"audio/mpeg" };
const INLINE = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".md", ".txt", ".json", ".html"]);
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", chunk => { size += chunk.length; if (size > limit) { reject(failure("TOO_LARGE", "That file is too large.", 413)); req.destroy(); return; } chunks.push(chunk); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
const TAKE_OVER_MS = 3000;

module.exports = { MAX_UPLOAD, MAX_CANVAS, TYPES, PAGE_TYPES, INLINE, TAKE_OVER_MS, readRaw };
