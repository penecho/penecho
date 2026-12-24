"use strict";
// Interactive embedded Chromium browser hosted inside PenEcho Desktop (Electron 43 WebContentsView).
// Baselines:
// 1. Every conversation (Line) owns its own independent tab set / embedded window — never overwrites another conversation.
// 2. Normal conversations share ONE PenEcho-instance persistent session (`persist:penecho-browser`), so signing in once works everywhere.
// 3. Incognito (无痕) mode creates an ephemeral in-memory partition per conversation (wiped on close), and native Chrome/Edge 无痕 windows can be launched directly.
// 4. Behaves like a normal Chrome browser: clean Chrome User-Agent, OAuth popups, localhost/LAN/WebSockets, downloads, uploads, DevTools, and CDP accessibility-tree automation.
const crypto = require("node:crypto");
const { attachContextMenu } = require("./context-menu.js");
const fs = require("node:fs");
const path = require("node:path");
const {
  formatAccessibilitySnapshot,
  domSnapshotScript,
  normalizeNavUrl,
  detectInstalledBrowsers,
  launchExternalBrowser,
  launchExternalIncognito,
} = require("../../modules/browser/browser-ax.js");
const {
  authProfileDir,
  makeEphemeralAuthProfileDir,
  selectStaleGoogleRejectionCookies,
  isGoogleInteractiveSignInUrl,
  isAuthOrLoginPageUrl,
  cdpCookieToElectronCookie,
  pickHandoffLandingUrl,
  startAuthHandoffSession,
} = require("../../modules/browser/browser-auth-handoff.js");

const { checkDraftInput, draftRefusal } = require("../../modules/browser/browser-drafting.js");
const { createBrowserMemory } = require("./browser-memory.js");
const { newTabRecord } = require("./embedded-browser-tab.js");
const {
  FOCUSED_FIELD_PROBE_SCRIPT,
  UNSAVED_STATE_PROBE_SCRIPT,
  cleanChromeUserAgent,
  clientHintPlatform,
  chromiumMajorFromUserAgent,
  isTrustworthyHintOrigin,
  findHeaderKey,
  isGoogleAuthRejectedUrl,
  isAuthIntermediaryUrl,
  extractAuthTargetUrl,
  pickHandoffStartUrl,
  clip,
  pushBounded,
  isOAuthOrPopup,
  uniqueDownloadPath,
  serializeHandoff,
  serializeTab,
  serializeConversation,
  browserError,
  isErrorPageUrl,
  readableWcUrl,
  cdpFire,
  cdpSend,
  execJs,
  snapshotTabHistory,
  cancelTabLoadWaiters,
  beginLoadWait,
  throwIfLoadFailed,
  waitForLoad,
  loadTabUrl,
  reloadTab,
  restoreTabHistory,
  stepTabHistory,
  captureTabScreenshot,
  stillPicture,
  createViewportController,
} = require("./embedded-browser-control.js");

