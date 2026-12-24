"use strict";
// Server-side interactive embedded browser workspace.
// - In PenEcho Desktop: delegates to apps/desktop/embedded-browser.js (Electron WebContentsView docked inside mainWindow) via DesktopLink.
// - In CLI / Web / Tests: runs a direct Chromium CDP backend with a shared PenEcho-instance profile (<stateDir>/browser-profile),
//   per-conversation independent windows/tabs, CDP off-the-record Incognito contexts, and zero headless SSRF proxy friction.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { fileURLToPath } = require("node:url");
const { checkDraftInput, draftRefusal, refusesDraftAction } = require("./browser-drafting.js");
const { WORKSPACE_ACTIONS, AGENT_MUTATING, UI_ONLY_ACTIONS, UI_IMMEDIATE_ACTIONS } = require("./browser-actions.js");
const DesktopLink = require("../../packages/platform/desktop-link.js");
const { CdpClient, browserError, saveScreenshot } = require("./browser-engine.js");
const { browserPath, browserArgs } = require("./page-picture.js");
const {
  formatAccessibilitySnapshot,
  domSnapshotScript,
  normalizeNavUrl,
  detectInstalledBrowsers,
  launchExternalBrowser,
  launchExternalIncognito,
} = require("./browser-ax.js");
const {
  authProfileDir,
  makeEphemeralAuthProfileDir,
  selectStaleGoogleRejectionCookies,
  cdpCookieToCdpParam,
  pickHandoffLandingUrl,
  startAuthHandoffSession,
} = require("./browser-auth-handoff.js");

const MAX_CONSOLE = 120;
const MAX_NETWORK = 80;
const DEFAULT_VIEWPORT = { width:1280, height:800 };

function clip(value, max = 2000) {
  const s = String(value ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

function pushBounded(list, item, max) {
  if (list.length >= max) list.shift();
  list.push(item);
}

function inside(child, parent) {
  return Boolean(child && parent) && (child === parent || child.startsWith(parent + path.sep));
}

function delay(ms, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(browserError("ABORTED", "The browser request was cancelled.", 499)); return; }
    const onAbort = () => { clearTimeout(timer); reject(browserError("ABORTED", "The browser request was cancelled.", 499)); };
    const timer = setTimeout(() => { signal?.removeEventListener?.("abort", onAbort); resolve(); }, Math.max(0, ms));
    timer.unref?.();
    signal?.addEventListener?.("abort", onAbort, { once:true });
  });
}

// Direct Chromium CDP backend for CLI/web/test mode (shared persistent profile at <stateDir>/browser-profile).
class ChromiumWorkspaceBackend {
  constructor({ stateDirectory, browserPathFn = browserPath, detectBrowsers = detectInstalledBrowsers, openExternalBrowser = launchExternalBrowser, openExternalIncognito = launchExternalIncognito, startAuthHandoff = startAuthHandoffSession } = {}) {
    this.stateDirectory = path.resolve(stateDirectory);
    this.profileDir = path.join(this.stateDirectory, "browser-profile");
    this.downloadsDir = path.join(this.stateDirectory, "browser-downloads");
    this.browserPathFn = browserPathFn;
    this.detectBrowsers = detectBrowsers;
    this.openExternalBrowser = openExternalBrowser;
    this.openExternalIncognito = openExternalIncognito;
    this.startAuthHandoff = startAuthHandoff;
    this.pool = null;
    this.starting = null;
    this.closed = false;
    this.windows = new Map(); // conversationId -> conv
    this.bySession = new Map(); // cdpSessionId -> { conv, tab }
    this.cachedBrowsers = null;
    this.cachedBrowsersAt = 0;
    this.activeSharedHandoffTab = null;
  }

  installedBrowsersCached() {
    const now = Date.now();
    if (!this.cachedBrowsers || now - this.cachedBrowsersAt > 60_000) {
      this.cachedBrowsers = this.detectBrowsers();
      this.cachedBrowsersAt = now;
    }
    return this.cachedBrowsers;
  }

  available() {
    try { return !this.closed && Boolean(this.browserPathFn()); } catch { return false; }
  }

  async ensurePool() {
    if (this.closed) throw browserError("BROWSER_CLOSED", "PenEcho's browser workspace is closed.", 503);
    if (this.pool) return this.pool;
    if (this.starting) return this.starting;
    const attempt = this.launch().then(pool => {
      if (this.starting === attempt) this.starting = null;
      return pool;
    }, err => {
      if (this.starting === attempt) this.starting = null;
      throw err;
    });
    this.starting = attempt;
    const pool = await attempt;
    if (this.closed) {
      await this.stopPool(pool);
      throw browserError("BROWSER_CLOSED", "PenEcho's browser workspace closed while starting.", 503);
    }
    this.pool = pool;
    return pool;
  }

