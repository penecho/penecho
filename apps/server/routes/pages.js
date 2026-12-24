"use strict";
// The pages.
const fs = require("fs");
const path = require("path");
const { annotateUsage } = require("../../../modules/usage/usage-stats.js");
const { PUBLIC } = require("../../../packages/platform/places.js");
const { CODE_MAP_STYLE_SOURCES } = require("../assets.js");
const { CLOUD_ACTIVITY_IMAGE_SOURCE } = require("../options.js");
const { app } = require("../app.js");
const { MIME, send, sendStatic } = require("../reply.js");
const { BOOT_COOKIE, aiSessionCookie, canonicalRequestOrigin, deviceCookie, hasAccess, isAllowedCliHost, isLoopbackHostname, isThisComputer, rememberedDevice, requestHost } = require("../access.js");
const { NEXT } = require("./next.js");

// The pages themselves and their files.
async function pageRoutes(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method Not Allowed", "text/plain");
  if (url.pathname === "/lines.html") {
    res.writeHead(302, { Location:`/projects.html${url.search}`, "Cache-Control":"no-store" });
    return res.end();
  }
  const isCanvasRootQuery = url.pathname === "/" && (
    url.searchParams.get("shell") === "1" ||
    url.searchParams.has("workspace") ||
    url.searchParams.has("playground") ||
    url.searchParams.has("linesCanvas") ||
    url.searchParams.has("linesProject") ||
    url.searchParams.get("mode") === "companion" ||
    url.searchParams.get("mcp") === "1"
  );
  let requested;
  try { requested = url.pathname === "/" ? (isCanvasRootQuery ? "/index.html" : "/projects.html") : decodeURIComponent(url.pathname); } catch { return send(res, 400, "Bad Request", "text/plain; charset=utf-8"); }
  const requestHostname=requestHost(req)?.hostname,
    trustedLocalPage=isAllowedCliHost(requestHostname),
    served=(requested==="/index.html"||requested==="/projects.html")&&(!trustedLocalPage||!hasAccess(req))?"/access.html":requested,
    file=path.resolve(PUBLIC,"."+served);
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, "Not found", "text/plain");
  if (req.method === "GET" && req.headers["sec-fetch-dest"] === "document" && served === requested && ["/index.html", "/projects.html"].includes(served)) annotateUsage(res, "open");
  const host = requestHost(req),
    loopbackFrameSources = isLoopbackHostname(host?.hostname) ? ` http://localhost:${host.port || "80"} http://127.0.0.1:${host.port || "80"}` : "",
    pageOrigin=canonicalRequestOrigin(req),
    sameOriginSocketSource=pageOrigin?` ${pageOrigin.protocol==="https:"?"wss":"ws"}://${pageOrigin.host}`:"",
    headers = { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control":"no-store", "Content-Security-Policy":`default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'sha256-JLEjeN9e5dGsz5475WyRaoA4eQOdNPxDIeUhclnJDCE=' 'sha256-mQyxHEuwZJqpxCw3SLmc4YOySNKXunyu2Oiz1r3/wAE=' 'sha256-OCf+kv5Asiwp++8PIevKBYSgnNLNUZvxAp4a7wMLuKA='; img-src 'self' blob: data: ${CLOUD_ACTIVITY_IMAGE_SOURCE} https://github.com https://*.githubusercontent.com; connect-src 'self'${sameOriginSocketSource}; frame-src 'self'${loopbackFrameSources}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`, "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin" };
  if ((requested === "/index.html" || requested === "/projects.html") && trustedLocalPage && hasAccess(req)) {
    const device = isThisComputer(req) ? null : rememberedDevice(req);
    headers["Set-Cookie"] = [aiSessionCookie(req), BOOT_COOKIE, ...(device?.renew ? [deviceCookie(req, device.token)] : [])].filter(Boolean);
  }
  // The projects page positions and colors its diagrams with inline style attributes. Scripts and style sheets stay as strict as the Canvas.
  // Both pages may be framed by the same origin so the persistent Projects shell can host a kept-alive Canvas and its line panel without full reloads.
  // The Code map board is an SVG put into the page with its own <style>; without its hash the browser drops the style and every shape fills black.
  if (served === "/projects.html") headers["Content-Security-Policy"] = headers["Content-Security-Policy"].replace("; img-src", ` ${CODE_MAP_STYLE_SOURCES}; style-src-attr 'unsafe-inline'; img-src`).replace("frame-ancestors 'none'", "frame-ancestors 'self'");
  else if (served === "/index.html") headers["Content-Security-Policy"] = headers["Content-Security-Policy"].replace("frame-ancestors 'none'", "frame-ancestors 'self'");
  else if ((served.startsWith("/lines/ui-templates/") && served.endsWith(".html") && file.startsWith(path.join(PUBLIC, "lines", "ui-templates") + path.sep))
    || (served.startsWith("/lines/ppt/") && served.endsWith(".html") && file.startsWith(path.join(PUBLIC, "lines", "ppt") + path.sep))
    || (served.startsWith("/lines/showcases/") && served.endsWith(".html") && file.startsWith(path.join(PUBLIC, "lines", "showcases") + path.sep))) {
    // UI Design, PPT Slide & Make showcase templates are HTML previews framed by /projects.html.
    // Keep them sandboxed with an opaque origin and no network access while allowing inline styles and scripts. The one thing they load is their own sample pictures, from here.
    headers["Content-Security-Policy"] = "sandbox allow-scripts; default-src 'none'; img-src 'self' data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
  }
  // The sandbox gives a template page an opaque origin, so its sample pictures have to say that such a page may show them.
  if (/^\/lines\/(?:ui-templates|ppt)\/media\/[\w-]+\.webp$/.test(served)) {
    headers["Cross-Origin-Resource-Policy"] = "cross-origin";
    headers["Cache-Control"] = "public, max-age=0, must-revalidate";
  }
  if (requested.startsWith("/vendor/mathjax-3.2.2/") && file.startsWith(path.join(PUBLIC,"vendor","mathjax-3.2.2") + path.sep)) {
    headers["Cache-Control"] = "public, max-age=31536000, immutable";
    headers["CDN-Cache-Control"] = "public, max-age=31536000, immutable";
    headers["Cloudflare-CDN-Cache-Control"] = "public, max-age=31536000, immutable";
  } else if (/\.(?:js|css)$/i.test(file) && !requested.startsWith("/plugins/private/")) {
    // Stable source URLs revalidate by content, so updates never leave clients
    // stuck on an old script. Content-hashed ?v=<hash> URLs upgrade to immutable in sendStatic.
    headers["Cache-Control"] = "public, max-age=0, must-revalidate";
  }
  // A folder page is the Canvas page that also loads its folder's config.
  const folderPageId = served === "/index.html" ? url.searchParams.get("workspace") : null;
  const edit = folderPageId && app.folderProjects.known(folderPageId)
    ? html => html.replace('<script src="/api/config.js"></script>', `<script src="/api/config.js"></script><script src="/api/v1/mcp/workspaces/${folderPageId}/config.js"></script>`) : null;
  try { return await sendStatic(req, res, file, headers, { version:url.searchParams.get("v") || "", page:["/index.html", "/projects.html", "/access.html"].includes(served), edit }); }
  catch { if (!res.headersSent) return send(res, 500, "Could not read resource", "text/plain; charset=utf-8"); res.destroy(); }
  return NEXT;
}

module.exports = { pageRoutes };
