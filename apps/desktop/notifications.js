"use strict";

// The server says a Line needs the person (packages/platform/notify.js); the app shows it and, on a click,
// opens that Line. A Line's address is the same hash the Lines page writes: #<project>/line/<slug>
// (routeToHash and hashToRoute in apps/web/lines/main/address.js).
const MAX_TITLE = 200;
const MAX_BODY = 1_000;
const MAX_SEGMENT = 200;
const MAX_KIND = 60;
const LIVE_MOST = 100;

function text(value, most) {
  return typeof value === "string" ? value.trim().slice(0, most) : "";
}

function lineHash(projectId, slug) {
  return `#${encodeURIComponent(projectId)}/line/${encodeURIComponent(slug)}`;
}

function notificationRequest(value) {
  const request = value && typeof value === "object" ? value : {},
    title = text(request.title, MAX_TITLE),
    body = text(request.body, MAX_BODY),
    projectId = text(request.projectId, MAX_SEGMENT),
    slug = text(request.slug, MAX_SEGMENT),
    kind = text(request.kind, MAX_KIND);
  // Without a route a click could not open the Line, so such a request is not shown.
  return title && projectId && slug ? { title, body, projectId, slug, kind } : null;
}

function currentUrl(window) {
  try { return new URL(window?.webContents?.getURL?.() || ""); } catch { return null; }
}

function baseUrlFrom(baseUrl, window) {
  try {
    const configured = new URL(typeof baseUrl === "function" ? baseUrl() : baseUrl || "");
    if (configured.protocol === "http:" || configured.protocol === "https:") return configured;
  } catch { /* The window's own address may still know. */ }
  const current = currentUrl(window);
  if (current && (current.protocol === "http:" || current.protocol === "https:")) {
    try { return new URL(current.origin + "/"); } catch { /* Use the local default. */ }
  }
  return new URL("http://127.0.0.1/");
}

// On the Lines page only the hash moves, so open editors stay as they are. Another page is loaded as the Lines page.
function navigateToLine(window, { projectId, slug }, baseUrl) {
  const hash = lineHash(projectId, slug), current = currentUrl(window);
  if (current && (current.pathname === "/" || current.pathname === "/projects.html")) {
    const script = `(() => {
  const target = ${JSON.stringify(hash)};
  if (location.hash === target) window.dispatchEvent(new Event("hashchange"));
  else location.hash = target;
  return location.hash;
})()`;
    try { Promise.resolve(window.webContents.executeJavaScript(script)).catch(() => {}); } catch { return false; }
    return true;
  }
  const target = baseUrlFrom(baseUrl, window);
  target.pathname = "/projects.html";
  target.search = "";
  target.hash = hash;
  try {
    const loaded = window.loadURL ? window.loadURL(target.href) : null;
    Promise.resolve(loaded).catch(() => {});
  } catch { return false; }
  return true;
}

// A window that is still loading its first page has no document to move yet; the Line opens when it has one.
function whenPageReady(window, open) {
  const contents = window?.webContents;
  const opening = () => { try { open(); } catch { /* The window is shown all the same. */ } };
  const loading = () => {
    try { return typeof contents?.isLoading === "function" && contents.isLoading(); } catch { return false; }
  };
  if (!loading() || typeof contents?.once !== "function") { opening(); return; }
  let done = false;
  const run = () => { if (done) return; done = true; opening(); };
  try { contents.once("did-finish-load", run); }
  catch { run(); return; }
  // It finished between the check and the listener: nothing more will come.
  if (!loading()) run();
}

function createDesktopNotifications({
  Notification,
  app,
  getMainWindow = () => null,
  openMainWindow = () => null,
  revealWindow = null,
  baseUrl = () => "",
  platform = process.platform,
} = {}) {
  const live = new Set();

  async function bringForward(window) {
    if (typeof revealWindow === "function") { await revealWindow(window); return; }
    try { if (window.isMinimized?.()) window.restore?.(); } catch { /* Show it as it is. */ }
    try { window.show?.(); } catch { /* The Line can still open. */ }
    try { window.focus?.(); } catch { /* The Line can still open. */ }
  }

  async function openLine(request) {
    let window = getMainWindow();
    if (!window || window.isDestroyed?.()) {
      try { window = openMainWindow(); } catch { window = null; }
    }
    if (!window || window.isDestroyed?.()) return false;
    try { await bringForward(window); } catch { /* It still opens the Line. */ }
    whenPageReady(window, () => navigateToLine(window, request, baseUrl));
    return true;
  }

  function notify(value) {
    const request = notificationRequest(value);
    if (!request || typeof Notification !== "function") return false;
    try { if (typeof Notification.isSupported === "function" && !Notification.isSupported()) return false; }
    catch { return false; }
    try {
      const notification = new Notification({ title:request.title, body:request.body, silent:false }),
        forget = () => live.delete(notification);
      if (typeof notification.once === "function") notification.once("close", forget);
      else notification.on?.("close", forget);
      notification.on?.("click", () => {
        live.delete(notification);
        void openLine(request);
      });
      live.add(notification);
      if (live.size > LIVE_MOST) live.delete(live.values().next().value);
      notification.show();
      if (platform === "darwin") try { app?.dock?.bounce?.("informational"); } catch { /* The dock is a courtesy. */ }
      return true;
    } catch {
      return false;
    }
  }

  return { notify, openLine };
}

function attachDesktopNotifications(link, options) {
  const notifications = createDesktopNotifications(options);
  if (typeof link?.handle === "function") link.handle("notify", params => notifications.notify(params));
  return notifications;
}

module.exports = { attachDesktopNotifications, createDesktopNotifications, lineHash, notificationRequest, navigateToLine };