  async launch() {
    const exe = this.browserPathFn();
    if (!exe) throw browserError("BROWSER_UNAVAILABLE", "No installed Chrome, Edge, Brave or Chromium browser was found.", 503);
    fs.mkdirSync(this.profileDir, { recursive:true, mode:0o700 });
    fs.mkdirSync(this.downloadsDir, { recursive:true, mode:0o700 });
    const args = [
      ...browserArgs(),
      "--headless=new",
      "--remote-debugging-port=0",
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${this.profileDir}`,
    ];
    const child = spawn(exe, args, { stdio:["ignore", "ignore", "pipe"], windowsHide:true });
    let stderr = "", settled = false, timer = null, client = null;
    const state = { child, client:null };
    const lost = () => {
      if (this.pool === state) this.pool = null;
      if (client) client.close();
      this.windows.clear();
      this.bySession.clear();
      try { child.kill("SIGTERM"); } catch { /* Already gone. */ }
    };
    child.once("error", lost);
    child.once("close", lost);
    try {
      const wsUrl = await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(browserError("BROWSER_UNAVAILABLE", "Chromium did not announce its debugging endpoint in time.", 503)), 15000);
        timer.unref?.();
        child.stderr.on("data", chunk => {
          stderr = (stderr + String(chunk)).slice(-65536);
          const m = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+)/i.exec(stderr);
          if (m && !settled) { settled = true; clearTimeout(timer); resolve(m[1]); }
        });
        child.once("error", err => { clearTimeout(timer); reject(err); });
        child.once("close", () => { if (!settled) { clearTimeout(timer); reject(browserError("BROWSER_UNAVAILABLE", `Chromium exited before it was ready${stderr ? `: ${stderr.slice(-400)}` : "."}`, 503)); } });
      });
      client = await CdpClient.connect(wsUrl);
      state.client = client;
      client.once("disconnect", lost);
      client.on("event", msg => this.onCdpEvent(msg));
      await client.send("Browser.setDownloadBehavior", { behavior:"allow", downloadPath:this.downloadsDir }, "", 5000).catch(() => {});
      return state;
    } catch (error) {
      lost();
      throw error;
    }
  }

  onCdpEvent(msg) {
    if (!msg.sessionId) return;
    const entry = this.bySession.get(msg.sessionId);
    if (!entry) return;
    const { tab } = entry;
    const p = msg.params || {};
    if (msg.method === "Page.javascriptDialogOpening") {
      tab.pendingDialog = { type:p.type || "alert", message:String(p.message || ""), defaultPrompt:String(p.defaultPrompt || "") };
    } else if (msg.method === "Page.javascriptDialogClosed") {
      tab.pendingDialog = null;
    } else if (msg.method === "Runtime.consoleAPICalled") {
      const text = (p.args || []).map(a => a?.value !== undefined ? String(a.value) : a?.description || a?.type || "").join(" ");
      pushBounded(tab.consoleLogs, { level:p.type || "log", text:clip(text, 2000), at:Date.now() }, MAX_CONSOLE);
    } else if (msg.method === "Runtime.exceptionThrown") {
      const d = p.exceptionDetails || {};
      pushBounded(tab.consoleLogs, { level:"error", text:clip(d.exception?.description || d.text || "Page error", 2000), at:Date.now() }, MAX_CONSOLE);
    } else if (msg.method === "Network.loadingFailed") {
      pushBounded(tab.networkErrors, { url:clip(p.request?.url || tab.url, 1000), error:clip(p.errorText || "Load failed", 500), at:Date.now() }, MAX_NETWORK);
    } else if (msg.method === "Page.frameNavigated" && !p.frame?.parentId) {
      tab.draftHandover = null;
      if (p.frame?.url) tab.url = p.frame.url;
    } else if (msg.method === "Page.navigatedWithinDocument") {
      if (p.url) tab.url = p.url;
    }
  }

  serializeHandoff(handoff) {
    if (!handoff) return null;
    return {
      id:handoff.id,
      browser:handoff.browser,
      name:handoff.name,
      targetUrl:handoff.targetUrl,
      startUrl:handoff.startUrl || handoff.targetUrl,
      startedAt:handoff.startedAt,
      status:handoff.status || "waiting",
    };
  }

  serializeTab(tab, activeTabId) {
    return {
      tabId:tab.tabId,
      url:tab.url || "about:blank",
      title:tab.title || tab.url || "New Tab",
      loading:Boolean(tab.loading),
      canGoBack:Boolean(tab.canGoBack),
      canGoForward:Boolean(tab.canGoForward),
      active:tab.tabId === activeTabId,
      favicon:"",
      devtoolsOpen:false,
      authHandoff:this.serializeHandoff(tab.authHandoff),
    };
  }

  serializeConversation(conv) {
    const active = conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0] || null;
    return {
      conversationId:conv.id,
      incognito:Boolean(conv.incognito),
      paused:Boolean(conv.paused),
      busy:Boolean(conv.busy),
      busyAction:conv.busyAction || "",
      draftHandover:active?.draftHandover || null,
      waitingForUser:conv.waitingForUser ? { ...conv.waitingForUser } : null,
      activeTabId:active?.tabId || "",
      url:active?.url || "about:blank",
      title:active?.title || "",
      loading:Boolean(active?.loading),
      canGoBack:Boolean(active?.canGoBack),
      canGoForward:Boolean(active?.canGoForward),
      tabs:conv.tabs.map(t => this.serializeTab(t, active?.tabId || "")),
      downloads:[],
      pendingDialog:active?.pendingDialog ? { type:active.pendingDialog.type, message:active.pendingDialog.message } : null,
      authHandoff:this.serializeHandoff(active?.authHandoff),
      createdAt:conv.createdAt,
      lastActivityAt:conv.lastActivityAt,
    };
  }

  snapshotAllState() {
    const installed = this.installedBrowsersCached();
    return {
      engine:"chromium-workspace",
      insideDesktop:false,
      profileDir:this.profileDir,
      installedBrowsers:installed.map(b => ({ id:b.id, name:b.name })),
      windows:[...this.windows.values()].map(c => this.serializeConversation(c)),
    };
  }

  async createTab(conv, url = "about:blank", { activate = true } = {}) {
    const pool = await this.ensurePool();
    const createParams = { url:"about:blank", ...(conv.browserContextId ? { browserContextId:conv.browserContextId } : {}) };
    const { targetId } = await pool.client.send("Target.createTarget", createParams, "", 15000);
    const { sessionId } = await pool.client.send("Target.attachToTarget", { targetId, flatten:true }, "", 10000);
    const tab = {
      tabId:crypto.randomUUID().slice(0, 12),
      targetId,
      sessionId,
      url:"about:blank",
      title:"New Tab",
      loading:false,
      canGoBack:false,
      canGoForward:false,
      consoleLogs:[],
      networkErrors:[],
      pendingDialog:null,
      authHandoff:null,
      refs:{},
    };
    this.bySession.set(sessionId, { conv, tab });
    for (const domain of ["Page", "Runtime", "Network", "DOM", "Accessibility"]) {
      await pool.client.send(`${domain}.enable`, {}, sessionId, 10000).catch(() => {});
    }
    await pool.client.send("Emulation.setDeviceMetricsOverride", { ...DEFAULT_VIEWPORT, deviceScaleFactor:1, mobile:false }, sessionId, 10000).catch(() => {});
    conv.tabs.push(tab);
    if (activate || !conv.activeTabId) conv.activeTabId = tab.tabId;
    if (url && url !== "about:blank") {
      await this.navigateTab(pool, tab, normalizeNavUrl(url), "load", 20000);
    }
    return tab;
  }

  async syncTabMeta(pool, tab) {
    const res = await pool.client.send("Runtime.evaluate", {
      expression:"({ url:location.href, title:document.title })",
      returnByValue:true,
    }, tab.sessionId, 5000).catch(() => null);
    if (res?.result?.value) {
      tab.url = String(res.result.value.url || tab.url);
      tab.title = String(res.result.value.title || tab.url);
    }
    const hist = await pool.client.send("Page.getNavigationHistory", {}, tab.sessionId, 5000).catch(() => null);
    if (hist && Array.isArray(hist.entries)) {
      tab.canGoBack = hist.currentIndex > 0;
      tab.canGoForward = hist.currentIndex >= 0 && hist.currentIndex < hist.entries.length - 1;
    }
  }

  async navigateTab(pool, tab, url, waitUntil = "load", timeoutMs = 20000) {
    const client = pool.client;
    const eventName = waitUntil === "domcontentloaded" ? "Page.domContentLoadedEventFired" : "Page.loadEventFired";
    tab.loading = true;
    let timer = null, settled = false, resolveWait;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.off("event", onEvent);
      resolveWait?.();
    };
    const onEvent = m => {
      if (m.sessionId !== tab.sessionId) return;
      if (m.method === eventName || m.method === "Page.navigatedWithinDocument") done();
    };
    const loaded = new Promise(resolve => { resolveWait = resolve; });
    timer = setTimeout(done, Math.max(500, Math.min(45000, Number(timeoutMs) || 20000)));
    timer.unref?.();
    client.on("event", onEvent);
    try {
      const nav = await client.send("Page.navigate", { url }, tab.sessionId, timeoutMs);
      if (nav.errorText) throw browserError("NAVIGATION_FAILED", nav.errorText, 502);
      if (nav.loaderId) await loaded;
      await this.syncTabMeta(pool, tab);
    } finally {
      done();
      tab.loading = false;
    }
  }

  async closeTabInternal(pool, conv, tab) {
    if (tab.authHandoff?.handle) {
      const h = tab.authHandoff.handle;
      tab.authHandoff = null;
      if (this.activeSharedHandoffTab === tab) this.activeSharedHandoffTab = null;
      await h.cancel?.().catch(() => {});
    }
    this.bySession.delete(tab.sessionId);
    const idx = conv.tabs.indexOf(tab);
    if (idx >= 0) conv.tabs.splice(idx, 1);
    if (pool?.client && !pool.client.closed) {
      await pool.client.send("Target.closeTarget", { targetId:tab.targetId }, "", 5000).catch(() => {});
    }
  }

  async getOrCreateConversation(conversationId, { incognito = false, url = "" } = {}) {
    const id = String(conversationId || "").trim();
    if (!id) throw browserError("BAD_CONVERSATION", "conversationId is required.");
    let conv = this.windows.get(id);
    if (conv) {
      conv.lastActivityAt = Date.now();
      return conv;
    }
    const pool = await this.ensurePool();
    let browserContextId = "";
    if (incognito) {
      const created = await pool.client.send("Target.createBrowserContext", { disposeOnDetach:false }, "", 10000);
      browserContextId = created.browserContextId;
    }
    conv = {
      id,
      incognito:Boolean(incognito),
      browserContextId,
      tabs:[],
      activeTabId:"",
      paused:false,
      busy:false,
      busyAction:"",
      waitingForUser:null,
      createdAt:Date.now(),
      lastActivityAt:Date.now(),
    };
    this.windows.set(id, conv);
    await this.createTab(conv, url || "about:blank", { activate:true });
    return conv;
  }

  resolveTab(conversationId, tabId = "") {
    const conv = this.windows.get(String(conversationId || ""));
    if (!conv) throw browserError("NO_WINDOW", "No embedded browser window is open for this conversation.", 404);
    const requested = String(tabId || "").trim();
    const tab = requested ? conv.tabs.find(t => t.tabId === requested) : (conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0]);
    if (!tab) throw browserError(requested ? "NOT_FOUND" : "NO_TAB", requested ? "Tab not found." : "No active tab in this conversation browser.", 404);
    return { conv, tab };
  }

  async resolveElementCenter(pool, tab, { ref = "", selector = "", x, y } = {}) {
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) return { x:Number(x), y:Number(y) };
    if (ref && tab.refs?.[ref]?.backendDOMNodeId) {
      const backendNodeId = tab.refs[ref].backendDOMNodeId;
      try {
        await pool.client.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, tab.sessionId, 5000).catch(() => {});
        const box = await pool.client.send("DOM.getBoxModel", { backendNodeId }, tab.sessionId, 5000);
        const q = box?.model?.content || box?.model?.border;
        if (Array.isArray(q) && q.length >= 8) {
          return { x:(q[0] + q[2] + q[4] + q[6]) / 4, y:(q[1] + q[3] + q[5] + q[7]) / 4, backendNodeId };
        }
      } catch { /* Fall through to DOM lookup. */ }
    }
    const query = selector || (ref ? `[data-penecho-ref="${String(ref).replace(/"/g, '\\"')}"]` : "");
    if (!query) throw browserError("BAD_TARGET", "Provide ref, selector, or x/y coordinates.");
    const res = await pool.client.send("Runtime.evaluate", {
      expression:`(() => { const el = document.querySelector(${JSON.stringify(query)}); if (!el) return null; el.scrollIntoView({ block:"center", inline:"center" }); const r = el.getBoundingClientRect(); return { x:r.left + r.width / 2, y:r.top + r.height / 2 }; })()`,
      returnByValue:true,
    }, tab.sessionId, 8000);
    const pt = res?.result?.value;
    if (!pt) throw browserError("NOT_FOUND", `Element not found (${ref || selector}).`, 404);
    return pt;
  }