const SHARED_PARTITION = "persist:penecho-browser";
const EMBEDDED_BROWSER_PRELOAD = path.join(__dirname, "embedded-browser-preload.js");
const EMBEDDED_BROWSER_PRELOAD_ID = "penecho-embedded-browser-compat";
const MAX_CONSOLE = 120;
const MAX_NETWORK = 80;
const DEFAULT_BOUNDS = { x:0, y:0, width:1100, height:760 };
const DEFAULT_MAX_LIVE_TABS = 12;
const DEFAULT_IDLE_SLEEP_MS = 10 * 60 * 1000;
// Longer than for sleep: a frozen page stops working, and an upload it had started must be through by then.
const DEFAULT_IDLE_FREEZE_MS = 30 * 60 * 1000;
const DEFAULT_OVER_BUDGET_MIN_IDLE_MS = 60 * 1000;
const DEFAULT_MAINTENANCE_INTERVAL_MS = 60 * 1000;
// A background page that was swapped out needs a moment to answer. One that gives no answer stays awake, so a short
// limit keeps every page awake exactly when memory is short.
const UNSAVED_PROBE_TIMEOUT_MS = 2000;
const SLEEP_CLOSE_TIMEOUT_MS = 2000;
const FIELD_REASONS = new Set(["textarea", "input", "file", "select", "contenteditable"]);
const OFFSCREEN_VIEWPORT_ACTIONS = new Set(["back", "forward", "snapshot", "screenshot", "click", "dblclick", "hover", "fill", "type", "press", "select", "scroll", "upload", "eval"]);
// Tabs asked at the same time, and how long an action waits for tabs being put to sleep.
const SLEEP_BATCH = 4;
const SWEEP_WAIT_MS = 250;
const THUMB_DELAY_MS = 1200;
const THUMB_WIDTH = 480;
// A key pressed in PenEcho this recently means the person is typing there: the browser does not take the keyboard.
const TYPING_PAUSE_MS = 2000;
// The browser keeps away from PenEcho's input box only while the box holds text and had focus this recently.
const INPUT_BOX_RECENT_MS = 10_000;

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
  idleFreezeMs = DEFAULT_IDLE_FREEZE_MS,
  overBudgetMinIdleMs = DEFAULT_OVER_BUDGET_MIN_IDLE_MS,
  maintenanceIntervalMs = DEFAULT_MAINTENANCE_INTERVAL_MS,
  nowFn = Date.now,
  remember = false,
} = {}) {
  const electron = () => electronModule || require("electron");
  const windows = new Map(); // conversationId -> ConversationBrowser
  const stateListeners = new Set();
  if (typeof onStateChange === "function") stateListeners.add(onStateChange);
  const preparedSessions = new WeakSet();
  let sharedSession = null;
  let hostState = { conversationId:"", visible:false, occluded:false, bounds:null };
  let mountedView = null;
  let mountedTab = null;
  let mountedWindow = null;
  const observedMainWindows = new WeakSet();
  let mainOwnedFocus = false;
  let mountDepth = 0;
  let grantingFocus = 0;
  let lastMainKeyAt = 0;
  // What the PenEcho window says about its input box. Until it says anything, nothing is protected.
  let inputBox = { focused:false, empty:true, typedAt:-Infinity };
  let cachedBrowsers = null;
  let cachedBrowsersAt = 0;
  let activeSharedHandoffTab = null;
  let maintenanceTimer = null;
  let budgetSweep = null;
  let budgetSweepQueued = false;
  const budgetKeepTabs = new Set();
  const viewport = createViewportController({
    defaultBounds:DEFAULT_BOUNDS,
    isMounted:tab => Boolean(tab?.view && mountedView === tab.view),
    getMainWindow,
  });
  const liveTabBudget = Math.max(1, Number(maxLiveTabs) || DEFAULT_MAX_LIVE_TABS);
  const idleSleepWindowMs = Math.max(0, Number(idleSleepMs) || 0);
  const overBudgetIdleMs = Math.max(0, Number(overBudgetMinIdleMs) || 0);
  const maintIntervalMs = Math.max(0, Number(maintenanceIntervalMs) || 0);
  // Each Line's tabs and the recent pages survive closing the window and restarting PenEcho (Desktop only: tests leave it off).
  let memory = null;
  const browserMemory = () => memory || (memory = createBrowserMemory({ dir:remember ? baseStateDir() : "", nowFn }));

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
        try {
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
        } catch {
          callback({ requestHeaders:details?.requestHeaders });
        }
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
      host:{ ...hostState, mounted:Boolean(mountedView), mountedTabId:mountedTab?.tabId || "" },
      stats:{ windowCount:serialized.length, totalTabs, liveTabs, sleepingTabs, maxLiveTabs:liveTabBudget },
      windows:serialized,
    };
  }

  let emitTimer = null;
  function emitState(immediate = false) {
    const push = () => {
      emitTimer = null;
      rememberOpenWindows();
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

  // Lines, the Orchestrator and the New line page ("<project>/<line>"); an agent's own window ("work:<id>") is not kept.
  const rememberable = conv => Boolean(remember && conv && !conv.incognito && String(conv.id).includes("/"));

  function rememberWindow(conv) {
    if (!rememberable(conv)) return;
    browserMemory().remember(conv.id, conv.tabs, conv.activeTabId);
  }

  function rememberOpenWindows() {
    if (!remember) return;
    for (const conv of windows.values()) rememberWindow(conv);
  }

  // A small picture of the page for the New Tab page. Only a page on screen has one to take.
  function scheduleThumb(conv, tab) {
    if (!rememberable(conv) || !tab || conv.busy) return;
    clearTimeout(tab.thumbTimer);
    tab.thumbTimer = setTimeout(() => {
      tab.thumbTimer = null;
      void takeThumb(conv, tab);
    }, THUMB_DELAY_MS);
    tab.thumbTimer.unref?.();
  }

  async function takeThumb(conv, tab) {
    const wc = tab.webContents;
    if (!wc || wc.isDestroyed?.() || tab.loading || conv.busy || mountedView !== tab.view || hostState.occluded) return;
    const url = wc.getURL?.() || tab.url;
    if (!/^https?:/i.test(url)) return;
    try {
      const image = await wc.capturePage?.();
      if (!image || image.isEmpty?.()) return;
      const size = image.getSize?.();
      const small = size?.width > THUMB_WIDTH && typeof image.resize === "function" ? image.resize({ width:THUMB_WIDTH, quality:"good" }) : image;
      const bytes = typeof small.toJPEG === "function" ? small.toJPEG(72) : small.toPNG?.();
      if (bytes?.length) browserMemory().saveThumb(url, bytes);
    } catch { /* The page went away. */ }
  }

  function mainHasFocus(win = getMainWindow()) {
    if (!win || win.isDestroyed?.()) return false;
    if (typeof win.isFocused === "function" && !win.isFocused()) return false;
    if (typeof win.webContents?.isFocused === "function") return Boolean(win.webContents.isFocused());
    return Boolean(mainOwnedFocus);
  }

  function noteInputBox({ focused = false, empty = true, typed = false } = {}) {
    const isEmpty = empty !== false;
    // An emptied box (sent, or deleted) starts over: only new typing protects it again.
    const typedAt = isEmpty ? -Infinity : typed === true ? nowFn() : inputBox.typedAt;
    inputBox = { focused:Boolean(focused), empty:isEmpty, typedAt };
  }

  // Keeping focus off the browser is only for someone in the middle of writing: the input box has text and they
  // typed in it within the last ten seconds. Otherwise the browser takes and keeps focus the ordinary way.
  function protectingInputBox() {
    if (inputBox.empty) return false;
    return nowFn() - inputBox.typedAt <= INPUT_BOX_RECENT_MS;
  }

  function observeMainWindow(win = getMainWindow()) {
    if (!win || win.isDestroyed?.()) return;
    if (mainHasFocus(win)) mainOwnedFocus = true;
    if (observedMainWindows.has(win)) return;
    observedMainWindows.add(win);
    win.webContents?.on?.("focus", () => { mainOwnedFocus = true; });
    win.webContents?.on?.("before-input-event", (_event, input) => {
      if (input?.type === "keyDown") lastMainKeyAt = nowFn();
    });
    win.on?.("focus", () => { if (mainHasFocus(win)) mainOwnedFocus = true; });
    const reassertMount = () => {
      if (mountedWindow === win && hostState.visible && !hostState.occluded && hostState.conversationId && hostState.bounds) {
        applyHostMount();
      }
    };
    win.on?.("restore", reassertMount);
    win.on?.("show", reassertMount);
  }

  function restoreMainFocus(win = getMainWindow()) {
    if (!win || win.isDestroyed?.()) return false;
    if (!protectingInputBox()) return false;
    // Never steal OS focus back from another app when PenEcho's window is not focused.
    if (typeof win.isFocused === "function" && !win.isFocused()) return false;
    if (typeof win.webContents?.isFocused === "function" && win.webContents.isFocused()) {
      mainOwnedFocus = true;
      return false;
    }
    if (typeof win.webContents?.focus !== "function") return false;
    try {
      win.webContents.focus();
      mainOwnedFocus = true;
      return true;
    } catch {
      return false;
    }
  }

  function notifyBrowserFocus(win, conv, tab) {
    try {
      if (win && !win.isDestroyed?.()) {
        win.webContents?.send?.("penecho:embedded-browser-focus", { conversationId:conv.id, tabId:tab.tabId });
      }
    } catch { /* Window closing. */ }
  }

  // Is the pointer over this tab's view on screen? A person clicking into the browser always is.
  // Unknown counts as yes, so a focus nobody can explain is never taken away from the person.
  function pointerOverView(win, tab) {
    try {
      if (!win || win.isDestroyed?.() || mountedView !== tab?.view) return false;
      const point = electron().screen?.getCursorScreenPoint?.();
      const content = win.getContentBounds?.();
      const view = tab.view.getBounds?.();
      if (!point || !content || !view) return true;
      const x = point.x - content.x - view.x, y = point.y - content.y - view.y;
      return x >= 0 && y >= 0 && x < view.width && y < view.height;
    } catch {
      return true;
    }
  }

  // The agent put the caret in a field the person may have to fill (an email, a password): hand them the keyboard,
  // unless they are typing somewhere else in PenEcho right now.
  function giveFocusToField(win, tab) {
    const wc = tab?.webContents;
    if (!wc || wc.isDestroyed?.() || mountedView !== tab.view) return false;
    if (!win || win.isDestroyed?.() || (typeof win.isFocused === "function" && !win.isFocused())) return false;
    if (protectingInputBox() && mainHasFocus(win) && nowFn() - lastMainKeyAt < TYPING_PAUSE_MS) return false;
    if (typeof wc.focus !== "function") return false;
    // The view's own focus event tells the renderer, as it does for a click of the person's.
    mainOwnedFocus = false;
    grantingFocus++;
    try { wc.focus(); } catch { mainOwnedFocus = mainHasFocus(win); return false; } finally { grantingFocus = Math.max(0, grantingFocus - 1); }
    return true;
  }

  async function withSyntheticInput(tab, { emulateFocus = false, keepMainFocus = false } = {}, fn) {
    const win = getMainWindow();
    const wc = tab?.webContents;
    const shouldEmulateFocus = Boolean(
      emulateFocus
      && wc
      && !wc.isDestroyed?.()
      && tab?.cdpAttached
      && wc.debugger?.isAttached?.()
      && (keepMainFocus || (typeof wc.isFocused === "function" && !wc.isFocused()))
    );
    let enabledEmulation = false;
    if (tab) tab.syntheticInputDepth = (tab.syntheticInputDepth || 0) + 1;
    try {
      if (shouldEmulateFocus) {
        tab.focusEmulationDepth = (tab.focusEmulationDepth || 0) + 1;
        enabledEmulation = true;
        if (tab.focusEmulationDepth === 1) {
          await cdpSend(wc, "Emulation.setFocusEmulationEnabled", { enabled:true }, 5000).catch(() => {});
        }
      }
      return await fn();
    } finally {
      if (tab) tab.syntheticInputDepth = Math.max(0, (tab.syntheticInputDepth || 1) - 1);
      if (enabledEmulation) {
        tab.focusEmulationDepth = Math.max(0, (tab.focusEmulationDepth || 1) - 1);
        if (tab.focusEmulationDepth === 0 && wc && !wc.isDestroyed?.() && tab.cdpAttached && wc.debugger?.isAttached?.()) {
          await cdpSend(wc, "Emulation.setFocusEmulationEnabled", { enabled:false }, 5000).catch(() => {});
        }
      }
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
    }
  }

  function setTabThrottled(tab, throttled) {
    const next = Boolean(throttled);
    if (!tab || tab.sleeping || !tab.webContents || tab.webContents.isDestroyed?.() || tab.throttled === next) return;
    tab.throttled = next;
    try { tab.webContents.setBackgroundThrottling?.(next); } catch { /* Best-effort. */ }
  }

  function detachMountedView() {
    if (!mountedView) return;
    const win = mountedWindow;
    const prevTab = mountedTab;
    observeMainWindow(win);
    const keepMainFocus = mainHasFocus(win);
    setTabThrottled(prevTab, true);
    mountDepth++;
    try {
      if (win && !win.isDestroyed?.()) {
        win.contentView?.removeChildView?.(mountedView);
      }
    } catch { /* Already detached. */ }
    finally {
      mountDepth = Math.max(0, mountDepth - 1);
    }
    if (prevTab && !prevTab.sleeping && !prevTab.closing) prevTab.lastActiveAt = nowFn();
    mountedView = null;
    mountedTab = null;
    mountedWindow = null;
    if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
  }

  function isTabHot(conv, tab) {
    return Boolean(conv && tab && !tab.sleeping && tab.view && mountedView === tab.view);
  }

  function syncTabThrottling() {
    for (const conv of windows.values()) {
      for (const tab of conv.tabs) setTabThrottled(tab, !isTabHot(conv, tab));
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

  // On screen (including momentarily occluded behind a PenEcho menu/dialog), worked in, or in the middle of something.
  function tabInUse(conv, tab) {
    if (!conv || !tab || tab.sleeping || tab.hibernating || !tab.view || tab.webContents?.isDestroyed?.()) return true;
    if ((hostState.visible || hostState.occluded) && hostState.conversationId === conv.id && conv.activeTabId === tab.tabId) return true;
    if (conv.busy || conv.waitingForUser) return true;
    if (tab.loading || tab.pendingDialog || tab.authHandoff || tab.popups.size > 0) return true;
    return Boolean(tab.webContents?.isDevToolsOpened?.() || tab.webContents?.isCurrentlyAudible?.());
  }

  function canSleepTab(conv, tab, { force = false } = {}) {
    if (tabInUse(conv, tab) || tab.draftHandover) return false;
    // Filled in by the person or an agent: opening it again must show the same page with its data. It is frozen, never closed.
    if (tab.filled || tab.frozen) return false;
    if (!force) {
      if (String(conv.id || "").endsWith("/orchestrator") || conv.preserveUntilUsed) return false;
      if (tab.unsavedProtected || (tab.probeTimeoutAt && nowFn() - tab.probeTimeoutAt < 60_000)) return false;
    }
    return true;
  }

  // Sleep for a page with data in it: the page stays as it is and stops running until it is opened or used again.
  async function freezeTab(conv, tab) {
    const holdsData = () => tab.filled || FIELD_REASONS.has(tab.unsavedReason);
    if (tabInUse(conv, tab) || tab.frozen || !holdsData()) return false;
    const wc = tab.webContents;
    const seq = (tab.lifecycleSeq = (tab.lifecycleSeq || 0) + 1);
    if (!await ensureDebugger(tab) || tab.webContents !== wc || tab.lifecycleSeq !== seq || tabInUse(conv, tab) || tab.frozen || !holdsData()) return false;
    tab.frozen = true;
    try {
      await cdpSend(wc, "Page.setWebLifecycleState", { state:"frozen" }, 5000);
      if (tab.lifecycleSeq !== seq || tabInUse(conv, tab)) {
        void unfreezeTab(tab);
        return false;
      }
      return true;
    } catch {
      tab.frozen = false;
      return false;
    }
  }

  async function unfreezeTab(tab) {
    if (!tab) return;
    tab.lifecycleSeq = (tab.lifecycleSeq || 0) + 1;
    if (!tab.frozen) return;
    tab.frozen = false;
    const wc = tab.webContents;
    try {
      if (wc && !wc.isDestroyed?.() && await ensureDebugger(tab)) {
        await cdpSend(wc, "Page.setWebLifecycleState", { state:"active" }, 5000);
      }
    } catch { /* Best-effort resume; tab remains unfrozen in state. */ }
  }

  async function tabHasUnsavedState(tab) {
    const wc = tab?.webContents;
    if (tab) { tab.untouched = false; tab.unsavedReason = ""; }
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
        tab.untouched = result.used === false && !tab.agentUsed;
        tab.unsavedReason = result.unsaved ? String(result.reason || "") : "";
        tab.probeTimeoutAt = result.reason === "timeout" ? nowFn() : 0;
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
    // Asked for by hand, a page sleeps also when it does not answer or only has a leave handler, but not with something in its fields.
    if (await tabHasUnsavedState(tab) && (!force || FIELD_REASONS.has(tab.unsavedReason))) return false;
    if (!canSleepTab(conv, tab, { force }) || tab.webContents !== wc || wc.isDestroyed?.()) return false;
    let savedHistory = null;
    try {
      tab.url = readableWcUrl(wc, tab.url);
      tab.title = wc.getTitle?.() || tab.url || "New Tab";
      savedHistory = snapshotTabHistory(wc);
    } catch { /* Keep last known metadata. */ }

    if (force) {
      if (mountedView === tab.view) detachMountedView();
      tab.closing = true;
      cancelTabLoadWaiters(tab);
      try { if (tab.cdpAttached && wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch { /* Gone. */ }
      try { if (!wc.isDestroyed?.()) wc.close?.(); } catch { /* Gone. */ }
      try { if (!wc.isDestroyed?.()) wc.destroy?.(); } catch { /* Older Electron fallback. */ }
      tab.closing = false;
    } else {
      tab.hibernating = true;
      let sleepEnded = () => {};
      tab.sleepEnds = new Promise(resolve => { sleepEnded = resolve; });
      let unloadPrevented = false;
      try {
        if (tab.cdpAttached && wc.debugger?.isAttached?.()) {
          try { wc.debugger.detach(); } catch { /* Gone. */ }
          tab.cdpAttached = false;
          tab.offscreenViewport = false;
          tab.offscreenViewportPending = false;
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
          const onPrevent = () => {
            if (tab.untouched) return;
            unloadPrevented = true;
            finish(false);
          };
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
          timer = setTimeout(() => finish(Boolean(wc.isDestroyed?.())), SLEEP_CLOSE_TIMEOUT_MS);
          timer.unref?.();
        });
        if (!closed || unloadPrevented || !wc.isDestroyed?.()) {
          if (unloadPrevented) tab.unsavedProtected = true;
          return false;
        }
      } finally {
        tab.hibernating = false;
        tab.sleepEnds = null;
        sleepEnded();
      }
      if (mountedView === tab.view) detachMountedView();
      cancelTabLoadWaiters(tab);
    }

    tab.savedHistory = savedHistory;
    tab.canGoBack = Boolean(savedHistory && savedHistory.index > 0);
    tab.canGoForward = Boolean(savedHistory && savedHistory.index < savedHistory.entries.length - 1);
    tab.view = null;
    tab.webContents = null;
    tab.cdpAttached = false;
    tab.offscreenViewport = false;
    tab.offscreenViewportPending = false;
    tab.focusEmulationDepth = 0;
    tab.loading = false;
    tab.crashed = false;
    tab.unresponsive = false;
    tab.loadError = null;
    tab.failedLoad = false;
    tab.pendingUrl = "";
    tab.initialLoad = null;
    tab.refs = {};
    tab.consoleLogs.length = 0;
    tab.networkErrors.length = 0;
    tab.sleeping = true;
    tab.hibernatedAt = nowFn();
    // The person came to this tab while its page was closing: it opens again at once.
    if (!force && hostState.visible && !hostState.occluded && hostState.conversationId === conv.id && conv.activeTabId === tab.tabId) applyHostMount();
    return true;
  }

  function needsBudgetSweep(now) {
    if (countLiveTabs() > liveTabBudget) return true;
    if (idleSleepWindowMs > 0) {
      const minIdle = Math.min(idleSleepWindowMs, idleFreezeMs > 0 ? idleFreezeMs : idleSleepWindowMs);
      for (const conv of windows.values()) {
        if (conv.incognito) continue;
        for (const tab of conv.tabs) {
          if (tab.sleeping || tab.frozen || tabInUse(conv, tab)) continue;
          const lastAt = tab.lastActiveAt || conv.lastActivityAt || conv.createdAt || 0;
          if (now - lastAt >= minIdle) return true;
        }
      }
    }
    return false;
  }

  function enforceLiveTabBudget(keepTab = null) {
    if (keepTab) budgetKeepTabs.add(keepTab);
    if (budgetSweep) {
      budgetSweepQueued = true;
      return budgetSweep;
    }
    if (!needsBudgetSweep(nowFn())) {
      budgetKeepTabs.clear();
      return Promise.resolve(0);
    }
    const pass = async () => {
      const now = nowFn();
      const kept = new Set(budgetKeepTabs);
      budgetKeepTabs.clear();
      let slept = 0;
      const stayed = new Set(); // asked in this sweep and kept awake: not asked twice
      const sleepBatch = async items => {
        const done = await Promise.all(items.map(async ({ conv, tab }) => {
          const ok = await sleepTab(conv, tab, { force:false });
          if (!ok) stayed.add(tab);
          return ok;
        }));
        const n = done.filter(Boolean).length;
        slept += n;
        return n;
      };
      // 1. Sleep idle non-incognito background tabs even when under the live-tab budget.
      if (idleSleepWindowMs > 0) {
        const idle = [], rest = [];
        for (const conv of windows.values()) {
          if (conv.incognito) continue;
          for (const tab of conv.tabs) {
            if (kept.has(tab)) continue;
            const lastAt = tab.lastActiveAt || conv.lastActivityAt || conv.createdAt || 0;
            if (now - lastAt >= idleFreezeMs) rest.push({ conv, tab });
            if (now - lastAt >= idleSleepWindowMs && canSleepTab(conv, tab, { force:false })) idle.push({ conv, tab });
          }
        }
        while (idle.length) await sleepBatch(idle.splice(0, SLEEP_BATCH));
        for (const { conv, tab } of rest) await freezeTab(conv, tab);
      }
      // 2. When live tabs exceed the soft budget, hibernate least-recently-used background tabs
      //    (hidden conversations before the user's open conversation, inactive tabs first, incognito last).
      let live = countLiveTabs();
      if (live > liveTabBudget) {
        const candidates = [];
        for (const conv of windows.values()) {
          const inCurrentConv = Boolean(hostState.conversationId && conv.id === hostState.conversationId);
          for (const tab of conv.tabs) {
            if (kept.has(tab) || stayed.has(tab) || !canSleepTab(conv, tab, { force:false })) continue;
            const isConvActive = conv.activeTabId === tab.tabId;
            const lastAt = tab.lastActiveAt || conv.lastActivityAt || conv.createdAt || 0;
            candidates.push({ conv, tab, incognito:Boolean(conv.incognito), inCurrentConv, isConvActive, lastAt });
          }
        }
        candidates.sort((a, b) => {
          if (a.incognito !== b.incognito) return a.incognito ? 1 : -1;
          if (a.inCurrentConv !== b.inCurrentConv) return a.inCurrentConv ? 1 : -1;
          if (a.isConvActive !== b.isConvActive) return a.isConvActive ? 1 : -1;
          return a.lastAt - b.lastAt;
        });
        while (candidates.length && live > liveTabBudget) {
          const pressure = live > liveTabBudget * 2;
          // Never more at once than the tabs over the budget (or over twice the budget, while the stricter rules are off).
          const most = Math.min(SLEEP_BATCH, live - liveTabBudget * (pressure ? 2 : 1));
          const batch = [];
          while (candidates.length && batch.length < most) {
            const item = candidates.shift();
            if (item.incognito && !pressure) continue;
            if (!pressure && overBudgetIdleMs > 0 && now - item.lastAt < overBudgetIdleMs) continue;
            batch.push(item);
          }
          if (batch.length) live -= await sleepBatch(batch);
        }
      }
      if (slept > 0) emitState();
      return slept;
    };
    const run = async () => {
      let total = 0;
      do {
        budgetSweepQueued = false;
        total += await pass();
      } while (budgetSweepQueued && needsBudgetSweep(nowFn()));
      budgetSweepQueued = false;
      return total;
    };
    const next = run();
    const tracked = next.finally(() => {
      if (budgetSweep === tracked) budgetSweep = null;
      budgetKeepTabs.clear();
    });
    budgetSweep = tracked;
    return tracked;
  }

  // Pages that are slow to answer go to sleep behind the action, not in front of it.
  async function waitForSweep() {
    if (!budgetSweep) return;
    let timer = null;
    await Promise.race([budgetSweep, new Promise(resolve => { timer = setTimeout(resolve, SWEEP_WAIT_MS); timer.unref?.(); })]);
    clearTimeout(timer);
  }

  function applyHostMount() {
    const win = getMainWindow();
    observeMainWindow(win);
    const keepMainFocus = mainHasFocus(win);
    if (!win || win.isDestroyed?.() || !hostState.visible || hostState.occluded || !hostState.conversationId || !hostState.bounds) {
      detachMountedView();
      syncTabThrottling();
      return false;
    }
    const conv = windows.get(hostState.conversationId);
    const tab = conv?.tabs.find(t => t.tabId === conv.activeTabId) || conv?.tabs[0];
    if (!tab) {
      detachMountedView();
      syncTabThrottling();
      return false;
    }
    if (tab.hibernating) {
      detachMountedView();
      syncTabThrottling();
      tab.sleepEnds?.then(() => {
        if (hostState.visible && !hostState.occluded && hostState.conversationId === conv.id && conv.activeTabId === tab.tabId) {
          applyHostMount();
        }
      });
      return false;
    }
    let woke = false;
    if (tab.sleeping || !tab.view || tab.webContents?.isDestroyed?.()) {
      wakeTab(conv, tab, { navigate:true, skipMount:true });
      woke = true;
    }
    if (!tab.view || tab.webContents?.isDestroyed?.()) {
      detachMountedView();
      syncTabThrottling();
      return woke;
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
      return woke;
    }
    viewport.noteMountedDip(dip);
    void unfreezeTab(tab);
    mountDepth++;
    try {
      if (mountedView !== tab.view || mountedWindow !== win) {
        detachMountedView();
        win.contentView?.addChildView?.(tab.view);
        mountedView = tab.view;
        mountedTab = tab;
        mountedWindow = win;
        if (!tab.loading) scheduleThumb(conv, tab);
      }
      tab.lastActiveAt = nowFn();
      conv.lastActivityAt = tab.lastActiveAt;
      conv.preserveUntilUsed = false;
      tab.view.setVisible?.(true);
      tab.view.setBounds?.(dip);
      // Clear any offscreen CDP device-metrics override after setting mountedView/dip, then nudge bounds so Blink resyncs.
      void viewport.clearOffscreenViewport(tab, { resyncBounds:true });
      viewport.flushHiddenFrame(tab);
    } finally {
      mountDepth = Math.max(0, mountDepth - 1);
    }
    if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
    syncTabThrottling();
    return woke;
  }

  // A PenEcho menu or dialog has to sit above the native view, so the view is taken out while one is open.
  // Before that, a still picture of the page is handed back so the pane keeps showing the page instead of going blank.
  // When `deferDetach` is requested, the view stays mounted until the renderer decodes and paints the still picture.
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
    const woke = applyHostMount();
    if (woke) await waitForSweep();
    return { ok:true, host:{ ...hostState, mounted:Boolean(mountedView), mountedTabId:mountedTab?.tabId || "" }, still };
  }

  async function ensureDebugger(tab, signal = null) {
    const wc = tab.webContents;
    if (!wc || wc.isDestroyed?.()) throw browserError("TAB_CLOSED", "That browser tab is closed.", 404);
    if (tab.cdpAttached && wc.debugger?.isAttached?.()) return true;
    try {
      if (!wc.debugger) return false;
      if (!wc.debugger.isAttached?.()) wc.debugger.attach("1.3");
      tab.cdpAttached = true;
      wc.debugger.removeAllListeners?.("detach");
      wc.debugger.once?.("detach", () => {
        tab.cdpAttached = false;
        tab.offscreenViewport = false;
        tab.offscreenViewportPending = false;
      });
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
      await cdpSend(wc, "Page.enable", {}, 5000, signal).catch(() => {});
      return true;
    } catch {
      tab.cdpAttached = false;
      tab.offscreenViewport = false;
      tab.offscreenViewportPending = false;
      return false;
    }
  }

  function attachTabWebContents(conv, tab, url = "about:blank", { restoreHistory = false } = {}) {
    observeMainWindow(getMainWindow());
    const { WebContentsView } = electron();
    const view = new WebContentsView({
      webPreferences:{
        session:conv.session,
        sandbox:true,
        contextIsolation:true,
        nodeIntegration:false,
        nodeIntegrationInSubFrames:true,
        backgroundThrottling:true,
        focusOnNavigation:false,
        spellcheck:true,
      },
    });
    view.setBounds?.(viewport.initialBounds());
    const wc = view.webContents;
    const ua = cleanChromeUserAgent(wc.getUserAgent?.() || "");
    if (ua) wc.setUserAgent?.(ua);

    tab.view = view;
    tab.webContents = wc;
    tab.throttled = true;
    tab.sleeping = false;
    tab.hibernatedAt = 0;
    tab.hibernating = false;
    tab.unsavedProtected = false;
    tab.untouched = false;
    tab.agentUsed = false;
    tab.filled = false;
    tab.frozen = false;
    tab.crashed = false;
    tab.unresponsive = false;
    tab.loadError = null;
    tab.failedLoad = false;
    tab.pendingUrl = "";
    tab.unsavedReason = "";
    tab.loading = false;
    tab.closing = false;
    tab.cdpAttached = false;
    tab.offscreenViewport = false;
    tab.offscreenViewportPending = false;
    tab.focusEmulationDepth = 0;
    tab.syntheticInputDepth = 0;
    tab.initialLoad = null;
    tab.lastActiveAt = nowFn();
    attachContextMenu(wc, {
      electron:electron(),
      getWindow:getMainWindow,
      navigation:true,
      openInNewTab:link => {
        if (!windows.has(conv.id)) return;
        createTab(conv, link, { activate:true });
        emitState(true);
      },
    });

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
      tab.url = readableWcUrl(wc, tab.url);
      tab.title = wc.getTitle?.() || tab.url || "New Tab";
      tab.canGoBack = Boolean(wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack?.());
      tab.canGoForward = Boolean(wc.navigationHistory?.canGoForward?.() ?? wc.canGoForward?.());
      updateAuthBlocked(tab.url);
      tab.lastActiveAt = nowFn();
      conv.lastActivityAt = tab.lastActiveAt;
      emitState();
    };

    wc.ipc?.on?.("penecho-page-filled", (_event, trusted) => {
      if (trusted === true || tab.agentUsed) tab.filled = true;
    });

    wc.on?.("before-input-event", () => {
      const now = nowFn();
      if (now - (tab.lastActiveAt || 0) > 1000) {
        tab.lastActiveAt = now;
        conv.lastActivityAt = now;
      }
    });

    wc.on?.("will-prevent-unload", event => {
      // Allow explicit tab/window closes and hibernation to bypass "Leave site?" beforeunload dialogs.
      // Electron also lets a page nobody clicked or typed in hold on to itself; Chrome does not.
      if (tab.closing || (tab.hibernating && tab.untouched)) event.preventDefault?.();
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

    wc.on?.("did-start-navigation", (_e, navUrl, inPlace, isMainFrame) => {
      if (isMainFrame === false || inPlace === true || !navUrl || isErrorPageUrl(navUrl)) return;
      tab.loadError = null;
      tab.failedLoad = false;
      tab.crashed = false;
      tab.unresponsive = false;
      if (navUrl !== "about:blank" && (!tab.url || tab.url === "about:blank")) {
        tab.pendingUrl = navUrl;
        emitState();
      }
      if (mountedView !== tab.view && !tab.closing && !tab.hibernating) void viewport.ensureOffscreenViewport(tab, ensureDebugger);
    });

    wc.on?.("did-start-loading", () => { tab.loading = true; emitState(); });
    wc.on?.("did-finish-load", () => {
      tab.pendingUrl = "";
      if (!tab.failedLoad && !isErrorPageUrl(wc.getURL?.())) { tab.loadError = null; tab.crashed = false; }
      if (mountedView === tab.view && (tab.offscreenViewport || tab.offscreenViewportPending)) {
        void viewport.clearOffscreenViewport(tab, { resyncBounds:true });
      }
    });
    wc.on?.("did-stop-loading", () => {
      tab.loading = false;
      tab.pendingUrl = "";
      if (!tab.authBlocked && !tab.authHandoff) tab.pendingOAuthStartUrl = "";
      syncNavState();
      scheduleThumb(conv, tab);
    });
    // Recent pages for the New Tab page and the address bar: what a Line's window showed, never an incognito one or a sign-in step.
    // Pages an agent opens while it works in the Line's window are its steps, not the person's visits.
    const noteVisit = () => {
      if (!rememberable(conv) || conv.busy || isAuthIntermediaryUrl(tab.url) || isGoogleInteractiveSignInUrl(tab.url) || isGoogleAuthRejectedUrl(tab.url)) return;
      browserMemory().noteVisit({ url:tab.url, title:tab.title === tab.url ? "" : tab.title, favicon:tab.favicon });
    };
    wc.on?.("did-navigate", (_e, navUrl) => {
      if (navUrl && isErrorPageUrl(navUrl)) return;
      tab.loadError = null;
      tab.failedLoad = false;
      tab.crashed = false;
      tab.unresponsive = false;
      tab.pendingUrl = "";
      tab.draftHandover = null;
      tab.unsavedProtected = false;
      tab.agentUsed = false;
      tab.filled = false; // another page: what was entered in the last one was sent or left
      // A new document has no icon until it reports one: the last site's must not go with the new address.
      tab.favicon = "";
      if (mountedView === tab.view && (tab.offscreenViewport || tab.offscreenViewportPending)) {
        void viewport.clearOffscreenViewport(tab, { resyncBounds:true });
      }
      syncNavState();
      noteVisit();
    });
    wc.on?.("did-navigate-in-page", (_e, _url, isMainFrame) => {
      syncNavState();
      if (isMainFrame !== false) { noteVisit(); scheduleThumb(conv, tab); }
    });
    wc.on?.("page-title-updated", (_e, title) => {
      tab.title = title || tab.title;
      if (rememberable(conv)) browserMemory().noteDetails({ url:tab.url, title });
      emitState();
    });
    wc.on?.("page-favicon-updated", (_e, favicons) => {
      tab.favicon = Array.isArray(favicons) && favicons[0] ? favicons[0] : "";
      if (rememberable(conv)) browserMemory().noteDetails({ url:tab.url, favicon:tab.favicon });
      emitState();
    });
    wc.on?.("console-message", (event, level, message) => {
      const modern = event && typeof event === "object" && typeof event.message === "string";
      const text = modern ? event.message : message;
      const kind = modern ? String(event.level || "log") : ({ 0:"log", 1:"warning", 2:"error" }[level] || "log");
      pushBounded(tab.consoleLogs, { level:kind, text:clip(text, 2000), at:Date.now() }, MAX_CONSOLE);
    });
    wc.on?.("did-fail-load", (_e, code, desc, failedUrl, isMain) => {
      if (code === -3) return; // ERR_ABORTED on redirect/stop
      pushBounded(tab.networkErrors, { url:clip(failedUrl || tab.url, 1000), error:`${code}: ${desc || "Load failed"}`, mainFrame:Boolean(isMain), at:Date.now() }, MAX_NETWORK);
      if (isMain !== false) {
        tab.loading = false;
        tab.pendingUrl = "";
        tab.failedLoad = true;
        if (failedUrl && !isErrorPageUrl(failedUrl) && (!tab.url || tab.url === "about:blank")) tab.url = failedUrl;
        tab.loadError = { code:Number(code) || 0, description:clip(desc || "Load failed", 240), url:clip(failedUrl || tab.url, 1000) };
        emitState();
      }
    });
    wc.on?.("unresponsive", () => {
      if (tab.closing || tab.hibernating) return;
      tab.unresponsive = true;
      emitState();
    });
    wc.on?.("responsive", () => {
      if (!tab.unresponsive) return;
      tab.unresponsive = false;
      emitState();
    });
    wc.on?.("render-process-gone", (_e, details) => {
      if (tab.closing || tab.hibernating) return;
      const reason = String(details?.reason || "crashed");
      tab.loading = false;
      tab.pendingUrl = "";
      tab.crashed = true;
      tab.unresponsive = false;
      tab.cdpAttached = false;
      tab.offscreenViewport = false;
      tab.offscreenViewportPending = false;
      tab.frozen = false;
      cancelTabLoadWaiters(tab);
      if (mountedView !== tab.view && reason !== "clean-exit" && tab.url && tab.url !== "about:blank") {
        if (tab.view === view) {
          try { if (!wc.isDestroyed?.()) wc.destroy?.(); } catch { /* Gone. */ }
          tab.view = null;
          tab.webContents = null;
          tab.sleeping = true;
          tab.crashed = false;
          tab.hibernatedAt = nowFn();
        }
        emitState();
        return;
      }
      tab.loadError = { code:-1, description:`Page process stopped (${reason})`, url:clip(tab.url || "", 1000), crashed:true };
      emitState(true);
    });
    wc.on?.("devtools-opened", () => emitState());
    wc.on?.("devtools-closed", () => emitState());
    wc.on?.("focus", () => {
      const win = getMainWindow();
      observeMainWindow(win);
      const winFocused = Boolean(win && !win.isDestroyed?.() && (typeof win.isFocused !== "function" || win.isFocused()));
      // Focus the browser took while an agent drove it (a click, a mount), or that the page took for itself while the
      // pointer is elsewhere, goes back to where the person was typing. A click of theirs into the browser stays.
      const agentMoved = (tab.syntheticInputDepth || 0) > 0 || mountDepth > 0;
      if (winFocused && mainOwnedFocus && !grantingFocus && protectingInputBox() && (agentMoved || !pointerOverView(win, tab))) {
        restoreMainFocus(win);
        return;
      }
      mainOwnedFocus = false;
      tab.lastActiveAt = nowFn();
      conv.lastActivityAt = tab.lastActiveAt;
      notifyBrowserFocus(win, conv, tab);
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
      tab.initialLoad = restoreTabHistory(wc, snapshot, tab, { syncNavState });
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

  function destroyTabViewOnly(tab) {
    if (!tab) return;
    const wc = tab.webContents;
    tab.closing = true;
    clearTimeout(tab.thumbTimer);
    cancelTabLoadWaiters(tab);
    if (mountedView === tab.view) detachMountedView();
    try { if (tab.cdpAttached && wc?.debugger?.isAttached?.()) wc.debugger.detach(); } catch { /* Gone. */ }
    try { if (wc && !wc.isDestroyed?.()) wc.close?.(); } catch { /* Gone. */ }
    try { if (wc && !wc.isDestroyed?.()) wc.destroy?.(); } catch { /* Older Electron fallback. */ }
    tab.closing = false;
    tab.view = null;
    tab.webContents = null;
    tab.cdpAttached = false;
    tab.offscreenViewport = false;
    tab.offscreenViewportPending = false;
    tab.focusEmulationDepth = 0;
    tab.syntheticInputDepth = 0;
    tab.frozen = false;
    tab.crashed = false;
    tab.unresponsive = false;
    tab.loading = false;
    tab.initialLoad = null;
  }

  function wakeTab(conv, tab, { navigate = true, skipMount = false } = {}) {
    if (!conv || !tab) return tab;
    if (!tab.sleeping && !tab.crashed && tab.view && !tab.webContents?.isDestroyed?.() && !tab.webContents?.isCrashed?.()) {
      void unfreezeTab(tab);
      tab.lastActiveAt = nowFn();
      conv.lastActivityAt = tab.lastActiveAt;
      syncTabThrottling();
      return tab;
    }
    if (tab.view || tab.webContents) destroyTabViewOnly(tab);
    const restoreHistory = Boolean(navigate && tab.savedHistory?.entries?.length);
    attachTabWebContents(conv, tab, navigate ? (tab.url || "about:blank") : "about:blank", { restoreHistory });
    conv.lastActivityAt = tab.lastActiveAt;
    void enforceLiveTabBudget(tab);
    if (!skipMount && hostState.conversationId === conv.id && hostState.visible && !hostState.occluded && conv.activeTabId === tab.tabId) {
      applyHostMount();
    } else {
      syncTabThrottling();
    }
    emitState();
    return tab;
  }

  const tabRecord = fields => newTabRecord(fields, nowFn());

  function createTab(conv, url = "about:blank", { activate = true } = {}) {
    const tab = tabRecord();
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
    clearTimeout(tab.thumbTimer);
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

  function getOrCreateConversation(conversationId, { incognito = false, url = "", wake = true } = {}) {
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
    const saved = rememberable(conv) ? browserMemory().remembered(id) : null;
    if (saved?.tabs.length) {
      // The Line's tabs come back as they were, but only the one shown loads; the others load when picked.
      for (const t of saved.tabs) conv.tabs.push(tabRecord({ ...t, title:t.title || t.url, sleeping:true }));
      conv.activeTabId = saved.activeTabId;
      const wanted = url ? normalizeNavUrl(url) : "";
      const same = wanted && conv.tabs.find(t => t.url === wanted);
      if (same) conv.activeTabId = same.tabId;
      if (wanted && !same) createTab(conv, url, { activate:true });
      else if (wake) wakeTab(conv, conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0], { navigate:true });
    } else {
      createTab(conv, url || "about:blank", { activate:true });
    }
    emitState(true);
    return conv;
  }

  function resolveTab(conversationId, tabId = "", { allowSleeping = false } = {}) {
    const conv = windows.get(String(conversationId || ""));
    if (!conv) throw browserError("NO_WINDOW", "No embedded browser window is open for this conversation.", 404);
    const requested = String(tabId || "").trim();
    const tab = requested ? conv.tabs.find(t => t.tabId === requested) : (conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0]);
    if (!tab) throw browserError(requested ? "NOT_FOUND" : "NO_TAB", requested ? "Tab not found." : "No active tab in this conversation browser.", 404);
    if (!allowSleeping && !tab.sleeping && tab.webContents?.isDestroyed?.()) {
      throw browserError("NO_TAB", "No active tab in this conversation browser.", 404);
    }
    return { conv, tab };
  }

  async function resolveElementCenter(tab, { ref = "", selector = "", x, y } = {}, signal = null) {
    // A view that is not on screen lays the page out at 0x0, so nothing can be scrolled to or clicked. Give it a real viewport until it is shown.
    if (mountedView !== tab.view) await viewport.ensureOffscreenViewport(tab, ensureDebugger, signal);
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) return { x:Number(x), y:Number(y), via:"coords" };
    const wc = tab.webContents;
    if (ref && tab.refs?.[ref]?.backendDOMNodeId && await ensureDebugger(tab, signal)) {
      const backendNodeId = tab.refs[ref].backendDOMNodeId;
      try {
        await cdpSend(wc, "DOM.scrollIntoViewIfNeeded", { backendNodeId }, 5000, signal).catch(() => {});
        const box = await cdpSend(wc, "DOM.getBoxModel", { backendNodeId }, 5000, signal);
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
    const rect = await execJs(wc, `(() => {
      const el = document.querySelector(${JSON.stringify(query)});
      if (!el) return null;
      el.scrollIntoView({ block:"center", inline:"center" });
      const r = el.getBoundingClientRect();
      return { x:r.left + r.width / 2, y:r.top + r.height / 2, width:r.width, height:r.height };
    })()`, true, 10000, signal);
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

  async function runAction(action, params = {}, { signal = null } = {}) {
    const win = getMainWindow();
    observeMainWindow(win);
    const keepMainFocus = mainHasFocus(win);
    const convId = String(params.conversationId || "").trim();
    if (signal?.aborted) throw browserError("ABORTED", "The browser request was cancelled.", 499);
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
    if (action === "recent") {
      const items = remember ? browserMemory().list({ limit:params.limit, thumbs:Boolean(params.thumbs) }) : [];
      return { ok:true, items };
    }
    if (action === "forget_recent") {
      const removed = remember ? browserMemory().forgetRecent(params.url) : false;
      return { ok:true, removed };
    }
    if (action === "clear_recent") {
      const cleared = remember ? browserMemory().clearRecent() : 0;
      return { ok:true, cleared };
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
      if (tab?.sleepEnds) await tab.sleepEnds;
      await unfreezeTab(tab);
      let createdOrWoke = !existing;
      if (existing && (tab?.sleeping || tab?.crashed || tab?.webContents?.isCrashed?.())) {
        wakeTab(conv, tab, { navigate:!params.url });
        createdOrWoke = true;
      }
      if (params.url && existing) {
        await viewport.ensureReady(tab, ensureDebugger, signal, { refresh:true });
        const target = normalizeNavUrl(params.url);
        await loadTabUrl(tab.webContents, target, params.waitUntil || "load", params.timeoutMs, tab, signal);
      } else if (params.url && tab?.initialLoad) {
        await tab.initialLoad;
      } else if (params.url) {
        await waitForLoad(tab.webContents, params.waitUntil || "load", params.timeoutMs, signal);
      } else if (existing && tab?.initialLoad) {
        await tab.initialLoad;
      }
      await viewport.ensureReady(tab, ensureDebugger, signal);
      if (createdOrWoke) await waitForSweep();
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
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
      if (remember) browserMemory().move(fromId, toId);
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
        if (await sleepTab(conv, tab, { force:true }) || await freezeTab(conv, tab)) slept++;
      }
      if (slept > 0) emitState(true);
      return { ok:true, slept, window:serializeConversation(conv) };
    }
    if (action === "sleep_others") {
      let slept = 0;
      const others = [...windows.values()].flatMap(conv => conv.tabs.filter(tab => conv.id !== convId || conv.activeTabId !== tab.tabId).map(tab => ({ conv, tab })));
      while (others.length) {
        const done = await Promise.all(others.splice(0, SLEEP_BATCH).map(async ({ conv, tab }) => await sleepTab(conv, tab, { force:true }) || freezeTab(conv, tab)));
        slept += done.filter(Boolean).length;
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
      // Closing frees the pages; the Line keeps its list of tabs for the next time its browser opens.
      rememberWindow(conv);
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
      getOrCreateConversation(convId, { incognito:Boolean(params.incognito), wake:action !== "navigate" && action !== "new_tab" });
    }
    const noWakeActions = new Set(["tabs", "new_tab", "switch_tab", "close_tab", "close_tabs", "console", "network"]);
    const { conv, tab } = resolveTab(convId, params.tabId, { allowSleeping:true });
    if (tab.sleepEnds) await tab.sleepEnds;
    let wokeForAction = false;
    if (!noWakeActions.has(action)) {
      await unfreezeTab(tab); // a frozen page answers nothing
      const deadView = Boolean(tab.sleeping || !tab.view || tab.webContents?.isDestroyed?.() || (action !== "reload" && action !== "navigate" && (tab.crashed || tab.webContents?.isCrashed?.())));
      if (deadView) {
        wakeTab(conv, tab, { navigate:action !== "navigate" });
        wokeForAction = true;
        if (action !== "navigate" && tab.initialLoad) await tab.initialLoad;
      }
    }
    const wc = tab.webContents;
    tab.lastActiveAt = nowFn();
    conv.lastActivityAt = tab.lastActiveAt;
    // What an agent does in a page does not always count as use to the page itself.
    if (["click", "dblclick", "fill", "type", "press", "select", "upload", "eval"].includes(action)) tab.agentUsed = true;
    if (["fill", "type", "select", "upload"].includes(action)) tab.filled = true;
    if (OFFSCREEN_VIEWPORT_ACTIONS.has(action)) await viewport.ensureReady(tab, ensureDebugger, signal, { refresh:true, initBlank:true });

    if (action === "hand_over" || action === "dismiss_hand_over") {
      tab.draftHandover = action === "hand_over" ? { message:String(params.message ?? "").slice(0, 500) } : null;
      emitState(true);
      return { ok:true, tabId:tab.tabId, draftHandover:tab.draftHandover };
    }
    if (action === "tabs") return { ok:true, tabs:conv.tabs.map(t => serializeTab(t, conv.activeTabId)), activeTabId:conv.activeTabId };
    if (action === "new_tab") {
      const created = createTab(conv, params.url || "about:blank", { activate:params.activate !== false });
      if (params.url && created.initialLoad) await created.initialLoad;
      else if (params.url) await waitForLoad(created.webContents, params.waitUntil || "load", params.timeoutMs, signal);
      if (params.url) await viewport.ensureReady(created, ensureDebugger, signal);
      await waitForSweep();
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, tab:serializeTab(created, conv.activeTabId), window:serializeConversation(conv) };
    }
    if (action === "switch_tab") {
      const target = conv.tabs.find(t => t.tabId === params.tabId);
      if (!target) throw browserError("NOT_FOUND", "Tab not found.", 404);
      conv.activeTabId = target.tabId;
      if (target.sleepEnds) await target.sleepEnds;
      let woke = false;
      if (target.sleeping || target.crashed || !target.view || target.webContents?.isDestroyed?.() || target.webContents?.isCrashed?.()) {
        wakeTab(conv, target, { navigate:true });
        woke = true;
      } else {
        void unfreezeTab(target);
        if (hostState.conversationId === conv.id && hostState.visible && !hostState.occluded) applyHostMount();
        else syncTabThrottling();
      }
      if (woke) await waitForSweep();
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, tab:serializeTab(target, conv.activeTabId), window:serializeConversation(conv) };
    }
    if (action === "close_tab") {
      const target = tab;
      destroyTab(conv, target);
      if (!conv.tabs.length) {
        return runAction("close_window", { conversationId:conv.id });
      }
      if (conv.activeTabId === target.tabId) conv.activeTabId = conv.tabs[conv.tabs.length - 1].tabId;
      if (hostState.conversationId === conv.id && hostState.visible && !hostState.occluded) applyHostMount();
      else syncTabThrottling();
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, closedTabId:target.tabId, window:serializeConversation(conv) };
    }
    if (action === "close_tabs") {
      const ids = new Set(Array.isArray(params.tabIds) ? params.tabIds.map(String) : []);
      const keep = params.keepTabId ? String(params.keepTabId) : "";
      const targets = conv.tabs.filter(t => ids.has(t.tabId) && t.tabId !== keep);
      const closedTabIds = [];
      for (const target of targets) {
        destroyTab(conv, target);
        closedTabIds.push(target.tabId);
      }
      if (!conv.tabs.length) {
        return runAction("close_window", { conversationId:conv.id });
      }
      if (!conv.tabs.some(t => t.tabId === conv.activeTabId)) {
        conv.activeTabId = (keep && conv.tabs.some(t => t.tabId === keep)) ? keep : conv.tabs[conv.tabs.length - 1].tabId;
      }
      if (hostState.conversationId === conv.id && hostState.visible && !hostState.occluded) applyHostMount();
      else syncTabThrottling();
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, closedTabIds, window:serializeConversation(conv) };
    }
    if (action === "devtools") {
      if (wc.isDevToolsOpened?.()) wc.closeDevTools?.();
      else wc.openDevTools?.({ mode:"detach" });
      emitState(true);
      return { ok:true, devtoolsOpen:Boolean(wc.isDevToolsOpened?.()) };
    }
    if (action === "navigate") {
      const target = normalizeNavUrl(params.url);
      tab.loadError = null;
      tab.failedLoad = false;
      tab.unresponsive = false;
      let navWc = wc;
      if (tab.crashed || wc.isCrashed?.()) {
        destroyTabViewOnly(tab);
        attachTabWebContents(conv, tab, "about:blank", { restoreHistory:false });
        navWc = tab.webContents;
        if (hostState.conversationId === conv.id && hostState.visible && !hostState.occluded && conv.activeTabId === tab.tabId) applyHostMount();
        else syncTabThrottling();
      } else {
        await viewport.ensureReady(tab, ensureDebugger, signal, { refresh:true });
      }
      if ((!tab.url || tab.url === "about:blank") && target !== "about:blank") {
        tab.pendingUrl = target;
        emitState(true);
      }
      try {
        await loadTabUrl(navWc, target, params.waitUntil || "load", params.timeoutMs, tab, signal);
      } catch (error) {
        if ((!tab.url || tab.url === "about:blank") && target !== "about:blank") tab.url = target;
        if (!tab.loadError && error?.code !== "ABORTED") {
          tab.loadError = { code:0, description:clip(error?.message || "Load failed", 240), url:clip(target, 1000) };
          tab.failedLoad = true;
        }
        emitState(true);
        throw error;
      } finally {
        tab.pendingUrl = "";
      }
      await viewport.ensureReady(tab, ensureDebugger, signal);
      tab.url = readableWcUrl(navWc, target);
      tab.title = navWc.getTitle?.() || tab.url;
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, url:tab.url, title:tab.title, tabId:tab.tabId, window:serializeConversation(conv) };
    }
    if (action === "back" || action === "forward") {
      await stepTabHistory(wc, tab, action, signal);
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, url:readableWcUrl(wc, tab.url), title:wc.getTitle?.() || tab.title, tabId:tab.tabId };
    }
    if (action === "reload") {
      if (wokeForAction) {
        await viewport.ensureReady(tab, ensureDebugger, signal);
        tab.url = readableWcUrl(wc, tab.url);
        tab.title = wc.getTitle?.() || tab.title;
        if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
        emitState(true);
        if (tab.loadError) throwIfLoadFailed("fail", tab.loadError, tab.url);
        return { ok:true, url:tab.url, title:tab.title, tabId:tab.tabId };
      }
      const currentWcUrl = readableWcUrl(wc, "");
      const targetUrl = (currentWcUrl && currentWcUrl !== "about:blank") ? currentWcUrl : (tab.url && tab.url !== "about:blank" ? tab.url : "");
      const needsFreshView = Boolean(tab.crashed || tab.unresponsive || wc.isCrashed?.());
      tab.loadError = null;
      tab.failedLoad = false;
      tab.unresponsive = false;
      let reloadWc = wc;
      if (needsFreshView && targetUrl) {
        destroyTabViewOnly(tab);
        attachTabWebContents(conv, tab, "about:blank", { restoreHistory:false });
        tab.url = targetUrl;
        reloadWc = tab.webContents;
        if (hostState.conversationId === conv.id && hostState.visible && !hostState.occluded && conv.activeTabId === tab.tabId) applyHostMount();
        else syncTabThrottling();
      } else {
        await viewport.ensureReady(tab, ensureDebugger, signal, { refresh:true });
      }
      try {
        if ((needsFreshView || !currentWcUrl || currentWcUrl === "about:blank") && targetUrl) {
          await loadTabUrl(reloadWc, normalizeNavUrl(targetUrl), params.waitUntil || "load", params.timeoutMs, tab, signal);
        } else {
          await reloadTab(reloadWc, targetUrl || tab.url, params.waitUntil || "load", params.timeoutMs, tab, signal);
        }
      } catch (error) {
        if (!tab.loadError && error?.code === "NAVIGATION_FAILED") {
          tab.loadError = { code:0, description:clip(error.message || "Load failed", 240), url:clip(targetUrl || tab.url, 1000) };
          tab.failedLoad = true;
        }
        if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
        emitState(true);
        throw error;
      }
      await viewport.ensureReady(tab, ensureDebugger, signal);
      tab.url = readableWcUrl(reloadWc, tab.url);
      tab.title = reloadWc.getTitle?.() || tab.title;
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, url:tab.url, title:tab.title, tabId:tab.tabId, ...(needsFreshView && targetUrl ? { recovered:true } : {}) };
    }
    if (action === "snapshot") {
      const maxChars = Number(params.maxChars) || 16000;
      const timeoutMs = Number(params.timeoutMs) || 15000;
      if (await ensureDebugger(tab, signal)) {
        try {
          const ax = await cdpSend(wc, "Accessibility.getFullAXTree", {}, timeoutMs, signal);
          const formatted = formatAccessibilitySnapshot(ax?.nodes || [], {
            url:readableWcUrl(wc, tab.url),
            title:wc.getTitle?.() || tab.title,
            maxChars,
          });
          tab.refs = formatted.refs;
          return {
            ok:true,
            url:readableWcUrl(wc, tab.url),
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
      const dom = await execJs(wc, domSnapshotScript({ maxChars }), true, timeoutMs, signal);
      tab.refs = dom?.refs || {};
      return {
        ok:true,
        url:dom?.url || readableWcUrl(wc, tab.url),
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
      const bytes = await captureTabScreenshot(tab, { ensureDebugger, selector:params.selector || "", fullPage:Boolean(params.fullPage), timeoutMs:params.timeoutMs, signal });
      return { ok:true, pngBytes:bytes, url:readableWcUrl(wc, tab.url), title:wc.getTitle?.() || tab.title, tabId:tab.tabId };
    }
    const guardInput = async (point, key) => {
      if (!await ensureDebugger(tab, signal)) throw draftRefusal();
      await checkDraftInput((method, args) => cdpSend(wc, method, args, 8000, signal), point, key);
    };
    if (action === "click" || action === "dblclick" || action === "hover") {
      const target = await resolveElementCenter(tab, params, signal);
      const button = ["left", "right", "middle"].includes(params.button) ? params.button : "left";
      const clicks = action === "dblclick" ? 2 : 1;
      const hasCdp = await ensureDebugger(tab, signal);
      let fieldFocused = false;
      await withSyntheticInput(tab, { emulateFocus:hasCdp && action !== "hover", keepMainFocus }, async () => {
        if (hasCdp) {
          if (action === "hover") {
            const move = cdpSend(wc, "Input.dispatchMouseEvent", { type:"mouseMoved", x:target.x, y:target.y }, 8000, signal);
            if (mountedView !== tab.view) viewport.flushOffscreenFrame(tab, signal);
            await move;
          } else {
            for (let c = 1; c <= clicks; c++) {
              if (params.draft) await guardInput(target, params.key);
              if (c === 1) {
                cdpFire(wc, "Input.dispatchMouseEvent", { type:"mouseMoved", x:target.x, y:target.y }, signal);
                if (mountedView !== tab.view) viewport.flushOffscreenFrame(tab, signal);
              }
              await cdpSend(wc, "Input.dispatchMouseEvent", { type:"mousePressed", x:target.x, y:target.y, button, clickCount:c }, 8000, signal);
              await cdpSend(wc, "Input.dispatchMouseEvent", { type:"mouseReleased", x:target.x, y:target.y, button, clickCount:c }, 8000, signal);
            }
          }
        } else {
          if (params.draft && action !== "hover") throw draftRefusal();
          wc.sendInputEvent?.({ type:"mouseMove", x:Math.round(target.x), y:Math.round(target.y) });
          if (action !== "hover") {
            wc.sendInputEvent?.({ type:"mouseDown", x:Math.round(target.x), y:Math.round(target.y), button, clickCount:clicks });
            wc.sendInputEvent?.({ type:"mouseUp", x:Math.round(target.x), y:Math.round(target.y), button, clickCount:clicks });
          }
        }
        if (action !== "hover") fieldFocused = await execJs(wc, FOCUSED_FIELD_PROBE_SCRIPT, true, 3000, signal).then(v => v === true, () => false);
      });
      const keyboard = fieldFocused && giveFocusToField(win, tab);
      emitState();
      return { ok:true, action, x:Math.round(target.x), y:Math.round(target.y), url:readableWcUrl(wc, tab.url), ...(keyboard ? { keyboard:"browser" } : {}) };
    }
    if (action === "fill" || action === "type") {
      const text = String(params.text !== undefined ? params.text : params.value ?? "");
      if (params.ref || params.selector) {
        const target = await resolveElementCenter(tab, params, signal);
        if (params.draft) await guardInput(target);
        if (await ensureDebugger(tab, signal)) {
          await withSyntheticInput(tab, { emulateFocus:true, keepMainFocus }, async () => {
            await cdpSend(wc, "Input.dispatchMouseEvent", { type:"mousePressed", x:target.x, y:target.y, button:"left", clickCount:1 }, 8000, signal);
            await cdpSend(wc, "Input.dispatchMouseEvent", { type:"mouseReleased", x:target.x, y:target.y, button:"left", clickCount:1 }, 8000, signal);
            if (action === "fill") {
              // Use CDP editing command selectAll (works across macOS/Windows/Linux regardless of menu accelerators).
              await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyDown", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2, commands:["selectAll"] }, 8000, signal);
              await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyUp", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2 }, 8000, signal);
              await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyDown", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, 8000, signal);
              await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyUp", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, 8000, signal);
            }
            if (text) await cdpSend(wc, "Input.insertText", { text }, 8000, signal);
            if (params.submit) {
              await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r" }, 8000, signal);
              await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 }, 8000, signal);
            }
          });
          return { ok:true, action, length:text.length };
        }
      }
      // Fallback: direct DOM fill or insertText on focused element
      const query = params.selector || (params.ref ? `[data-penecho-ref="${String(params.ref).replace(/"/g, '\\"')}"]` : "");
      if (query) {
        const ok = await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, () => execJs(wc, `(() => {
          const el = document.querySelector(${JSON.stringify(query)});
          if (!el) return false;
          el.focus();
          const t = ${JSON.stringify(text)};
          if ('value' in el) el.value = ${action === "fill" ? "t" : "String(el.value || '') + t"};
          else if (el.isContentEditable) el.textContent = ${action === "fill" ? "t" : "String(el.textContent || '') + t"};
          el.dispatchEvent(new Event('input', { bubbles:true }));
          el.dispatchEvent(new Event('change', { bubbles:true }));
          return true;
        })()`, true, 10000, signal));
        if (!ok) throw browserError("NOT_FOUND", `Element not found (${params.ref || params.selector}).`, 404);
      } else if (await ensureDebugger(tab, signal)) {
        await withSyntheticInput(tab, { emulateFocus:true, keepMainFocus }, async () => {
          if (action === "fill") {
            await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyDown", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2, commands:["selectAll"] }, 8000, signal);
            await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyUp", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2 }, 8000, signal);
            await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyDown", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, 8000, signal);
            await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyUp", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, 8000, signal);
          }
          if (text) await cdpSend(wc, "Input.insertText", { text }, 8000, signal);
        });
      }
      if (params.submit) await runAction("press", { conversationId:conv.id, tabId:tab.tabId, key:"Enter" }, { signal });
      return { ok:true, action, length:text.length };
    }
    if (action === "press") {
      const key = String(params.key || "");
      if (!key) throw browserError("BAD_ARGUMENT", "press requires a key.");
      if (params.ref || params.selector) await runAction("click", { conversationId:conv.id, tabId:tab.tabId, ref:params.ref, selector:params.selector, draft:params.draft, key }, { signal });
      if (params.draft) await guardInput(null, key);
      const parts = key.split("+"), main = parts.pop();
      const normMod = p => ({ alt:"alt", opt:"alt", option:"alt", control:"control", ctrl:"control", meta:"meta", cmd:"meta", command:"meta", shift:"shift" }[p.toLowerCase()] || "");
      const mods = [...new Set(parts.map(normMod).filter(Boolean))];
      const hasCdp = await ensureDebugger(tab, signal);
      await withSyntheticInput(tab, { emulateFocus:hasCdp, keepMainFocus }, async () => {
        if (hasCdp) {
          const modifiers = mods.reduce((n, m) => n | ({ alt:1, control:2, meta:4, shift:8 }[m] || 0), 0);
          const cdpMap = { Enter:{ key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r" }, Tab:{ key:"Tab", code:"Tab", windowsVirtualKeyCode:9 }, Escape:{ key:"Escape", code:"Escape", windowsVirtualKeyCode:27 }, Backspace:{ key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, Delete:{ key:"Delete", code:"Delete", windowsVirtualKeyCode:46 }, Space:{ key:" ", code:"Space", windowsVirtualKeyCode:32, text:" " }, " ":{ key:" ", code:"Space", windowsVirtualKeyCode:32, text:" " }, ArrowUp:{ key:"ArrowUp", code:"ArrowUp", windowsVirtualKeyCode:38 }, ArrowDown:{ key:"ArrowDown", code:"ArrowDown", windowsVirtualKeyCode:40 }, ArrowLeft:{ key:"ArrowLeft", code:"ArrowLeft", windowsVirtualKeyCode:37 }, ArrowRight:{ key:"ArrowRight", code:"ArrowRight", windowsVirtualKeyCode:39 } };
          const detail = cdpMap[main] || { key:main, code:main.length === 1 ? `Key${main.toUpperCase()}` : main, ...(main.length === 1 ? { text:main } : {}) };
          await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyDown", modifiers, ...detail }, 8000, signal);
          await cdpSend(wc, "Input.dispatchKeyEvent", { type:"keyUp", modifiers, ...detail, text:undefined }, 8000, signal);
        } else {
          const map = { Enter:"Return", Tab:"Tab", Escape:"Escape", Backspace:"Backspace", Delete:"Delete", Space:"Space", " ":"Space", ArrowUp:"Up", ArrowDown:"Down", ArrowLeft:"Left", ArrowRight:"Right" };
          const keyCode = map[main] || main;
          wc.sendInputEvent?.({ type:"keyDown", keyCode, modifiers:mods });
          if (main === "Space" || main === " ") wc.sendInputEvent?.({ type:"char", keyCode:" ", modifiers:mods });
          else if (main.length === 1) wc.sendInputEvent?.({ type:"char", keyCode:main, modifiers:mods });
          wc.sendInputEvent?.({ type:"keyUp", keyCode, modifiers:mods });
        }
      });
      return { ok:true, key };
    }
    if (action === "select") {
      if (!params.selector && !params.ref) throw browserError("BAD_ARGUMENT", "select requires ref or selector.");
      const wanted = Array.isArray(params.value) ? params.value.map(String) : [String(params.value ?? "")];
      // Support CDP Accessibility snapshot refs (backendDOMNodeId) directly before falling back to DOM selectors.
      const backendNodeId = params.ref ? tab.refs?.[params.ref]?.backendDOMNodeId : 0;
      if (backendNodeId && await ensureDebugger(tab, signal)) {
        try {
          const resolved = await cdpSend(wc, "DOM.resolveNode", { backendNodeId }, 8000, signal);
          const objectId = resolved?.object?.objectId;
          if (objectId) {
            try {
              const callRes = await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, () => cdpSend(wc, "Runtime.callFunctionOn", {
                objectId,
                functionDeclaration:`function(wanted) { if (!this || !this.options) return false; for (const o of this.options) o.selected = wanted.includes(o.value) || wanted.includes(o.text); this.dispatchEvent(new Event('input', { bubbles:true })); this.dispatchEvent(new Event('change', { bubbles:true })); return true; }`,
                arguments:[{ value:wanted }],
                returnByValue:true,
              }, 8000, signal));
              if (callRes?.result?.value) return { ok:true, value:params.value };
            } finally {
              await cdpSend(wc, "Runtime.releaseObject", { objectId }, 3000).catch(() => {});
            }
          }
        } catch { /* Fall through to DOM selector lookup. */ }
      }
      const query = params.selector || (params.ref ? `[data-penecho-ref="${String(params.ref).replace(/"/g, '\\"')}"]` : "");
      const ok = await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, () => execJs(wc, `(() => {
        const el = document.querySelector(${JSON.stringify(query)});
        if (!el || !el.options) return false;
        const wanted = ${JSON.stringify(wanted)};
        for (const o of el.options) o.selected = wanted.includes(o.value) || wanted.includes(o.text);
        el.dispatchEvent(new Event('input', { bubbles:true }));
        el.dispatchEvent(new Event('change', { bubbles:true }));
        return true;
      })()`, true, 10000, signal));
      if (!ok) throw browserError("NOT_FOUND", "Select element not found.", 404);
      return { ok:true, value:params.value };
    }
    if (action === "scroll") {
      const dx = Number(params.deltaX ?? params.x ?? 0) || 0;
      const dy = Number(params.deltaY ?? params.y ?? 400) || 0;
      await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, async () => {
        if (params.ref || params.selector) {
          await resolveElementCenter(tab, params, signal);
        } else {
          await execJs(wc, `window.scrollBy(${dx}, ${dy}); true`, true, 8000, signal);
        }
      });
      return { ok:true, x:dx, y:dy };
    }
    if (action === "upload") {
      const files = Array.isArray(params.files) ? params.files.map(String).filter(Boolean) : [];
      if (!files.length) throw browserError("BAD_ARGUMENT", "upload requires a non-empty files array.");
      if (!await ensureDebugger(tab, signal)) throw browserError("CDP_UNAVAILABLE", "Cannot upload files while DevTools debugger is detached.", 503);
      let backendNodeId = params.ref ? tab.refs?.[params.ref]?.backendDOMNodeId : 0;
      if (!backendNodeId && params.selector) {
        const doc = await cdpSend(wc, "DOM.getDocument", { depth:1 }, 8000, signal);
        const found = await cdpSend(wc, "DOM.querySelector", { nodeId:doc.root.nodeId, selector:params.selector }, 8000, signal);
        if (found?.nodeId) {
          const desc = await cdpSend(wc, "DOM.describeNode", { nodeId:found.nodeId }, 8000, signal);
          backendNodeId = desc?.node?.backendNodeId || 0;
        }
      }
      if (!backendNodeId) throw browserError("NOT_FOUND", "File input element not found.", 404);
      await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, () => cdpSend(wc, "DOM.setFileInputFiles", { backendNodeId, files }, 8000, signal));
      return { ok:true, files };
    }
    if (action === "eval") {
      const expr = String(params.expression !== undefined ? params.expression : params.script ?? "");
      if (!expr.trim()) throw browserError("BAD_ARGUMENT", "eval requires a non-empty expression.");
      try {
        const value = await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, () => execJs(wc, expr, true, Number(params.timeoutMs) || 15000, signal));
        return { ok:true, value };
      } catch (error) {
        if (error?.code === "TIMEOUT" || error?.code === "ABORTED") throw error;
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
      if (!await ensureDebugger(tab, signal)) throw browserError("CDP_UNAVAILABLE", "Cannot handle dialog without debugger.", 503);
      await withSyntheticInput(tab, { emulateFocus:false, keepMainFocus }, () => cdpSend(wc, "Page.handleJavaScriptDialog", {
        accept:params.accept !== false,
        ...(params.promptText !== undefined ? { promptText:String(params.promptText) } : {}),
      }, 8000, signal));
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
      if (keepMainFocus && mainOwnedFocus) restoreMainFocus(win);
      emitState(true);
      return { ok:true, removedCookies, url:wc.getURL?.() || tab.url, title:wc.getTitle?.() || tab.title, window:serializeConversation(conv) };
    }
    throw browserError("BAD_ACTION", `Unknown embedded browser action: ${action}`);
  }

  async function closeAll() {
    stopMaintenanceTimer();
    if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
    detachMountedView();
    // PenEcho may quit before the closes below finish: write the tabs down first.
    rememberOpenWindows();
    memory?.flush();
    for (const id of [...windows.keys()]) {
      await runAction("close_window", { conversationId:id }).catch(() => {});
    }
    memory?.flush();
  }

  return {
    runAction,
    syncHost,
    state:snapshotAllState,
    detachHost:detachMountedView,
    noteInputBox,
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
  UNSAVED_STATE_PROBE_SCRIPT,
  cleanChromeUserAgent,
  isGoogleAuthRejectedUrl,
  extractAuthTargetUrl,
  pickHandoffStartUrl,
};
