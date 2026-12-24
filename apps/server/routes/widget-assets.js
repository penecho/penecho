"use strict";
// What a Widget loads.
const fs = require("fs");
const path = require("path");
const { PUBLIC, ROOT } = require("../../../packages/platform/places.js");
const { MAX_PLUGIN_CONNECT_ORIGINS } = require("../../../modules/canvas/command/limits.js");
const { exactHttpsOrigin } = require("../../../modules/canvas/command/request.js");
const { SCENE_ASSETS, THREE_VENDOR_ASSETS, VISUAL_EXPLAINER_RUNTIME, VISUAL_EXPLAINER_VENDOR, VISUAL_EXPLORER_MANIM_WEB_ASSETS, WIDGET_RENDERER } = require("../assets.js");
const { send, sendStatic } = require("../reply.js");
const { exactWidgetParentOrigin, matchesAiSessionToken, noSessionNeeded } = require("../access.js");
const { NEXT } = require("./next.js");

// The page a Widget runs in, and the libraries it may load.
async function widgetAssetRoutes(req, res, url) {
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/widget-host.html") {
    const origins = url.searchParams.getAll("connect").map(exactHttpsOrigin),
      requestedParentOrigin = url.searchParams.get("parent-origin"),
      parentOrigin = requestedParentOrigin === null ? null : exactWidgetParentOrigin(requestedParentOrigin),
      accessSessions = url.searchParams.getAll("access-session"),
      invalidAccessSession = accessSessions.length === 1 && !matchesAiSessionToken(accessSessions[0]);
    if (origins.length > MAX_PLUGIN_CONNECT_ORIGINS || origins.some(origin => !origin) || new Set(origins).size !== origins.length || requestedParentOrigin !== null && !parentOrigin) return send(res, 400, "Invalid widget host origin", "text/plain; charset=utf-8");
    if (accessSessions.length > 1) return send(res, 400, "Invalid widget host session", "text/plain; charset=utf-8");
    // An open local Canvas can remain loaded while its server process restarts.
    // Its old per-process token is harmless in open mode: the host document is
    // public there and same-origin Widget fetches are authorized independently.
    // Do not turn that recoverable stale page into a blank HTTP 400 iframe.
    if (invalidAccessSession && !noSessionNeeded(req)) return send(res, 401, "Widget host session expired. Refresh PenEcho and unlock it again.", "text/plain; charset=utf-8");
    const file = path.join(PUBLIC, "widget-host.html"), policy = `default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https:; style-src 'unsafe-inline' https:; connect-src 'self' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; frame-src 'self' blob:; worker-src blob: https:; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'${parentOrigin ? ` ${parentOrigin}` : ""}`;
    try { return await sendStatic(req, res, file, { "Content-Type":"text/html; charset=utf-8", "Cache-Control":"no-store", "Content-Security-Policy":policy, "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin" }, { page:true }); }
    catch { if (!res.headersSent) return send(res, 500, "Could not read resource", "text/plain; charset=utf-8"); return res.destroy(); }
  }
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/widget-renderer.js") {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=86400", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(WIDGET_RENDERER).on("error", () => res.destroy()).pipe(res);
  }
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/ink-lab-vendor.js") {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=300", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(path.join(PUBLIC, "vendor", "ink-lab-vendor.js")).on("error", () => res.destroy()).pipe(res);
  }
  // The PowerPoint builder the Canvas bundles, for Download PPT on a Canvas card in the Lines pages.
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/lines/slides-pptx.js") {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"no-cache", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(path.join(ROOT, "packages/shared/slides-pptx.js")).on("error", () => res.destroy()).pipe(res);
  }
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/playground/liveclay-v1.js") {
    res.writeHead(200,{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"public, max-age=300","Access-Control-Allow-Origin":"*","Cross-Origin-Resource-Policy":"cross-origin","X-Content-Type-Options":"nosniff"});
    if(req.method==="HEAD")return res.end();return fs.createReadStream(path.join(PUBLIC,"playground/liveclay-v1.js")).on("error", () => res.destroy()).pipe(res);
  }
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/visual-explainer-vendor.js") {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=86400", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(VISUAL_EXPLAINER_VENDOR).on("error", () => res.destroy()).pipe(res);
  }
  const visualExplorerManimWebAsset = VISUAL_EXPLORER_MANIM_WEB_ASSETS.get(url.pathname);
  if ((req.method === "GET" || req.method === "HEAD") && visualExplorerManimWebAsset) {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=86400", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(visualExplorerManimWebAsset).on("error", () => res.destroy()).pipe(res);
  }
  const threeAsset = THREE_VENDOR_ASSETS.get(url.pathname);
  if ((req.method === "GET" || req.method === "HEAD") && threeAsset) {
    try { return await sendStatic(req,res,threeAsset,{ "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=31536000, immutable", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" }); }
    catch { if (!res.headersSent) return send(res, 500, "Could not read resource", "text/plain; charset=utf-8"); res.destroy(); }
  }
  const sceneAsset = SCENE_ASSETS.get(url.pathname);
  if ((req.method === "GET" || req.method === "HEAD") && sceneAsset) {
    try { return await sendStatic(req,res,sceneAsset,{ "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=0, must-revalidate", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" }); }
    catch { if (!res.headersSent) return send(res, 500, "Could not read resource", "text/plain; charset=utf-8"); res.destroy(); }
  }
  if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/visual-explainer-runtime.js") {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=86400", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(VISUAL_EXPLAINER_RUNTIME).on("error", () => res.destroy()).pipe(res);
  }
  if ((req.method === "GET" || req.method === "HEAD") && ["/architecture-runtime.js", "/architecture-worker.js", "/sequence-runtime.js", "/workflow-runtime.js"].includes(url.pathname)) {
    res.writeHead(200, { "Content-Type":"application/javascript; charset=utf-8", "Cache-Control":"public, max-age=86400", "Access-Control-Allow-Origin":"*", "Cross-Origin-Resource-Policy":"cross-origin", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(path.join(PUBLIC, "vendor", url.pathname.slice(1))).on("error", () => res.destroy()).pipe(res);
  }
  return NEXT;
}

module.exports = { widgetAssetRoutes };