  async runAction(action, params = {}) {
    const convId = String(params.conversationId || "").trim();
    if (action === "status" || action === "windows") return { ok:true, ...this.snapshotAllState() };
    // Recent pages are kept only by PenEcho Desktop's own browser.
    if (action === "recent") return { ok:true, items:[] };
    if (action === "forget_recent") return { ok:true, removed:false };
    if (action === "clear_recent") return { ok:true, cleared:0 };
    if (action === "open-incognito") return this.openExternalIncognito({ browser:params.browser || "auto", url:params.url || "" });
    if (action === "open-external" || action === "open_external") {
      const rawUrl = String(params.url || "").trim();
      if (!/^https?:/i.test(rawUrl)) throw browserError("BAD_URL", "An http(s) URL is required to open in an external browser.");
      return this.openExternalBrowser({ browser:params.browser || "auto", url:rawUrl, incognito:false });
    }
    if (action === "clear-profile") {
      if (this.activeSharedHandoffTab?.authHandoff?.handle) {
        const activeTab = this.activeSharedHandoffTab;
        const h = activeTab.authHandoff.handle;
        activeTab.authHandoff = null;
        this.activeSharedHandoffTab = null;
        await h.cancel?.().catch(() => {});
      }
      if (this.pool?.client && !this.pool.client.closed) {
        const normalTabs = [...this.windows.values()].filter(c => !c.incognito).flatMap(c => c.tabs);
        if (normalTabs.length) {
          const primary = normalTabs[0];
          await this.pool.client.send("Network.clearBrowserCookies", {}, primary.sessionId, 5000).catch(() => {});
          await this.pool.client.send("Network.clearBrowserCache", {}, primary.sessionId, 5000).catch(() => {});
          await this.pool.client.send("Storage.clearDataForOrigin", { origin:"*", storageTypes:"all" }, primary.sessionId, 5000).catch(() => {});
          const seenOrigins = new Set();
          for (const t of normalTabs) {
            const originRes = await this.pool.client.send("Runtime.evaluate", { expression:"location.origin", returnByValue:true }, t.sessionId, 3000).catch(() => null);
            const origin = originRes?.result?.value;
            if (origin && /^https?:/i.test(origin) && !seenOrigins.has(origin)) {
              seenOrigins.add(origin);
              await this.pool.client.send("Storage.clearDataForOrigin", { origin, storageTypes:"all" }, t.sessionId, 5000).catch(() => {});
            }
          }
        } else {
          await this.stopPool(this.pool);
          this.pool = null;
          await fs.promises.rm(this.profileDir, { recursive:true, force:true }).catch(() => {});
        }
      } else {
        await fs.promises.rm(this.profileDir, { recursive:true, force:true }).catch(() => {});
      }
      await fs.promises.rm(authProfileDir(this.stateDirectory), { recursive:true, force:true }).catch(() => {});
      return { ok:true, cleared:true };
    }
    if (action === "close-all") {
      for (const id of [...this.windows.keys()]) await this.runAction("close_window", { conversationId:id });
      return { ok:true, closedAll:true };
    }
    if (action === "open") {
      let existing = this.windows.get(convId);
      if (existing && params.incognito !== undefined && Boolean(params.incognito) !== existing.incognito && params.replace) {
        await this.runAction("close_window", { conversationId:convId });
        existing = null;
      }
      const conv = await this.getOrCreateConversation(convId, { incognito:Boolean(params.incognito), url:params.url || "" });
      if (existing && params.url) {
        const pool = await this.ensurePool();
        const tab = conv.tabs.find(t => t.tabId === conv.activeTabId) || conv.tabs[0];
        await this.navigateTab(pool, tab, normalizeNavUrl(params.url), params.waitUntil || "load", params.timeoutMs);
      }
      return { ok:true, window:this.serializeConversation(conv) };
    }
    if (action === "transfer") {
      const fromId = String(params.fromConversationId || params.from || convId || "").trim();
      const toId = String(params.toConversationId || params.to || "").trim();
      if (!fromId || !toId) throw browserError("BAD_CONVERSATION", "transfer requires fromConversationId and toConversationId.");
      if (fromId === toId) {
        const same = this.windows.get(fromId);
        return { ok:true, transferred:Boolean(same), fromConversationId:fromId, toConversationId:toId, ...(same ? { window:this.serializeConversation(same) } : {}) };
      }
      const conv = this.windows.get(fromId);
      if (!conv) return { ok:true, transferred:false, fromConversationId:fromId, toConversationId:toId };
      if (this.windows.has(toId)) {
        if (!params.replace) {
          throw browserError("DESTINATION_EXISTS", "A browser window is already open for the destination conversation.", 409);
        }
        await this.runAction("close_window", { conversationId:toId });
      }
      this.windows.delete(fromId);
      conv.id = toId;
      conv.lastActivityAt = Date.now();
      this.windows.set(toId, conv);
      return { ok:true, transferred:true, fromConversationId:fromId, toConversationId:toId, window:this.serializeConversation(conv) };
    }
    if (action === "sleep_window" || action === "sleep_others" || action === "sleep_inactive") {
      return { ok:true, slept:0 };
    }
    if (action === "close_window") {
      const conv = this.windows.get(convId);
      if (!conv) return { ok:true, closed:false };
      this.windows.delete(convId);
      const pool = this.pool;
      for (const tab of [...conv.tabs]) await this.closeTabInternal(pool, conv, tab);
      if (conv.browserContextId && pool?.client && !pool.client.closed) {
        await pool.client.send("Target.disposeBrowserContext", { browserContextId:conv.browserContextId }, "", 5000).catch(() => {});
      }
      return { ok:true, closed:true, conversationId:convId };
    }
    if (action === "pause" || action === "resume") {
      const conv = this.windows.get(convId);
      if (!conv) throw browserError("NO_WINDOW", "No embedded browser window is open for this conversation.", 404);
      conv.paused = action === "pause";
      return { ok:true, paused:conv.paused, window:this.serializeConversation(conv) };
    }
    if (action === "set-busy") {
      const conv = this.windows.get(convId);
      if (conv) { conv.busy = Boolean(params.busy); conv.busyAction = params.busy ? String(params.label || "") : ""; }
      return { ok:true };
    }
    if (action === "set-waiting") {
      const conv = this.windows.get(convId);
      if (conv) conv.waitingForUser = params.reason ? { reason:String(params.reason), startedAt:Date.now() } : null;
      return { ok:true };
    }

    if (!this.windows.has(convId) && ["navigate", "new_tab", "snapshot", "screenshot"].includes(action)) {
      await this.getOrCreateConversation(convId, { incognito:Boolean(params.incognito) });
    }
    const { conv, tab } = this.resolveTab(convId, params.tabId);
    const pool = await this.ensurePool();
    conv.lastActivityAt = Date.now();
    const guardInput = (point, key) => checkDraftInput((method, args) => pool.client.send(method, args, tab.sessionId, 5000), point, key);

    if (action === "hand_over" || action === "dismiss_hand_over") {
      tab.draftHandover = action === "hand_over" ? { message:String(params.message ?? "").slice(0, 500) } : null;
      return { ok:true, tabId:tab.tabId, draftHandover:tab.draftHandover };
    }
    if (action === "tabs") return { ok:true, tabs:conv.tabs.map(t => this.serializeTab(t, conv.activeTabId)), activeTabId:conv.activeTabId };
    if (action === "new_tab") {
      const created = await this.createTab(conv, params.url || "about:blank", { activate:params.activate !== false });
      return { ok:true, tab:this.serializeTab(created, conv.activeTabId), window:this.serializeConversation(conv) };
    }
    if (action === "switch_tab") {
      const target = conv.tabs.find(t => t.tabId === params.tabId);
      if (!target) throw browserError("NOT_FOUND", "Tab not found.", 404);
      conv.activeTabId = target.tabId;
      return { ok:true, tab:this.serializeTab(target, conv.activeTabId), window:this.serializeConversation(conv) };
    }
    if (action === "close_tab") {
      const target = tab;
      await this.closeTabInternal(pool, conv, target);
      if (!conv.tabs.length) return this.runAction("close_window", { conversationId:conv.id });
      if (conv.activeTabId === target.tabId) conv.activeTabId = conv.tabs[conv.tabs.length - 1].tabId;
      return { ok:true, closedTabId:target.tabId, window:this.serializeConversation(conv) };
    }
    if (action === "close_tabs") {
      const ids = new Set(Array.isArray(params.tabIds) ? params.tabIds.map(String) : []);
      const keep = params.keepTabId ? String(params.keepTabId) : "";
      const targets = conv.tabs.filter(t => ids.has(t.tabId) && t.tabId !== keep);
      const closedTabIds = [];
      for (const target of targets) {
        await this.closeTabInternal(pool, conv, target);
        closedTabIds.push(target.tabId);
      }
      if (!conv.tabs.length) return this.runAction("close_window", { conversationId:conv.id });
      if (!conv.tabs.some(t => t.tabId === conv.activeTabId)) {
        conv.activeTabId = (keep && conv.tabs.some(t => t.tabId === keep)) ? keep : conv.tabs[conv.tabs.length - 1].tabId;
      }
      return { ok:true, closedTabIds, window:this.serializeConversation(conv) };
    }
    if (action === "devtools") return { ok:true, devtoolsOpen:false };
    if (action === "navigate") {
      await this.navigateTab(pool, tab, normalizeNavUrl(params.url), params.waitUntil || "load", params.timeoutMs);
      return { ok:true, url:tab.url, title:tab.title, tabId:tab.tabId, window:this.serializeConversation(conv) };
    }
    if (action === "back" || action === "forward") {
      const hist = await pool.client.send("Page.getNavigationHistory", {}, tab.sessionId, 5000);
      const nextIdx = hist.currentIndex + (action === "back" ? -1 : 1);
      const targetEntry = hist.entries?.[nextIdx];
      if (targetEntry) {
        await pool.client.send("Page.navigateToHistoryEntry", { entryId:targetEntry.id }, tab.sessionId, 10000);
        await delay(250);
        await this.syncTabMeta(pool, tab);
      }
      return { ok:true, url:tab.url, title:tab.title };
    }
    if (action === "reload") {
      await pool.client.send("Page.reload", {}, tab.sessionId, 15000);
      await delay(300);
      await this.syncTabMeta(pool, tab);
      return { ok:true, url:tab.url, title:tab.title };
    }
    if (action === "snapshot") {
      await this.syncTabMeta(pool, tab);
      const maxChars = Number(params.maxChars) || 16000;
      const ax = await pool.client.send("Accessibility.getFullAXTree", {}, tab.sessionId, 15000).catch(() => null);
      if (ax?.nodes?.length) {
        const formatted = formatAccessibilitySnapshot(ax.nodes, { url:tab.url, title:tab.title, maxChars });
        tab.refs = formatted.refs;
        return {
          ok:true, url:tab.url, title:tab.title, tabId:tab.tabId, incognito:conv.incognito,
          snapshot:formatted.snapshot, refCount:formatted.refCount, truncated:formatted.truncated,
          tabs:conv.tabs.map(t => this.serializeTab(t, conv.activeTabId)),
          pendingDialog:tab.pendingDialog,
        };
      }
      const domRes = await pool.client.send("Runtime.evaluate", { expression:domSnapshotScript({ maxChars }), returnByValue:true }, tab.sessionId, 10000);
      const dom = domRes?.result?.value || {};
      tab.refs = dom.refs || {};
      return {
        ok:true, url:dom.url || tab.url, title:dom.title || tab.title, tabId:tab.tabId, incognito:conv.incognito,
        snapshot:dom.snapshot || "", refCount:dom.refCount || 0, truncated:Boolean(dom.truncated),
        tabs:conv.tabs.map(t => this.serializeTab(t, conv.activeTabId)),
        pendingDialog:tab.pendingDialog,
      };
    }
    if (action === "screenshot") {
      await this.syncTabMeta(pool, tab);
      let clipRect;
      if (params.selector) {
        const rectRes = await pool.client.send("Runtime.evaluate", {
          expression:`(() => { const e = document.querySelector(${JSON.stringify(params.selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x:b.x + scrollX, y:b.y + scrollY, width:b.width, height:b.height, scale:1 }; })()`,
          returnByValue:true,
        }, tab.sessionId, 5000).catch(() => null);
        const r = rectRes?.result?.value;
        if (r && r.width > 0 && r.height > 0) clipRect = r;
      }
      const res = await pool.client.send("Page.captureScreenshot", {
        format:"png", fromSurface:true, captureBeyondViewport:Boolean(params.fullPage || clipRect),
        ...(clipRect ? { clip:clipRect } : {}),
      }, tab.sessionId, 20000);
      const bytes = Buffer.from(res?.data || "", "base64");
      return { ok:true, pngBytes:bytes, url:tab.url, title:tab.title, tabId:tab.tabId };
    }
    if (action === "click" || action === "dblclick" || action === "hover") {
      const pt = await this.resolveElementCenter(pool, tab, params);
      const button = ["left", "right", "middle"].includes(params.button) ? params.button : "left";
      const clicks = action === "dblclick" ? 2 : 1;
      await pool.client.send("Input.dispatchMouseEvent", { type:"mouseMoved", x:pt.x, y:pt.y }, tab.sessionId, 5000);
      if (action !== "hover") {
        for (let c = 1; c <= clicks; c++) {
          if (params.draft) await guardInput(pt, params.key);
          await pool.client.send("Input.dispatchMouseEvent", { type:"mousePressed", x:pt.x, y:pt.y, button, clickCount:c }, tab.sessionId, 5000);
          await pool.client.send("Input.dispatchMouseEvent", { type:"mouseReleased", x:pt.x, y:pt.y, button, clickCount:c }, tab.sessionId, 5000);
        }
      }
      await delay(80);
      await this.syncTabMeta(pool, tab);
      return { ok:true, action, x:Math.round(pt.x), y:Math.round(pt.y), url:tab.url };
    }
    if (action === "fill" || action === "type") {
      const text = String(params.text !== undefined ? params.text : params.value ?? "");
      if (params.ref || params.selector) {
        const pt = await this.resolveElementCenter(pool, tab, params);
        if (params.draft) await guardInput(pt);
        await pool.client.send("Input.dispatchMouseEvent", { type:"mousePressed", x:pt.x, y:pt.y, button:"left", clickCount:1 }, tab.sessionId, 5000);
        await pool.client.send("Input.dispatchMouseEvent", { type:"mouseReleased", x:pt.x, y:pt.y, button:"left", clickCount:1 }, tab.sessionId, 5000);
      }
      if (action === "fill") {
        // Select existing text via CDP editing command + Backspace so controlled inputs (React/Vue) update cleanly.
        await pool.client.send("Input.dispatchKeyEvent", { type:"keyDown", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2, commands:["selectAll"] }, tab.sessionId, 5000).catch(() => {});
        await pool.client.send("Input.dispatchKeyEvent", { type:"keyUp", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:process.platform === "darwin" ? 4 : 2 }, tab.sessionId, 5000).catch(() => {});
        await pool.client.send("Input.dispatchKeyEvent", { type:"keyDown", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, tab.sessionId, 5000).catch(() => {});
        await pool.client.send("Input.dispatchKeyEvent", { type:"keyUp", key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, tab.sessionId, 5000).catch(() => {});
      }
      if (text) await pool.client.send("Input.insertText", { text }, tab.sessionId, 5000);
      if (params.submit) await this.runAction("press", { conversationId:conv.id, tabId:tab.tabId, key:"Enter" });
      return { ok:true, action, length:text.length };
    }
    if (action === "press") {
      const key = String(params.key || "");
      if (!key) throw browserError("BAD_ARGUMENT", "press requires a key.");
      if (params.ref || params.selector) await this.runAction("click", { conversationId:conv.id, tabId:tab.tabId, ref:params.ref, selector:params.selector, draft:params.draft, key });
      if (params.draft) await guardInput(null, key);
      const parts = key.split("+"), main = parts.pop();
      const modifiers = parts.reduce((n, p) => n | ({ alt:1, opt:1, option:1, control:2, ctrl:2, meta:4, cmd:4, command:4, shift:8 }[p.toLowerCase()] || 0), 0);
      const map = { Enter:{ key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r" }, Tab:{ key:"Tab", code:"Tab", windowsVirtualKeyCode:9 }, Escape:{ key:"Escape", code:"Escape", windowsVirtualKeyCode:27 }, Backspace:{ key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8 }, Delete:{ key:"Delete", code:"Delete", windowsVirtualKeyCode:46 }, Space:{ key:" ", code:"Space", windowsVirtualKeyCode:32, text:" " }, " ":{ key:" ", code:"Space", windowsVirtualKeyCode:32, text:" " }, ArrowUp:{ key:"ArrowUp", code:"ArrowUp", windowsVirtualKeyCode:38 }, ArrowDown:{ key:"ArrowDown", code:"ArrowDown", windowsVirtualKeyCode:40 }, ArrowLeft:{ key:"ArrowLeft", code:"ArrowLeft", windowsVirtualKeyCode:37 }, ArrowRight:{ key:"ArrowRight", code:"ArrowRight", windowsVirtualKeyCode:39 } };
      const detail = map[main] || { key:main, code:main.length === 1 ? `Key${main.toUpperCase()}` : main, ...(main.length === 1 ? { text:main } : {}) };
      await pool.client.send("Input.dispatchKeyEvent", { type:"keyDown", modifiers, ...detail }, tab.sessionId, 5000);
      await pool.client.send("Input.dispatchKeyEvent", { type:"keyUp", modifiers, ...detail, text:undefined }, tab.sessionId, 5000);
      return { ok:true, key };
    }
    if (action === "select") {
      if (!params.selector && !params.ref) throw browserError("BAD_ARGUMENT", "select requires ref or selector.");
      const wanted = Array.isArray(params.value) ? params.value.map(String) : [String(params.value ?? "")];
      // Support CDP Accessibility snapshot refs (backendDOMNodeId) directly before falling back to DOM selectors.
      const backendNodeId = params.ref ? tab.refs?.[params.ref]?.backendDOMNodeId : 0;
      if (backendNodeId) {
        try {
          const resolved = await pool.client.send("DOM.resolveNode", { backendNodeId }, tab.sessionId, 5000);
          const objectId = resolved?.object?.objectId;
          if (objectId) {
            try {
              const callRes = await pool.client.send("Runtime.callFunctionOn", {
                objectId,
                functionDeclaration:`function(wanted) { if (!this || !this.options) return false; for (const o of this.options) o.selected = wanted.includes(o.value) || wanted.includes(o.text); this.dispatchEvent(new Event('input', { bubbles:true })); this.dispatchEvent(new Event('change', { bubbles:true })); return true; }`,
                arguments:[{ value:wanted }],
                returnByValue:true,
              }, tab.sessionId, 5000);
              if (callRes?.result?.value) return { ok:true, value:params.value };
            } finally {
              await pool.client.send("Runtime.releaseObject", { objectId }, tab.sessionId, 3000).catch(() => {});
            }
          }
        } catch { /* Fall through to DOM selector lookup. */ }
      }
      const query = params.selector || (params.ref ? `[data-penecho-ref="${String(params.ref).replace(/"/g, '\\"')}"]` : "");
      const res = await pool.client.send("Runtime.evaluate", {
        expression:`(() => { const el = document.querySelector(${JSON.stringify(query)}); if (!el || !el.options) return false; const w = ${JSON.stringify(wanted)}; for (const o of el.options) o.selected = w.includes(o.value) || w.includes(o.text); el.dispatchEvent(new Event('input', { bubbles:true })); el.dispatchEvent(new Event('change', { bubbles:true })); return true; })()`,
        returnByValue:true,
      }, tab.sessionId, 5000);
      if (!res?.result?.value) throw browserError("NOT_FOUND", "Select element not found.", 404);
      return { ok:true, value:params.value };
    }
    if (action === "scroll") {
      const dx = Number(params.deltaX ?? params.x ?? 0) || 0;
      const dy = Number(params.deltaY ?? params.y ?? 400) || 0;
      if (params.ref || params.selector) await this.resolveElementCenter(pool, tab, params);
      else await pool.client.send("Runtime.evaluate", { expression:`window.scrollBy(${dx}, ${dy}); true` }, tab.sessionId, 5000);
      return { ok:true, x:dx, y:dy };
    }
    if (action === "upload") {
      const files = Array.isArray(params.files) ? params.files.map(String).filter(Boolean) : [];
      if (!files.length) throw browserError("BAD_ARGUMENT", "upload requires a non-empty files array.");
      let backendNodeId = params.ref ? tab.refs?.[params.ref]?.backendDOMNodeId : 0;
      if (!backendNodeId && params.selector) {
        const doc = await pool.client.send("DOM.getDocument", { depth:1 }, tab.sessionId, 5000);
        const found = await pool.client.send("DOM.querySelector", { nodeId:doc.root.nodeId, selector:params.selector }, tab.sessionId, 5000);
        if (found?.nodeId) {
          const desc = await pool.client.send("DOM.describeNode", { nodeId:found.nodeId }, tab.sessionId, 5000);
          backendNodeId = desc?.node?.backendNodeId || 0;
        }
      }
      if (!backendNodeId) throw browserError("NOT_FOUND", "File input element not found.", 404);
      await pool.client.send("DOM.setFileInputFiles", { backendNodeId, files }, tab.sessionId, 5000);
      return { ok:true, files };
    }
    if (action === "eval") {
      const expr = String(params.expression !== undefined ? params.expression : params.script ?? "");
      if (!expr.trim()) throw browserError("BAD_ARGUMENT", "eval requires a non-empty expression.");
      const res = await pool.client.send("Runtime.evaluate", { expression:expr, awaitPromise:true, returnByValue:true, userGesture:true }, tab.sessionId, 15000);
      if (res.exceptionDetails) throw browserError("EVAL_FAILED", res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Expression failed.");
      return { ok:true, value:res.result?.value };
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
      await pool.client.send("Page.handleJavaScriptDialog", {
        accept:params.accept !== false,
        ...(params.promptText !== undefined ? { promptText:String(params.promptText) } : {}),
      }, tab.sessionId, 5000);
      tab.pendingDialog = null;
      return { ok:true };
    }
    if (action === "auth_handoff" || action === "auth-handoff") {
      const rawTarget = String(params.url || tab.url || "").trim();
      const targetUrl = /^https?:/i.test(rawTarget) ? rawTarget : "";
      if (!targetUrl) throw browserError("BAD_URL", "An http(s) URL is required to sign in with an external browser.");
      if (tab.authHandoff?.handle?.isActive?.()) {
        const old = tab.authHandoff.handle;
        tab.authHandoff = null;
        if (this.activeSharedHandoffTab === tab) this.activeSharedHandoffTab = null;
        await old.cancel?.().catch(() => {});
      }
      if (!conv.incognito && this.activeSharedHandoffTab && this.activeSharedHandoffTab !== tab && this.activeSharedHandoffTab.authHandoff?.handle?.isActive?.()) {
        throw browserError("HANDOFF_IN_PROGRESS", "Another Chrome/Edge sign-in window is already open. Finish or cancel it first.", 409);
      }
      const profileDir = conv.incognito ? makeEphemeralAuthProfileDir() : authProfileDir(this.stateDirectory);
      let handoffRecord = null;
      const handle = this.startAuthHandoff({
        browser:params.browser || "auto",
        url:targetUrl,
        returnUrl:params.returnUrl || "",
        profileDir,
        ephemeral:Boolean(conv.incognito),
        detectBrowsers:() => this.installedBrowsersCached(),
        onAutoComplete:result => {
          if (!handoffRecord || tab.authHandoff?.id !== handoffRecord.id) return;
          void this.finalizeTabHandoff(pool, conv, tab, handoffRecord, result).catch(() => {});
        },
        onError:() => {
          if (!handoffRecord || tab.authHandoff?.id !== handoffRecord.id) return;
          tab.authHandoff = null;
          if (this.activeSharedHandoffTab === tab) this.activeSharedHandoffTab = null;
        },
      });
      handoffRecord = {
        id:handle.meta.id,
        browser:handle.meta.browser,
        name:handle.meta.name,
        targetUrl:handle.meta.targetUrl,
        startUrl:handle.meta.startUrl || targetUrl,
        startedAt:handle.meta.startedAt,
        status:"waiting",
        handle,
        completing:null,
      };
      tab.authHandoff = handoffRecord;
      if (!conv.incognito) this.activeSharedHandoffTab = tab;
      return { ok:true, authHandoff:this.serializeHandoff(handoffRecord), window:this.serializeConversation(conv) };
    }
    if (action === "complete_auth_handoff" || action === "complete-auth-handoff") {
      if (!tab.authHandoff?.handle) throw browserError("NO_HANDOFF", "No external sign-in is in progress for this tab.", 404);
      return this.finalizeTabHandoff(pool, conv, tab, tab.authHandoff);
    }
    if (action === "cancel_auth_handoff" || action === "cancel-auth-handoff") {
      if (!tab.authHandoff?.handle) return { ok:true, cancelled:false, window:this.serializeConversation(conv) };
      const h = tab.authHandoff.handle;
      tab.authHandoff = null;
      if (this.activeSharedHandoffTab === tab) this.activeSharedHandoffTab = null;
      await h.cancel?.().catch(() => {});
      return { ok:true, cancelled:true, window:this.serializeConversation(conv) };
    }
    if (action === "recover_auth") {
      // Only remove stale host-only pre-sign-in rejection flow cookies (never touch valid Google sign-in state).
      let removedCookies = 0;
      try {
        const res = await pool.client.send("Network.getCookies", { urls:["https://accounts.google.com/"] }, tab.sessionId, 5000);
        const stale = selectStaleGoogleRejectionCookies(res?.cookies || []);
        for (const c of stale) {
          await pool.client.send("Network.deleteCookies", { name:c.name, domain:c.domain, path:c.path || "/" }, tab.sessionId, 5000).catch(() => {});
          removedCookies++;
        }
      } catch { /* Best-effort cookie cleanup. */ }
      const target = String(params.url || "").trim();
      if (target && /^https?:/i.test(target)) {
        await this.navigateTab(pool, tab, normalizeNavUrl(target), "load", params.timeoutMs);
      }
      return { ok:true, removedCookies, url:tab.url, title:tab.title, window:this.serializeConversation(conv) };
    }
    throw browserError("BAD_ACTION", `Unknown workspace browser action: ${action}`);
  }

  async importAuthSnapshotIntoTab(pool, conv, tab, snapshot) {
    const cdpCookies = (snapshot?.cookies || []).map(cdpCookieToCdpParam).filter(Boolean);
    let importedCookies = 0;
    if (cdpCookies.length && pool?.client && !pool.client.closed) {
      try {
        await pool.client.send("Storage.setCookies", {
          cookies:cdpCookies,
          ...(conv.browserContextId ? { browserContextId:conv.browserContextId } : {}),
        }, "", 8000);
        importedCookies = cdpCookies.length;
      } catch {
        for (const c of cdpCookies) {
          try {
            await pool.client.send("Storage.setCookies", {
              cookies:[c],
              ...(conv.browserContextId ? { browserContextId:conv.browserContextId } : {}),
            }, "", 4000);
            importedCookies++;
          } catch { /* Skip invalid cookie. */ }
        }
      }
    }
    const landingUrl = pickHandoffLandingUrl(
      snapshot?.targetUrls || [],
      snapshot?.landingUrl || snapshot?.targetUrl || tab.url,
    );
    let landingOrigin = "";
    try { landingOrigin = new URL(landingUrl).origin; } catch { /* Ignore. */ }
    const lsMap = snapshot?.localStorageByOrigin && typeof snapshot.localStorageByOrigin === "object"
      ? snapshot.localStorageByOrigin
      : {};
    const lsOrigins = Object.keys(lsMap).filter(o => Array.isArray(lsMap[o]) && lsMap[o].length);

    let importedStorageKeys = 0;
    if (pool?.client && !pool.client.closed && landingUrl && /^https?:/i.test(landingUrl)) {
      const normalizedLanding = normalizeNavUrl(landingUrl);
      if (lsOrigins.length) {
        for (const lsOrigin of lsOrigins) {
          const lsEntries = lsMap[lsOrigin];
          let curOrigin = "";
          try { curOrigin = new URL(tab.url || "").origin; } catch { /* Ignore. */ }
          if (curOrigin !== lsOrigin) {
            const seedUrl = landingOrigin === lsOrigin ? normalizedLanding : `${lsOrigin}/`;
            await this.navigateTab(pool, tab, seedUrl, "load", 10000).catch(() => {});
          }
          const ev = await pool.client.send("Runtime.evaluate", {
            expression:`(() => {
              const entries = ${JSON.stringify(lsEntries)};
              let count = 0;
              for (const pair of entries) {
                if (!Array.isArray(pair) || pair.length < 2) continue;
                try { localStorage.setItem(String(pair[0]), String(pair[1])); count++; } catch {}
              }
              return count;
            })()`,
            returnByValue:true,
          }, tab.sessionId, 5000).catch(() => null);
          importedStorageKeys += Number(ev?.result?.value) || 0;
        }
      }
      await this.navigateTab(pool, tab, normalizedLanding, "load", 15000).catch(() => {});
    }
    return { importedCookies, importedStorageKeys, url:tab.url, title:tab.title };
  }

  async finalizeTabHandoff(pool, conv, tab, handoff, precomputedResult = null) {
    if (handoff.completing) return handoff.completing;
    handoff.status = "syncing";
    handoff.completing = (async () => {
      try {
        const result = precomputedResult || await handoff.handle.finish();
        if (tab.authHandoff?.id !== handoff.id) return { ok:true, stale:true };
        const imported = await this.importAuthSnapshotIntoTab(pool, conv, tab, result);
        if (tab.authHandoff?.id === handoff.id) tab.authHandoff = null;
        if (this.activeSharedHandoffTab === tab) this.activeSharedHandoffTab = null;
        return { ok:true, browser:handoff.browser, name:handoff.name, ...imported, window:this.serializeConversation(conv) };
      } catch (error) {
        if (tab.authHandoff?.id === handoff.id) tab.authHandoff = null;
        if (this.activeSharedHandoffTab === tab) this.activeSharedHandoffTab = null;
        throw error;
      }
    })();
    return handoff.completing;
  }

  async stopPool(pool) {
    if (!pool) return;
    pool.client?.close();
    const exited = new Promise(resolve => { if (pool.child.exitCode !== null || pool.child.signalCode) resolve(); else pool.child.once("close", resolve); });
    try { pool.child.kill("SIGTERM"); } catch { /* Already gone. */ }
    const killer = setTimeout(() => { try { pool.child.kill("SIGKILL"); } catch { /* Already gone. */ } }, 300);
    killer.unref?.();
    await Promise.race([exited, delay(1500).catch(() => {})]);
    clearTimeout(killer);
  }

  async close() {
    this.closed = true;
    for (const conv of this.windows.values()) {
      for (const tab of conv.tabs) {
        if (tab.authHandoff?.handle) {
          const h = tab.authHandoff.handle;
          tab.authHandoff = null;
          await h.cancel?.().catch(() => {});
        }
      }
    }
    this.activeSharedHandoffTab = null;
    this.windows.clear();
    this.bySession.clear();
    const pool = this.pool;
    this.pool = null;
    await this.stopPool(pool);
  }
}

function createDesktopWorkspaceBackend(link) {
  let lastState = null;
  link.handle("embedded-browser-state", state => { lastState = state; });
  return {
    available:() => link.open(),
    runAction:(action, params = {}, { signal = null } = {}) => link.request("embedded-browser", { action, ...params }, { signal }),
    lastState:() => lastState,
    close:async () => { try { await link.request("embedded-browser", { action:"close-all" }); } catch { /* Desktop closing. */ } },
  };
}

function createBrowserWorkspace({
  stateDirectory,
  desktopLink = DesktopLink.active(),
  backend = null,
  browserPathFn = browserPath,
  detectBrowsers = detectInstalledBrowsers,
  openExternalBrowser = launchExternalBrowser,
  openExternalIncognito = launchExternalIncognito,
  startAuthHandoff = startAuthHandoffSession,
} = {}) {
  if (!stateDirectory) throw new TypeError("createBrowserWorkspace needs stateDirectory.");
  stateDirectory = path.resolve(stateDirectory);
  const driver = backend || (desktopLink ? createDesktopWorkspaceBackend(desktopLink) : new ChromiumWorkspaceBackend({ stateDirectory, browserPathFn, detectBrowsers, openExternalBrowser, openExternalIncognito, startAuthHandoff }));
  const queues = new Map(); // conversationId -> tail promise
  const userWaiters = new Map(); // conversationId -> Set<resolve>
  const activeWaits = new Map(); // conversationId -> Set<AbortController>
  let closed = false;

  function abortActiveWaits(conversationId) {
    const set = activeWaits.get(conversationId);
    if (!set) return;
    activeWaits.delete(conversationId);
    for (const ctrl of set) ctrl.abort();
  }

  function checkFileUrlScope(rawUrl, scope) {
    if (!scope?.roots || !rawUrl) return;
    const normalized = normalizeNavUrl(rawUrl);
    if (!/^file:/i.test(normalized)) return;
    let filePath = "";
    try { filePath = fileURLToPath(normalized); } catch { throw browserError("BAD_URL", "Invalid file URL.", 400); }
    let real;
    try { real = fs.realpathSync(filePath); } catch { real = path.resolve(filePath); }
    const allowed = scope.roots.filter(r => typeof r === "string" && path.isAbsolute(r)).map(r => path.resolve(r));
    if (!allowed.some(root => inside(real, root))) {
      throw browserError("PATH_OUTSIDE_SCOPE", "That file URL is outside the folders this run may access.", 403);
    }
  }

  function enqueue(conversationId, fn) {
    const key = String(conversationId || "default");
    const prev = queues.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(() => {}, () => {}).finally(() => { if (queues.get(key) === cleanup) queues.delete(key); });
    queues.set(key, cleanup);
    return next;
  }

  function resolveUserWaiters(conversationId, result) {
    const set = userWaiters.get(conversationId);
    if (!set) return false;
    userWaiters.delete(conversationId);
    for (const finish of set) finish(result);
    return true;
  }

  function checkUploadScope(files, scope) {
    if (!scope?.roots) return;
    const allowed = scope.roots.filter(r => typeof r === "string" && path.isAbsolute(r)).map(r => path.resolve(r));
    for (const file of files) {
      let real;
      try { real = fs.realpathSync(file); } catch { throw browserError("BAD_FILE", "Upload file does not exist.", 404); }
      if (!allowed.some(root => inside(real, root))) {
        throw browserError("PATH_OUTSIDE_SCOPE", "That upload file is outside the folders this run may access.", 403);
      }
    }
  }

  async function dispatch(raw, { scope = null, conversationId = "", fromUi = false, signal = null } = {}) {
    if (closed) throw browserError("BROWSER_CLOSED", "PenEcho's embedded browser is closed.", 503);
    const body = raw && typeof raw === "object" ? raw : {};
    const action = String(body.action || "");
    if (!WORKSPACE_ACTIONS.includes(action)) throw browserError("BAD_ACTION", `Unsupported workspace browser action: ${action}`);

    const draft = !fromUi && scope?.draft === true;
    if (draft && refusesDraftAction(action, body)) throw draftRefusal();
    if (UI_ONLY_ACTIONS.has(action) && !fromUi) {
      throw browserError("FORBIDDEN_ACTION", `The "${action}" browser action is only available to PenEcho Desktop UI and internal workflows.`, 403);
    }

    let convId;
    if (fromUi === true) {
      convId = String(body.conversationId || conversationId || "").trim() || "default";
    } else {
      const scopeConv = String(scope?.conversationId || "").trim();
      const headerConv = String(conversationId || "").trim();
      if (scopeConv && headerConv && headerConv !== scopeConv) {
        throw browserError("FORBIDDEN_CONVERSATION", "x-penecho-conversation does not match this browser token's conversation scope.", 403);
      }
      const boundConv = scopeConv || headerConv;
      const requestedConv = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
      if (boundConv && requestedConv && requestedConv !== boundConv) {
        throw browserError("FORBIDDEN_CONVERSATION", "conversationId does not match this run's conversation scope.", 403);
      }
      convId = boundConv || requestedConv || (scope?.workId ? `work:${scope.workId}` : "default");
    }

    if (action === "windows") return driver.runAction("windows", {}, { signal });
    if (action === "open_external") {
      return driver.runAction("open-external", { browser:body.browser || "system", url:body.url || "" }, { signal });
    }
    if (action === "open_incognito") {
      return driver.runAction("open-incognito", { browser:body.browser || "auto", url:body.url || "" }, { signal });
    }
    if (action === "clear_profile") return driver.runAction("clear-profile", {}, { signal });
    if (action === "recent") return driver.runAction("recent", { limit:body.limit, thumbs:Boolean(body.thumbs) }, { signal });
    if (action === "forget_recent") return driver.runAction("forget_recent", { url:String(body.url || "") }, { signal });
    if (action === "clear_recent") return driver.runAction("clear_recent", {}, { signal });
    if (action === "complete_user_wait") {
      await driver.runAction("set-waiting", { conversationId:convId, reason:"" }, { signal }).catch(() => {});
      const had = resolveUserWaiters(convId, { ok:true, resumed:true, conversationId:convId });
      return { ok:true, resumed:had, conversationId:convId };
    }
    if (action === "pause" || action === "resume") {
      const res = await driver.runAction(action, { conversationId:convId }, { signal });
      if (action === "resume") resolveUserWaiters(convId, { ok:true, resumed:true, conversationId:convId });
      return res;
    }
    if (action === "close_window") {
      resolveUserWaiters(convId, { ok:false, closed:true, conversationId:convId });
      abortActiveWaits(convId);
      return enqueue(convId, () => driver.runAction("close_window", { conversationId:convId }, { signal }));
    }
    if (action === "transfer") {
      const fromId = String(body.fromConversationId || body.from || convId || "").trim();
      const toId = String(body.toConversationId || body.to || "").trim();
      if (!fromId || !toId) throw browserError("BAD_CONVERSATION", "transfer requires fromConversationId and toConversationId.", 400);
      const replace = Boolean(body.replace);
      const runTransfer = () => driver.runAction("transfer", { fromConversationId:fromId, toConversationId:toId, replace }, { signal });
      if (fromId === toId) return enqueue(fromId, runTransfer);
      const [first, second] = fromId < toId ? [fromId, toId] : [toId, fromId];
      return enqueue(first, () => enqueue(second, runTransfer));
    }
    if (action === "sleep_window" || action === "sleep_others" || action === "sleep_inactive") {
      return driver.runAction(action, { conversationId:convId }, { signal });
    }
    if (action === "wait_for_user") {
      const reason = String(body.reason || "Complete the step in the embedded browser, then click Continue.").slice(0, 500);
      const timeoutMs = Math.max(1000, Math.min(600000, Number(body.timeoutMs) || 300000));
      await driver.runAction("open", { conversationId:convId, incognito:Boolean(body.incognito) }, { signal });
      await driver.runAction("set-waiting", { conversationId:convId, reason }, { signal });
      return new Promise((resolve, reject) => {
        let done = false;
        const finish = value => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener?.("abort", onAbort);
          const set = userWaiters.get(convId);
          set?.delete(finish);
          if (set && !set.size) userWaiters.delete(convId);
          void driver.runAction("set-waiting", { conversationId:convId, reason:"" }).catch(() => {});
          resolve(value);
        };
        const onAbort = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          userWaiters.get(convId)?.delete(finish);
          void driver.runAction("set-waiting", { conversationId:convId, reason:"" }).catch(() => {});
          reject(browserError("ABORTED", "Waiting for user was cancelled.", 499));
        };
        const timer = setTimeout(() => finish({ ok:true, resumed:false, timedOut:true, conversationId:convId }), timeoutMs);
        timer.unref?.();
        signal?.addEventListener?.("abort", onAbort, { once:true });
        if (!userWaiters.has(convId)) userWaiters.set(convId, new Set());
        userWaiters.get(convId).add(finish);
      });
    }

    // The person's own toolbar and tab-strip clicks do not wait behind an agent's action, slow page, or JS dialog.
    if (fromUi && UI_IMMEDIATE_ACTIONS.has(action)) {
      return { ...(await driver.runAction(action, { ...body, conversationId:convId, draft:false }, { signal })), conversationId:convId };
    }

    return enqueue(convId, async () => {
      if (signal?.aborted) throw browserError("ABORTED", "The browser request was cancelled.", 499);
      if (!fromUi && AGENT_MUTATING.has(action)) {
        const st = await driver.runAction("windows", {}, { signal }).catch(() => null);
        const win = st?.windows?.find(w => w.conversationId === convId);
        if (win?.paused) {
          throw browserError("BROWSER_PAUSED", "The user paused agent control on this conversation's browser. Wait for the user to resume.", 409);
        }
      }
      if (action === "upload") {
        const files = Array.isArray(body.files) ? body.files.map(String).filter(Boolean) : [];
        checkUploadScope(files, scope);
      }
      if ((action === "open" || action === "navigate" || action === "new_tab") && body.url) {
        checkFileUrlScope(body.url, scope);
      }
      if (!fromUi) void driver.runAction("set-busy", { conversationId:convId, busy:true, label:action }).catch(() => {});
      try {
        if (action === "wait") {
          const waitCtrl = new AbortController();
          const onOuterAbort = () => waitCtrl.abort();
          if (signal?.aborted) waitCtrl.abort();
          else signal?.addEventListener?.("abort", onOuterAbort, { once:true });
          if (!activeWaits.has(convId)) activeWaits.set(convId, new Set());
          activeWaits.get(convId).add(waitCtrl);
          try {
            const timeoutMs = Math.max(50, Math.min(30000, Number(body.timeoutMs ?? body.ms) || 1000));
            if (!body.selector && !body.text && !body.url) {
              await delay(timeoutMs, waitCtrl.signal);
              return { ok:true, waitedMs:timeoutMs };
            }
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
              if (waitCtrl.signal.aborted) throw browserError("ABORTED", "Wait cancelled.", 499);
              const checkExpr = body.selector
                ? `Boolean(document.querySelector(${JSON.stringify(String(body.selector))}))`
                : body.text
                  ? `Boolean(document.body && document.body.innerText && document.body.innerText.includes(${JSON.stringify(String(body.text))}))`
                  : `String(location.href || "").includes(${JSON.stringify(String(body.url))})`;
              const res = await driver.runAction("eval", { conversationId:convId, tabId:body.tabId, expression:checkExpr }, { signal:waitCtrl.signal }).catch(() => null);
              if (res?.value) return { ok:true, matched:true };
              await delay(Math.min(100, Math.max(10, deadline - Date.now())), waitCtrl.signal);
            }
            throw browserError("WAIT_TIMEOUT", "Timed out waiting for browser condition.", 504);
          } finally {
            signal?.removeEventListener?.("abort", onOuterAbort);
            const set = activeWaits.get(convId);
            set?.delete(waitCtrl);
            if (set && !set.size) activeWaits.delete(convId);
          }
        }
        const result = await driver.runAction(action, { ...body, conversationId:convId, draft }, { signal });
        if (action === "screenshot" && result?.pngBytes) {
          const rawBytes = result.pngBytes;
          const bytes = Buffer.isBuffer(rawBytes)
            ? rawBytes
            : rawBytes?.type === "Buffer" && Array.isArray(rawBytes.data)
              ? Buffer.from(rawBytes.data)
              : Buffer.from(rawBytes);
          const png = saveScreenshot(stateDirectory, bytes);
          const out = { ok:true, png, url:result.url || "", title:result.title || "", tabId:result.tabId || "", conversationId:convId };
          if (body.includeBase64) out.pngBase64 = bytes.toString("base64");
          return out;
        }
        return { ...result, conversationId:convId };
      } finally {
        if (!fromUi) void driver.runAction("set-busy", { conversationId:convId, busy:false }).catch(() => {});
      }
    });
  }

  async function close() {
    if (closed) return;
    closed = true;
    for (const convId of [...userWaiters.keys()]) resolveUserWaiters(convId, { ok:false, closed:true, conversationId:convId });
    for (const convId of [...activeWaits.keys()]) abortActiveWaits(convId);
    await driver.close();
  }

  return {
    dispatch,
    close,
    available:() => driver.available(),
    actions:WORKSPACE_ACTIONS,
    status:() => driver.runAction("windows", {}),
  };
}

module.exports = {
  WORKSPACE_ACTIONS,
  UI_ONLY_ACTIONS,
  ChromiumWorkspaceBackend,
  createBrowserWorkspace,
};
