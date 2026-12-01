"use strict";
// Interactive embedded Chromium browser hosted inside PenEcho Desktop (Electron 43 WebContentsView).
// Baselines:
// 1. Every conversation (Line) owns its own independent tab set / embedded window — never overwrites another conversation.
// 2. Normal conversations share ONE PenEcho-instance persistent session (`persist:penecho-browser`), so signing in once works everywhere.
// 3. Incognito (无痕) mode creates an ephemeral in-memory partition per conversation (wiped on close), and native Chrome/Edge 无痕 windows can be launched directly.
// 4. Behaves like a normal Chrome browser: clean Chrome User-Agent, OAuth popups, localhost/LAN/WebSockets, downloads, uploads, DevTools, and CDP accessibility-tree automation.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  formatAccessibilitySnapshot,
  domSnapshotScript,
  normalizeNavUrl,
  detectInstalledBrowsers,
  launchExternalBrowser,
  launchExternalIncognito,
} = require("../src/server/project-lines/browser-ax.js");
const {
  authProfileDir,
  makeEphemeralAuthProfileDir,
  selectStaleGoogleRejectionCookies,
  isGoogleInteractiveSignInUrl,
  isAuthOrLoginPageUrl,
  cdpCookieToElectronCookie,
  pickHandoffLandingUrl,
  startAuthHandoffSession,
} = require("../src/server/project-lines/browser-auth-handoff.js");

const SHARED_PARTITION = "persist:penecho-browser";
const EMBEDDED_BROWSER_PRELOAD = path.join(__dirname, "embedded-browser-preload.js");
const EMBEDDED_BROWSER_PRELOAD_ID = "penecho-embedded-browser-compat";
const MAX_CONSOLE = 120;
const MAX_NETWORK = 80;
const DEFAULT_BOUNDS = { x:0, y:0, width:1100, height:760 };
const DEFAULT_MAX_LIVE_TABS = 8;
const DEFAULT_IDLE_SLEEP_MS = 10 * 60 * 1000;
const DEFAULT_OVER_BUDGET_MIN_IDLE_MS = 15 * 1000;
const DEFAULT_MAINTENANCE_INTERVAL_MS = 60 * 1000;
const UNSAVED_PROBE_TIMEOUT_MS = 250;

const UNSAVED_STATE_PROBE_SCRIPT = `(() => {
  try {
    if (typeof window.onbeforeunload === "function") return { __penechoUnsavedCheck:true, unsaved:true, reason:"beforeunload" };
    const fields = document.querySelectorAll("textarea, input, select");
    for (const el of fields) {
      if (el.disabled) continue;
      const tag = el.tagName;
      if (tag === "TEXTAREA") {
        if (el.value !== el.defaultValue) return { __penechoUnsavedCheck:true, unsaved:true, reason:"textarea" };
      } else if (tag === "INPUT") {
        const t = String(el.type || "text").toLowerCase();
        if (t === "hidden" || t === "submit" || t === "button" || t === "reset" || t === "image") continue;
        if (t === "checkbox" || t === "radio") {
          if (el.checked !== el.defaultChecked) return { __penechoUnsavedCheck:true, unsaved:true, reason:"input" };
        } else if (t === "file") {
          if (el.files && el.files.length > 0) return { __penechoUnsavedCheck:true, unsaved:true, reason:"file" };
        } else if (el.value !== el.defaultValue) {
          return { __penechoUnsavedCheck:true, unsaved:true, reason:"input" };
        }
      } else if (tag === "SELECT") {
        for (const opt of el.options || []) {
          if (opt.selected !== opt.defaultSelected) return { __penechoUnsavedCheck:true, unsaved:true, reason:"select" };
        }
      }
    }
    const editable = document.querySelectorAll('[contenteditable]:not([contenteditable="false"])');
    for (const el of editable) {
      if (!el.isContentEditable) continue;
      if (document.activeElement === el || (el.innerText || "").trim().length > 0) {
        return { __penechoUnsavedCheck:true, unsaved:true, reason:"contenteditable" };
      }
    }
    return { __penechoUnsavedCheck:true, unsaved:false, reason:"" };
  } catch {
    return { __penechoUnsavedCheck:true, unsaved:true, reason:"error" };
  }
})()`;

function cleanChromeUserAgent(ua) {
  return String(ua || "")
    .replace(/\s*PenEcho\/[^\s]+/gi, "")
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\bChrome\/(\d+)\.\d+\.\d+\.\d+\b/g, "Chrome/$1.0.0.0")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function clientHintPlatform(platform = process.platform) {
  if (platform === "darwin") return '"macOS"';
  if (platform === "win32") return '"Windows"';
  return '"Linux"';
}

function chromiumMajorFromUserAgent(ua) {
  const m = /\bChrome\/(\d+)/i.exec(String(ua || ""));
  if (m) return m[1];
  const cv = String(process.versions?.chrome || "").split(".")[0];
  return /^\d+$/.test(cv) ? cv : "136";
}

function isTrustworthyHintOrigin(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:") {
      const h = u.hostname.toLowerCase();
      return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".localhost");
    }
  } catch { /* Not a URL. */ }
  return false;
}

function findHeaderKey(headers, lowerName) {
  for (const key of Object.keys(headers || {})) {
    if (key.toLowerCase() === lowerName) return key;
  }
  return "";
}

function isGoogleAuthRejectedUrl(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.hostname.toLowerCase() !== "accounts.google.com") return false;
    if (/\/signin\/rejected\b/i.test(u.pathname)) return true;
    if (String(u.searchParams.get("error") || "").toLowerCase() === "disallowed_useragent") return true;
    if (u.searchParams.has("rhlk") && u.searchParams.has("rrk")) return true;
  } catch { /* Not a URL. */ }
  return false;
}

function isAuthIntermediaryUrl(url) {
  try {
    const u = new URL(String(url || ""));
    const host = u.hostname.toLowerCase();
    if (host === "accounts.google.com" || host === "accounts.youtube.com") return true;
    if (/^auth\./i.test(host) && /\/oauth2?\//i.test(u.pathname)) return true;
    if (/\/(?:oauth2?|signin\/oauth)\b/i.test(u.pathname)) return true;
  } catch { /* Not a URL. */ }
  return false;
}

function extractGoogleContinueUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.hostname.toLowerCase() !== "accounts.google.com") return "";
    for (const key of ["continue", "followup"]) {
      const val = String(u.searchParams.get(key) || "").trim();
      if (!val) continue;
      const parsed = new URL(val);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.toLowerCase() !== "accounts.google.com") {
        return parsed.href;
      }
    }
  } catch { /* Ignore invalid URLs. */ }
  return "";
}

function extractAuthTargetUrl(rejectedUrl, fallbackUrl = "") {
  const safeHttp = candidate => {
    try {
      const u = new URL(String(candidate || "").trim());
      if (u.protocol === "https:" || u.protocol === "http:") return u.href;
    } catch { /* Ignore invalid URLs. */ }
    return "";
  };
  const prev = safeHttp(fallbackUrl);
  if (prev && !isAuthIntermediaryUrl(prev)) return prev;
  const cont = extractGoogleContinueUrl(rejectedUrl);
  if (cont) return cont;
  try {
    const u = new URL(String(rejectedUrl || ""));
    for (const param of ["app_domain", "redirect_uri"]) {
      const raw = safeHttp(u.searchParams.get(param));
      if (!raw) continue;
      const target = new URL(raw);
      if (/^auth\.([^.]+\.[^.]+)$/i.test(target.hostname)) {
        return `${target.protocol}//${target.hostname.replace(/^auth\./i, "")}/`;
      }
      return `${target.origin}/`;
    }
  } catch { /* Ignore invalid URLs. */ }
  return "https://accounts.google.com/";
}

function registrableKey(hostname) {
  const parts = String(hostname || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  return parts.length <= 2 ? parts.join(".") : parts.slice(-2).join(".");
}

function pickHandoffStartUrl({ pendingOAuthStartUrl = "", blockedUrl = "", targetUrl = "" } = {}) {
  try {
    if (pendingOAuthStartUrl) {
      const start = new URL(pendingOAuthStartUrl);
      if ((start.protocol === "https:" || start.protocol === "http:") && start.hostname.toLowerCase() !== "accounts.google.com" && !isGoogleAuthRejectedUrl(start.href)) {
        if (!targetUrl) return start.href;
        const target = new URL(targetUrl);
        if (start.origin === target.origin || registrableKey(start.hostname) === registrableKey(target.hostname)) {
          return start.href;
        }
      }
    }
  } catch { /* Fall through. */ }
  const cont = extractGoogleContinueUrl(blockedUrl);
  if (cont) return cont;
  return targetUrl || "https://accounts.google.com/";
}

function browserError(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function clip(value, max = 2000) {
  const s = String(value ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

function pushBounded(list, item, max) {
  if (list.length >= max) list.shift();
  list.push(item);
}

function isOAuthOrPopup(url, disposition, features) {
  if (disposition === "new-window") return true;
  if (features && /(?:width|height)\s*=/i.test(String(features))) return true;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (/^(?:accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|id\.atlassian\.com|auth\.|login\.|oauth\.|sso\.)/i.test(host)) return true;
    if (/\/(?:oauth|authorize|login\/oauth|saml|sso)\b/i.test(u.pathname)) return true;
  } catch { /* Not a URL. */ }
  return false;
}

function uniqueDownloadPath(dir, filename) {
  fs.mkdirSync(dir, { recursive:true });
  const safe = path.basename(String(filename || "download")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "download";
  const ext = path.extname(safe), stem = ext ? safe.slice(0, -ext.length) : safe;
  let candidate = path.join(dir, safe), n = 1;
  while (fs.existsSync(candidate)) candidate = path.join(dir, `${stem} (${n++})${ext}`);
  return candidate;
}

function createEmbeddedBrowserHost({
  electronModule = null,
  getMainWindow = () => null,
  stateDir = "",
  onStateChange = () => {},
  detectBrowsers = detectInstalledBrowsers,
  openExternalBrowser = launchExternalBrowser,
  openExternalIncognito = launchExternalIncognito,
  startAuthHandoff = startAuthHandoffSession,
  maxLiveTabs = DEFAULT_MAX_LIVE_TABS,
  idleSleepMs = DEFAULT_IDLE_SLEEP_MS,
  overBudgetMinIdleMs = DEFAULT_OVER_BUDGET_MIN_IDLE_MS,
  maintenanceIntervalMs = DEFAULT_MAINTENANCE_INTERVAL_MS,
  nowFn = Date.now,
} = {}) {
  const electron = () => electronModule || require("electron");
  const windows = new Map(); // conversationId -> ConversationBrowser
  const stateListeners = new Set();
  if (typeof onStateChange === "function") stateListeners.add(onStateChange);
  const preparedSessions = new WeakSet();
  let sharedSession = null;
  let hostState = { conversationId:"", visible:false, occluded:false, bounds:null };
  let mountedView = null;
  let mountedWindow = null;
  let cachedBrowsers = null;
  let cachedBrowsersAt = 0;
  let activeSharedHandoffTab = null;
  let maintenanceTimer = null;
  let budgetSweep = null;
  const liveTabBudget = Math.max(1, Number(maxLiveTabs) || DEFAULT_MAX_LIVE_TABS);
  const idleSleepWindowMs = Math.max(0, Number(idleSleepMs) || 0);
  const overBudgetIdleMs = Math.max(0, Number(overBudgetMinIdleMs) || 0);
  const maintIntervalMs = Math.max(0, Number(maintenanceIntervalMs) || 0);

  function installedBrowsersCached() {
    const now = Date.now();
    if (!cachedBrowsers || now - cachedBrowsersAt > 60_000) {
      cachedBrowsers = detectBrowsers();
      cachedBrowsersAt = now;
    }
    return cachedBrowsers;
  }

  function baseStateDir() {
    return stateDir || (electron().app?.getPath?.("userData") || process.cwd());
  }

  function downloadsDir() {
    return path.join(baseStateDir(), "browser-downloads");
  }

  function configureSession(ses, { onDownload } = {}) {
    if (!ses || preparedSessions.has(ses)) return ses;
    preparedSessions.add(ses);
    let normalizedUa = "";
    try {
      normalizedUa = cleanChromeUserAgent(ses.getUserAgent?.() || "");
      if (normalizedUa) ses.setUserAgent(normalizedUa);
    } catch { /* Best-effort UA normalization. */ }
    // Register a sandboxed frame preload that populates standard Chrome `window.chrome.{app,csi,loadTimes}` globals
    // so sites like accounts.google.com sign in cleanly inside tabs, popups, and subframes without leaving PenEcho.
    try {
      if (typeof ses.registerPreloadScript === "function") {
        const existing = typeof ses.getPreloadScripts === "function" ? ses.getPreloadScripts() : [];
        const already = Array.isArray(existing) && existing.some(s => s?.id === EMBEDDED_BROWSER_PRELOAD_ID || s?.filePath === EMBEDDED_BROWSER_PRELOAD);
        if (!already) {
          ses.registerPreloadScript({ id:EMBEDDED_BROWSER_PRELOAD_ID, type:"frame", filePath:EMBEDDED_BROWSER_PRELOAD });
        }
      } else if (typeof ses.setPreloads === "function") {
        const existing = typeof ses.getPreloads === "function" ? ses.getPreloads() : [];
        if (!Array.isArray(existing) || !existing.includes(EMBEDDED_BROWSER_PRELOAD)) {
          ses.setPreloads([...(Array.isArray(existing) ? existing : []), EMBEDDED_BROWSER_PRELOAD]);
        }
      }
    } catch { /* Test stub may omit preload registration. */ }
    // Electron omits Sec-CH-UA headers on mainFrame/subFrame navigations while Blink still sends them on XHR/fetch.
    // Fill missing Client Hints on trustworthy origins so navigation, subresource, and JS navigator.userAgentData match.
    try {
      const major = chromiumMajorFromUserAgent(normalizedUa);
      const secChUa = `"Not;A=Brand";v="8", "Chromium";v="${major}"`;
      const secChPlatform = clientHintPlatform();
      ses.webRequest?.onBeforeSendHeaders?.({ urls:["http://*/*", "https://*/*"] }, (details, callback) => {
        const headers = details.requestHeaders ? { ...details.requestHeaders } : {};
        const uaKey = findHeaderKey(headers, "user-agent");
        if (uaKey) {
          const cleaned = cleanChromeUserAgent(headers[uaKey]);
          if (cleaned) headers[uaKey] = cleaned;
        } else if (normalizedUa) {
          headers["User-Agent"] = normalizedUa;
        }
        if (isTrustworthyHintOrigin(details.url)) {
          if (!findHeaderKey(headers, "sec-ch-ua")) headers["Sec-CH-UA"] = secChUa;
          if (!findHeaderKey(headers, "sec-ch-ua-mobile")) headers["Sec-CH-UA-Mobile"] = "?0";
          if (!findHeaderKey(headers, "sec-ch-ua-platform")) headers["Sec-CH-UA-Platform"] = secChPlatform;
        }
        callback({ requestHeaders:headers });
      });
    } catch { /* Test stub may omit webRequest. */ }
    // Normal browser permissions (Baseline 4): allow everyday web features without blocking logins or apps.
    try {
      ses.setPermissionRequestHandler?.((_wc, _permission, callback) => callback(true));
      ses.setPermissionCheckHandler?.(() => true);
    } catch { /* Test stub may omit. */ }
    ses.on?.("will-download", (_event, item) => {
      try {
        const dest = uniqueDownloadPath(downloadsDir(), item.getFilename?.());
        item.setSavePath?.(dest);
        const entry = {
          id:crypto.randomUUID(),
          filename:path.basename(dest),
          path:dest,
          url:clip(item.getURL?.() || "", 1000),
          state:"progressing",
          startedAt:Date.now(),
        };
        onDownload?.(entry);
        item.once?.("done", (_e, state) => {
          entry.state = state || "completed";
          entry.finishedAt = Date.now();
          onDownload?.(entry, true);
        });
      } catch { /* Best-effort download saving. */ }
    });
    return ses;
  }

  function getSharedSession() {
    if (sharedSession) return sharedSession;
    const ses = electron().session.fromPartition(SHARED_PARTITION);
    sharedSession = configureSession(ses, {
      onDownload:(entry) => {
        for (const conv of windows.values()) {
          if (!conv.incognito) {
            const idx = conv.downloads.findIndex(d => d.id === entry.id);
            if (idx >= 0) conv.downloads[idx] = { ...entry };
            else pushBounded(conv.downloads, { ...entry }, 20);
          }
        }
        emitState();
      },
    });
    return sharedSession;
  }

  function serializeHandoff(handoff) {
    if (!handoff) return null;
    return {
      id:handoff.id,
      browser:handoff.browser,
      name:handoff.name,
      targetUrl:handoff.targetUrl,
      startUrl:handoff.startUrl || handoff.targetUrl,
      startedAt:handoff.startedAt,
      status:handoff.status || "waiting",
      ...(handoff.error ? { error:handoff.error } : {}),
    };
  }

  function serializeTab(tab, activeTabId) {
    return {
      tabId:tab.tabId,
      url:tab.url || "about:blank",
      title:tab.title || tab.url || "New Tab",
      loading:Boolean(tab.loading),
      sleeping:Boolean(tab.sleeping),
      canGoBack:Boolean(tab.canGoBack),
      canGoForward:Boolean(tab.canGoForward),
      active:tab.tabId === activeTabId,
      favicon:tab.favicon || "",
      devtoolsOpen:Boolean(!tab.sleeping && tab.webContents && !tab.webContents.isDestroyed?.() && tab.webContents.isDevToolsOpened?.()),
      authBlocked:tab.authBlocked ? { ...tab.authBlocked } : null,
      authHandoff:serializeHandoff(tab.authHandoff),
    };
  }

  function serializeConversation(conv) {
    const active = conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0] || null;
    const sleepingTabCount = conv.tabs.filter(t => t.sleeping).length;
    const liveTabCount = conv.tabs.length - sleepingTabCount;
    return {
      conversationId:conv.id,
      incognito:Boolean(conv.incognito),
      paused:Boolean(conv.paused),
      busy:Boolean(conv.busy),
      busyAction:conv.busyAction || "",
      waitingForUser:conv.waitingForUser ? { ...conv.waitingForUser } : null,
      activeTabId:active?.tabId || "",
      url:active?.url || "about:blank",
      title:active?.title || "",
      loading:Boolean(active?.loading),
      sleeping:Boolean(active?.sleeping),
      liveTabCount,
      sleepingTabCount,
      canGoBack:Boolean(active?.canGoBack),
      canGoForward:Boolean(active?.canGoForward),
      tabs:conv.tabs.map(t => serializeTab(t, active?.tabId || "")),
      downloads:conv.downloads.slice(-5),
      pendingDialog:active?.pendingDialog ? { type:active.pendingDialog.type, message:active.pendingDialog.message } : null,
      authBlocked:active?.authBlocked ? { ...active.authBlocked } : null,
      authHandoff:serializeHandoff(active?.authHandoff),
      createdAt:conv.createdAt,
      lastActivityAt:conv.lastActivityAt,
    };
  }

  function snapshotAllState() {
    const installed = installedBrowsersCached();
    const serialized = [...windows.values()].map(serializeConversation);
    let totalTabs = 0, liveTabs = 0, sleepingTabs = 0;
    for (const w of serialized) {
      totalTabs += w.tabs.length;
      liveTabs += w.liveTabCount;
      sleepingTabs += w.sleepingTabCount;
    }
    return {
      engine:"electron-embedded",
      insideDesktop:true,
      sharedPartition:SHARED_PARTITION,
      installedBrowsers:installed.map(b => ({ id:b.id, name:b.name })),
      host:{ ...hostState },
      stats:{ windowCount:serialized.length, totalTabs, liveTabs, sleepingTabs, maxLiveTabs:liveTabBudget },
      windows:serialized,
    };
  }

  let emitTimer = null;
  function emitState(immediate = false) {
    const push = () => {
      emitTimer = null;
      const payload = snapshotAllState();
      for (const listener of stateListeners) {
        try { listener(payload); } catch { /* Listener errors must not break browser. */ }
      }
      try {
        const win = getMainWindow();
        if (win && !win.isDestroyed?.()) win.webContents?.send?.("penecho:embedded-browser-state", payload);
      } catch { /* Window closing. */ }
    };
    if (immediate) {
      if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
      push();
      return;
    }
    if (!emitTimer) {
      emitTimer = setTimeout(push, 30);
      emitTimer.unref?.();
    }
  }

  function detachMountedView() {
    if (!mountedView) return;
    try {
      if (mountedWindow && !mountedWindow.isDestroyed?.()) {
        mountedWindow.contentView?.removeChildView?.(mountedView);
      }
    } catch { /* Already detached. */ }
    mountedView = null;
    mountedWindow = null;
  }

  function isTabHot(conv, tab) {
    if (!conv || !tab || tab.sleeping) return false;
    const isVisibleActive = Boolean(
      hostState.visible
      && !hostState.occluded
      && hostState.conversationId === conv.id
      && conv.activeTabId === tab.tabId
    );
    return isVisibleActive || Boolean(conv.busy);
  }

  function syncTabThrottling() {
    for (const conv of windows.values()) {
      for (const tab of conv.tabs) {
        if (tab.sleeping || !tab.webContents || tab.webContents.isDestroyed?.()) continue;
        try { tab.webContents.setBackgroundThrottling?.(!isTabHot(conv, tab)); } catch { /* Best-effort. */ }
      }
    }
  }

  function stopMaintenanceTimer() {
    if (maintenanceTimer) {
      clearInterval(maintenanceTimer);
      maintenanceTimer = null;
    }
  }

  function ensureMaintenanceTimer() {
    if (!windows.size) {
      stopMaintenanceTimer();
      return;
    }
    if (!maintenanceTimer && maintIntervalMs > 0) {
      maintenanceTimer = setInterval(() => {
        void enforceLiveTabBudget();
      }, maintIntervalMs);
      maintenanceTimer.unref?.();
    }
  }

  function countLiveTabs() {
    let n = 0;
    for (const conv of windows.values()) {
      for (const tab of conv.tabs) {
        if (!tab.sleeping && tab.view && !tab.webContents?.isDestroyed?.()) n++;
      }
    }
    return n;
  }

  function canSleepTab(conv, tab, { force = false } = {}) {
    if (!conv || !tab || tab.sleeping || tab.hibernating || !tab.view || tab.webContents?.isDestroyed?.()) return false;
    if (hostState.visible && hostState.conversationId === conv.id && conv.activeTabId === tab.tabId) return false;
    if (conv.busy || conv.waitingForUser) return false;
    if (tab.loading || tab.pendingDialog || tab.authHandoff || tab.popups.size > 0) return false;
    if (tab.webContents?.isDevToolsOpened?.()) return false;
    if (tab.webContents?.isCurrentlyAudible?.()) return false;
    if (!force) {
      if (String(conv.id || "").endsWith("/orchestrator")) return false;
      if (conv.preserveUntilUsed) return false;
      if (tab.unsavedProtected) return false;
    }
    return true;
  }

  async function tabHasUnsavedState(tab) {
    const wc = tab?.webContents;
    if (!wc || wc.isDestroyed?.()) return false;
    if (wc.isCurrentlyAudible?.()) return true;
    const currentUrl = (() => { try { return wc.getURL?.() || tab.url || ""; } catch { return tab.url || ""; } })();
    if (!currentUrl || currentUrl === "about:blank") return false;
    if (typeof wc.executeJavaScript !== "function") return false;
    let timer = null;
    try {
      const result = await Promise.race([
        wc.executeJavaScript(UNSAVED_STATE_PROBE_SCRIPT, false),
        new Promise(resolve => {
          timer = setTimeout(() => resolve({ __penechoUnsavedCheck:true, unsaved:true, reason:"timeout" }), UNSAVED_PROBE_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
      if (result && typeof result === "object" && result.__penechoUnsavedCheck === true) {
        return Boolean(result.unsaved);
      }
      return false;
    } catch {
      return true;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function sleepTab(conv, tab, { force = false } = {}) {
    if (!canSleepTab(conv, tab, { force })) return false;
    const wc = tab.webContents;
    if (!force) {
      if (await tabHasUnsavedState(tab)) return false;
      if (!canSleepTab(conv, tab, { force }) || tab.webContents !== wc || wc.isDestroyed?.()) return false;
    }
    let savedHistory = null;
    try {
      tab.url = wc.getURL?.() || tab.url || "about:blank";
      tab.title = wc.getTitle?.() || tab.url || "New Tab";
      if (typeof wc.navigationHistory?.getAllEntries === "function") {
        const rawEntries = wc.navigationHistory.getAllEntries();
        if (Array.isArray(rawEntries) && rawEntries.length) {
          const rawIdx = typeof wc.navigationHistory.getActiveIndex === "function"
            ? wc.navigationHistory.getActiveIndex()
            : rawEntries.length - 1;
          const clamped = Math.max(0, Math.min(rawEntries.length - 1, Number.isFinite(rawIdx) ? rawIdx : rawEntries.length - 1));
          const entries = [];
          let mappedIndex = 0;
          for (let i = 0; i < rawEntries.length; i++) {
            const e = rawEntries[i];
            const entryUrl = String(e?.url || "");
            if (!entryUrl) continue;
            if (i <= clamped) mappedIndex = entries.length;
            entries.push({
              url:entryUrl,
              title:String(e?.title || ""),
              ...(typeof e?.pageState === "string" && e.pageState ? { pageState:e.pageState } : {}),
            });
          }
          if (entries.length) {
            savedHistory = { entries, index:Math.max(0, Math.min(entries.length - 1, mappedIndex)) };
          }
        }
      }
    } catch { /* Keep last known metadata. */ }

    if (force) {
      if (mountedView === tab.view) detachMountedView();
      tab.closing = true;
      for (const cancel of [...tab.loadWaiters]) {
        try { cancel(); } catch { /* Ignore. */ }
      }
      tab.loadWaiters.clear();
      try { if (tab.cdpAttached && wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch { /* Gone. */ }
      try { if (!wc.isDestroyed?.()) wc.close?.(); } catch { /* Gone. */ }
      try { if (!wc.isDestroyed?.()) wc.destroy?.(); } catch { /* Older Electron fallback. */ }
      tab.closing = false;
    } else {
      tab.hibernating = true;
      let unloadPrevented = false;
      try {
        if (tab.cdpAttached && wc.debugger?.isAttached?.()) {
          try { wc.debugger.detach(); } catch { /* Gone. */ }
          tab.cdpAttached = false;
        }
        const closed = await new Promise(resolve => {
          let settled = false;
          let timer = null;
          const finish = ok => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            wc.off?.("destroyed", onDestroyed);
            wc.off?.("will-prevent-unload", onPrevent);
            resolve(ok);
          };
          const onDestroyed = () => finish(true);
          const onPrevent = () => { unloadPrevented = true; finish(false); };
          wc.once?.("destroyed", onDestroyed);
          wc.once?.("will-prevent-unload", onPrevent);
          try {
            wc.close?.({ waitForBeforeUnload:true });
          } catch {
            finish(false);
            return;
          }
          if (wc.isDestroyed?.()) { finish(true); return; }
          if (unloadPrevented) { finish(false); return; }
          timer = setTimeout(() => finish(Boolean(wc.isDestroyed?.())), 300);
          timer.unref?.();
        });
        if (!closed || unloadPrevented || !wc.isDestroyed?.()) {
          if (unloadPrevented) tab.unsavedProtected = true;
          return false;
        }
      } finally {
        tab.hibernating = false;
      }
      if (mountedView === tab.view) detachMountedView();
      for (const cancel of [...tab.loadWaiters]) {
        try { cancel(); } catch { /* Ignore. */ }
      }
      tab.loadWaiters.clear();
    }

    tab.savedHistory = savedHistory;
    tab.canGoBack = Boolean(savedHistory && savedHistory.index > 0);
    tab.canGoForward = Boolean(savedHistory && savedHistory.index < savedHistory.entries.length - 1);
    tab.view = null;
    tab.webContents = null;
    tab.cdpAttached = false;
    tab.loading = false;
    tab.initialLoad = null;
    tab.refs = {};
    tab.consoleLogs.length = 0;
    tab.networkErrors.length = 0;
    tab.sleeping = true;
    tab.hibernatedAt = nowFn();
    return true;
  }

  function enforceLiveTabBudget(keepTab = null) {
    const run = async () => {
      const now = nowFn();
      let slept = 0;
      // 1. Sleep idle non-incognito background tabs even when under the live-tab budget.
      if (idleSleepWindowMs > 0) {
        for (const conv of [...windows.values()]) {
          if (conv.incognito) continue;
          for (const tab of [...conv.tabs]) {
            if (tab === keepTab || !canSleepTab(conv, tab, { force:false })) continue;
            const lastAt = tab.lastActiveAt || conv.lastActivityAt || conv.createdAt || 0;
            if (now - lastAt >= idleSleepWindowMs) {
              if (await sleepTab(conv, tab, { force:false })) slept++;
            }
          }
        }
      }
      // 2. When live tabs exceed the soft budget, hibernate least-recently-used background tabs
      //    (inactive tabs first, then hidden conversations, keeping incognito tabs last).
      let live = countLiveTabs();
      if (live > liveTabBudget) {
        const candidates = [];
        for (const conv of windows.values()) {
          for (const tab of conv.tabs) {
            if (tab === keepTab || !canSleepTab(conv, tab, { force:false })) continue;
            const isConvActive = conv.activeTabId === tab.tabId;
            const lastAt = tab.lastActiveAt || conv.lastActivityAt || conv.createdAt || 0;
            candidates.push({ conv, tab, incognito:Boolean(conv.incognito), isConvActive, lastAt });
          }
        }
        candidates.sort((a, b) => {
          if (a.incognito !== b.incognito) return a.incognito ? 1 : -1;
          if (a.isConvActive !== b.isConvActive) return a.isConvActive ? 1 : -1;
          return a.lastAt - b.lastAt;
        });
        for (const item of candidates) {
          if (live <= liveTabBudget) break;
          const pressure = live > liveTabBudget * 2;
          if (item.incognito && !pressure) continue;
          if (!pressure && overBudgetIdleMs > 0 && now - item.lastAt < overBudgetIdleMs) continue;
          if (await sleepTab(item.conv, item.tab, { force:false })) {
            slept++;
            live--;
          }
        }
      }
      if (slept > 0) emitState();
      return slept;
    };
    const next = (budgetSweep || Promise.resolve()).then(run, run);
    const tracked = next.then(() => {}, () => {}).finally(() => { if (budgetSweep === tracked) budgetSweep = null; });
    budgetSweep = tracked;
    return next;
  }

  function applyHostMount() {
    const win = getMainWindow();
    if (!win || win.isDestroyed?.() || !hostState.visible || hostState.occluded || !hostState.conversationId || !hostState.bounds) {
      detachMountedView();
      syncTabThrottling();
      return;
    }
    const conv = windows.get(hostState.conversationId);
    const tab = conv?.tabs.find(t => t.tabId === conv.activeTabId) || conv?.tabs[0];
    if (!tab) {
      detachMountedView();
      syncTabThrottling();
      return;
    }
    if (tab.sleeping || !tab.view || tab.webContents?.isDestroyed?.()) {
      wakeTab(conv, tab, { navigate:true, skipMount:true });
    }
    if (!tab.view || tab.webContents?.isDestroyed?.()) {
      detachMountedView();
      syncTabThrottling();
      return;
    }
    const zoom = Number(win.webContents?.getZoomFactor?.()) || 1;
    const b = hostState.bounds;
    const dip = {
      x:Math.max(0, Math.round(Number(b.x || 0) * zoom)),
      y:Math.max(0, Math.round(Number(b.y || 0) * zoom)),
      width:Math.max(0, Math.round(Number(b.width || 0) * zoom)),
      height:Math.max(0, Math.round(Number(b.height || 0) * zoom)),
    };
    if (dip.width < 20 || dip.height < 20) {
      detachMountedView();
      syncTabThrottling();
      return;
    }
    if (mountedView !== tab.view || mountedWindow !== win) {
      detachMountedView();
      win.contentView?.addChildView?.(tab.view);
      mountedView = tab.view;
      mountedWindow = win;
    }
    tab.lastActiveAt = nowFn();
    conv.lastActivityAt = tab.lastActiveAt;
    conv.preserveUntilUsed = false;
    tab.view.setVisible?.(true);
    tab.view.setBounds?.(dip);
    syncTabThrottling();
  }

  // A PenEcho menu or dialog has to sit above the native view, so the view is taken out while one is open.
  // Before that, a still picture of the page is handed back so the pane keeps showing the page instead of going blank.
  // When `deferDetach` is requested, the view stays mounted until the renderer decodes and paints the still picture.
  async function stillPicture(view) {
    const wc = view?.webContents;
    if (!wc || wc.isDestroyed?.() || typeof wc.capturePage !== "function") return "";
    let timer = null;
    try {
      const img = await Promise.race([
        wc.capturePage(),
        new Promise(resolve => {
          timer = setTimeout(() => resolve(null), 300);
          timer.unref?.();
        }),
      ]);
      if (!img || img.isEmpty?.()) return "";
      if (typeof img.toJPEG === "function") return `data:image/jpeg;base64,${img.toJPEG(85).toString("base64")}`;
      return `data:image/png;base64,${img.toPNG().toString("base64")}`;
    } catch { return ""; }
    finally { if (timer) clearTimeout(timer); }
  }

  let syncSeq = 0;
  async function syncHost({ conversationId = "", visible = false, occluded = false, bounds = null, deferDetach = false, hasStill = false } = {}) {
    const next = {
      conversationId:String(conversationId || ""),
      visible:Boolean(visible),
      occluded:Boolean(occluded),
      bounds:bounds && typeof bounds === "object" ? { x:Number(bounds.x) || 0, y:Number(bounds.y) || 0, width:Number(bounds.width) || 0, height:Number(bounds.height) || 0 } : null,
    };
    const seq = ++syncSeq;
    let still = "";
    if (next.occluded && !hostState.occluded && mountedView && next.conversationId === hostState.conversationId && !hasStill) {
      still = await stillPicture(mountedView);
      if (seq !== syncSeq) return { ok:true, stale:true, host:{ ...hostState }, still:"" };
      if (deferDetach && still) {
        return { ok:true, host:{ ...hostState }, still, deferred:true };
      }
    }
    hostState = next;
    applyHostMount();
    if (budgetSweep) await budgetSweep;
    return { ok:true, host:{ ...hostState }, still };
  }

  async function ensureDebugger(tab) {
    const wc = tab.webContents;
    if (!wc || wc.isDestroyed?.()) throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
    if (tab.cdpAttached && wc.debugger?.isAttached?.()) return true;
    try {
      if (!wc.debugger) return false;
      if (!wc.debugger.isAttached?.()) wc.debugger.attach("1.3");
      tab.cdpAttached = true;
      wc.debugger.removeAllListeners?.("detach");
      wc.debugger.once?.("detach", () => { tab.cdpAttached = false; });
      wc.debugger.removeAllListeners?.("message");
      wc.debugger.on?.("message", (_event, method, params) => {
        if (method === "Page.javascriptDialogOpening") {
          tab.pendingDialog = { type:params?.type || "alert", message:String(params?.message || ""), defaultPrompt:String(params?.defaultPrompt || "") };
          emitState();
        } else if (method === "Page.javascriptDialogClosed") {
          tab.pendingDialog = null;
          emitState();
        }
      });
      await wc.debugger.sendCommand("Page.enable").catch(() => {});
      return true;
    } catch {
      tab.cdpAttached = false;
      return false;
    }
  }

  function attachTabWebContents(conv, tab, url = "about:blank", { restoreHistory = false } = {}) {
    const { WebContentsView } = electron();
    const view = new WebContentsView({
      webPreferences:{
        session:conv.session,
        sandbox:true,
        contextIsolation:true,
        nodeIntegration:false,
        nodeIntegrationInSubFrames:true,
        backgroundThrottling:true,
        spellcheck:true,
      },
    });
    view.setBounds?.(DEFAULT_BOUNDS);
    const wc = view.webContents;
    const ua = cleanChromeUserAgent(wc.getUserAgent?.() || "");
    if (ua) wc.setUserAgent?.(ua);

    tab.view = view;
    tab.webContents = wc;
    tab.sleeping = false;
    tab.hibernatedAt = 0;
    tab.hibernating = false;
    tab.unsavedProtected = false;
    tab.loading = false;
    tab.closing = false;
    tab.cdpAttached = false;
    tab.initialLoad = null;
    tab.lastActiveAt = nowFn();

    const buildAuthBlockedRecord = (blockedUrl, { inPopup = false, fallbackUrl = "" } = {}) => {
      const baseFallback = fallbackUrl || tab.lastNonAuthUrl || (!isAuthIntermediaryUrl(tab.url) && !isGoogleInteractiveSignInUrl(tab.url) && !isGoogleAuthRejectedUrl(tab.url) ? tab.url : "");
      const targetUrl = extractAuthTargetUrl(blockedUrl, baseFallback);
      return {
        provider:"google",
        reason:"rejected",
        rejectedUrl:blockedUrl,
        targetUrl,
        inPopup:Boolean(inPopup),
      };
    };

    const updateAuthBlocked = currentUrl => {
      if (isGoogleAuthRejectedUrl(currentUrl)) {
        tab.authBlocked = buildAuthBlockedRecord(currentUrl, { inPopup:false });
      } else {
        if (/^https?:/i.test(currentUrl) && !isAuthIntermediaryUrl(currentUrl)) {
          let isAuthStartApi = false;
          try { isAuthStartApi = /\/api\/[^/]+\/auth\//i.test(new URL(currentUrl).pathname); } catch { /* Ignore. */ }
          if (!isAuthStartApi) tab.lastNonAuthUrl = currentUrl;
        }
        if (tab.authBlocked && !tab.authBlocked.inPopup) {
          tab.authBlocked = null;
        }
      }
    };

    const syncNavState = () => {
      if (wc.isDestroyed?.()) return;
      tab.url = wc.getURL?.() || tab.url || "about:blank";
      tab.title = wc.getTitle?.() || tab.url || "New Tab";
      tab.canGoBack = Boolean(wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack?.());
      tab.canGoForward = Boolean(wc.navigationHistory?.canGoForward?.() ?? wc.canGoForward?.());
      updateAuthBlocked(tab.url);
      tab.lastActiveAt = nowFn();
      conv.lastActivityAt = tab.lastActiveAt;
      emitState();
    };

    wc.on?.("will-prevent-unload", event => {
      // Allow explicit tab/window closes and hibernation to bypass "Leave site?" beforeunload dialogs.
      if (tab.closing) event.preventDefault?.();
    });

    wc.on?.("will-navigate", (_event, navUrl) => {
      // Never intercept Google sign-in or redirect out to a system browser; keep navigation in-pane.
      if (/^https?:/i.test(navUrl)) {
        try {
          if (new URL(navUrl).hostname.toLowerCase() !== "accounts.google.com") {
            tab.pendingOAuthStartUrl = navUrl;
          }
        } catch { /* Ignore. */ }
      }
    });

    wc.on?.("did-start-loading", () => { tab.loading = true; emitState(); });
    wc.on?.("did-stop-loading", () => {
      tab.loading = false;
      if (!tab.authBlocked && !tab.authHandoff) tab.pendingOAuthStartUrl = "";
      syncNavState();
    });
    wc.on?.("did-navigate", () => {
      tab.unsavedProtected = false;
      syncNavState();
    });
    wc.on?.("did-navigate-in-page", syncNavState);
    wc.on?.("page-title-updated", (_e, title) => { tab.title = title || tab.title; emitState(); });
    wc.on?.("page-favicon-updated", (_e, favicons) => { tab.favicon = Array.isArray(favicons) && favicons[0] ? favicons[0] : ""; emitState(); });
    wc.on?.("console-message", (event, level, message) => {
      const modern = event && typeof event === "object" && typeof event.message === "string";
      const text = modern ? event.message : message;
      const kind = modern ? String(event.level || "log") : ({ 0:"log", 1:"warning", 2:"error" }[level] || "log");
      pushBounded(tab.consoleLogs, { level:kind, text:clip(text, 2000), at:Date.now() }, MAX_CONSOLE);
    });
    wc.on?.("did-fail-load", (_e, code, desc, failedUrl, isMain) => {
      if (code === -3) return; // ERR_ABORTED on redirect/stop
      pushBounded(tab.networkErrors, { url:clip(failedUrl || tab.url, 1000), error:`${code}: ${desc || "Load failed"}`, mainFrame:Boolean(isMain), at:Date.now() }, MAX_NETWORK);
    });
    wc.on?.("devtools-opened", () => emitState());
    wc.on?.("devtools-closed", () => emitState());
    wc.on?.("focus", () => {
      try {
        const win = getMainWindow();
        if (win && !win.isDestroyed?.()) {
          win.webContents?.send?.("penecho:embedded-browser-focus", { conversationId:conv.id, tabId:tab.tabId });
        }
      } catch { /* Window closing. */ }
    });
    const windowOpenPolicy = ({ url:targetUrl, disposition, features }) => {
      if (!targetUrl || !/^(?:https?|about|blob|data):/i.test(targetUrl)) return { action:"deny" };
      if (isOAuthOrPopup(targetUrl, disposition, features)) {
        return {
          action:"allow",
          overrideBrowserWindowOptions:{
            width:540,
            height:700,
            autoHideMenuBar:true,
            webPreferences:{
              session:conv.session,
              sandbox:true,
              contextIsolation:true,
              nodeIntegration:false,
              nodeIntegrationInSubFrames:true,
            },
          },
        };
      }
      // Normal _blank links open as a tab right inside this conversation's embedded browser.
      setImmediate(() => {
        if (!windows.has(conv.id)) return;
        createTab(conv, targetUrl, { activate:true });
      });
      return { action:"deny" };
    };

    const wirePopup = popup => {
      tab.popups.add(popup);
      const pwc = popup?.webContents;
      try {
        const pua = cleanChromeUserAgent(pwc?.getUserAgent?.() || "");
        if (pua) pwc?.setUserAgent?.(pua);
      } catch { /* Best effort. */ }
      pwc?.setWindowOpenHandler?.(windowOpenPolicy);
      pwc?.on?.("did-create-window", wirePopup);
      const syncPopupAuth = () => {
        if (pwc?.isDestroyed?.()) return;
        const pUrl = pwc?.getURL?.() || "";
        if (isGoogleAuthRejectedUrl(pUrl)) {
          tab.authBlocked = buildAuthBlockedRecord(pUrl, { inPopup:true });
          emitState(true);
        } else if (tab.authBlocked?.inPopup && !tab.authHandoff) {
          tab.authBlocked = null;
          emitState(true);
        }
      };
      pwc?.on?.("did-navigate", syncPopupAuth);
      pwc?.on?.("did-navigate-in-page", syncPopupAuth);
      popup.once?.("closed", () => {
        tab.popups.delete(popup);
        if (tab.authBlocked?.inPopup && !tab.authHandoff) {
          tab.authBlocked = null;
          emitState(true);
        }
      });
    };

    wc.setWindowOpenHandler?.(windowOpenPolicy);
    wc.on?.("did-create-window", wirePopup);

    if (restoreHistory && tab.savedHistory?.entries?.length && typeof wc.navigationHistory?.restore === "function") {
      const snapshot = tab.savedHistory;
      tab.savedHistory = null;
      const targetEntry = snapshot.entries[snapshot.index] || snapshot.entries[snapshot.entries.length - 1];
      if (targetEntry?.url) tab.url = targetEntry.url;
      if (targetEntry?.title) tab.title = targetEntry.title;
      tab.canGoBack = snapshot.index > 0;
      tab.canGoForward = snapshot.index < snapshot.entries.length - 1;
      const waiter = beginLoadWait(wc, "load", 20000);
      const cancelWaiter = () => waiter.cancel();
      tab.loadWaiters.add(cancelWaiter);
      tab.initialLoad = Promise.resolve()
        .then(() => wc.navigationHistory.restore({ entries:snapshot.entries, index:snapshot.index }))
        .then(async () => {
          if (wc.isLoading?.()) await waiter.wait;
          else waiter.cancel();
          syncNavState();
        })
        .catch(() => {
          waiter.cancel();
          if (tab.url && tab.url !== "about:blank" && !wc.isDestroyed?.()) {
            return loadTabUrl(wc, tab.url, "load", 20000, tab).catch(() => {});
          }
        })
        .finally(() => {
          tab.loadWaiters.delete(cancelWaiter);
        });
    } else if (url && url !== "about:blank") {
      tab.savedHistory = null;
      const target = normalizeNavUrl(url);
      tab.url = target;
      tab.initialLoad = loadTabUrl(wc, target, "load", 20000, tab).catch(() => {});
    } else {
      tab.savedHistory = null;
    }
    return tab;
  }

  function wakeTab(conv, tab, { navigate = true, skipMount = false } = {}) {
    if (!conv || !tab) return tab;
    if (!tab.sleeping && tab.view && !tab.webContents?.isDestroyed?.()) {
      tab.lastActiveAt = nowFn();
      conv.lastActivityAt = tab.lastActiveAt;
      syncTabThrottling();
      return tab;
    }
    const restoreHistory = Boolean(navigate && tab.savedHistory?.entries?.length);
    attachTabWebContents(conv, tab, navigate ? (tab.url || "about:blank") : "about:blank", { restoreHistory });
    conv.lastActivityAt = tab.lastActiveAt;
    void enforceLiveTabBudget(tab);
    if (!skipMount && hostState.conversationId === conv.id && hostState.visible && conv.activeTabId === tab.tabId) {
      applyHostMount();
    } else {
      syncTabThrottling();
    }
    emitState();
    return tab;
  }

  function createTab(conv, url = "about:blank", { activate = true } = {}) {
    const now = nowFn();
    const tab = {
      tabId:crypto.randomUUID().slice(0, 12),
      view:null,
      webContents:null,
      url:"about:blank",
      title:"New Tab",
      loading:false,
      sleeping:false,
      hibernatedAt:0,
      hibernating:false,
      unsavedProtected:false,
      savedHistory:null,
      lastActiveAt:now,
      closing:false,
      canGoBack:false,
      canGoForward:false,
      favicon:"",
      lastNonAuthUrl:"",
      pendingOAuthStartUrl:"",
      authBlocked:null,
      authHandoff:null,
      cdpAttached:false,
      consoleLogs:[],
      networkErrors:[],
      pendingDialog:null,
      refs:{},
      popups:new Set(),
      loadWaiters:new Set(),
      initialLoad:null,
    };

    attachTabWebContents(conv, tab, url);
    conv.tabs.push(tab);
    if (activate || !conv.activeTabId) conv.activeTabId = tab.tabId;
    enforceLiveTabBudget(tab);
    if (hostState.conversationId === conv.id && hostState.visible) applyHostMount();
    else syncTabThrottling();
    emitState();
    return tab;
  }

  function destroyTab(conv, tab) {
    if (!tab) return;
    tab.closing = true;
    if (tab.authHandoff?.handle) {
      const h = tab.authHandoff.handle;
      tab.authHandoff = null;
      if (activeSharedHandoffTab === tab) activeSharedHandoffTab = null;
      void h.cancel?.().catch(() => {});
    }
    if (mountedView === tab.view) detachMountedView();
    for (const popup of [...tab.popups]) {
      try { if (!popup.isDestroyed?.()) popup.destroy(); } catch { /* Already closed. */ }
    }
    tab.popups.clear();
    try { if (tab.cdpAttached && tab.webContents?.debugger?.isAttached?.()) tab.webContents.debugger.detach(); } catch { /* Gone. */ }
    try { if (tab.webContents && !tab.webContents.isDestroyed?.()) tab.webContents.close?.(); } catch { /* Gone. */ }
    try { if (tab.webContents && !tab.webContents.isDestroyed?.()) tab.webContents.destroy?.(); } catch { /* Older Electron fallback. */ }
    const idx = conv.tabs.indexOf(tab);
    if (idx >= 0) conv.tabs.splice(idx, 1);
  }

  function getOrCreateConversation(conversationId, { incognito = false, url = "" } = {}) {
    const id = String(conversationId || "").trim();
    if (!id) throw browserError("BAD_CONVERSATION", "conversationId is required.");
    let conv = windows.get(id);
    if (conv) {
      // If user explicitly requests switching between incognito and normal on an existing conversation window,
      // only replace when requested via open(..., { replace: true }); otherwise reuse existing.
      conv.lastActivityAt = Date.now();
      return conv;
    }
    conv = {
      id,
      incognito:Boolean(incognito),
      session:null,
      tabs:[],
      activeTabId:"",
      paused:false,
      busy:false,
      busyAction:"",
      waitingForUser:null,
      downloads:[],
      createdAt:nowFn(),
      lastActivityAt:nowFn(),
    };
    conv.session = incognito
      ? configureSession(electron().session.fromPartition(`penecho-browser-incognito-${crypto.randomUUID()}`), {
        onDownload:entry => {
          const idx = conv.downloads.findIndex(d => d.id === entry.id);
          if (idx >= 0) conv.downloads[idx] = { ...entry };
          else pushBounded(conv.downloads, { ...entry }, 20);
          emitState();
        },
      })
      : getSharedSession();
    windows.set(id, conv);
    ensureMaintenanceTimer();
    createTab(conv, url || "about:blank", { activate:true });
    emitState(true);
    return conv;
  }

  function resolveTab(conversationId, tabId = "", { allowSleeping = false } = {}) {
    const conv = windows.get(String(conversationId || ""));
    if (!conv) throw browserError("NO_WINDOW", "No embedded browser window is open for this conversation.", 404);
    const tab = (tabId ? conv.tabs.find(t => t.tabId === tabId) : null)
      || conv.tabs.find(t => t.tabId === conv.activeTabId)
      || conv.tabs[0];
    if (!tab) throw browserError("NO_TAB", "No active tab in this conversation browser.", 404);
    if (!allowSleeping && !tab.sleeping && tab.webContents?.isDestroyed?.()) {
      throw browserError("NO_TAB", "No active tab in this conversation browser.", 404);
    }
    return { conv, tab };
  }

  function beginLoadWait(wc, waitUntil = "load", timeoutMs = 20000, { settleOnNavigate = false } = {}) {
    if (!wc || wc.isDestroyed?.()) return { wait:Promise.resolve(), cancel:() => {} };
    let settled = false, timer = null, doneFn = null;
    const wait = new Promise(resolve => {
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        wc.off?.("dom-ready", onDom);
        wc.off?.("did-navigate", onLoad);
        wc.off?.("did-finish-load", onLoad);
        wc.off?.("did-stop-loading", onLoad);
        wc.off?.("did-navigate-in-page", onLoad);
        wc.off?.("did-fail-load", onFail);
        resolve();
      };
      doneFn = done;
      const onDom = () => { if (waitUntil === "domcontentloaded") done(); };
      const onLoad = () => done();
      // Subframe failures and ERR_ABORTED (-3) redirects must NOT disarm the listener for the main frame.
      const onFail = (_e, code, _d, _u, isMain) => { if (isMain !== false && code !== -3) done(); };
      timer = setTimeout(done, Math.max(500, Math.min(45000, Number(timeoutMs) || 20000)));
      timer.unref?.();
      if (waitUntil === "domcontentloaded") wc.on?.("dom-ready", onDom);
      if (settleOnNavigate) wc.on?.("did-navigate", onLoad);
      wc.on?.("did-finish-load", onLoad);
      wc.on?.("did-stop-loading", onLoad);
      wc.on?.("did-navigate-in-page", onLoad);
      wc.on?.("did-fail-load", onFail);
    });
    return { wait, cancel:() => doneFn?.() };
  }

  async function waitForLoad(wc, waitUntil = "load", timeoutMs = 20000) {
    if (!wc || wc.isDestroyed?.()) return;
    if (!wc.isLoading?.() && waitUntil !== "networkidle") return;
    await beginLoadWait(wc, waitUntil, timeoutMs).wait;
  }

  async function loadTabUrl(wc, target, waitUntil = "load", timeoutMs = 20000, tab = null) {
    if (!wc || wc.isDestroyed?.()) throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
    if (tab && /^https?:/i.test(target)) {
      try {
        if (new URL(target).hostname.toLowerCase() !== "accounts.google.com") tab.pendingOAuthStartUrl = target;
      } catch { /* Ignore. */ }
    }
    const waiter = beginLoadWait(wc, waitUntil, timeoutMs);
    const cancelWaiter = () => waiter.cancel();
    tab?.loadWaiters?.add(cancelWaiter);
    try {
      await wc.loadURL(target);
      if (wc.isLoading?.()) await waiter.wait;
      else waiter.cancel();
    } catch (error) {
      // Electron rejects loadURL with ERR_ABORTED (-3) on normal HTTP/JS/OAuth redirects (or proactive auth interception).
      if (error?.errno === -3 || error?.code === "ERR_ABORTED") {
        if (wc.isLoading?.()) await waiter.wait;
        else waiter.cancel();
        return;
      }
      waiter.cancel();
      throw browserError("NAVIGATION_FAILED", error?.message || `Could not load ${target}.`, 502);
    } finally {
      tab?.loadWaiters?.delete(cancelWaiter);
    }
  }

  async function resolveElementCenter(tab, { ref = "", selector = "", x, y } = {}) {
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
      return { x:Number(x), y:Number(y), via:"coords" };
    }
    const wc = tab.webContents;
    if (ref && tab.refs?.[ref]?.backendDOMNodeId && await ensureDebugger(tab)) {
      const backendNodeId = tab.refs[ref].backendDOMNodeId;
      try {
        await wc.debugger.sendCommand("DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => {});
        const box = await wc.debugger.sendCommand("DOM.getBoxModel", { backendNodeId });
        const q = box?.model?.content || box?.model?.border;
        if (Array.isArray(q) && q.length >= 8) {
          return { x:(q[0] + q[2] + q[4] + q[6]) / 4, y:(q[1] + q[3] + q[5] + q[7]) / 4, backendNodeId, via:"cdp-ref" };
        }
      } catch { /* Fall through to DOM lookup. */ }
    }
    const query = selector
      ? selector
      : ref ? `[data-penecho-ref="${String(ref).replace(/"/g, '\\"')}"]` : "";
    if (!query) throw browserError("BAD_TARGET", "Provide ref, selector, or x/y coordinates.");
    const rect = await wc.executeJavaScript(`(() => {
      const el = document.querySelector(${JSON.stringify(query)});
      if (!el) return null;
      el.scrollIntoView({ block:"center", inline:"center" });
      const r = el.getBoundingClientRect();
      return { x:r.left + r.width / 2, y:r.top + r.height / 2, width:r.width, height:r.height };
    })()`, true);
    if (!rect) throw browserError("NOT_FOUND", `Element not found (${ref || selector}). Run snapshot again if the page changed.`, 404);
    return { x:rect.x, y:rect.y, query, via:"dom" };
  }

  async function importAuthSnapshotIntoTab(conv, tab, snapshot) {
    let importedCookies = 0;
    let skippedCookies = 0;
    if (typeof conv.session?.cookies?.set === "function") {
      for (const raw of snapshot?.cookies || []) {
        const details = cdpCookieToElectronCookie(raw);
        if (!details) { skippedCookies++; continue; }
        try {
          await conv.session.cookies.set(details);
          importedCookies++;
        } catch {
          skippedCookies++;
        }
      }
    }
    const fallbackTarget = snapshot?.targetUrl || tab.authBlocked?.targetUrl || tab.lastNonAuthUrl || tab.url;
    const landingUrl = pickHandoffLandingUrl(
      snapshot?.targetUrls || [],
      snapshot?.landingUrl || fallbackTarget,
      isAuthOrLoginPageUrl,
    );
    let landingOrigin = "";
    try { landingOrigin = new URL(landingUrl).origin; } catch { /* Ignore. */ }
    const lsMap = snapshot?.localStorageByOrigin && typeof snapshot.localStorageByOrigin === "object"
      ? snapshot.localStorageByOrigin
      : {};
    const lsOrigins = Object.keys(lsMap).filter(o => Array.isArray(lsMap[o]) && lsMap[o].length);

    tab.authBlocked = null;
    tab.pendingOAuthStartUrl = "";
    let importedStorageKeys = 0;
    const wc = tab.webContents;
    if (wc && !wc.isDestroyed?.() && landingUrl && /^https?:/i.test(landingUrl)) {
      const normalizedLanding = normalizeNavUrl(landingUrl);
      if (lsOrigins.length) {
        for (const lsOrigin of lsOrigins) {
          const lsEntries = lsMap[lsOrigin];
          let curOrigin = "";
          try { curOrigin = new URL(wc.getURL?.() || tab.url || "").origin; } catch { /* Ignore. */ }
          if (curOrigin !== lsOrigin) {
            const seedUrl = landingOrigin === lsOrigin ? normalizedLanding : `${lsOrigin}/`;
            await loadTabUrl(wc, seedUrl, "load", 15000, tab).catch(() => {});
          }
          const applied = await wc.executeJavaScript(`(() => {
            const entries = ${JSON.stringify(lsEntries)};
            let count = 0;
            for (const pair of entries) {
              if (!Array.isArray(pair) || pair.length < 2) continue;
              try { localStorage.setItem(String(pair[0]), String(pair[1])); count++; } catch {}
            }
            return count;
          })()`, true).catch(() => 0);
          importedStorageKeys += Number(applied) || 0;
        }
      }
      await loadTabUrl(wc, normalizedLanding, "load", 20000, tab).catch(() => {});
      tab.url = wc.getURL?.() || normalizedLanding;
      tab.title = wc.getTitle?.() || tab.url;
    }
    return {
      importedCookies,
      skippedCookies,
      importedStorageKeys,
      url:wc?.getURL?.() || tab.url,
      title:wc?.getTitle?.() || tab.title,
    };
  }

  function startTabAuthHandoff(conv, tab, { browser = "auto", url = "", returnUrl = "" } = {}) {
    const rawTarget = String(url || tab.authBlocked?.handoffUrl || tab.authBlocked?.targetUrl || tab.lastNonAuthUrl || tab.url || "").trim();
    const startUrl = /^https?:/i.test(rawTarget) ? rawTarget : "";
    if (!startUrl) throw browserError("BAD_URL", "An http(s) URL is required to sign in with an external browser.");
    const rawReturn = String(returnUrl || tab.authBlocked?.targetUrl || tab.lastNonAuthUrl || startUrl).trim();
    const safeReturn = /^https?:/i.test(rawReturn) ? rawReturn : startUrl;
    if (!conv.incognito && activeSharedHandoffTab && activeSharedHandoffTab !== tab && activeSharedHandoffTab.authHandoff?.handle?.isActive?.()) {
      throw browserError("HANDOFF_IN_PROGRESS", "Another Chrome/Edge sign-in window is already open. Finish or cancel it first.", 409);
    }
    for (const popup of [...tab.popups]) {
      try { if (!popup.isDestroyed?.()) popup.destroy(); } catch { /* Already closed. */ }
    }
    tab.popups.clear();
    const profileDir = conv.incognito ? makeEphemeralAuthProfileDir() : authProfileDir(baseStateDir());
    let handoffRecord = null;
    const handle = startAuthHandoff({
      browser:browser || "auto",
      url:startUrl,
      returnUrl:safeReturn,
      profileDir,
      ephemeral:Boolean(conv.incognito),
      detectBrowsers:installedBrowsersCached,
      onAutoComplete:result => {
        if (!handoffRecord || tab.authHandoff?.id !== handoffRecord.id) return;
        void finalizeTabHandoff(conv, tab, handoffRecord, result).catch(() => {});
      },
      onError:() => {
        if (!handoffRecord || tab.authHandoff?.id !== handoffRecord.id) return;
        tab.authHandoff = null;
        if (activeSharedHandoffTab === tab) activeSharedHandoffTab = null;
        emitState(true);
      },
    });
    handoffRecord = {
      id:handle.meta.id,
      browser:handle.meta.browser,
      name:handle.meta.name,
      targetUrl:handle.meta.targetUrl || safeReturn,
      startUrl:handle.meta.startUrl || startUrl,
      startedAt:handle.meta.startedAt,
      status:"waiting",
      error:"",
      handle,
      completing:null,
    };
    tab.authHandoff = handoffRecord;
    if (!conv.incognito) activeSharedHandoffTab = tab;
    emitState(true);
    return handoffRecord;
  }

  async function finalizeTabHandoff(conv, tab, handoff, precomputedResult = null) {
    if (handoff.completing) return handoff.completing;
    handoff.status = "syncing";
    emitState(true);
    handoff.completing = (async () => {
      try {
        const result = precomputedResult || await handoff.handle.finish();
        if (tab.authHandoff?.id !== handoff.id) {
          return { ok:true, stale:true };
        }
        const imported = await importAuthSnapshotIntoTab(conv, tab, result);
        if (tab.authHandoff?.id === handoff.id) tab.authHandoff = null;
        if (activeSharedHandoffTab === tab) activeSharedHandoffTab = null;
        emitState(true);
        return {
          ok:true,
          browser:handoff.browser,
          name:handoff.name,
          ...imported,
          window:serializeConversation(conv),
        };
      } catch (error) {
        if (tab.authHandoff?.id === handoff.id) tab.authHandoff = null;
        if (activeSharedHandoffTab === tab) activeSharedHandoffTab = null;
        emitState(true);
        throw error;
      }
    })();
    return handoff.completing;
  }

  async function runAction(action, params = {}) {
    const convId = String(params.conversationId || "").trim();
    if (action === "status" || action === "windows") return { ok:true, ...snapshotAllState() };
    if (action === "sync-host") return syncHost(params);
    if (action === "open-incognito") {
      return openExternalIncognito({ browser:params.browser || "auto", url:params.url || "" });
    }
    if (action === "open-external" || action === "open_external") {
      const rawUrl = String(params.url || "").trim();
      const safeUrl = rawUrl && /^https?:/i.test(rawUrl) ? rawUrl : "";
      if (!safeUrl) throw browserError("BAD_URL", "An http(s) URL is required to open in an external browser.");
      const wanted = String(params.browser || "system").toLowerCase();
      if (wanted === "chrome" || wanted === "edge" || wanted === "brave" || wanted === "chromium") {
        return openExternalBrowser({ browser:wanted, url:safeUrl, incognito:false });
      }
      const shell = electron().shell;
      if (typeof shell?.openExternal === "function") {
        await shell.openExternal(safeUrl);
        return { ok:true, browser:"system", name:"System Browser", incognito:false, url:safeUrl };
      }
      return openExternalBrowser({ browser:"auto", url:safeUrl, incognito:false });
    }
    if (action === "clear-profile") {
      if (activeSharedHandoffTab?.authHandoff?.handle) {
        const activeTab = activeSharedHandoffTab;
        const h = activeTab.authHandoff.handle;
        activeTab.authHandoff = null;
        activeSharedHandoffTab = null;
        await h.cancel?.().catch(() => {});
      }
      const ses = getSharedSession();
      await ses.clearStorageData?.();
      await ses.clearCache?.();
      try { fs.rmSync(authProfileDir(baseStateDir()), { recursive:true, force:true }); } catch { /* Best-effort auth profile wipe. */ }
      emitState(true);
      return { ok:true, cleared:true };
    }
    if (action === "close-all") {
      for (const id of [...windows.keys()]) await runAction("close_window", { conversationId:id });
      return { ok:true, closedAll:true };
    }
    if (action === "open") {
      let existing = windows.get(convId);
      if (existing && params.incognito !== undefined && Boolean(params.incognito) !== existing.incognito && params.replace) {
        await runAction("close_window", { conversationId:convId });
        existing = null;
      }
      const conv = getOrCreateConversation(convId, { incognito:Boolean(params.incognito), url:params.url || "" });
      const tab = conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0];
      if (existing && tab?.sleeping) {
        wakeTab(conv, tab, { navigate:!params.url });
      }
      if (params.url && existing) {
        const target = normalizeNavUrl(params.url);
        await loadTabUrl(tab.webContents, target, params.waitUntil || "load", params.timeoutMs, tab);
      } else if (params.url && tab?.initialLoad) {
        await tab.initialLoad;
      } else if (params.url) {
        await waitForLoad(tab.webContents, params.waitUntil || "load", params.timeoutMs);
      } else if (existing && tab?.initialLoad) {
        await tab.initialLoad;
      }
      if (budgetSweep) await budgetSweep;
      emitState(true);
      return { ok:true, window:serializeConversation(conv) };
    }
    if (action === "transfer") {
      const fromId = String(params.fromConversationId || params.from || convId || "").trim();
      const toId = String(params.toConversationId || params.to || "").trim();
      if (!fromId || !toId) throw browserError("BAD_CONVERSATION", "transfer requires fromConversationId and toConversationId.");
      if (fromId === toId) {
        const same = windows.get(fromId);
        return { ok:true, transferred:Boolean(same), fromConversationId:fromId, toConversationId:toId, ...(same ? { window:serializeConversation(same) } : {}) };
      }
      const conv = windows.get(fromId);
      if (!conv) return { ok:true, transferred:false, fromConversationId:fromId, toConversationId:toId };
      if (windows.has(toId)) {
        if (!params.replace) {
          throw browserError("DESTINATION_EXISTS", "A browser window is already open for the destination conversation.", 409);
        }
        await runAction("close_window", { conversationId:toId });
      }
      const now = nowFn();
      windows.delete(fromId);
      conv.id = toId;
      conv.lastActivityAt = now;
      conv.preserveUntilUsed = !toId.endsWith("/orchestrator");
      for (const t of conv.tabs) t.lastActiveAt = now;
      windows.set(toId, conv);
      if (hostState.conversationId === fromId) {
        hostState = { conversationId:"", visible:false, occluded:false, bounds:null };
        detachMountedView();
      }
      syncTabThrottling();
      emitState(true);
      return { ok:true, transferred:true, fromConversationId:fromId, toConversationId:toId, window:serializeConversation(conv) };
    }
    if (action === "sleep_window") {
      const conv = windows.get(convId);
      if (!conv) return { ok:true, slept:0 };
      let slept = 0;
      for (const tab of [...conv.tabs]) {
        if (await sleepTab(conv, tab, { force:true })) slept++;
      }
      if (slept > 0) emitState(true);
      return { ok:true, slept, window:serializeConversation(conv) };
    }
    if (action === "sleep_others") {
      let slept = 0;
      for (const conv of [...windows.values()]) {
        for (const tab of [...conv.tabs]) {
          if (conv.id === convId && conv.activeTabId === tab.tabId) continue;
          if (await sleepTab(conv, tab, { force:true })) slept++;
        }
      }
      if (slept > 0) emitState(true);
      return { ok:true, slept, stats:snapshotAllState().stats };
    }
    if (action === "sleep_inactive") {
      const slept = await enforceLiveTabBudget();
      return { ok:true, slept, stats:snapshotAllState().stats };
    }
    if (action === "close_window") {
      const conv = windows.get(convId);
      if (!conv) return { ok:true, closed:false };
      windows.delete(convId);
      for (const tab of [...conv.tabs]) destroyTab(conv, tab);
      if (conv.incognito) {
        await conv.session?.clearStorageData?.().catch(() => {});
        await conv.session?.clearCache?.().catch(() => {});
      }
      if (hostState.conversationId === convId) {
        hostState.visible = false;
        detachMountedView();
      }
      ensureMaintenanceTimer();
      emitState(true);
      return { ok:true, closed:true, conversationId:convId };
    }
    if (action === "pause" || action === "resume") {
      const conv = windows.get(convId);
      if (!conv) throw browserError("NO_WINDOW", "No embedded browser window is open for this conversation.", 404);
      conv.paused = action === "pause";
      emitState(true);
      return { ok:true, paused:conv.paused, window:serializeConversation(conv) };
    }
    if (action === "set-busy") {
      const conv = windows.get(convId);
      if (conv) {
        conv.busy = Boolean(params.busy);
        conv.busyAction = params.busy ? String(params.label || "") : "";
        if (conv.busy) conv.lastActivityAt = nowFn();
        syncTabThrottling();
        emitState();
      }
      return { ok:true };
    }
    if (action === "set-waiting") {
      const conv = windows.get(convId);
      if (conv) {
        conv.waitingForUser = params.reason ? { reason:String(params.reason), startedAt:nowFn() } : null;
        emitState(true);
      }
      return { ok:true };
    }

    // Operations that require an open conversation window (auto-open on navigate/new_tab/open-like calls).
    if (!windows.has(convId) && ["navigate", "new_tab", "snapshot", "screenshot"].includes(action)) {
      getOrCreateConversation(convId, { incognito:Boolean(params.incognito) });
    }
    const noWakeActions = new Set(["tabs", "new_tab", "switch_tab", "close_tab", "console", "network"]);
    const { conv, tab } = resolveTab(convId, params.tabId, { allowSleeping:true });
    if (!noWakeActions.has(action)) {
      if (tab.sleeping || !tab.view || tab.webContents?.isDestroyed?.()) {
        wakeTab(conv, tab, { navigate:action !== "navigate" });
        if (action !== "navigate" && tab.initialLoad) await tab.initialLoad;
      }
    }
    const wc = tab.webContents;
    tab.lastActiveAt = nowFn();
    conv.lastActivityAt = tab.lastActiveAt;

    if (action === "tabs") return { ok:true, tabs:conv.tabs.map(t => serializeTab(t, conv.activeTabId)), activeTabId:conv.activeTabId };
    if (action === "new_tab") {
      const created = createTab(conv, params.url || "about:blank", { activate:params.activate !== false });
      if (params.url && created.initialLoad) await created.initialLoad;
      else if (params.url) await waitForLoad(created.webContents, params.waitUntil || "load", params.timeoutMs);
      if (budgetSweep) await budgetSweep;
      emitState(true);
      return { ok:true, tab:serializeTab(created, conv.activeTabId), window:serializeConversation(conv) };
    }
    if (action === "switch_tab") {
      const target = conv.tabs.find(t => t.tabId === params.tabId);
      if (!target) throw browserError("NOT_FOUND", "Tab not found.", 404);
      conv.activeTabId = target.tabId;
      if (target.sleeping) wakeTab(conv, target, { navigate:true });
      else if (hostState.conversationId === conv.id && hostState.visible) applyHostMount();
      else syncTabThrottling();
      if (budgetSweep) await budgetSweep;
      emitState(true);
      return { ok:true, tab:serializeTab(target, conv.activeTabId), window:serializeConversation(conv) };
    }
    if (action === "close_tab") {
      const target = (params.tabId ? conv.tabs.find(t => t.tabId === params.tabId) : tab) || tab;
      destroyTab(conv, target);
      if (!conv.tabs.length) {
        return runAction("close_window", { conversationId:conv.id });
      }
      if (conv.activeTabId === target.tabId) conv.activeTabId = conv.tabs[conv.tabs.length - 1].tabId;
      if (hostState.conversationId === conv.id && hostState.visible) applyHostMount();
      else syncTabThrottling();
      emitState(true);
      return { ok:true, closedTabId:target.tabId, window:serializeConversation(conv) };
    }
    if (action === "devtools") {
      if (wc.isDevToolsOpened?.()) wc.closeDevTools?.();
      else wc.openDevTools?.({ mode:"detach" });
      emitState(true);
      return { ok:true, devtoolsOpen:Boolean(wc.isDevToolsOpened?.()) };
    }
    if (action === "navigate") {
      const target = normalizeNavUrl(params.url);
      await loadTabUrl(wc, target, params.waitUntil || "load", params.timeoutMs, tab);
      tab.url = wc.getURL?.() || target;
      tab.title = wc.getTitle?.() || tab.url;
      emitState(true);
      return { ok:true, url:tab.url, title:tab.title, tabId:tab.tabId, window:serializeConversation(conv) };
    }
    if (action === "back") {
      const canBack = Boolean(wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack?.());
      if (canBack) {
        const waiter = beginLoadWait(wc, "domcontentloaded", 8000, { settleOnNavigate:true });
        if (wc.navigationHistory?.canGoBack?.()) wc.navigationHistory.goBack();
        else if (wc.canGoBack?.()) wc.goBack();
        await waiter.wait;
      }
      emitState(true);
      return { ok:true, url:wc.getURL?.() || tab.url, title:wc.getTitle?.() || tab.title };
    }
    if (action === "forward") {
      const canForward = Boolean(wc.navigationHistory?.canGoForward?.() ?? wc.canGoForward?.());
      if (canForward) {
        const waiter = beginLoadWait(wc, "domcontentloaded", 8000, { settleOnNavigate:true });
        if (wc.navigationHistory?.canGoForward?.()) wc.navigationHistory.goForward();
        else if (wc.canGoForward?.()) wc.goForward();
        await waiter.wait;
      }
      emitState(true);
      return { ok:true, url:wc.getURL?.() || tab.url, title:wc.getTitle?.() || tab.title };
    }
    if (action === "reload") {
      const waiter = beginLoadWait(wc, params.waitUntil || "load", params.timeoutMs);
      wc.reload?.();
      await waiter.wait;
      emitState(true);
      return { ok:true, url:wc.getURL?.() || tab.url, title:wc.getTitle?.() || tab.title };
    }
    if (action === "snapshot") {
      const maxChars = Number(params.maxChars) || 16000;
      if (await ensureDebugger(tab)) {
        try {
          const ax = await wc.debugger.sendCommand("Accessibility.getFullAXTree", {});
          const formatted = formatAccessibilitySnapshot(ax?.nodes || [], {
            url:wc.getURL?.() || tab.url,
            title:wc.getTitle?.() || tab.title,
            maxChars,
          });
          tab.refs = formatted.refs;
          return {
            ok:true,
            url:wc.getURL?.() || tab.url,
            title:wc.getTitle?.() || tab.title,
            tabId:tab.tabId,
            incognito:conv.incognito,
            snapshot:formatted.snapshot,
            refCount:formatted.refCount,
            truncated:formatted.truncated,
            tabs:conv.tabs.map(t => serializeTab(t, conv.activeTabId)),
            pendingDialog:tab.pendingDialog,
          };
        } catch { /* Fall back to DOM snapshot below. */ }
      }
      const dom = await wc.executeJavaScript(domSnapshotScript({ maxChars }), true);
      tab.refs = dom?.refs || {};
      return {
        ok:true,
        url:dom?.url || wc.getURL?.() || tab.url,
        title:dom?.title || wc.getTitle?.() || tab.title,
        tabId:tab.tabId,
        incognito:conv.incognito,
        snapshot:dom?.snapshot || "",
        refCount:dom?.refCount || 0,
        truncated:Boolean(dom?.truncated),
        tabs:conv.tabs.map(t => serializeTab(t, conv.activeTabId)),
        pendingDialog:tab.pendingDialog,
      };
    }
    if (action === "screenshot") {
      let bytes = null;
      if (await ensureDebugger(tab)) {
        try {
          let clipRect;
          if (params.selector) {
            const r = await wc.executeJavaScript(`(() => { const e = document.querySelector(${JSON.stringify(params.selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x:b.x + scrollX, y:b.y + scrollY, width:b.width, height:b.height, scale:1 }; })()`, true);
            if (r && r.width > 0 && r.height > 0) clipRect = r;
          }
          const res = await wc.debugger.sendCommand("Page.captureScreenshot", {
            format:"png",
            fromSurface:true,
            captureBeyondViewport:Boolean(params.fullPage || clipRect),
            ...(clipRect ? { clip:clipRect } : {}),
          });
          if (res?.data) bytes = Buffer.from(res.data, "base64");
        } catch { /* Fallback to capturePage below. */ }
      }
      if (!bytes || !bytes.length) {
        const img = await wc.capturePage();
        if (!img || img.isEmpty?.()) throw browserError("SCREENSHOT_FAILED", "Could not capture a screenshot from this tab.", 500);
        bytes = img.toPNG();
      }
      return { ok:true, pngBytes:bytes, url:wc.getURL?.() || tab.url, title:wc.getTitle?.() || tab.title, tabId:tab.tabId };
    }
    if (action === "click" || action === "dblclick" || action === "hover") {
      const target = await resolveElementCenter(tab, params);
      const button = ["left", "right", "middle"].includes(params.button) ? params.button : "left";
      const clicks = action === "dblclick" ? 2 : 1;
      if (await ensureDebugger(tab)) {
        await wc.debugger.sendCommand("Input.dispatchMouseEvent", { type:"mouseMoved", x:target.x, y:target.y });
        if (action !== "hover") {
          for (let c = 1; c <= clicks; c++) {
            await wc.debugger.sendCommand("Input.dispatchMouseEvent", { type:"mousePressed", x:target.x, y:target.y, button, clickCount:c });
            await wc.debugger.sendCommand("Input.dispatchMouseEvent", { type:"mouseReleased", x:target.x, y:target.y, button, clickCount:c });
          }
        }
      } else {
        wc.sendInputEvent?.({ type:"mouseMove", x:Math.round(target.x), y:Math.round(target.y) });
        if (action !== "hover") {
          wc.sendInputEvent?.({ type:"mouseDown", x:Math.round(target.x), y:Math.round(target.y), button, clickCount:clicks });
          wc.sendInputEvent?.({ type:"mouseUp", x:Math.round(target.x), y:Math.round(target.y), button, clickCount:clicks });
        }
      }
      emitState();
      return { ok:true, action, x:Math.round(target.x), y:Math.round(target.y), url:wc.getURL?.() || tab.url };
    }
    if (action === "fill" || action === "type") {
      const text = String(params.text !== undefined ? params.text : params.value ?? "");
      if (params.ref || params.selector) {
        const target = await resolveElementCenter(tab, params);
        if (await ensureDebugger(tab)) {
          await wc.debugger.sendCommand("Input.dispatchMouseEvent", { type:"mousePressed", x:target.x, y:target.y, button:"left", clickCount:1 });
          await wc.debugger.sendCommand("Input.dispatchMouseEvent", { type:"mouseReleased", x:target.x, y:target.y, button:"left", clickCount:1 });
          if (action === "fill") {
            // Use CDP editing command selectAll (works across macOS/Windows/Linux regardless of menu accelerators).
            await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyDown", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2, commands:["selectAll"] });
            await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyUp", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2 });
            await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyDown", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 });
            await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyUp", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 });
          }
          if (text) await wc.debugger.sendCommand("Input.insertText", { text });
          if (params.submit) {
            await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r" });
            await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 });
          }
          return { ok:true, action, length:text.length };
        }
      }
      // Fallback: direct DOM fill or insertText on focused element
      const query = params.selector || (params.ref ? `[data-penecho-ref="${String(params.ref).replace(/"/g, '\\"')}"]` : "");
      if (query) {
        const ok = await wc.executeJavaScript(`(() => {
          const el = document.querySelector(${JSON.stringify(query)});
          if (!el) return false;
          el.focus();
          const t = ${JSON.stringify(text)};
          if ('value' in el) el.value = ${action === "fill" ? "t" : "String(el.value || '') + t"};
          else if (el.isContentEditable) el.textContent = ${action === "fill" ? "t" : "String(el.textContent || '') + t"};
          el.dispatchEvent(new Event('input', { bubbles:true }));
          el.dispatchEvent(new Event('change', { bubbles:true }));
          return true;
        })()`, true);
        if (!ok) throw browserError("NOT_FOUND", `Element not found (${params.ref || params.selector}).`, 404);
      } else if (await ensureDebugger(tab)) {
        if (action === "fill") {
          await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyDown", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2, commands:["selectAll"] });
          await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyUp", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2 });
          await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyDown", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 });
          await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyUp", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 });
        }
        if (text) await wc.debugger.sendCommand("Input.insertText", { text });
      }
      if (params.submit) await runAction("press", { conversationId:conv.id, tabId:tab.tabId, key:"Enter" });
      return { ok:true, action, length:text.length };
    }
    if (action === "press") {
      const key = String(params.key || "");
      if (!key) throw browserError("BAD_ARGUMENT", "press requires a key.");
      if (params.ref || params.selector) await runAction("click", { conversationId:conv.id, tabId:tab.tabId, ref:params.ref, selector:params.selector });
      const parts = key.split("+"), main = parts.pop();
      const normMod = p => ({ alt:"alt", opt:"alt", option:"alt", control:"control", ctrl:"control", meta:"meta", cmd:"meta", command:"meta", shift:"shift" }[p.toLowerCase()] || "");
      const mods = [...new Set(parts.map(normMod).filter(Boolean))];
      if (await ensureDebugger(tab)) {
        const modifiers = mods.reduce((n, m) => n | ({ alt:1, control:2, meta:4, shift:8 }[m] || 0), 0);
        const cdpMap = { Enter:{ key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r" }, Tab:{ key:"Tab", code:"Tab", windowsVirtualKeyCode:9 }, Escape:{ key:"Escape", code:"Escape", windowsVirtualKeyCode:27 }, Backspace:{ key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, Delete:{ key:"Delete", code:"Delete", windowsVirtualKeyCode:46 }, Space:{ key:" ", code:"Space", windowsVirtualKeyCode:32, text:" " }, " ":{ key:" ", code:"Space", windowsVirtualKeyCode:32, text:" " }, ArrowUp:{ key:"ArrowUp", code:"ArrowUp", windowsVirtualKeyCode:38 }, ArrowDown:{ key:"ArrowDown", code:"ArrowDown", windowsVirtualKeyCode:40 }, ArrowLeft:{ key:"ArrowLeft", code:"ArrowLeft", windowsVirtualKeyCode:37 }, ArrowRight:{ key:"ArrowRight", code:"ArrowRight", windowsVirtualKeyCode:39 } };
        const detail = cdpMap[main] || { key:main, code:main.length === 1 ? `Key${main.toUpperCase()}` : main, ...(main.length === 1 ? { text:main } : {}) };
        await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyDown", modifiers, ...detail });
        await wc.debugger.sendCommand("Input.dispatchKeyEvent", { type:"keyUp", modifiers, ...detail, text:undefined });
      } else {
        const map = { Enter:"Return", Tab:"Tab", Escape:"Escape", Backspace:"Backspace", Delete:"Delete", Space:"Space", " ":"Space", ArrowUp:"Up", ArrowDown:"Down", ArrowLeft:"Left", ArrowRight:"Right" };
        const keyCode = map[main] || main;
        wc.sendInputEvent?.({ type:"keyDown", keyCode, modifiers:mods });
        if (main === "Space" || main === " ") wc.sendInputEvent?.({ type:"char", keyCode:" ", modifiers:mods });
        else if (main.length === 1) wc.sendInputEvent?.({ type:"char", keyCode:main, modifiers:mods });
        wc.sendInputEvent?.({ type:"keyUp", keyCode, modifiers:mods });
      }
      return { ok:true, key };
    }
    if (action === "select") {
      if (!params.selector && !params.ref) throw browserError("BAD_ARGUMENT", "select requires ref or selector.");
      const wanted = Array.isArray(params.value) ? params.value.map(String) : [String(params.value ?? "")];
      // Support CDP Accessibility snapshot refs (backendDOMNodeId) directly before falling back to DOM selectors.
      const backendNodeId = params.ref ? tab.refs?.[params.ref]?.backendDOMNodeId : 0;
      if (backendNodeId && await ensureDebugger(tab)) {
        try {
          const resolved = await wc.debugger.sendCommand("DOM.resolveNode", { backendNodeId });
          const objectId = resolved?.object?.objectId;
          if (objectId) {
            try {
              const callRes = await wc.debugger.sendCommand("Runtime.callFunctionOn", {
                objectId,
                functionDeclaration:`function(wanted) { if (!this || !this.options) return false; for (const o of this.options) o.selected = wanted.includes(o.value) || wanted.includes(o.text); this.dispatchEvent(new Event('input', { bubbles:true })); this.dispatchEvent(new Event('change', { bubbles:true })); return true; }`,
                arguments:[{ value:wanted }],
                returnByValue:true,
              });
              if (callRes?.result?.value) return { ok:true, value:params.value };
            } finally {
              await wc.debugger.sendCommand("Runtime.releaseObject", { objectId }).catch(() => {});
            }
          }
        } catch { /* Fall through to DOM selector lookup. */ }
      }
      const query = params.selector || (params.ref ? `[data-penecho-ref="${String(params.ref).replace(/"/g, '\\"')}"]` : "");
      const ok = await wc.executeJavaScript(`(() => {
        const el = document.querySelector(${JSON.stringify(query)});
        if (!el || !el.options) return false;
        const wanted = ${JSON.stringify(wanted)};
        for (const o of el.options) o.selected = wanted.includes(o.value) || wanted.includes(o.text);
        el.dispatchEvent(new Event('input', { bubbles:true }));
        el.dispatchEvent(new Event('change', { bubbles:true }));
        return true;
      })()`, true);
      if (!ok) throw browserError("NOT_FOUND", "Select element not found.", 404);
      return { ok:true, value:params.value };
    }
    if (action === "scroll") {
      const dx = Number(params.deltaX ?? params.x ?? 0) || 0;
      const dy = Number(params.deltaY ?? params.y ?? 400) || 0;
      if (params.ref || params.selector) {
        await resolveElementCenter(tab, params);
      } else {
        await wc.executeJavaScript(`window.scrollBy(${dx}, ${dy}); true`, true);
      }
      return { ok:true, x:dx, y:dy };
    }
    if (action === "upload") {
      const files = Array.isArray(params.files) ? params.files.map(String).filter(Boolean) : [];
      if (!files.length) throw browserError("BAD_ARGUMENT", "upload requires a non-empty files array.");
      if (!await ensureDebugger(tab)) throw browserError("CDP_UNAVAILABLE", "Cannot upload files while DevTools debugger is detached.", 503);
      let backendNodeId = params.ref ? tab.refs?.[params.ref]?.backendDOMNodeId : 0;
      if (!backendNodeId && params.selector) {
        const doc = await wc.debugger.sendCommand("DOM.getDocument", { depth:1 });
        const found = await wc.debugger.sendCommand("DOM.querySelector", { nodeId:doc.root.nodeId, selector:params.selector });
        if (found?.nodeId) {
          const desc = await wc.debugger.sendCommand("DOM.describeNode", { nodeId:found.nodeId });
          backendNodeId = desc?.node?.backendNodeId || 0;
        }
      }
      if (!backendNodeId) throw browserError("NOT_FOUND", "File input element not found.", 404);
      await wc.debugger.sendCommand("DOM.setFileInputFiles", { backendNodeId, files });
      return { ok:true, files };
    }
    if (action === "eval") {
      const expr = String(params.expression !== undefined ? params.expression : params.script ?? "");
      if (!expr.trim()) throw browserError("BAD_ARGUMENT", "eval requires a non-empty expression.");
      try {
        const value = await wc.executeJavaScript(expr, true);
        return { ok:true, value };
      } catch (error) {
        throw browserError("EVAL_FAILED", error?.message || "Expression failed.", 400);
      }
    }
    if (action === "console") {
      const items = tab.consoleLogs.slice();
      if (params.clear) tab.consoleLogs.length = 0;
      return { ok:true, console:items };
    }
    if (action === "network") {
      const items = tab.networkErrors.slice();
      if (params.clear) tab.networkErrors.length = 0;
      return { ok:true, networkErrors:items };
    }
    if (action === "handle_dialog") {
      if (!await ensureDebugger(tab)) throw browserError("CDP_UNAVAILABLE", "Cannot handle dialog without debugger.", 503);
      await wc.debugger.sendCommand("Page.handleJavaScriptDialog", {
        accept:params.accept !== false,
        ...(params.promptText !== undefined ? { promptText:String(params.promptText) } : {}),
      });
      tab.pendingDialog = null;
      emitState();
      return { ok:true };
    }
    if (action === "auth_handoff" || action === "auth-handoff") {
      if (tab.authHandoff?.handle?.isActive?.()) {
        const old = tab.authHandoff.handle;
        tab.authHandoff = null;
        if (activeSharedHandoffTab === tab) activeSharedHandoffTab = null;
        await old.cancel?.().catch(() => {});
      }
      const handoffRecord = startTabAuthHandoff(conv, tab, {
        browser:params.browser || "auto",
        url:params.url || "",
        returnUrl:params.returnUrl || "",
      });
      return {
        ok:true,
        authHandoff:serializeHandoff(handoffRecord),
        window:serializeConversation(conv),
      };
    }
    if (action === "complete_auth_handoff" || action === "complete-auth-handoff") {
      if (!tab.authHandoff?.handle) {
        throw browserError("NO_HANDOFF", "No external sign-in is in progress for this tab.", 404);
      }
      return finalizeTabHandoff(conv, tab, tab.authHandoff);
    }
    if (action === "cancel_auth_handoff" || action === "cancel-auth-handoff") {
      if (!tab.authHandoff?.handle) {
        return { ok:true, cancelled:false, window:serializeConversation(conv) };
      }
      const h = tab.authHandoff.handle;
      tab.authHandoff = null;
      if (activeSharedHandoffTab === tab) activeSharedHandoffTab = null;
      await h.cancel?.().catch(() => {});
      emitState(true);
      return { ok:true, cancelled:true, window:serializeConversation(conv) };
    }
    if (action === "recover_auth") {
      // Only remove stale host-only pre-sign-in rejection flow cookies (never touch valid Google sign-in state).
      let removedCookies = 0;
      try {
        if (typeof conv.session?.cookies?.get === "function" && typeof conv.session?.cookies?.remove === "function") {
          const cookies = await conv.session.cookies.get({ url:"https://accounts.google.com/" });
          const stale = selectStaleGoogleRejectionCookies(cookies);
          for (const c of stale) {
            const scheme = c.secure ? "https" : "http";
            const host = String(c.domain || "accounts.google.com").replace(/^\./, "");
            const cookiePath = c.path || "/";
            await conv.session.cookies.remove(`${scheme}://${host}${cookiePath}`, c.name).catch(() => {});
            removedCookies++;
          }
        }
      } catch { /* Best-effort cookie cleanup. */ }
      for (const popup of [...tab.popups]) {
        try { if (!popup.isDestroyed?.()) popup.destroy(); } catch { /* Already closed. */ }
      }
      tab.popups.clear();
      const target = String(params.url || tab.authBlocked?.targetUrl || tab.lastNonAuthUrl || "").trim();
      tab.authBlocked = null;
      tab.pendingOAuthStartUrl = "";
      if (target && /^https?:/i.test(target) && !isAuthIntermediaryUrl(target)) {
        await loadTabUrl(wc, normalizeNavUrl(target), "load", params.timeoutMs, tab);
        tab.url = wc.getURL?.() || target;
        tab.title = wc.getTitle?.() || tab.url;
      } else {
        const canBack = Boolean(wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack?.());
        if (canBack) {
          const waiter = beginLoadWait(wc, "domcontentloaded", 8000, { settleOnNavigate:true });
          if (wc.navigationHistory?.canGoBack?.()) wc.navigationHistory.goBack();
          else if (wc.canGoBack?.()) wc.goBack();
          await waiter.wait;
        }
      }
      emitState(true);
      return { ok:true, removedCookies, url:wc.getURL?.() || tab.url, title:wc.getTitle?.() || tab.title, window:serializeConversation(conv) };
    }
    throw browserError("BAD_ACTION", `Unknown embedded browser action: ${action}`);
  }

  async function closeAll() {
    stopMaintenanceTimer();
    if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
    detachMountedView();
    for (const id of [...windows.keys()]) {
      await runAction("close_window", { conversationId:id }).catch(() => {});
    }
  }

  return {
    runAction,
    syncHost,
    state:snapshotAllState,
    detachHost:detachMountedView,
    onState(listener) {
      if (typeof listener !== "function") return () => {};
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    closeAll,
  };
}

module.exports = {
  createEmbeddedBrowserHost,
  SHARED_PARTITION,
  EMBEDDED_BROWSER_PRELOAD,
  EMBEDDED_BROWSER_PRELOAD_ID,
  cleanChromeUserAgent,
  isGoogleAuthRejectedUrl,
  extractAuthTargetUrl,
  pickHandoffStartUrl,
};
