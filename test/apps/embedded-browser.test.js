"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const {
  createEmbeddedBrowserHost,
  SHARED_PARTITION,
  EMBEDDED_BROWSER_PRELOAD,
  EMBEDDED_BROWSER_PRELOAD_ID,
  UNSAVED_STATE_PROBE_SCRIPT,
  cleanChromeUserAgent,
  isGoogleAuthRejectedUrl,
  extractAuthTargetUrl,
  pickHandoffStartUrl,
} = require("../../apps/desktop/embedded-browser.js");
const { attachBrowserHost } = require("../../apps/desktop/browser-host.js");
const { createLink } = require("../../packages/platform/desktop-link.js");
const { createBrowser } = require("../../modules/browser/browser.js");
const { createBrowserWorkspace, ChromiumWorkspaceBackend } = require("../../modules/browser/browser-workspace.js");
const { callBrowser } = require("../../modules/browser/browser-call.js");
const {
  formatAccessibilitySnapshot,
  normalizeNavUrl,
  detectInstalledBrowsers,
  launchExternalBrowser,
  launchExternalIncognito,
} = require("../../modules/browser/browser-ax.js");
const {
  authProfileDir,
  hasActiveGoogleSessionCookies,
  selectStaleGoogleRejectionCookies,
  isGoogleInteractiveSignInUrl,
  isAuthOrLoginPageUrl,
  extractUrlsFromSnssBuffer,
  detectCompletedHandoffUrl,
  cdpCookieToElectronCookie,
  cdpCookieToCdpParam,
  pickHandoffLandingUrl,
  startAuthHandoffSession,
} = require("../../modules/browser/browser-auth-handoff.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { buildInstructions } = require("../../modules/lines/service.js");
const AgentHelp = require("../../modules/projects/agent-help.js");
const vm = require("node:vm");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-embedded-browser-test-")));
const closers = [];
after(async () => {
  for (const close of closers.splice(0).reverse()) await close().catch(() => {});
  fs.rmSync(temp, { recursive:true, force:true });
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
}
function closeServer(server) {
  return new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
}
function linkPair() {
  const ends = [];
  const make = other => createLink({
    send:(message, callback) => {
      const copy = structuredClone(message);
      setImmediate(() => { ends[other]?.receive(copy); callback?.(null); });
    },
  });
  ends.push(make(1), make(0));
  return ends;
}

// Realistic in-memory Electron stub for deterministic Desktop WebContentsView testing.
function makeFakeElectron({ zoomFactor = 1.25 } = {}) {
  const sessions = new Map();
  const createdViews = [];
  const childViews = [];
  const sentMessages = [];

  function makeSession(partition) {
    const ses = new EventEmitter();
    ses.partition = partition;
    ses.userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) PenEcho/1.5.0 Chrome/134.0.6998.118 Electron/43.2.0 Safari/537.36";
    ses.cleared = 0;
    ses.permissionHandler = null;
    ses.permissionCheck = null;
    ses.beforeSendHandler = null;
    ses.removedCookies = [];
    ses.setCookies = [];
    ses._cookieJar = [{ name:"__Host-GAPS", value:"gap1", domain:"accounts.google.com", hostOnly:true, path:"/", secure:true, httpOnly:true }];
    ses.cookies = {
      get:async (filter = {}) => {
        const wantHost = filter.url ? new URL(filter.url).hostname.toLowerCase() : String(filter.domain || "").toLowerCase().replace(/^\./, "");
        if (!wantHost) return ses._cookieJar.slice();
        return ses._cookieJar.filter(c => {
          const cd = String(c.domain || "").toLowerCase();
          const bare = cd.replace(/^\./, "");
          if (cd.startsWith(".")) return wantHost === bare || wantHost.endsWith(`.${bare}`);
          return wantHost === bare;
        });
      },
      set:async details => {
        ses.setCookies.push({ ...details });
        const host = details.domain || new URL(details.url).hostname;
        const idx = ses._cookieJar.findIndex(c => c.name === details.name && c.domain === host);
        const entry = {
          name:details.name,
          value:details.value,
          domain:host,
          hostOnly:!String(details.domain || "").startsWith("."),
          path:details.path || "/",
          secure:Boolean(details.secure),
          httpOnly:Boolean(details.httpOnly),
        };
        if (idx >= 0) ses._cookieJar[idx] = entry;
        else ses._cookieJar.push(entry);
      },
      remove:async (url, name) => {
        ses.removedCookies.push({ url, name });
        const host = new URL(url).hostname.toLowerCase();
        ses._cookieJar = ses._cookieJar.filter(c => !(c.name === name && String(c.domain || "").replace(/^\./, "").toLowerCase() === host));
      },
    };
    ses.webRequest = {
      onBeforeSendHeaders:(_filter, fn) => { ses.beforeSendHandler = fn; },
    };
    ses.getUserAgent = () => ses.userAgent;
    ses.setUserAgent = ua => { ses.userAgent = ua; };
    ses.preloadScripts = [];
    ses.getPreloadScripts = () => ses.preloadScripts.slice();
    ses.registerPreloadScript = script => { ses.preloadScripts.push({ ...script }); return script.id || ""; };
    ses.setPermissionRequestHandler = fn => { ses.permissionHandler = fn; };
    ses.setPermissionCheckHandler = fn => { ses.permissionCheck = fn; };
    ses.clearStorageData = async () => { ses.cleared++; };
    ses.clearCache = async () => {};
    return ses;
  }

  const externalOpened = [];
  const electronModule = {
    app:{ getPath:() => temp },
    shell:{ openExternal:async url => { externalOpened.push(url); } },
    session:{
      fromPartition(name) {
        if (!sessions.has(name)) sessions.set(name, makeSession(name));
        return sessions.get(name);
      },
    },
    WebContentsView:class FakeWebContentsView {
      constructor({ webPreferences }) {
        this.bounds = null;
        this.visible = false;
        this.session = webPreferences.session;
        this.webPreferences = { ...webPreferences };
        const wc = new EventEmitter();
        let currentUrl = "about:blank";
        let currentTitle = "New Tab";
        let destroyed = false;
        let windowOpenHandler = null;
        let devtoolsOpen = false;
        const history = [{ url:"about:blank", title:"New Tab", pageState:"" }];
        let histIdx = 0;
        const dbg = new EventEmitter();
        dbg._attached = false;
        dbg.isAttached = () => dbg._attached;
        dbg.attach = () => { dbg._attached = true; };
        dbg.detach = () => { dbg._attached = false; };
        dbg.sendCommand = async (method, params = {}) => {
          if (method === "Accessibility.getFullAXTree") {
            return {
              nodes:[
                { nodeId:"1", role:{ value:"RootWebArea" }, childIds:["2", "3", "4"] },
                { nodeId:"2", parentId:"1", role:{ value:"heading" }, name:{ value:currentTitle }, properties:[{ name:"level", value:{ value:1 } }] },
                { nodeId:"3", parentId:"1", role:{ value:"button" }, name:{ value:"Submit" }, backendDOMNodeId:42 },
                { nodeId:"4", parentId:"1", role:{ value:"combobox" }, name:{ value:"Country" }, backendDOMNodeId:43 },
              ],
            };
          }
          if (method === "DOM.resolveNode" && params.backendNodeId === 43) {
            return { object:{ objectId:"obj-select-43" } };
          }
          if (method === "Runtime.callFunctionOn" && params.objectId === "obj-select-43") {
            wc._cdpCalls.push({ method, params });
            return { result:{ value:true } };
          }
          if (method === "Runtime.releaseObject") return {};
          if (method === "DOM.getBoxModel") {
            return { model:{ content:[100, 200, 180, 200, 180, 240, 100, 240] } };
          }
          if (method === "Page.captureScreenshot") {
            return { data:Buffer.from("\x89PNG\r\n\x1a\nfake-png").toString("base64") };
          }
          if (method === "Input.dispatchMouseEvent" || method === "Input.dispatchKeyEvent" || method === "Input.insertText" || method === "Page.enable" || method === "DOM.scrollIntoViewIfNeeded" || method === "Page.handleJavaScriptDialog") {
            wc._cdpCalls.push({ method, params });
            return {};
          }
          return {};
        };
        wc._cdpCalls = [];
        wc._loads = [];
        wc._localStorageWrites = [];
        wc._throttled = Boolean(webPreferences.backgroundThrottling);
        wc.setBackgroundThrottling = flag => { wc._throttled = Boolean(flag); };
        wc.debugger = dbg;
        wc.getUserAgent = () => webPreferences.session.getUserAgent();
        wc.setUserAgent = ua => { wc._ua = ua; };
        wc.getURL = () => currentUrl;
        wc.getTitle = () => currentTitle;
        wc.isLoading = () => false;
        wc.isDestroyed = () => destroyed;
        wc.isCurrentlyAudible = () => Boolean(wc._audible);
        wc.navigationHistory = {
          canGoBack:() => histIdx > 0,
          canGoForward:() => histIdx < history.length - 1,
          getActiveIndex:() => histIdx,
          getAllEntries:() => history.map(e => ({ ...e })),
          restore:async ({ entries = [], index = 0 } = {}) => {
            history.length = 0;
            for (const e of entries) history.push({ url:String(e.url || ""), title:String(e.title || ""), ...(e.pageState ? { pageState:e.pageState } : {}) });
            if (!history.length) history.push({ url:"about:blank", title:"New Tab" });
            histIdx = Math.max(0, Math.min(history.length - 1, Number(index) || 0));
            currentUrl = history[histIdx].url;
            currentTitle = history[histIdx].title || `Page ${currentUrl}`;
            wc._restoredEntries = history.map(e => ({ ...e }));
            wc._restoredIndex = histIdx;
            wc.emit("did-start-loading");
            wc.emit("did-navigate");
            wc.emit("did-finish-load");
            wc.emit("did-stop-loading");
          },
          goBack:() => {
            if (histIdx > 0) {
              histIdx--;
              currentUrl = history[histIdx].url;
              currentTitle = history[histIdx].title || `Page ${currentUrl}`;
              wc.emit("did-navigate");
            }
          },
          goForward:() => {
            if (histIdx < history.length - 1) {
              histIdx++;
              currentUrl = history[histIdx].url;
              currentTitle = history[histIdx].title || `Page ${currentUrl}`;
              wc.emit("did-navigate");
            }
          },
        };
        wc.loadURL = async url => {
          wc._loads.push(url);
          if (url.includes("redirect.example")) {
            currentUrl = "https://redirect.example/final";
            setImmediate(() => { wc.emit("did-finish-load"); wc.emit("did-stop-loading"); });
            const err = new Error("ERR_ABORTED");
            err.errno = -3;
            err.code = "ERR_ABORTED";
            throw err;
          }
          currentUrl = url;
          currentTitle = `Page ${url}`;
          history.splice(histIdx + 1);
          history.push({ url, title:currentTitle, pageState:`state:${url}` });
          histIdx = history.length - 1;
          wc.emit("did-start-loading");
          wc.emit("did-navigate");
          wc.emit("did-finish-load");
          wc.emit("did-stop-loading");
        };
        wc.ipc = new EventEmitter();
        wc.reload = () => wc.emit("did-finish-load");
        wc.openDevTools = () => { devtoolsOpen = true; wc.emit("devtools-opened"); };
        wc.closeDevTools = () => { devtoolsOpen = false; wc.emit("devtools-closed"); };
        wc.isDevToolsOpened = () => devtoolsOpen;
        wc.setWindowOpenHandler = fn => { windowOpenHandler = fn; };
        wc._invokeWindowOpen = details => windowOpenHandler?.(details);
        wc.executeJavaScript = async expr => {
          if (String(expr).includes("THROW_EVAL")) throw new Error("ReferenceError: boom");
          if (String(expr).includes("__penechoUnsavedCheck")) {
            return { __penechoUnsavedCheck:true, unsaved:Boolean(wc._unsaved), reason:wc._unsaved ? "input" : "" };
          }
          if (String(expr).includes("localStorage.setItem")) {
            const m = /const entries = (\[\[[\s\S]*?\]\]);/.exec(String(expr));
            const entries = m ? JSON.parse(m[1]) : [];
            wc._localStorageWrites.push({ url:currentUrl, entries });
            return entries.length;
          }
          if (String(expr).includes("data-penecho-ref")) return { url:currentUrl, title:currentTitle, snapshot:`[page] ${currentTitle}`, refs:{}, refCount:0, truncated:false };
          if (String(expr).includes("window.scrollBy")) return true;
          return `eval:${currentUrl}`;
        };
        wc.sendInputEvent = () => {};
        wc.capturePage = async () => ({ isEmpty:() => false, toPNG:() => Buffer.from("\x89PNG\r\n\x1a\nfallback") });
        wc.close = () => {
          if (wc._blockUnload) {
            const ev = { prevented:false, preventDefault() { this.prevented = true; } };
            wc.emit("will-prevent-unload", ev);
            if (!ev.prevented) return;
          }
          destroyed = true;
          wc.emit("destroyed");
        };
        wc.destroy = () => { destroyed = true; };
        this.webContents = wc;
        createdViews.push(this);
      }
      setBounds(b) { this.bounds = b; }
      setVisible(v) { this.visible = v; }
    },
  };

  const mainWindow = {
    isDestroyed:() => false,
    webContents:{
      getZoomFactor:() => zoomFactor,
      send:(channel, payload) => sentMessages.push({ channel, payload }),
    },
    contentView:{
      addChildView:view => { if (!childViews.includes(view)) childViews.push(view); },
      removeChildView:view => { const i = childViews.indexOf(view); if (i >= 0) childViews.splice(i, 1); },
    },
  };

  return { electronModule, mainWindow, sessions, createdViews, childViews, sentMessages, externalOpened };
}

test("browser-ax helpers format accessibility snapshots, normalize URLs, and launch Chrome/Edge 无痕 windows", () => {
  const formatted = formatAccessibilitySnapshot([
    { nodeId:"1", role:{ value:"RootWebArea" }, childIds:["2", "3", "4"] },
    { nodeId:"2", parentId:"1", role:{ value:"heading" }, name:{ value:"Sign In" }, properties:[{ name:"level", value:{ value:1 } }] },
    { nodeId:"3", parentId:"1", role:{ value:"textbox" }, name:{ value:"Email" }, backendDOMNodeId:101 },
    { nodeId:"4", parentId:"1", role:{ value:"button" }, name:{ value:"Continue" }, backendDOMNodeId:102 },
  ], { url:"https://app.example/login", title:"Sign In" });
  assert.match(formatted.snapshot, /\[page\] Sign In — https:\/\/app\.example\/login/);
  assert.match(formatted.snapshot, /textbox "Email" \[ref=e1\]/);
  assert.match(formatted.snapshot, /button "Continue" \[ref=e2\]/);
  assert.equal(formatted.refs.e1.backendDOMNodeId, 101);
  assert.equal(formatted.refs.e2.backendDOMNodeId, 102);

  assert.equal(normalizeNavUrl("localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(normalizeNavUrl("example.com/docs"), "https://example.com/docs");
  assert.equal(normalizeNavUrl("https://github.com"), "https://github.com/");
  assert.match(normalizeNavUrl("penecho desktop browser"), /^https:\/\/www\.google\.com\/search\?q=penecho/);

  const fakeBins = new Set(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]);
  const found = detectInstalledBrowsers({ HOME:"/tmp" }, "darwin", p => fakeBins.has(p));
  assert.deepEqual(found.map(b => b.id), ["chrome", "edge"]);

  const spawned = [];
  const fakeSpawn = (cmd, args, opts) => { spawned.push({ cmd, args, opts }); return { on() {}, unref() {} }; };
  const chromeRes = launchExternalIncognito({ browser:"chrome", url:"https://example.com", env:{ HOME:"/tmp" }, platform:"darwin", existsFn:p => fakeBins.has(p), spawnFn:fakeSpawn });
  assert.equal(chromeRes.browser, "chrome");
  assert.deepEqual(spawned[0].args, ["--incognito", "--new-window", "https://example.com"]);

  const edgeRes = launchExternalIncognito({ browser:"edge", url:"https://example.com", env:{ HOME:"/tmp" }, platform:"darwin", existsFn:p => fakeBins.has(p), spawnFn:fakeSpawn });
  assert.equal(edgeRes.browser, "edge");
  assert.deepEqual(spawned[1].args, ["--inprivate", "--new-window", "https://example.com"]);

  const normalChromeRes = launchExternalBrowser({ browser:"chrome", url:"https://penecho.ai/", incognito:false, env:{ HOME:"/tmp" }, platform:"darwin", existsFn:p => fakeBins.has(p), spawnFn:fakeSpawn });
  assert.equal(normalChromeRes.browser, "chrome");
  assert.equal(normalChromeRes.incognito, false);
  assert.deepEqual(spawned[2].args, ["https://penecho.ai/"]);
});

test("Google auth rejection detection, Client Hints consistency, and external/recovery actions", async () => {
  // cleanChromeUserAgent strips PenEcho/Electron tokens and applies Chrome UA Reduction.
  assert.equal(
    cleanChromeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) PenEcho/1.5.0 Chrome/150.0.7871.129 Electron/43.2.0 Safari/537.36"),
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36"
  );

  // Detects Google embedded-browser sign-in rejection URLs and resolves original site target.
  const rejectedUrl = "https://accounts.google.com/v3/signin/rejected?app_domain=https%3A%2F%2Fauth.penecho.ai&redirect_uri=https%3A%2F%2Fauth.penecho.ai%2Foauth2%2Fidpresponse&rhlk=le&rrk=46";
  assert.equal(isGoogleAuthRejectedUrl(rejectedUrl), true);
  assert.equal(isGoogleAuthRejectedUrl("https://accounts.google.com/v3/signin/identifier"), false);
  assert.equal(extractAuthTargetUrl(rejectedUrl, ""), "https://penecho.ai/");
  assert.equal(extractAuthTargetUrl(rejectedUrl, "https://penecho.ai/projects"), "https://penecho.ai/projects");

  const fake = makeFakeElectron();
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [{ id:"chrome", name:"Google Chrome", incognitoFlag:"--incognito", path:"/fake/chrome" }],
  });
  closers.push(() => host.closeAll());

  // Navigate to site -> redirect to Google rejected page -> authBlocked is populated with site target.
  await host.runAction("open", { conversationId:"p1/login-test", url:"https://penecho.ai/projects" });
  const ses = fake.createdViews[0].session;
  assert.equal(typeof ses.beforeSendHandler, "function", "session installs onBeforeSendHeaders Client Hints normalizer");
  let rewritten = null;
  ses.beforeSendHandler({
    url:"https://accounts.google.com/v3/signin/identifier",
    requestHeaders:{ "User-Agent":"Mozilla/5.0 PenEcho/1.5.0 Chrome/134.0.6998.118 Electron/43.2.0 Safari/537.36" },
  }, res => { rewritten = res.requestHeaders; });
  assert.doesNotMatch(rewritten["User-Agent"], /PenEcho|Electron/i);
  assert.match(rewritten["User-Agent"], /Chrome\/134\.0\.0\.0/);
  assert.equal(rewritten["Sec-CH-UA"], '"Not;A=Brand";v="8", "Chromium";v="134"');
  assert.equal(rewritten["Sec-CH-UA-Mobile"], "?0");
  assert.ok(rewritten["Sec-CH-UA-Platform"]);

  const navRes = await host.runAction("navigate", { conversationId:"p1/login-test", url:rejectedUrl });
  assert.equal(navRes.window.authBlocked?.provider, "google");
  assert.equal(navRes.window.authBlocked?.targetUrl, "https://penecho.ai/projects");

  // open_external opens normal system browser via Electron shell.openExternal (not incognito).
  const extRes = await host.runAction("open_external", { browser:"system", url:"https://penecho.ai/projects" });
  assert.equal(extRes.ok, true);
  assert.equal(extRes.incognito, false);
  assert.deepEqual(fake.externalOpened, ["https://penecho.ai/projects"]);

  // recover_auth removes ONLY stale __Host-GAPS when no valid Google session exists, navigates back, and clears authBlocked.
  const recRes = await host.runAction("recover_auth", { conversationId:"p1/login-test" });
  assert.equal(recRes.ok, true);
  assert.equal(recRes.removedCookies, 1);
  assert.equal(recRes.url, "https://penecho.ai/projects");
  assert.equal(recRes.window.authBlocked, null);
  assert.deepEqual(ses.removedCookies, [{ url:"https://accounts.google.com/", name:"__Host-GAPS" }]);

  // Safety check (Finding 2): if valid Google sign-in cookies exist in the shared session, recover_auth deletes ZERO cookies.
  ses.removedCookies.length = 0;
  ses._cookieJar = [
    { name:"__Host-GAPS", value:"gap2", domain:"accounts.google.com", hostOnly:true, path:"/", secure:true, httpOnly:true },
    { name:"__Host-1PLSID", value:"valid-lsid", domain:"accounts.google.com", hostOnly:true, path:"/", secure:true, httpOnly:true },
    { name:"SID", value:"valid-sid", domain:".google.com", hostOnly:false, path:"/", secure:false, httpOnly:false },
    { name:"__Secure-1PSID", value:"valid-psid", domain:".google.com", hostOnly:false, path:"/", secure:true, httpOnly:true },
  ];
  await host.runAction("navigate", { conversationId:"p1/login-test", url:rejectedUrl });
  assert.equal(host.state().windows[0].authBlocked?.provider, "google");
  const safeRec = await host.runAction("recover_auth", { conversationId:"p1/login-test" });
  assert.equal(safeRec.ok, true);
  assert.equal(safeRec.removedCookies, 0);
  assert.deepEqual(ses.removedCookies, [], "must not delete any Google cookie when active sign-in state exists");
  assert.equal(ses._cookieJar.length, 4, "valid shared Google sign-in cookies remain untouched");
  assert.equal(safeRec.window.authBlocked, null);
});

test("Google auth handoff helpers, safe cookie filtering, and Desktop auth_handoff sign-in sync lifecycle", async () => {
  // Pure cookie filter tests.
  assert.deepEqual(
    selectStaleGoogleRejectionCookies([
      { name:"__Host-GAPS", domain:"accounts.google.com", hostOnly:true },
      { name:"OTHER", domain:"accounts.google.com", hostOnly:true },
      { name:"__Host-GAPS", domain:".google.com", hostOnly:false },
    ]).map(c => c.name),
    ["__Host-GAPS"]
  );
  assert.deepEqual(
    selectStaleGoogleRejectionCookies([
      { name:"__Host-GAPS", domain:"accounts.google.com", hostOnly:true },
      { name:"__Host-1PLSID", domain:"accounts.google.com", hostOnly:true },
    ]),
    [],
    "active __Host-1PLSID prevents any cookie deletion"
  );
  assert.deepEqual(
    selectStaleGoogleRejectionCookies([
      { name:"__Host-GAPS", domain:"accounts.google.com", hostOnly:true },
      { name:"SID", domain:".google.com", hostOnly:false },
    ]),
    [],
    "active .google.com SID prevents any cookie deletion"
  );

  // CDP cookie translation enforces __Host- and __Secure- invariants for Electron & CDP.
  const hostCookie = cdpCookieToElectronCookie({
    name:"__Host-1PLSID", value:"v1", domain:"accounts.google.com", path:"/bad", secure:false, httpOnly:true, session:false, expires:1999999999, sameSite:"None",
  });
  assert.equal(hostCookie.url, "https://accounts.google.com/");
  assert.equal(hostCookie.path, "/");
  assert.equal(hostCookie.secure, true);
  assert.equal(hostCookie.sameSite, "no_restriction");
  assert.equal("domain" in hostCookie, false, "__Host- cookies must omit domain");
  const domainCookie = cdpCookieToElectronCookie({
    name:"__Secure-1PSID", value:"v2", domain:".google.com", path:"/", secure:true, httpOnly:true, session:true, expires:-1, sameSite:"Lax",
  });
  assert.equal(domainCookie.domain, ".google.com");
  assert.equal("expirationDate" in domainCookie, false, "session cookies omit expirationDate");
  const cdpParam = cdpCookieToCdpParam({ name:"__Host-session", value:"s1", domain:"penecho.ai", path:"/", secure:true, httpOnly:true, session:true, expires:-1, sameSite:"Lax" });
  assert.equal("domain" in cdpParam, false);
  assert.equal(cdpParam.url, "https://penecho.ai/");

  // Landing URL prefers post-login target origin page over auth intermediary / rejected URLs.
  assert.equal(
    pickHandoffLandingUrl(
      ["https://accounts.google.com/v3/signin/rejected?rhlk=le&rrk=46", "https://penecho.ai/projects"],
      "https://penecho.ai/auth.html"
    ),
    "https://penecho.ai/projects"
  );

  // Full Desktop auth_handoff -> complete_auth_handoff, auto-complete on exit, incognito isolation, and cancel.
  const fake = makeFakeElectron();
  const handoffStarts = [];
  const stateDir = path.join(temp, "handoff-unit-state");
  fs.mkdirSync(stateDir, { recursive:true });
  const fakeStartHandoff = opts => {
    const rec = { opts, cancelled:false, finished:false, active:true };
    handoffStarts.push(rec);
    return {
      meta:{ id:`h-${handoffStarts.length}`, browser:"chrome", name:"Google Chrome", targetUrl:opts.url, startedAt:Date.now(), status:"waiting" },
      isActive:() => rec.active,
      finish:async () => {
        rec.finished = true;
        rec.active = false;
        return {
          id:`h-${handoffStarts.length}`,
          browser:"chrome",
          name:"Google Chrome",
          targetUrl:opts.url,
          landingUrl:"https://penecho.ai/projects",
          targetUrls:["https://penecho.ai/projects"],
          cookies:[
            { name:"penecho_session", value:"signed-in-jwt", domain:"penecho.ai", path:"/", secure:true, httpOnly:true, session:true, expires:-1, sameSite:"Lax" },
            { name:"__Secure-1PSID", value:"g-psid", domain:".google.com", path:"/", secure:true, httpOnly:true, session:false, expires:1999999999, sameSite:"Lax" },
            { name:"__Host-1PLSID", value:"g-lsid", domain:"accounts.google.com", path:"/", secure:true, httpOnly:true, session:false, expires:1999999999, sameSite:"None" },
          ],
          localStorageByOrigin:{ "https://penecho.ai":[["cloud_token", "tok-123"]] },
        };
      },
      cancel:async () => { rec.cancelled = true; rec.active = false; return { ok:true, cancelled:true }; },
    };
  };

  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir,
    detectBrowsers:() => [{ id:"chrome", name:"Google Chrome", incognitoFlag:"--incognito", path:"/fake/chrome" }],
    startAuthHandoff:fakeStartHandoff,
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/handoff-a", url:"https://penecho.ai/auth.html" });
  const rejectedUrl = "https://accounts.google.com/v3/signin/rejected?app_domain=https%3A%2F%2Fauth.penecho.ai&rhlk=le&rrk=46";
  await host.runAction("navigate", { conversationId:"p1/handoff-a", url:rejectedUrl });
  assert.equal(host.state().windows[0].authBlocked?.targetUrl, "https://penecho.ai/auth.html");

  const started = await host.runAction("auth_handoff", { conversationId:"p1/handoff-a" });
  assert.equal(started.ok, true);
  assert.equal(started.authHandoff.browser, "chrome");
  assert.equal(started.authHandoff.status, "waiting");
  assert.equal(handoffStarts[0].opts.ephemeral, false);
  assert.equal(handoffStarts[0].opts.profileDir, authProfileDir(stateDir));

  // Second shared conversation cannot start a conflicting handoff on the same persistent auth profile.
  await host.runAction("open", { conversationId:"p1/handoff-b", url:"https://example.com" });
  await assert.rejects(
    host.runAction("auth_handoff", { conversationId:"p1/handoff-b" }),
    err => err.code === "HANDOFF_IN_PROGRESS" && err.status === 409
  );

  // Completing handoff imports cookies into shared session + localStorage into tab, navigates to landed page, clears banners.
  const completed = await host.runAction("complete_auth_handoff", { conversationId:"p1/handoff-a" });
  assert.equal(completed.ok, true);
  assert.equal(completed.importedCookies, 3);
  assert.equal(completed.importedStorageKeys, 1);
  assert.equal(completed.url, "https://penecho.ai/projects");
  assert.equal(completed.window.authBlocked, null);
  assert.equal(completed.window.authHandoff, null);
  const sharedSes = fake.createdViews[0].session;
  assert.equal(sharedSes.setCookies.length, 3);
  assert.equal(sharedSes.setCookies.find(c => c.name === "__Host-1PLSID")?.domain, undefined);
  assert.equal(sharedSes.setCookies.find(c => c.name === "__Secure-1PSID")?.domain, ".google.com");
  assert.deepEqual(fake.createdViews[0].webContents._localStorageWrites[0].entries, [["cloud_token", "tok-123"]]);

  // Auto-complete when user quits Chrome directly (onAutoComplete callback).
  await host.runAction("auth_handoff", { conversationId:"p1/handoff-b", url:"https://penecho.ai/auth.html" });
  const autoSnapshot = await handoffStarts[1].opts.onAutoComplete({
    id:"h-2",
    browser:"chrome",
    name:"Google Chrome",
    targetUrl:"https://penecho.ai/auth.html",
    landingUrl:"https://penecho.ai/projects",
    targetUrls:["https://penecho.ai/projects"],
    cookies:[{ name:"auto_cookie", value:"ok", domain:"penecho.ai", path:"/", secure:true, httpOnly:true, session:false, expires:1999999999 }],
    localStorageByOrigin:{},
  });
  void autoSnapshot;
  await new Promise(r => setTimeout(r, 30));
  const winB = host.state().windows.find(w => w.conversationId === "p1/handoff-b");
  assert.equal(winB.authHandoff, null);
  assert.equal(winB.url, "https://penecho.ai/projects");
  assert.ok(sharedSes.setCookies.some(c => c.name === "auto_cookie"));

  // Incognito conversation uses an ephemeral profile (never shared authProfileDir) and cancels cleanly.
  await host.runAction("open", { conversationId:"p1/handoff-incog", incognito:true, url:"https://private.example/login" });
  await host.runAction("auth_handoff", { conversationId:"p1/handoff-incog" });
  const incogStart = handoffStarts.at(-1);
  assert.equal(incogStart.opts.ephemeral, true);
  assert.notEqual(incogStart.opts.profileDir, authProfileDir(stateDir));
  const cancelled = await host.runAction("cancel_auth_handoff", { conversationId:"p1/handoff-incog" });
  assert.equal(cancelled.cancelled, true);
  assert.equal(incogStart.cancelled, true);
  fs.rmSync(incogStart.opts.profileDir, { recursive:true, force:true });

  // clear-profile wipes persistent auth profile directory too.
  fs.mkdirSync(authProfileDir(stateDir), { recursive:true });
  assert.equal(fs.existsSync(authProfileDir(stateDir)), true);
  await host.runAction("clear-profile");
  assert.equal(fs.existsSync(authProfileDir(stateDir)), false);
});

test("Google sign-in stays inside PenEcho embedded browser without opening system Chrome, and auth helpers remain accurate", async () => {
  // Interactive Google login URLs are detected while silent SSO /o/oauth2/v2/auth & /ServiceLogin pass through when cookies exist.
  assert.equal(isGoogleInteractiveSignInUrl("https://accounts.google.com/v3/signin/identifier?flowName=GeneralOAuthFlow"), true);
  assert.equal(isGoogleInteractiveSignInUrl("https://accounts.google.com/v3/signin/challenge/pwd?TL=abc"), true);
  assert.equal(isGoogleInteractiveSignInUrl("https://accounts.google.com/AccountChooser/signinchooser?service=mail"), true);
  assert.equal(isGoogleInteractiveSignInUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=123"), false);
  assert.equal(isGoogleInteractiveSignInUrl("https://accounts.google.com/ServiceLogin?service=mail"), false);
  assert.equal(hasActiveGoogleSessionCookies([{ name:"__Host-1PLSID", domain:"accounts.google.com" }]), true);

  // Auth/login/consent pages are distinguished from completed post-login destinations.
  assert.equal(isAuthOrLoginPageUrl("https://penecho.ai/auth.html#signin"), true);
  assert.equal(isAuthOrLoginPageUrl("https://penecho.ai/auth.html?socialConsentRequired=1"), true);
  assert.equal(isAuthOrLoginPageUrl("https://penecho.ai/api/v1/auth/google/start?returnTo=%2Fdashboard.html"), true);
  assert.equal(isAuthOrLoginPageUrl("https://auth.penecho.ai/oauth2/idpresponse?code=abc&state=xyz"), true);
  assert.equal(isAuthOrLoginPageUrl("https://penecho.ai/dashboard.html"), false);
  assert.equal(isAuthOrLoginPageUrl("https://mail.google.com/mail/u/0/#inbox"), false);

  // Exact Chromium SNSS UpdateTabNavigation (cmdId=6) parser extracts virtual_url and ignores trailing referrer_url (/oauth/callback)!
  const makeSnssCmd6 = (virtualUrl, referrerUrl) => {
    const vBytes = Buffer.from(virtualUrl, "utf8");
    const vPad = Buffer.alloc((4 - (vBytes.length % 4)) % 4);
    const rBytes = Buffer.from(referrerUrl, "utf8");
    const rPad = Buffer.alloc((4 - (rBytes.length % 4)) % 4);
    const pickleBody = Buffer.alloc(12 + vBytes.length + vPad.length + 4 + rBytes.length + rPad.length);
    pickleBody.writeInt32LE(101, 0); // tabId
    pickleBody.writeInt32LE(0, 4);   // navIndex
    pickleBody.writeUInt32LE(vBytes.length, 8);
    vBytes.copy(pickleBody, 12);
    const rOff = 12 + vBytes.length + vPad.length;
    pickleBody.writeUInt32LE(rBytes.length, rOff);
    rBytes.copy(pickleBody, rOff + 4);
    const pickleHdr = Buffer.alloc(4);
    pickleHdr.writeUInt32LE(pickleBody.length, 0);
    const cmdPayload = Buffer.concat([Buffer.from([6]), pickleHdr, pickleBody]);
    const recSize = Buffer.alloc(2);
    recSize.writeUInt16LE(cmdPayload.length, 0);
    return Buffer.concat([Buffer.from("SNSS\x03\x00\x00\x00"), recSize, cmdPayload]);
  };
  const exact32 = "https://penecho.ai/dashboard.htm"; // 32 bytes -> length % 4 === 0
  assert.equal(exact32.length % 4, 0);
  assert.deepEqual(
    extractUrlsFromSnssBuffer(makeSnssCmd6(exact32, "https://penecho.ai/oauth/callback?code=123&state=456"), { navCommandIds:[6] }),
    [exact32],
    "must extract only virtual_url and never mistake trailing referrer_url for a subsequent auth bounce"
  );

  // Live session completion detection waits past socialConsentRequired=1 and completes on /dashboard.html.
  const startUrl = "https://penecho.ai/api/v1/auth/google/start?returnTo=%2Fdashboard.html&mode=signup";
  const returnUrl = "https://penecho.ai/auth.html#signin";
  assert.equal(detectCompletedHandoffUrl({
    sessionUrls:[startUrl, "https://accounts.google.com/v3/signin/identifier", "https://penecho.ai/auth.html?socialConsentRequired=1"],
    startUrl,
    returnUrl,
  }), "", "must not complete while user still needs to accept social consent on /auth.html");
  assert.equal(detectCompletedHandoffUrl({
    sessionUrls:[startUrl, "https://accounts.google.com/v3/signin/identifier", "https://penecho.ai/auth.html?socialConsentRequired=1", "https://penecho.ai/dashboard.html"],
    startUrl,
    returnUrl,
  }), "https://penecho.ai/dashboard.html");

  // Starting from non-auth homepage "/" requires an auth hop first before "/" counts as post-login return.
  assert.equal(detectCompletedHandoffUrl({
    sessionUrls:["https://app.example.com/"],
    startUrl:"https://app.example.com/",
    returnUrl:"https://app.example.com/",
  }), "");
  assert.equal(detectCompletedHandoffUrl({
    sessionUrls:["https://app.example.com/", "https://accounts.google.com/v3/signin/identifier", "https://app.example.com/"],
    startUrl:"https://app.example.com/",
    returnUrl:"https://app.example.com/",
  }), "https://app.example.com/");

  // pickHandoffStartUrl reuses same-site GET OAuth start URL so user doesn't have to click Continue with Google twice.
  assert.equal(
    pickHandoffStartUrl({
      pendingOAuthStartUrl:startUrl,
      blockedUrl:"https://accounts.google.com/v3/signin/identifier?flowName=GeneralOAuthFlow",
      targetUrl:returnUrl,
    }),
    startUrl
  );

  // Owner rule (PE-1248): never open a system Chrome window or redirect out of PenEcho's embedded browser for Google sign-in.
  // Navigation and redirects into accounts.google.com stay right inside the embedded tab, and OAuth popups open in-app.
  const fake = makeFakeElectron();
  const autoStarts = [];
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:path.join(temp, "proactive-state"),
    detectBrowsers:() => [{ id:"chrome", name:"Google Chrome", incognitoFlag:"--incognito", path:"/fake/chrome" }],
    startAuthHandoff:opts => {
      const rec = { opts, active:true };
      autoStarts.push(rec);
      return {
        meta:{ id:`auto-${autoStarts.length}`, browser:"chrome", name:"Google Chrome", targetUrl:opts.returnUrl || opts.url, startUrl:opts.url, startedAt:Date.now(), status:"waiting" },
        isActive:() => rec.active,
        finish:async () => ({ id:`auto-${autoStarts.length}`, browser:"chrome", name:"Google Chrome", targetUrl:opts.returnUrl || opts.url, landingUrl:returnUrl, targetUrls:[returnUrl], cookies:[], localStorageByOrigin:{} }),
        cancel:async () => { rec.active = false; return { ok:true, cancelled:true }; },
      };
    },
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/proactive", url:returnUrl });
  const wc = fake.createdViews[0].webContents;
  let navPrevented = false;
  wc.emit("will-navigate", { preventDefault() { navPrevented = true; } }, startUrl);
  let redirPrevented = false;
  wc.emit("will-redirect", { preventDefault() { redirPrevented = true; } }, "https://accounts.google.com/v3/signin/identifier?flowName=GeneralOAuthFlow");
  assert.equal(navPrevented, false, "must not block in-pane navigation during Google sign-in");
  assert.equal(redirPrevented, false, "must not intercept Google sign-in redirects to launch an external browser");
  assert.equal(autoStarts.length, 0, "must never automatically launch a system Chrome window for Google login");
  assert.equal(host.state().windows[0].authHandoff, null);
  assert.equal(host.state().windows[0].authBlocked, null);

  // Popup Google sign-in opens in-app inside PenEcho (sharing the embedded session) rather than launching system Chrome.
  const popupPolicy = wc._invokeWindowOpen({ url:"https://accounts.google.com/v3/signin/identifier?flowName=GeneralOAuthFlow", disposition:"new-window", features:"width=500,height=600" });
  assert.equal(popupPolicy.action, "allow");
  assert.equal(popupPolicy.overrideBrowserWindowOptions?.webPreferences?.session, fake.createdViews[0].session);
  assert.equal(popupPolicy.overrideBrowserWindowOptions?.webPreferences?.sandbox, true);
  assert.equal(popupPolicy.overrideBrowserWindowOptions?.webPreferences?.contextIsolation, true);
  assert.equal(popupPolicy.overrideBrowserWindowOptions?.webPreferences?.nodeIntegration, false);
  assert.equal(popupPolicy.overrideBrowserWindowOptions?.webPreferences?.nodeIntegrationInSubFrames, true);
  await new Promise(r => setImmediate(r));
  assert.equal(autoStarts.length, 0, "popup Google sign-in must stay inside PenEcho and never launch system Chrome");

  // Shared session registers the sandboxed Chrome-compat frame preload and keeps strict view isolation.
  const sharedSes = fake.createdViews[0].session;
  assert.equal(fs.existsSync(EMBEDDED_BROWSER_PRELOAD), true);
  assert.deepEqual(sharedSes.preloadScripts, [{
    id:EMBEDDED_BROWSER_PRELOAD_ID,
    type:"frame",
    filePath:EMBEDDED_BROWSER_PRELOAD,
  }]);
  assert.equal(fake.createdViews[0].webPreferences.sandbox, true);
  assert.equal(fake.createdViews[0].webPreferences.contextIsolation, true);
  assert.equal(fake.createdViews[0].webPreferences.nodeIntegration, false);
  assert.equal(fake.createdViews[0].webPreferences.nodeIntegrationInSubFrames, true);

  // Incognito sessions also register the sandboxed Chrome-compat frame preload.
  await host.runAction("open", { conversationId:"p1/incog-preload", incognito:true, url:"https://accounts.google.com/" });
  const incogSes = fake.createdViews.at(-1).session;
  assert.notEqual(incogSes, sharedSes);
  assert.deepEqual(incogSes.preloadScripts, [{
    id:EMBEDDED_BROWSER_PRELOAD_ID,
    type:"frame",
    filePath:EMBEDDED_BROWSER_PRELOAD,
  }]);

  // Verify apps/desktop/embedded-browser-preload.js populates window.chrome.{app,csi,loadTimes} without exposing Electron/Node or chrome.runtime.
  const executedScripts = [];
  const preloadSrc = fs.readFileSync(EMBEDDED_BROWSER_PRELOAD, "utf8");
  vm.runInNewContext(preloadSrc, {
    require:id => {
      assert.equal(id, "electron");
      return {
        webFrame:{
          executeJavaScript:async code => { executedScripts.push(code); },
        },
      };
    },
  });
  assert.equal(executedScripts.length, 1);
  const pageWindow = { chrome:{ existingFlag:true } };
  const pageContext = {
    window:pageWindow,
    performance:{
      timeOrigin:1700000000000,
      now:() => 42.6,
      getEntriesByType:() => [{ nextHopProtocol:"h2", responseStart:12, domContentLoadedEventEnd:35, loadEventEnd:41 }],
    },
  };
  vm.runInNewContext(executedScripts[0], pageContext);
  assert.equal(pageWindow.chrome.existingFlag, true, "preserves existing window.chrome properties");
  assert.equal(pageWindow.chrome.runtime, undefined, "must not spoof chrome.runtime extension API");
  assert.equal(pageWindow.chrome.app.isInstalled, false);
  assert.equal(pageWindow.chrome.app.getDetails(), null);
  assert.equal(pageWindow.chrome.app.getIsInstalled(), false);
  assert.equal(pageWindow.chrome.app.runningState(), "cannot_run");
  const csi = pageWindow.chrome.csi();
  assert.equal(csi.startE, 1700000000000);
  assert.equal(csi.pageT, 43);
  assert.equal(csi.tran, 15);
  const lt = pageWindow.chrome.loadTimes();
  assert.equal(lt.wasFetchedViaSpdy, true);
  assert.equal(lt.npnNegotiatedProtocol, "h2");
  assert.equal(pageContext.require, undefined);
  assert.equal(pageContext.process, undefined);
});

test("ChromiumWorkspaceBackend safe recover_auth preserves valid Google logins and auth_handoff imports cookies & storage via CDP", async () => {
  const cdpCalls = [];
  let currentCookies = [
    { name:"__Host-GAPS", domain:"accounts.google.com", path:"/", secure:true, httpOnly:true },
    { name:"__Host-1PLSID", domain:"accounts.google.com", path:"/", secure:true, httpOnly:true },
    { name:"SID", domain:".google.com", path:"/", secure:true, httpOnly:true },
  ];
  const fakeClient = new EventEmitter();
  fakeClient.closed = false;
  fakeClient.close = () => { fakeClient.closed = true; };
  fakeClient.send = async (method, params = {}, sessionId = "") => {
    cdpCalls.push({ method, params, sessionId });
    if (method === "Target.createTarget") return { targetId:"t-1" };
    if (method === "Target.attachToTarget") return { sessionId:"s-1" };
    if (method === "Network.getCookies") return { cookies:currentCookies };
    if (method === "Page.navigate") {
      setImmediate(() => {
        fakeClient.emit("event", { sessionId, method:"Page.domContentLoadedEventFired", params:{} });
        fakeClient.emit("event", { sessionId, method:"Page.loadEventFired", params:{} });
      });
      return { loaderId:"l-1" };
    }
    if (method === "Runtime.evaluate") {
      if (String(params.expression || "").includes("localStorage.setItem")) return { result:{ value:1 } };
      return { result:{ value:{ url:"https://penecho.ai/projects", title:"PenEcho" } } };
    }
    if (method === "Page.getNavigationHistory") return { currentIndex:0, entries:[{}] };
    return {};
  };

  const stateDir = path.join(temp, "cdp-backend-auth");
  fs.mkdirSync(stateDir, { recursive:true });
  const backend = new ChromiumWorkspaceBackend({
    stateDirectory:stateDir,
    detectBrowsers:() => [{ id:"chrome", name:"Google Chrome", incognitoFlag:"--incognito", path:"/fake/chrome" }],
    startAuthHandoff:opts => ({
      meta:{ id:"cdp-h1", browser:"chrome", name:"Google Chrome", targetUrl:opts.url, startedAt:Date.now(), status:"waiting" },
      isActive:() => true,
      finish:async () => ({
        id:"cdp-h1",
        browser:"chrome",
        name:"Google Chrome",
        targetUrl:opts.url,
        landingUrl:"https://penecho.ai/projects",
        targetUrls:["https://penecho.ai/projects"],
        cookies:[{ name:"__Host-session", value:"cdp-tok", domain:"penecho.ai", path:"/", secure:true, httpOnly:true, session:true, expires:-1, sameSite:"Lax" }],
        localStorageByOrigin:{ "https://penecho.ai":[["cloud_tok", "t1"]] },
      }),
      cancel:async () => ({ ok:true, cancelled:true }),
    }),
  });
  backend.pool = { child:{ exitCode:0, kill() {} }, client:fakeClient };

  await backend.runAction("open", { conversationId:"p1/cdp-auth", url:"https://penecho.ai/auth.html" });
  // Safe recover_auth with valid Google session cookies: ZERO Storage.clearDataForOrigin & ZERO Network.deleteCookies.
  const safeRes = await backend.runAction("recover_auth", { conversationId:"p1/cdp-auth", url:"https://penecho.ai/auth.html" });
  assert.equal(safeRes.removedCookies, 0);
  assert.equal(cdpCalls.some(c => c.method === "Storage.clearDataForOrigin"), false);
  assert.equal(cdpCalls.some(c => c.method === "Network.deleteCookies"), false);

  // When ONLY __Host-GAPS exists, recover_auth deletes only __Host-GAPS.
  currentCookies = [{ name:"__Host-GAPS", domain:"accounts.google.com", path:"/", secure:true, httpOnly:true }];
  const onlyGapsRes = await backend.runAction("recover_auth", { conversationId:"p1/cdp-auth", url:"https://penecho.ai/auth.html" });
  assert.equal(onlyGapsRes.removedCookies, 1);
  assert.deepEqual(
    cdpCalls.filter(c => c.method === "Network.deleteCookies").map(c => c.params),
    [{ name:"__Host-GAPS", domain:"accounts.google.com", path:"/" }]
  );

  // auth_handoff -> complete_auth_handoff imports cookies via Storage.setCookies and localStorage via Runtime.evaluate.
  const started = await backend.runAction("auth_handoff", { conversationId:"p1/cdp-auth", url:"https://penecho.ai/auth.html" });
  assert.equal(started.authHandoff.status, "waiting");
  const done = await backend.runAction("complete_auth_handoff", { conversationId:"p1/cdp-auth" });
  assert.equal(done.ok, true);
  assert.equal(done.importedCookies, 1);
  assert.equal(done.importedStorageKeys, 1);
  const setCall = cdpCalls.find(c => c.method === "Storage.setCookies");
  assert.ok(setCall);
  assert.equal(setCall.params.cookies[0].name, "__Host-session");
  assert.equal("domain" in setCall.params.cookies[0], false);
  await backend.close();
});

test("Desktop EmbeddedBrowserHost isolates conversations, shares instance session, supports incognito, OAuth popups, and DIP docking", async () => {
  const fake = makeFakeElectron({ zoomFactor:1.25 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [{ id:"chrome", name:"Google Chrome", incognitoFlag:"--incognito", path:"/fake/chrome" }],
  });
  closers.push(() => host.closeAll());

  // Baseline 1 & 2: two separate conversations open independent windows sharing persist:penecho-browser.
  await host.runAction("open", { conversationId:"p1/line-a", url:"https://a.example" });
  await host.runAction("open", { conversationId:"p1/line-b", url:"https://b.example" });
  assert.equal(fake.createdViews.length, 2);
  assert.equal(fake.createdViews[0].session.partition, SHARED_PARTITION);
  assert.equal(fake.createdViews[1].session.partition, SHARED_PARTITION);
  assert.equal(fake.createdViews[0].session, fake.createdViews[1].session, "normal conversations share one PenEcho-instance session");

  // Baseline 4: clean Chrome UA (no Electron/PenEcho tokens) and permissive normal browser behavior.
  const ua = cleanChromeUserAgent(fake.createdViews[0].session.getUserAgent());
  assert.doesNotMatch(ua, /Electron|PenEcho/i);
  assert.match(ua, /Chrome\//);
  let granted = false;
  fake.createdViews[0].session.permissionHandler(null, "notifications", ok => { granted = ok; });
  assert.equal(granted, true);

  // OAuth popup allowed with shared session; regular _blank opens new tab in same conversation.
  const oauthDecision = fake.createdViews[0].webContents._invokeWindowOpen({ url:"https://accounts.google.com/o/oauth2/auth", disposition:"foreground-tab", features:"" });
  assert.equal(oauthDecision.action, "allow");
  assert.equal(oauthDecision.overrideBrowserWindowOptions.webPreferences.session, fake.createdViews[0].session);
  const blankDecision = fake.createdViews[0].webContents._invokeWindowOpen({ url:"https://docs.example", disposition:"foreground-tab", features:"" });
  assert.equal(blankDecision.action, "deny");
  await new Promise(r => setImmediate(r));
  assert.equal((await host.runAction("tabs", { conversationId:"p1/line-a" })).tabs.length, 2);

  // Baseline 3: incognito conversation gets an isolated ephemeral non-persist session wiped on close.
  await host.runAction("open", { conversationId:"p1/line-incog", incognito:true, url:"https://private.example" });
  const incogView = fake.createdViews.at(-1);
  assert.notEqual(incogView.session.partition, SHARED_PARTITION);
  assert.ok(!incogView.session.partition.startsWith("persist:"));

  // Docking & occlusion with zoomFactor=1.25 DIP scaling.
  await host.syncHost({ conversationId:"p1/line-a", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  assert.equal(fake.childViews.length, 1);
  assert.deepEqual(fake.childViews[0].bounds, { x:500, y:100, width:750, height:875 });
  // Two-step deferDetach: captures still while keeping native view mounted until renderer finishes painting, then detaches on hasStill:true.
  const activeViewA = fake.childViews[0];
  const deferredSync = await host.syncHost({ conversationId:"p1/line-a", visible:false, occluded:true, bounds:null, deferDetach:true });
  assert.equal(deferredSync.deferred, true);
  assert.match(deferredSync.still, /^data:image\/png;base64,/);
  assert.equal(fake.childViews.length, 1, "deferDetach keeps WebContentsView mounted until renderer paints the still picture");
  let captureCallsWhileHasStill = 0;
  const origCapture = activeViewA.webContents.capturePage;
  activeViewA.webContents.capturePage = async () => { captureCallsWhileHasStill++; return origCapture(); };
  await host.syncHost({ conversationId:"p1/line-a", visible:false, occluded:true, bounds:null, hasStill:true });
  assert.equal(fake.childViews.length, 0, "native WebContentsView hides once renderer reports still picture is painted");
  assert.equal(captureCallsWhileHasStill, 0, "hasStill skips duplicate capturePage");

  // Re-mounting and immediate one-shot occlusion also returns still picture and hides view.
  await host.syncHost({ conversationId:"p1/line-a", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  assert.equal(fake.childViews.length, 1);
  const occludedSync = await host.syncHost({ conversationId:"p1/line-a", visible:true, occluded:true, bounds:{ x:400, y:80, width:600, height:700 } });
  assert.equal(fake.childViews.length, 0, "native WebContentsView hides when PenEcho menu/modal occludes it");
  assert.match(occludedSync.still, /^data:image\/png;base64,/, "a still picture of the page stands in while the view is hidden");

  // If unoccluded sync arrives before slow capturePage settles, slow sync is marked stale and leaves native view mounted.
  await host.syncHost({ conversationId:"p1/line-a", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  let releaseSlowCapture;
  activeViewA.webContents.capturePage = () => new Promise(resolve => { releaseSlowCapture = () => resolve({ isEmpty:() => false, toPNG:() => Buffer.from("png") }); });
  const slowOcclusion = host.syncHost({ conversationId:"p1/line-a", visible:false, occluded:true, bounds:null, deferDetach:true });
  await host.syncHost({ conversationId:"p1/line-a", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  releaseSlowCapture();
  const slowResult = await slowOcclusion;
  assert.equal(slowResult.stale, true);
  assert.equal(slowResult.still, "");
  assert.equal(fake.childViews.length, 1, "stale occlusion never detaches live view after menu already closed");
  activeViewA.webContents.capturePage = origCapture;

  // Accessibility snapshot, ref click, and ref select via CDP debugger (backendDOMNodeId).
  const snap = await host.runAction("snapshot", { conversationId:"p1/line-b" });
  assert.match(snap.snapshot, /button "Submit" \[ref=e1\]/);
  assert.match(snap.snapshot, /combobox "Country" \[ref=e2\]/);
  const clicked = await host.runAction("click", { conversationId:"p1/line-b", ref:"e1" });
  assert.equal(clicked.x, 140);
  assert.equal(clicked.y, 220);
  const selected = await host.runAction("select", { conversationId:"p1/line-b", ref:"e2", value:"US" });
  assert.equal(selected.ok, true);

  // Redirect ERR_ABORTED (-3) settles cleanly; eval error surfaces as 400 EVAL_FAILED.
  const redir = await host.runAction("navigate", { conversationId:"p1/line-b", url:"https://redirect.example/start" });
  assert.equal(redir.url, "https://redirect.example/final");
  await assert.rejects(host.runAction("eval", { conversationId:"p1/line-b", expression:"THROW_EVAL()" }), err => err.code === "EVAL_FAILED" && err.status === 400);

  // Switching normal -> incognito with replace=true navigates only ONCE (no double loadURL race).
  await host.runAction("open", { conversationId:"p1/line-a", incognito:true, replace:true, url:"https://once.example" });
  const replacedView = fake.createdViews.at(-1);
  assert.deepEqual(replacedView.webContents._loads, ["https://once.example/"]);

  // Explicit close bypasses beforeunload (will-prevent-unload) and leaves line-b intact.
  replacedView.webContents._blockUnload = true;
  await host.runAction("close_window", { conversationId:"p1/line-a" });
  assert.equal(replacedView.webContents.isDestroyed(), true);
  await host.runAction("close_window", { conversationId:"p1/line-incog" });
  assert.equal(incogView.session.cleared, 1);
  const remaining = (await host.runAction("windows")).windows;
  assert.deepEqual(remaining.map(w => w.conversationId), ["p1/line-b"]);
  assert.equal(remaining[0].url, "https://redirect.example/final");
});

test("DesktopLink + BrowserWorkspace + /api/browser lazy-loaded help + zero eager MCP injection on Claude/Codex", async () => {
  const fake = makeFakeElectron();
  const [desktopEnd, serverEnd] = linkPair();
  attachBrowserHost(desktopEnd, { getMainWindow:() => fake.mainWindow, stateDir:temp, embeddedHost:createEmbeddedBrowserHost({ electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:temp }) });

  const stateDir = path.join(temp, "srv-state");
  const homeDir = path.join(temp, "srv-home");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(homeDir, { recursive:true });
  const browser = createBrowser({
    stateDirectory:stateDir,
    home:homeDir,
    browserFile:path.join(homeDir, ".penecho", "browser.json"),
    engineOptions:{ inDesktopAppFn:() => false, browserPathFn:() => null },
    workspaceOptions:{ desktopLink:serverEnd },
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (await browser.handle(req, res, url)) return;
    res.writeHead(404); res.end();
  });
  await listen(server);
  const port = server.address().port;
  await browser.announce(port);
  closers.push(async () => { await browser.close(); desktopEnd.close(); serverEnd.close(); await closeServer(server); });

  const envA = {
    PENECHO_BROWSER_URL:`http://127.0.0.1:${port}/api/browser`,
    PENECHO_BROWSER_PASS:browser.token,
    PENECHO_BROWSER_ENDPOINT:browser.endpointFile,
    PENECHO_BROWSER_PROOF_KEY:browser.proofKey,
    PENECHO_BROWSER_INSTANCE:browser.instanceId,
    PENECHO_PROJECT:"demo",
    PENECHO_LINE:"alpha",
  };
  const openA = await callBrowser({ env:envA, body:{ action:"open", url:"https://alpha.test" } });
  assert.equal(openA.status, 200);
  assert.equal(openA.json.conversationId, "demo/alpha");

  // Lazy-loaded help returns compact per-action parameter guide on demand.
  const helpRes = await callBrowser({ env:envA, body:{ action:"help" } });
  assert.equal(helpRes.status, 200);
  assert.equal(helpRes.json.ok, true);
  assert.ok(helpRes.json.workspaceParams?.open && helpRes.json.workspaceParams?.snapshot && helpRes.json.workspaceParams?.wait_for_user);

  // Pause blocks agent mutations (including eval) with 409, resume unblocks; wait_for_user resolves on complete_user_wait.
  await browser.workspace.dispatch({ action:"pause", conversationId:"demo/alpha" }, { fromUi:true });
  const pausedAttempt = await callBrowser({ env:envA, body:{ action:"navigate", url:"https://blocked.test" } });
  assert.equal(pausedAttempt.status, 409);
  assert.equal(pausedAttempt.json.code, "BROWSER_PAUSED");
  const pausedEval = await callBrowser({ env:envA, body:{ action:"eval", expression:"1+1" } });
  assert.equal(pausedEval.status, 409);
  assert.equal(pausedEval.json.code, "BROWSER_PAUSED");
  await browser.workspace.dispatch({ action:"resume", conversationId:"demo/alpha" }, { fromUi:true });

  // Scoped (folder-restricted) tokens cannot navigate to file:// URLs outside approved roots.
  const allowedDir = path.join(temp, "scoped-ok"), forbiddenDir = path.join(temp, "scoped-no");
  fs.mkdirSync(allowedDir, { recursive:true });
  fs.mkdirSync(forbiddenDir, { recursive:true });
  const secretFile = path.join(forbiddenDir, "secret.html");
  fs.writeFileSync(secretFile, "secret");
  const scopedToken = browser.issueScope({ roots:[allowedDir], workId:"demo/alpha/work-1" });
  const deniedFileNav = await callBrowser({
    url:envA.PENECHO_BROWSER_URL,
    pass:scopedToken,
    endpointFile:envA.PENECHO_BROWSER_ENDPOINT,
    proofKey:envA.PENECHO_BROWSER_PROOF_KEY,
    instanceId:envA.PENECHO_BROWSER_INSTANCE,
    allowGlobalDiscovery:false,
    conversationId:"demo/alpha",
    body:{ action:"navigate", url:`file://${secretFile}` },
    env:{},
  });
  assert.equal(deniedFileNav.status, 403);
  assert.equal(deniedFileNav.json.code, "PATH_OUTSIDE_SCOPE");

  const waitPromise = callBrowser({ env:envA, body:{ action:"wait_for_user", reason:"Sign in please", timeoutMs:5000 } });
  await new Promise(r => setTimeout(r, 60));
  await browser.workspace.dispatch({ action:"complete_user_wait", conversationId:"demo/alpha" }, { fromUi:true });
  const waitRes = await waitPromise;
  assert.equal(waitRes.status, 200);
  assert.equal(waitRes.json.resumed, true);

  // Closing the window immediately aborts an in-flight long wait instead of blocking for 15s.
  const startedWait = Date.now();
  const longWait = callBrowser({ env:envA, body:{ action:"wait", ms:15000 } });
  await new Promise(r => setTimeout(r, 60));
  const closedNow = await browser.workspace.dispatch({ action:"close_window", conversationId:"demo/alpha" }, { fromUi:true });
  assert.equal(closedNow.closed, true);
  const abortedWait = await longWait;
  assert.equal(abortedWait.status, 499);
  assert.ok(Date.now() - startedWait < 2000, `close_window should abort active wait promptly, took ${Date.now() - startedWait}ms`);

  // Zero eager MCP server injection on Claude Code or Codex launch commands (lazy-loaded via agent-help.md + helper).
  const binDir = path.join(temp, "fake-cli-bin");
  fs.mkdirSync(binDir, { recursive:true });
  for (const name of ["claude", "codex"]) fs.writeFileSync(path.join(binDir, name), "#!/bin/sh\necho 1.0.0\n", { mode:0o755 });
  const agents = createAgents({ env:{ HOME:homeDir, PATH:binDir }, appFolders:[] });
  const claudeCmd = agents.command("claude", { workdir:homeDir, docs:homeDir, also:[] });
  assert.ok(!claudeCmd.args.includes("--mcp-config"), "Claude Code runs must not inject an extra MCP server");
  assert.ok(!claudeCmd.args.some(a => /penecho-browser/i.test(a)));
  const codexCmd = agents.command("codex", { workdir:homeDir, docs:homeDir, also:[] });
  assert.ok(!codexCmd.args.some(a => /mcp_servers\.penecho_browser/i.test(a)), "Codex runs must not inject an extra MCP server");
  assert.deepEqual(codexCmd.args.slice(-1), ["app-server"]);
  assert.equal(fs.existsSync(path.join(__dirname, "../../modules/mcp/browser-stdio.js")), false, "unused eager MCP server file is removed");

  // System instructions stay lean (1-line pointer); PenEcho CLI omits embedded browser prompts/docs/tools; Desktop keeps them compact.
  const ctx = { project:"Demo", docs:"/docs", code:false, slug:"a", base:"main", topicPath:"lines/a.md", detailPath:"works/a/work-1.md", words:"Fix it", files:[], said:[], note:"", moved:false, continuing:false };
  const claudeInst = buildInstructions({ ...ctx, agent:"claude", embeddedBrowser:true }, { kind:"work" });
  assert.match(claudeInst, /embedded browser or a headless check/);
  assert.match(claudeInst, /see \/docs\/\.penecho\/agent-help\.md/);
  assert.doesNotMatch(claudeInst, /agent-help-cli\.md/);
  assert.doesNotMatch(claudeInst, /browser_snapshot|browser_click|mcp_servers/);
  const claudeCliInst = buildInstructions({ ...ctx, agent:"claude", embeddedBrowser:false }, { kind:"work" });
  assert.doesNotMatch(claudeCliInst, /embedded browser/i);
  assert.doesNotMatch(claudeCliInst, /\/agent-help\.md\b/);
  assert.match(claudeCliInst, /first read \/docs\/\.penecho\/agent-help-cli\.md/);
  assert.match(claudeCliInst, /For a headless check they did not ask to do in their own browser, see \/docs\/\.penecho\/agent-help-cli\.md/);
  const builtInCliInst = buildInstructions({ ...ctx, agent:"penecho", embeddedBrowser:false }, { kind:"work" });
  assert.doesNotMatch(builtInCliInst, /embedded browser/i);
  assert.match(builtInCliInst, /For a headless check they did not ask to do in their own browser, use your native `browser` tool/);
  const helpDesktop = AgentHelp.text({ embeddedBrowser:true });
  assert.doesNotMatch(helpDesktop, /browser_\*` MCP tools/);
  assert.match(helpDesktop, /\{"action":"help"\}/);
  assert.match(helpDesktop, /## Browser & Embedded Browser/);
  const helpCli = AgentHelp.text({ embeddedBrowser:false });
  assert.match(helpCli, /## Browser checks/);
  assert.doesNotMatch(helpCli, /Embedded browser|wait_for_user|close_window|open_incognito/i);

  // Desktop and CLI install into separate files (agent-help.md vs agent-help-cli.md) so they never overwrite each other.
  const helpDir = path.join(temp, "help-split", ".penecho");
  assert.equal(AgentHelp.install(helpDir, { embeddedBrowser:true }), true);
  assert.equal(AgentHelp.install(helpDir, { embeddedBrowser:false }), true);
  assert.match(fs.readFileSync(path.join(helpDir, AgentHelp.NAME), "utf8"), /## Browser & Embedded Browser/);
  assert.doesNotMatch(fs.readFileSync(path.join(helpDir, AgentHelp.CLI_NAME), "utf8"), /Embedded browser|wait_for_user|close_window|open_incognito/i);
  // Re-installing Desktop never clobbers CLI's copy (and vice versa).
  assert.equal(AgentHelp.install(helpDir, { embeddedBrowser:true }), false);
  assert.equal(AgentHelp.install(helpDir, { embeddedBrowser:false }), false);

  // Store.refreshMemory refreshes agent-help-cli.md even when a project has no MEMORY.md and quickLines is false.
  const { Store } = require("../../modules/projects/store.js");
  const noMemRoot = path.join(temp, "no-mem-store");
  const noMemDocs = path.join(noMemRoot, "docs");
  fs.mkdirSync(noMemDocs, { recursive:true });
  const noMemStore = new Store({ directory:path.join(noMemRoot, "state") });
  noMemStore.refreshMemory({ id:"p-nomem", name:"NoMem", prefix:"NM", docsPath:noMemDocs, quickLines:false });
  const noMemCliHelp = path.join(noMemDocs, ".penecho", AgentHelp.CLI_NAME);
  assert.equal(fs.existsSync(noMemCliHelp), true);
  assert.doesNotMatch(fs.readFileSync(noMemCliHelp, "utf8"), /Embedded browser/i);
  const { browserTool } = await import("../../modules/agents/penecho-runner.mjs");
  const desktopTool = browserTool({ url:"http://127.0.0.1:1/api/browser", pass:"p", embedded:true });
  const cliTool = browserTool({ url:"http://127.0.0.1:1/api/browser", pass:"p", embedded:false });
  assert.ok(desktopTool.description.length < 360, `built-in desktop browser tool description should stay lean (got ${desktopTool.description.length} chars)`);
  assert.match(desktopTool.description, /embedded browser/i);
  assert.match(desktopTool.parameters.properties.payload.description, /"action":"open"/);
  assert.ok(cliTool.description.length < 360, `built-in CLI browser tool description should stay lean (got ${cliTool.description.length} chars)`);
  assert.doesNotMatch(cliTool.description, /embedded browser/i);
  assert.doesNotMatch(cliTool.parameters.properties.payload.description, /"action":"open"/);

  // CLI /api/browser (no DesktopLink) omits embedded browser workspace help and rejects workspace actions cleanly.
  const { usageText } = require("../../modules/browser/browser-call.js");
  assert.doesNotMatch(usageText({}), /Embedded browser|wait_for_user|"action":"open"/);
  assert.match(usageText({ PENECHO_BROWSER_EMBEDDED:"1" }), /Embedded browser actions/);
  const cliStateDir = path.join(temp, "cli-srv-state");
  fs.mkdirSync(cliStateDir, { recursive:true });
  const cliBrowser = createBrowser({
    stateDirectory:cliStateDir,
    home:homeDir,
    browserFile:path.join(cliStateDir, "browser.json"),
    engineOptions:{ inDesktopAppFn:() => false, browserPathFn:() => null },
  });
  const cliServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (await cliBrowser.handle(req, res, url)) return;
    res.writeHead(404); res.end();
  });
  await listen(cliServer);
  const cliPort = cliServer.address().port;
  await cliBrowser.announce(cliPort);
  closers.push(async () => { await cliBrowser.close(); await closeServer(cliServer); });
  const cliEnv = {
    PENECHO_BROWSER_URL:`http://127.0.0.1:${cliPort}/api/browser`,
    PENECHO_BROWSER_PASS:cliBrowser.token,
    PENECHO_BROWSER_ENDPOINT:cliBrowser.endpointFile,
    PENECHO_BROWSER_PROOF_KEY:cliBrowser.proofKey,
    PENECHO_BROWSER_INSTANCE:cliBrowser.instanceId,
  };
  const cliHelp = await callBrowser({ env:cliEnv, body:{ action:"help" } });
  assert.equal(cliHelp.status, 200);
  assert.equal(cliHelp.json.workspaceActions, undefined);
  assert.equal(cliHelp.json.workspaceParams, undefined);
  assert.doesNotMatch(JSON.stringify(cliHelp.json), /wait_for_user|open_incognito|"action":"open"/);
  const cliOpen = await callBrowser({ env:cliEnv, body:{ action:"open", url:"https://alpha.test" } });
  assert.equal(cliOpen.status, 503);
  assert.equal(cliOpen.json.code, "EMBEDDED_BROWSER_UNAVAILABLE");

  // Cross-instance isolation: even when Desktop starts first and owns shared ~/.penecho/browser.json,
  // a CLI agent falling back to its own $PENECHO_BROWSER_FILE (instanceFile) still hits CLI (503), never Desktop.
  const sharedDiscovery = path.join(temp, "shared-cli-desktop-browser.json");
  const desktopSideState = path.join(temp, "desktop-owns-shared-state");
  const cliSideState = path.join(temp, "cli-behind-desktop-state");
  fs.mkdirSync(desktopSideState, { recursive:true });
  fs.mkdirSync(cliSideState, { recursive:true });
  const deskBrowser = createBrowser({
    stateDirectory:desktopSideState,
    home:homeDir,
    browserFile:sharedDiscovery,
    engineOptions:{ inDesktopAppFn:() => false, browserPathFn:() => null },
    workspaceOptions:{ desktopLink:serverEnd },
  });
  const deskSrv = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (await deskBrowser.handle(req, res, url)) return;
    res.writeHead(404); res.end();
  });
  await listen(deskSrv);
  const deskPort = deskSrv.address().port;
  const deskAnnounced = await deskBrowser.announce(deskPort);
  assert.equal(deskAnnounced.written, true);
  closers.push(async () => { await deskBrowser.close(); await closeServer(deskSrv); });

  const cliBehind = createBrowser({
    stateDirectory:cliSideState,
    home:homeDir,
    browserFile:sharedDiscovery,
    engineOptions:{ inDesktopAppFn:() => false, browserPathFn:() => null },
  });
  const cliBehindSrv = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (await cliBehind.handle(req, res, url)) return;
    res.writeHead(404); res.end();
  });
  await listen(cliBehindSrv);
  const cliBehindPort = cliBehindSrv.address().port;
  const cliAnnounced = await cliBehind.announce(cliBehindPort);
  assert.equal(cliAnnounced.written, false, "Desktop keeps the shared browser.json");
  closers.push(async () => { await cliBehind.close(); await closeServer(cliBehindSrv); });

  const fallbackOpen = await callBrowser({
    env:{ PENECHO_BROWSER_FILE:cliBehind.instanceFile },
    body:{ action:"open", url:"https://alpha.test" },
  });
  assert.equal(fallbackOpen.status, 503);
  assert.equal(fallbackOpen.json.code, "EMBEDDED_BROWSER_UNAVAILABLE");
  const fallbackHelp = await callBrowser({
    env:{ PENECHO_BROWSER_FILE:cliBehind.instanceFile },
    body:{ action:"help" },
  });
  assert.equal(fallbackHelp.status, 200);
  assert.equal(fallbackHelp.json.workspaceActions, undefined);
});

test("browser-pane UI renders an icon-only button only in PenEcho Desktop apps on Line, Orchestrator and New line pages (never CLI or Cloud), detects modal overlays, and maps letterboxed preview clicks accurately", () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const paneCss = require("../helpers/source.js").source("apps/web/lines/browser-pane.css");
  const pagesSrc = require("../helpers/source.js").source("apps/web/lines/pages.js");
  assert.doesNotMatch(paneSrc, /\bdivider\s*:\s*true\b/, "openMenu expects sep:true, not divider:true");
  assert.match(paneSrc, /\bsep\s*:\s*true\b/);
  assert.match(paneSrc, /dialog\[open\]/);
  assert.match(paneSrc, /\.pld-back/);
  assert.match(paneSrc, /\.lp-panel\.is-popped/);
  assert.doesNotMatch(pagesSrc, /railBrowserHTML/, "global rail footer must not render a browser button");
  // Chrome-style tabbar: .lb-tabs does NOT flex:1 (so circular + sits immediately next to the last tab).
  assert.match(paneCss, /\.lb-tabs\s*\{[^}]*flex:\s*0\s+1\s+auto;/);
  assert.match(paneCss, /\.lb-ic-btn\.lb-newtab\s*\{[^}]*border-radius:\s*50%;/);
  // In-pane auth-blocked recovery banner + favicon support exist in browser-pane.js;
  // it must never redirect/prompt the user to sign in via an external Chrome window or occlude the page behind an auth card.
  assert.match(paneSrc, /is-auth-blocked/);
  assert.match(paneSrc, /browser-recover-auth/);
  assert.match(paneSrc, /browser-open-external/);
  assert.match(paneSrc, /lb-tab-fav/);
  assert.doesNotMatch(paneSrc, /browser-auth-handoff|Sign in via|lb-auth-card|authCardShown/);

  const evalPane = ({ desktop = true, hosted = null, embed = null, thisComputer = true } = {}) => {
    const winListeners = [];
    const docListeners = [];
    let timeouts = 0;
    let intervals = 0;
    let fetches = 0;
    const win = {
      addEventListener(type, fn) { winListeners.push({ type, fn }); },
      dispatchEvent() {},
      PenEchoCanvasShell:{ active:false },
      ...(desktop ? {
        penechoDesktop:{
          embeddedBrowser:{
            onState() {},
            onFocus() {},
            syncHost:() => Promise.resolve({ ok:true }),
            getState:() => Promise.resolve(null),
          },
        },
      } : {}),
    };
    const doc = {
      readyState:"complete",
      hidden:false,
      body:null,
      addEventListener(type, fn) { docListeners.push({ type, fn }); },
      querySelector:() => null,
      getElementById:() => null,
    };
    const S = { thisComputer, route:{ view:"home" } };
    const ACT = {};
    const sandbox = {
      window:win, document:doc, ACT, S, HOSTED:hosted, EMBED:embed,
      $:() => null,
      fetch:() => { fetches++; return Promise.resolve({ ok:true, json:() => Promise.resolve({ windows:[] }) }); },
      clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
      esc:s => String(s),
      ic:name => `<svg data-ic="${name}"></svg>`,
      project:() => ({ id:"p1", name:"PenEcho" }),
      lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
      localStorage:{ getItem:() => null, setItem() {} },
      setTimeout:() => ++timeouts,
      setInterval:() => ++intervals,
    };
    vm.runInNewContext(paneSrc, sandbox);
    return { win, S, ACT, winListeners, docListeners, counts:() => ({ timeouts, intervals, fetches }) };
  };

  // 1. Desktop App mode: renders compact icon-only button on Line and Orchestrator pages only.
  const desktopEnv = evalPane({ desktop:true });
  const { win, S } = desktopEnv;
  assert.equal(desktopEnv.counts().intervals, 0, "Desktop mode pushes state via IPC without periodic polling");
  assert.equal(typeof desktopEnv.ACT["browser-open"], "function");

  // Never renders in the global rail or on non-Line/non-Orchestrator pages.
  assert.equal(win.railBrowserHTML(), "");
  assert.equal(win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" }), "");
  assert.equal(win.orchestratorBrowserHeadHTML({ id:"p1" }), "");
  assert.equal(win.quickLineBrowserHeadHTML(), "");

  // On Line page: renders a compact icon-only button (no text label, no split chevron, no wide URL pill).
  S.route = { view:"line", line:"a" };
  const lineBtn = win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" });
  assert.match(lineBtn, /class="icon-btn lb-icon-btn"/);
  assert.match(lineBtn, /data-ic="liveWeb"/);
  assert.doesNotMatch(lineBtn, /<span>Browser<\/span>|lb-head-split|lb-head-pill|lb-head-label/);
  assert.equal(win.orchestratorBrowserHeadHTML({ id:"p1" }), "");
  // The top bar draws it (pages/project-bar.js); the Line's own header does not.
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../../apps/web/lines/line/head.js"), "utf8"), /lineBrowserHeadHTML/);

  // On Orchestrator page: renders the same compact icon-only button targeting p1/orchestrator.
  S.route = { view:"orchestrator" };
  const orchBtn = win.orchestratorBrowserHeadHTML({ id:"p1" });
  assert.match(orchBtn, /class="icon-btn lb-icon-btn"/);
  assert.match(orchBtn, /data-conv="p1\/orchestrator"/);
  assert.doesNotMatch(orchBtn, /<span>Browser<\/span>|lb-head-split|lb-head-pill/);
  assert.equal(win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" }), "");

  // On New line page (Quick Lines or a project's New line): one prepared browser targets the new Line.
  S.quickStart = true;
  S.route = { view:"newline" };
  const quickBtn = win.quickLineBrowserHeadHTML();
  assert.match(quickBtn, /class="icon-btn lb-icon-btn"/);
  assert.match(quickBtn, /data-conv="quick-lines\/__new-line__"/);
  assert.match(quickBtn, /Attach embedded browser to this new Task/);
  assert.equal(win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" }), "", "Line header button stays off the New line page");
  assert.equal(win.orchestratorBrowserHeadHTML({ id:"p1" }), "", "Orchestrator button stays off the New line page");
  S.quickStart = false;
  S.route = { view:"orchestrator" };
  assert.equal(win.quickLineBrowserHeadHTML(), "", "New line button stays off other pages");

  // 2. PenEcho CLI web mode (no window.penechoDesktop): never renders button, registers actions, attaches listeners, or polls.
  const cliEnv = evalPane({ desktop:false, hosted:null, thisComputer:true });
  cliEnv.S.route = { view:"line", line:"a" };
  assert.equal(cliEnv.win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" }), "", "CLI web mode must not render Line browser button");
  cliEnv.win.mountLineBrowser();
  cliEnv.S.route = { view:"orchestrator" };
  assert.equal(cliEnv.win.orchestratorBrowserHeadHTML({ id:"p1" }), "", "CLI web mode must not render Orchestrator browser button");
  cliEnv.S.quickStart = true;
  cliEnv.S.route = { view:"newline" };
  assert.equal(cliEnv.win.quickLineBrowserHeadHTML(), "", "CLI web mode must not render New line browser button");
  cliEnv.win.mountPageBrowser();
  assert.equal(Object.keys(cliEnv.ACT).length, 0, "CLI web mode must not register browser actions");
  assert.equal(cliEnv.winListeners.length, 0, "CLI web mode must not bind browser window listeners or Cmd+Shift+B");
  assert.equal(cliEnv.docListeners.length, 0, "CLI web mode must not bind browser document listeners");
  assert.deepEqual(cliEnv.counts(), { timeouts:0, intervals:0, fetches:0 }, "CLI web mode must not poll or fetch /api/lines/browser");

  // 3. PenEcho Cloud (cloud-made, synced on-computer, and shared read-only — even if penechoDesktop were injected): never renders button or boots.
  for (const hosted of [{ key:"p1", onComputer:false }, { key:"p1", onComputer:true }, { key:"tok", shared:true, read:true }]) {
    for (const desktop of [false, true]) {
      const cloudEnv = evalPane({ desktop, hosted, thisComputer:false });
      cloudEnv.S.route = { view:"line", line:"a" };
      assert.equal(cloudEnv.win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" }), "", `Cloud (${JSON.stringify(hosted)}) must not render Line browser button`);
      cloudEnv.S.route = { view:"orchestrator" };
      assert.equal(cloudEnv.win.orchestratorBrowserHeadHTML({ id:"p1" }), "", `Cloud (${JSON.stringify(hosted)}) must not render Orchestrator browser button`);
      cloudEnv.S.quickStart = true;
      cloudEnv.S.route = { view:"newline" };
      assert.equal(cloudEnv.win.quickLineBrowserHeadHTML(), "", `Cloud (${JSON.stringify(hosted)}) must not render New line browser button`);
      cloudEnv.win.mountLineBrowser();
      assert.equal(Object.keys(cloudEnv.ACT).length, 0);
      assert.deepEqual(cloudEnv.counts(), { timeouts:0, intervals:0, fetches:0 });
    }
  }

  // 4. Embedded Canvas sidebar (EMBED) also never renders the browser button.
  const embedEnv = evalPane({ desktop:true, embed:{ canvas:"c1" } });
  embedEnv.S.route = { view:"line", line:"a" };
  assert.equal(embedEnv.win.lineBrowserHeadHTML({ id:"p1" }, { id:"a", slug:"a" }), "");
  embedEnv.S.quickStart = true;
  embedEnv.S.route = { view:"newline" };
  assert.equal(embedEnv.win.quickLineBrowserHeadHTML(), "");
  assert.equal(Object.keys(embedEnv.ACT).length, 0);

  const mapClick = win.PenEchoEmbeddedBrowser.previewClickCoords;
  // Tall narrow side pane (500x1000) showing a 1280x800 preview -> scale=500/1280, drawH=312.5, offY=343.75
  const img = { naturalWidth:1280, naturalHeight:800, getBoundingClientRect:() => ({ left:100, top:50, width:500, height:1000 }) };
  // Click in top letterbox margin (clientY = 100 -> relY < 0) -> ignored
  assert.equal(mapClick(img, 350, 100), null);
  // Click dead center of the pane (clientX = 350, clientY = 550) -> exact center (640, 400)
  assert.deepEqual({ ...mapClick(img, 350, 550) }, { x:640, y:400 });
});

test("browser-pane allows very wide resize up to leaving a compact Line detail column slightly wider than the 280px left rail", () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const paneCss = require("../helpers/source.js").source("apps/web/lines/browser-pane.css");
  assert.doesNotMatch(paneSrc, /\bMAX_WIDTH\s*=\s*1100\b/, "browser pane must not cap width at 1100px");
  assert.match(paneCss, /--lp-browser-min-main:\s*300px;/);
  assert.match(paneCss, /--lp-browser-actual-width:\s*min\(/);
  assert.match(
    paneCss,
    /\.lp\.has-browser\.has-panel\s+\.lp-panel:not\(\.is-popped\)\s*\{[^}]*grid-area:\s*main;[^}]*justify-self:\s*end;/,
    "floating Work panel stays inside the main grid area below multi-row Line headers and flush against the browser column"
  );
  assert.doesNotMatch(
    paneCss,
    /\.lp\.has-browser\.has-panel\s+\.lp-panel[^{]*\{[^}]*top:\s*52px;/,
    "floating Work panel must not hardcode top: 52px over taller Line headers"
  );
  assert.match(
    paneCss,
    /\.lp\.has-browser\s+\.lpp-expand\s*\{[^}]*display:\s*none;/,
    "Work panel expand/max button is hidden while embedded browser pane is open"
  );

  const stored = new Map([["penecho-embedded-browser-width", "1850"]]);
  const winListeners = new Map();
  let pageZoom = 1;
  let currentHost = null;
  let currentPane = null;
  let currentSide = null;
  let currentHandle = null;

  const makeClassList = (...initial) => {
    const set = new Set(initial);
    return {
      add:cls => set.add(cls),
      remove:cls => set.delete(cls),
      toggle:(cls, force) => { if (force === undefined) { if (set.has(cls)) set.delete(cls); else set.add(cls); } else if (force) set.add(cls); else set.delete(cls); },
      contains:cls => set.has(cls),
    };
  };

  const win = {
    innerWidth:2560,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
    PenEchoCanvasShell:{ active:false },
  };
  const doc = { readyState:"complete", hidden:false, body:null, addEventListener() {}, querySelector:() => null, getElementById:() => null };
  const S = { thisComputer:true, route:{ view:"line", line:"a" } };

  const sandbox = {
    window:win,
    document:doc,
    ACT:{},
    S,
    $: (sel, root) => {
      if (sel === "#linePage") return currentHost?.id === "linePage" ? currentHost : null;
      if (sel === "#orchHost") return currentHost?.id === "orchHost" ? currentHost : null;
      if (sel === "#lpBrowser") return currentPane;
      if (sel === "#lpSide") return root === currentHost || !root ? currentSide : null;
      if (sel === "#lbResize") return currentHandle;
      return null;
    },
    getComputedStyle: el => {
      if (el === currentSide) return { position:el._position || "static" };
      if (el === currentHost) return { getPropertyValue:k => (k === "--lp-side-width" ? (el._cssSide || "") : "") };
      return { position:"static", getPropertyValue:() => "" };
    },
    pageZoomScale: () => pageZoom,
    pageViewport: () => ({ width:win.innerWidth / pageZoom, height:1440 / pageZoom, scale:pageZoom }),
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    esc:s => String(s),
    ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }),
    lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{
      getItem:k => (stored.has(k) ? stored.get(k) : null),
      setItem:(k, v) => stored.set(k, String(v)),
    },
    setTimeout:() => 0,
    setInterval:() => 0,
  };
  vm.runInNewContext(paneSrc, sandbox);

  const bounds = win.PenEchoEmbeddedBrowser.widthBounds;

  // 2560px wide window (280px left rail -> 2280px #linePage), folded .lp-side (48px) -> browser can grow up to 1932px (85% of Line view).
  currentSide = { offsetWidth:48, _position:"static" };
  currentHost = { id:"linePage", clientWidth:2280, classList:makeClassList("lp", "folded", "has-browser"), style:{ props:{}, setProperty(k, v) { this.props[k] = v; } } };
  assert.deepEqual({ ...bounds(currentHost) }, { min:340, max:1932, hostWidth:2280, sideWidth:48 });

  // 1920px wide window (280px left rail -> 1640px #linePage), folded .lp-side (48px) -> browser can grow up to 1292px (79% of Line view).
  currentHost.clientWidth = 1640;
  assert.deepEqual({ ...bounds(currentHost) }, { min:340, max:1292, hostWidth:1640, sideWidth:48 });

  // Unfolded .lp-side (212px) reduces max browser width so side + 300px main + browser never overflows.
  currentSide.offsetWidth = 212;
  assert.deepEqual({ ...bounds(currentHost) }, { min:340, max:1128, hostWidth:1640, sideWidth:212 });

  // 1440px laptop window (280px left rail -> 1160px #linePage), folded .lp-side (48px) -> browser caps at 812px (no right-edge clipping).
  currentSide.offsetWidth = 48;
  currentHost.clientWidth = 1160;
  assert.deepEqual({ ...bounds(currentHost) }, { min:340, max:812, hostWidth:1160, sideWidth:48 });

  // Narrow viewport (<= 860px container): .lp-side is an absolute drawer, so sideWidth is 0.
  currentSide._position = "absolute";
  currentHost.clientWidth = 760;
  assert.deepEqual({ ...bounds(currentHost) }, { min:340, max:460, hostWidth:760, sideWidth:0 });

  // Very narrow viewport: clamps safely to MIN_NARROW_WIDTH (240px).
  currentHost.clientWidth = 500;
  assert.deepEqual({ ...bounds(currentHost) }, { min:240, max:240, hostWidth:500, sideWidth:0 });

  // Orchestrator host has no .lp-side column -> can use full hostWidth - 300px.
  const orchHost = { id:"orchHost", clientWidth:1640, classList:makeClassList("orch-host", "has-browser") };
  assert.deepEqual({ ...bounds(orchHost) }, { min:340, max:1340, hostWidth:1640, sideWidth:0 });

  // Verify live drag & persistence: stored width > 1100px is preserved on mount and dragging on a 2560px host reaches 1932px.
  currentSide = { offsetWidth:48, _position:"static" };
  currentHost = { id:"linePage", clientWidth:2280, classList:makeClassList("lp", "folded"), style:{ props:{}, setProperty(k, v) { this.props[k] = v; } } };
  const handleListeners = new Map();
  currentHandle = {
    dataset:{},
    addEventListener(type, fn) { handleListeners.set(type, fn); },
    removeEventListener(type, fn) { if (handleListeners.get(type) === fn) handleListeners.delete(type); },
    setPointerCapture() {},
    hasPointerCapture:() => false,
    releasePointerCapture() {},
  };
  currentPane = {
    hidden:true,
    innerHTML:"",
    dataset:{},
    clientWidth:1850,
    querySelectorAll:() => [],
  };
  win.PenEchoEmbeddedBrowser.syncHost();
  // Trigger paintBrowserPane via desktop bridge callback simulation or state refresh isn't needed if we invoke mount after setting state:
  // Re-evaluate with a desktop bridge onState to populate state and wire #lbResize.
  const dragStored = new Map([["penecho-embedded-browser-width", "1850"]]);
  let pushState = null;
  const dragWin = {
    innerWidth:2560,
    penechoDesktop:{ embeddedBrowser:{ onState:fn => { pushState = fn; }, syncHost:() => Promise.resolve({ ok:true }), getState:() => Promise.resolve(null) } },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatchEvent(ev) { for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev); },
    PenEchoCanvasShell:{ active:false },
  };
  winListeners.clear();
  handleListeners.clear();
  currentHandle.dataset = {};
  currentHost.style.props = {};
  const dragState = { thisComputer:true, route:{ view:"line", line:"a" }, panelPopped:true };
  const poppedCalls = [];
  vm.runInNewContext(paneSrc, {
    ...sandbox,
    S:dragState,
    setPanelPopped:next => { poppedCalls.push(next); dragState.panelPopped = Boolean(next); },
    window:dragWin,
    localStorage:{
      getItem:k => (dragStored.has(k) ? dragStored.get(k) : null),
      setItem:(k, v) => dragStored.set(k, String(v)),
    },
    requestAnimationFrame:() => 1,
  });
  pushState({ windows:[{ conversationId:"p1/a", url:"https://example.com", title:"Example", tabs:[{ tabId:"t1", active:true, url:"https://example.com", title:"Example" }] }], installedBrowsers:[] });
  assert.deepEqual(poppedCalls, [false], "opening embedded browser collapses any already-popped Work panel");
  assert.equal(dragState.panelPopped, false);
  assert.equal(currentHost.style.props["--lp-browser-width"], "1850px", "stored wide width > 1100px is preserved on load");

  // Drag left by 300px -> expands past 1850px up to exact max (1932px) and saves to localStorage.
  const onDown = handleListeners.get("pointerdown");
  assert.equal(typeof onDown, "function", "#lbResize pointerdown handler must be wired");
  onDown({ preventDefault() {}, clientX:500, pointerId:1 });
  dragWin.dispatchEvent({ type:"pointermove", clientX:200 });
  assert.equal(currentHost.style.props["--lp-browser-width"], "1932px", "dragging left expands browser pane to full max width (1932px)");
  dragWin.dispatchEvent({ type:"pointerup" });
  assert.equal(dragStored.get("penecho-embedded-browser-width"), "1932", "wide width is persisted in localStorage");

  // Simulate CSS clamping on a smaller 1440px window (rendered pane width = 812px while stored = 1932px):
  // dragging right by 60px under 120% web zoom starts immediately from 812px (no dead zone) -> 812 - 60/1.2 = 762px.
  currentHost.clientWidth = 1160;
  currentPane.clientWidth = 812;
  pageZoom = 1.2;
  onDown({ preventDefault() {}, clientX:400, pointerId:2 });
  dragWin.dispatchEvent({ type:"pointermove", clientX:460 });
  assert.equal(currentHost.style.props["--lp-browser-width"], "762px", "dragging from a CSS-clamped width starts from rendered width and accounts for page zoom");
  dragWin.dispatchEvent({ type:"pointerup" });
  assert.equal(dragStored.get("penecho-embedded-browser-width"), "762");
  assert.equal(currentHost.classList.contains("is-resizing-browser"), false, "pointerup restores ordinary text selection and hover cursors");

  // Native WebContentsView focus can swallow the divider's pointerup without blurring the main window.
  onDown({ preventDefault() {}, clientX:400, pointerId:3 });
  assert.equal(currentHost.classList.contains("is-resizing-browser"), true);
  dragWin.dispatchEvent({ type:"penecho:browser-focus" });
  assert.equal(currentHost.classList.contains("is-resizing-browser"), false, "focusing the native browser ends the resize and restores Work-header interactions");

  // Losing pointer capture without a pointerup must not leave the whole Line in resize mode either.
  onDown({ preventDefault() {}, clientX:400, pointerId:4 });
  assert.equal(currentHost.classList.contains("is-resizing-browser"), true);
  const onLostCapture = handleListeners.get("lostpointercapture");
  assert.equal(typeof onLostCapture, "function", "lost pointer capture has the same cleanup as pointerup");
  onLostCapture();
  assert.equal(currentHost.classList.contains("is-resizing-browser"), false);
});

test("browser-pane renderer paints still picture before detaching native view, survives pane redraws while menu is open, toggles menu, and clears on close", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());
  await host.runAction("open", { conversationId:"p1/a", url:"https://example.com" });

  // Minimal DOM simulating #linePage, #lpBrowser, #lpBrowserViewport, #menu, and .lp-review-pop.
  let menuNode = null;
  let menuAnchor = null;
  let menuResolve = null;
  let reviewPopNode = null;
  let stillImgNode = null;
  let decodeResolve = null;
  let menuBtn = {
    isConnected:true,
    dataset:{ act:"browser-pane-menu", conv:"p1/a" },
    getClientRects:() => [{ left:900, top:48, width:26, height:26 }],
    getBoundingClientRect:() => ({ left:900, top:48, right:926, bottom:74, width:26, height:26 }),
  };
  const viewportNode = {
    id:"lpBrowserViewport",
    isConnected:true,
    dataset:{ conv:"p1/a" },
    getBoundingClientRect:() => ({ left:400, top:88, width:520, height:620 }),
    querySelector:sel => (sel === ".lb-still-img" ? stillImgNode : null),
    appendChild:node => { stillImgNode = node; return node; },
  };
  const paneNode = {
    hidden:true,
    _html:"",
    dataset:{},
    get innerHTML() { return this._html; },
    set innerHTML(val) {
      this._html = val;
      if (!val) {
        stillImgNode = null;
      } else {
        // Simulate pane DOM rebuild replacing the old toolbar button with a fresh element instance.
        menuBtn.isConnected = false;
        menuBtn = { ...menuBtn, isConnected:true };
      }
    },
    querySelector:sel => (sel === ".lb-still-img" ? stillImgNode : null),
    querySelectorAll:() => [],
  };
  const pageNode = {
    id:"linePage",
    clientWidth:1280,
    classList:{ _s:new Set(["lp"]), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains:c => pageNode.classList._s.has(c) },
    style:{ setProperty() {} },
  };

  let pushState = null;
  const syncCalls = [];
  const win = {
    innerWidth:1280,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    PenEchoCanvasShell:{ active:false },
    penechoDesktop:{
      embeddedBrowser:{
        onState:fn => { pushState = fn; },
        getState:() => Promise.resolve(host.state()),
        syncHost:async params => {
          const res = await host.syncHost(params);
          syncCalls.push({ params, childViewsAfter:fake.childViews.length, deferred:Boolean(res.deferred), still:Boolean(res.still) });
          return res;
        },
      },
    },
  };
  const doc = {
    readyState:"complete",
    hidden:false,
    body:null,
    addEventListener() {},
    getElementById:() => null,
    querySelector:() => null,
    createElement:tag => {
      if (tag !== "img") return {};
      const node = {
        tagName:"IMG",
        className:"",
        alt:"",
        draggable:false,
        _src:"",
        get src() { return this._src; },
        set src(v) { this._src = v; },
        getAttribute:attr => (attr === "src" ? node._src : null),
        remove() { if (stillImgNode === node) stillImgNode = null; },
        decode:() => new Promise(resolve => { decodeResolve = resolve; }),
      };
      return node;
    },
  };
  const $ = (sel, root) => {
    if (sel === "#linePage") return pageNode;
    if (sel === "#lpBrowser") return paneNode;
    if (sel === "#lpBrowserViewport") return paneNode.hidden ? null : viewportNode;
    if (sel === "#menu") return menuNode;
    if (sel === ".lp-review-pop") return reviewPopNode;
    if (sel.includes('[data-act="browser-pane-menu"]')) return menuBtn;
    if (root === paneNode && sel === "#lbUrlInput") return null;
    return null;
  };
  const ACT = {};
  const sandbox = {
    window:win,
    document:doc,
    ACT,
    S:{ thisComputer:true, route:{ view:"line", line:"a" } },
    CSS:{ escape:s => String(s) },
    $,
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    esc:s => String(s),
    ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }),
    lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} },
    setTimeout,
    clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
    currentMenuAnchor:() => (menuResolve ? (menuAnchor = menuResolve()) : menuAnchor),
    openMenu:(anchor, items, opts = {}) => {
      menuAnchor = anchor;
      menuResolve = opts.resolveAnchor || null;
      menuNode = { id:"menu", items };
    },
    closeMenu:() => {
      menuNode = null;
      menuAnchor = null;
      menuResolve = null;
    },
  };
  vm.runInNewContext(paneSrc, sandbox);

  // 1. Browser state opens the pane and mounts the live native view.
  pushState(host.state());
  await new Promise(r => setTimeout(r, 20));
  assert.equal(fake.childViews.length, 1, "native view mounts when browser pane opens");
  assert.equal(stillImgNode, null);

  // Handover renders on the open native tab and leaves the page mounted for review.
  const draftTab = host.state().windows[0].activeTabId;
  const handed = await host.runAction("hand_over", { conversationId:"p1/a", message:"Check the date." });
  pushState(host.state());
  assert.equal(handed.tabId, draftTab);
  assert.equal(host.state().windows[0].waitingForUser, null);
  assert.match(paneNode.innerHTML, /Draft ready[\s\S]*Check the date[\s\S]*Dismiss/);
  assert.equal(fake.childViews.length, 1);
  await host.runAction("dismiss_hand_over", { conversationId:"p1/a", tabId:draftTab });
  pushState(host.state());
  assert.doesNotMatch(paneNode.innerHTML, /Draft ready/);

  // 2. Clicking the ... menu button opens #menu and starts deferDetach capture without immediately detaching native view.
  const firstMenuBtn = menuBtn;
  ACT["browser-pane-menu"](firstMenuBtn);
  assert.ok(menuNode, "#menu opens");
  await new Promise(r => setTimeout(r, 15));
  assert.ok(stillImgNode, "still picture <img> is mounted into #lpBrowserViewport");
  assert.match(stillImgNode.src, /^data:image\/png;base64,/);
  assert.equal(fake.childViews.length, 1, "native view stays mounted until still picture finishes decode & paint");

  // 3. Once img.decode() and rAF paint finish, renderer finishes syncHost(hasStill:true) and native view detaches cleanly.
  assert.equal(typeof decodeResolve, "function");
  decodeResolve();
  await new Promise(r => setTimeout(r, 25));
  assert.equal(fake.childViews.length, 0, "native view detaches only after still picture has painted");
  assert.equal(syncCalls.at(-1).params.hasStill, true);
  assert.ok(stillImgNode, "still picture stays visible behind #menu");

  // 4. A background pane redraw (e.g., page title update) preserves the exact decoded <img> node and keeps menu anchor valid.
  const decodedImgBeforeRedraw = stillImgNode;
  const st = host.state();
  st.windows[0].title = "Updated Page Title";
  st.windows[0].tabs[0].title = "Updated Page Title";
  pushState(st);
  assert.strictEqual(stillImgNode, decodedImgBeforeRedraw, "re-rendering pane chrome reuses the already-decoded still <img>");
  assert.equal(sandbox.currentMenuAnchor(), menuBtn, "resolveAnchor tracks the newly rendered ... button");
  assert.notEqual(menuBtn, firstMenuBtn);

  // 5. Clicking the ... button again toggles #menu closed, restores native view, and removes still picture.
  ACT["browser-pane-menu"](menuBtn);
  assert.equal(menuNode, null, "clicking ... while menu is open closes the menu");
  await new Promise(r => setTimeout(r, 20));
  assert.equal(fake.childViews.length, 1, "native view remounts when menu closes");
  assert.equal(stillImgNode, null, "still picture is removed after native view returns");

  // 6. Review tree popover (.lp-review-pop) is also treated as an occluding overlay.
  assert.equal(win.PenEchoEmbeddedBrowser.isOverlayOccluding(), false);
  reviewPopNode = { id:"lpReviewPop" };
  assert.equal(win.PenEchoEmbeddedBrowser.isOverlayOccluding(), true);
  reviewPopNode = null;

  // 7. Agent busy and paused states render inline inside the URL toolbar + bottom hairline (never a new .lb-banner row below the URL bar).
  const busySt = host.state();
  busySt.windows[0].busy = true;
  busySt.windows[0].busyAction = "click";
  pushState(busySt);
  assert.doesNotMatch(paneNode.innerHTML, /lb-banner is-busy/, "busy state must not add a banner row below the URL bar");
  assert.match(paneNode.innerHTML, /class="lb-chrome is-agent-busy"/);
  assert.match(paneNode.innerHTML, /class="lb-agent-pill is-busy"[^>]*data-act="browser-pause"/);
  assert.match(paneNode.innerHTML, /Clicking/);
  assert.match(paneNode.innerHTML, /class="lb-busy-bar"/);

  const pausedSt = host.state();
  pausedSt.windows[0].paused = true;
  pausedSt.windows[0].busy = false;
  pushState(pausedSt);
  assert.doesNotMatch(paneNode.innerHTML, /lb-banner is-paused/, "paused state must not add a banner row below the URL bar");
  assert.match(paneNode.innerHTML, /class="lb-chrome is-agent-paused"/);
  assert.match(paneNode.innerHTML, /class="lb-agent-pill is-paused"[^>]*data-act="browser-resume"/);
  assert.doesNotMatch(paneNode.innerHTML, /class="lb-busy-bar"/);

  // Explicit user-blocking states (waitingForUser) still render their banner and suppress the inline pill.
  const waitSt = host.state();
  waitSt.windows[0].waitingForUser = { reason:"Complete captcha", startedAt:Date.now() };
  waitSt.windows[0].busy = true;
  pushState(waitSt);
  assert.match(paneNode.innerHTML, /class="lb-banner is-wait"/);
  assert.doesNotMatch(paneNode.innerHTML, /class="lb-agent-pill/);
  assert.doesNotMatch(paneNode.innerHTML, /class="lb-busy-bar"/);
});

test("Orchestrator input box moves browser trigger into composer bar, stacks browser below with connector, and transfers browser to new Line", async () => {
  const orchSrc = require("../helpers/source.js").source("apps/web/lines/orchestrator.js");
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const paneCss = require("../helpers/source.js").source("apps/web/lines/browser-pane.css");

  // Button moved out of .orch-top-actions and into .cmp-bar.orch-bar right after .cmp-plus.
  const topLine = orchSrc.match(/<div class="orch-top">.*<\/div>/)?.[0] || "";
  assert.doesNotMatch(topLine, /orchBrowserSlot/, "browser button must not remain in .orch-top-actions");
  assert.match(orchSrc, /data-act="orch-attach"[\s\S]{0,220}\$\{browserSlot\}/, "browser slot sits inside .orch-bar right after +");
  assert.match(orchSrc, /isOrchestratorBrowserAttached/, "orchStart checks whether orchestrator browser is attached");
  assert.match(orchSrc, /onOrchestratorBrowserTransferred/, "orchDeliver notifies browser-pane after handoff");

  // Pic 2 stacked layout + visual connector + attachment bar CSS & markup.
  assert.match(paneCss, /\.orch-host\.has-browser\s*\{[^}]*grid-template-areas:\s*"composer"\s+"browser";/);
  assert.match(paneCss, /\.orch-host\.has-browser\s+#orchBrowserSlot\s+\.lb-icon-btn\.is-shown::before/);
  assert.match(paneCss, /\.orch-host\.has-browser\s+#orchBrowserSlot\s+\.lb-icon-btn\.is-shown::after/);
  assert.match(paneSrc, /Attached to this new job/);

  // Desktop transfer moves live WebContentsView + tabs + incognito state from p1/orchestrator -> p1/new-line without reload.
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/orchestrator", url:"https://app.example/report" });
  await host.runAction("new_tab", { conversationId:"p1/orchestrator", url:"https://app.example/docs" });
  await host.syncHost({ conversationId:"p1/orchestrator", visible:true, occluded:false, bounds:{ x:16, y:160, width:1100, height:620 } });
  assert.equal(fake.childViews.length, 1);
  const viewsBeforeTransfer = fake.createdViews.length;

  const moved = await host.runAction("transfer", { fromConversationId:"p1/orchestrator", toConversationId:"p1/inspect-report" });
  assert.equal(moved.ok, true);
  assert.equal(moved.transferred, true);
  assert.equal(moved.window.conversationId, "p1/inspect-report");
  assert.equal(moved.window.tabs.length, 2);
  assert.equal(fake.createdViews.length, viewsBeforeTransfer, "transfer reuses live WebContentsViews without reloading");
  assert.equal(fake.childViews.length, 0, "transfer detaches the old orchestrator view");
  assert.deepEqual(host.state().windows.map(w => w.conversationId), ["p1/inspect-report"]);

  // Mounting the newly created Line immediately attaches the transferred view.
  await host.syncHost({ conversationId:"p1/inspect-report", visible:true, occluded:false, bounds:{ x:500, y:80, width:680, height:700 } });
  assert.equal(fake.childViews.length, 1);
  assert.equal(fake.childViews[0].webContents.getURL(), "https://app.example/docs");

  // Agent instructions include concise attached-browser hint only in Desktop mode when attachedBrowser is present.
  const baseCtx = { project:"Demo", docs:"/docs", code:false, slug:"inspect-report", base:"main", topicPath:"lines/inspect-report.md", detailPath:"works/inspect-report/work-1.md", words:"Check this page", files:[], said:[], note:"", moved:false, continuing:false, agent:"claude", embeddedBrowser:true };
  const withoutBrowser = buildInstructions(baseCtx, { kind:"work" });
  assert.doesNotMatch(withoutBrowser, /Attached embedded browser:/);
  const withBrowser = buildInstructions({ ...baseCtx, attachedBrowser:"Report (https://app.example/report) · 2 tabs" }, { kind:"work" });
  assert.match(withBrowser, /Attached embedded browser: the person sent an open embedded browser \(Report \(https:\/\/app\.example\/report\) · 2 tabs\)/);
  assert.match(withBrowser, /\{"action":"snapshot"\}/);
  const cliWithStaleFrontmatter = buildInstructions({ ...baseCtx, embeddedBrowser:false, attachedBrowser:"Report (https://app.example/report) · 2 tabs" }, { kind:"work" });
  assert.doesNotMatch(cliWithStaleFrontmatter, /embedded browser/i);

  // End-to-end orchestrator.start({ attachBrowser:true }) transfers browser and writes frontmatter.
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const { createBrowserWorkspace } = require("../../modules/browser/browser-workspace.js");
  const [dEnd, sEnd] = linkPair();
  attachBrowserHost(dEnd, { getMainWindow:() => fake.mainWindow, stateDir:temp, embeddedHost:host });
  const ws = createBrowserWorkspace({ stateDirectory:path.join(temp, "orch-handoff-ws"), desktopLink:sEnd });
  closers.push(async () => { await ws.close(); dEnd.close(); sEnd.close(); });

  await host.runAction("open", { conversationId:"proj1/orchestrator", url:"https://shop.example/orders" });
  const docs = new Map();
  let beganSlug = "";
  const fakeService = {
    startRuntime() {},
    presets:{
      list:() => ({ presets:[{ id:"claude-1", agent:"claude", name:"Claude", available:true, showInPicker:true }] }),
      get:id => (id === "claude-1" ? { id:"claude-1", agent:"claude", name:"Claude", available:true, showInPicker:true } : null),
    },
    store:{ scan:() => ({ topics:[] }), exists:() => false },
    heldWorks:() => [],
    createTopic:async (_proj, _opts, front) => {
      const slug = "check-orders";
      docs.set(slug, `---\n${Object.entries(front || {}).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n`);
      return { slug };
    },
    readDoc:(_proj, slug) => docs.get(slug) || "",
    writeDoc:(_proj, slug, md) => { docs.set(slug, md); },
    parsedDoc:() => ({ status:"working", steps:[], front:{} }),
    pickPreset() {},
    begin:async (_proj, slug) => {
      beganSlug = slug;
      // Browser must already be transferred BEFORE service.begin spawns the agent!
      const wins = host.state().windows.map(w => w.conversationId);
      assert.ok(wins.includes("proj1/check-orders"), "browser transferred to new Line before agent starts");
      assert.ok(!wins.includes("proj1/orchestrator"), "orchestrator draft browser cleared before agent starts");
    },
  };
  const orch = createOrchestrator({
    service:fakeService,
    directory:path.join(temp, "orch-handoff-dir"),
    getBrowserWorkspace:() => ws,
  });
  closers.push(async () => { orch.close?.(); });
  const started = await orch.start({ id:"proj1", name:"Demo" }, { goal:"Summarize these orders", preset:"claude-1", attachBrowser:true });
  assert.equal(started.line, "check-orders");
  assert.equal(started.browserAttached, true);
  assert.equal(beganSlug, "check-orders");
  assert.match(docs.get("check-orders"), /attached browser:.*shop\.example\/orders/);
});

test("Multi-line browser performance: dynamic background throttling, LRU hibernation under soft live-tab budget, and transparent auto-wake", async () => {
  let clock = 1_000_000;
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
    maxLiveTabs:3,
    idleSleepMs:600_000,
    overBudgetMinIdleMs:10_000,
    maintenanceIntervalMs:0,
    nowFn:() => clock,
  });
  closers.push(() => host.closeAll());

  // Open 5 different Lines over time (exceeds maxLiveTabs=3, without blocking or failing any Line).
  await host.runAction("open", { conversationId:"p1/line-1", url:"https://one.example" });
  const view1 = fake.createdViews.at(-1);
  clock += 20_000;
  await host.runAction("open", { conversationId:"p1/line-2", url:"https://two.example" });
  const view2 = fake.createdViews.at(-1);
  clock += 20_000;
  await host.runAction("open", { conversationId:"p1/line-3", url:"https://three.example" });
  const view3 = fake.createdViews.at(-1);
  assert.equal(host.state().stats.liveTabs, 3);
  assert.equal(host.state().stats.sleepingTabs, 0);

  // Mount line-3 -> only line-3 is unthrottled; hidden background tabs (line-1, line-2) are throttled.
  await host.syncHost({ conversationId:"p1/line-3", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  assert.equal(view3.webContents._throttled, false, "visible mounted tab runs unthrottled");
  assert.equal(view1.webContents._throttled, true, "hidden background tab is throttled");
  assert.equal(view2.webContents._throttled, true, "hidden background tab is throttled");

  // Busy off-screen agent tab stays throttled (unthrottling off-screen breaks Chromium frames), while still protected from hibernation!
  await host.runAction("set-busy", { conversationId:"p1/line-2", busy:true, label:"snapshot" });
  assert.equal(view2.webContents._throttled, true, "busy off-screen tab stays throttled");

  // Open line-4 and line-5: LRU line-1 sleeps (destroying its WebContentsView), while visible line-3 and busy line-2 stay live!
  clock += 20_000;
  await host.runAction("open", { conversationId:"p1/line-4", url:"https://four.example" });
  clock += 20_000;
  await host.runAction("open", { conversationId:"p1/line-5", url:"https://five.example" });

  const stAfter5 = host.state();
  assert.equal(stAfter5.windows.length, 5, "all 5 Lines keep their browser windows with no hard cap");
  assert.equal(stAfter5.windows.find(w => w.conversationId === "p1/line-1").sleeping, true, "oldest idle line-1 was hibernated");
  assert.equal(view1.webContents.isDestroyed(), true, "sleeping tab destroyed its Chromium WebContentsView to release RAM");
  assert.equal(stAfter5.windows.find(w => w.conversationId === "p1/line-2").sleeping, false, "busy agent line-2 is protected from hibernation");
  assert.equal(stAfter5.windows.find(w => w.conversationId === "p1/line-3").sleeping, false, "visible mounted line-3 is protected from hibernation");

  // Release busy on line-2 -> becomes throttled again.
  await host.runAction("set-busy", { conversationId:"p1/line-2", busy:false });
  assert.equal(view2.webContents._throttled, true);

  // Transparent auto-wake when user switches to sleeping line-1 in the UI!
  clock += 20_000;
  await host.syncHost({ conversationId:"p1/line-1", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  const woken1 = host.state().windows.find(w => w.conversationId === "p1/line-1");
  assert.equal(woken1.sleeping, false, "syncHost automatically wakes sleeping tab when user opens that Line");
  assert.equal(woken1.url, "https://one.example/");
  assert.equal(fake.childViews.length, 1);
  assert.equal(fake.childViews[0].session.partition, SHARED_PARTITION, "woken tab preserves shared PenEcho logins session");
  assert.equal(fake.childViews[0].webContents._throttled, false, "woken mounted tab runs unthrottled");

  // Manual sleep_others puts all other background tabs to sleep while leaving active line-1 live.
  const slept = await host.runAction("sleep_others", { conversationId:"p1/line-1" });
  assert.ok(slept.slept >= 1);
  assert.equal(host.state().stats.liveTabs, 1);
  assert.equal(host.state().stats.sleepingTabs, 4);

  // Transparent auto-wake when an agent runs snapshot on sleeping line-4!
  const snap4 = await host.runAction("snapshot", { conversationId:"p1/line-4" });
  assert.equal(snap4.ok, true);
  assert.equal(snap4.url, "https://four.example/");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/line-4").sleeping, false);

  // Closing a sleeping window does not recreate a WebContentsView.
  const viewsBeforeClose = fake.createdViews.length;
  const closed2 = await host.runAction("close_window", { conversationId:"p1/line-2" });
  assert.equal(closed2.closed, true);
  assert.equal(fake.createdViews.length, viewsBeforeClose, "closing a sleeping window creates zero views");
});

test("Failed browser transfer aborts start without losing prepared browser, and transfer/sleep reject non-UI callers and existing destinations", async () => {
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const F = require("../../modules/projects/format.js");
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());
  const [dEnd, sEnd] = linkPair();
  attachBrowserHost(dEnd, { getMainWindow:() => fake.mainWindow, stateDir:temp, embeddedHost:host });
  const ws = createBrowserWorkspace({ stateDirectory:path.join(temp, "orch-fail-ws"), desktopLink:sEnd });
  closers.push(async () => { await ws.close(); dEnd.close(); sEnd.close(); });

  // 1. Work-scoped / non-UI callers cannot invoke transfer or sleep_* actions (403 FORBIDDEN_ACTION).
  const scoped = { kind:"scoped", id:"scope:w1", workId:"w1", roots:[temp] };
  await host.runAction("open", { conversationId:"proj1/line-a", url:"https://a.example" });
  await host.runAction("open", { conversationId:"proj1/line-b", url:"https://b.example" });
  for (const action of ["transfer", "sleep_window", "sleep_others", "sleep_inactive"]) {
    await assert.rejects(
      ws.dispatch({ action, fromConversationId:"proj1/line-a", toConversationId:"proj1/line-b", conversationId:"proj1/line-a" }, { scope:scoped, fromUi:false }),
      err => err.code === "FORBIDDEN_ACTION" && err.status === 403,
      `non-UI caller must be forbidden from ${action}`,
    );
  }
  // Same restriction enforced through the real HTTP /api/browser route with a signed Work-scoped token.
  const apiBrowser = createBrowser({ stateDirectory:path.join(temp, "orch-fail-http"), workspaceOptions:{ desktopLink:sEnd } });
  const apiSrv = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    apiBrowser.handle(req, res, url).catch(() => { if (!res.headersSent) { res.writeHead(500); res.end(); } });
  });
  await listen(apiSrv);
  closers.push(async () => { await closeServer(apiSrv); await apiBrowser.close(); });
  const scopedTok = apiBrowser.issueScope({ roots:[temp], workId:"w1" });
  const httpRes = await fetch(`http://127.0.0.1:${apiSrv.address().port}/api/browser`, {
    method:"POST",
    headers:{ "content-type":"application/json", "x-penecho-token":scopedTok },
    body:JSON.stringify({ action:"transfer", fromConversationId:"proj1/line-a", toConversationId:"proj1/line-b" }),
  });
  assert.equal(httpRes.status, 403);
  assert.equal((await httpRes.json()).code, "FORBIDDEN_ACTION");
  assert.deepEqual(host.state().windows.map(w => w.conversationId).sort(), ["proj1/line-a", "proj1/line-b"]);

  // 2. Even UI transfer refuses to clobber an existing destination browser unless replace:true is explicit.
  await assert.rejects(
    ws.dispatch({ action:"transfer", fromConversationId:"proj1/line-a", toConversationId:"proj1/line-b" }, { fromUi:true }),
    err => err.code === "DESTINATION_EXISTS" && err.status === 409,
    "transfer must not silently close an existing destination browser",
  );
  assert.deepEqual(host.state().windows.map(w => w.conversationId).sort(), ["proj1/line-a", "proj1/line-b"]);

  // Same destination protection on ChromiumWorkspaceBackend directly.
  const cdpBackend = new ChromiumWorkspaceBackend({ stateDirectory:path.join(temp, "cdp-dest-guard") });
  cdpBackend.windows.set("p/from", { id:"p/from", tabs:[], activeTabId:"", incognito:false, lastActivityAt:0, createdAt:0 });
  cdpBackend.windows.set("p/to", { id:"p/to", tabs:[], activeTabId:"", incognito:false, lastActivityAt:0, createdAt:0 });
  await assert.rejects(
    cdpBackend.runAction("transfer", { fromConversationId:"p/from", toConversationId:"p/to" }),
    err => err.code === "DESTINATION_EXISTS" && err.status === 409,
  );
  assert.ok(cdpBackend.windows.has("p/to"));

  // 3. orchestrator.start({ attachBrowser:true }) fails cleanly before creating a Line when no orchestrator browser is open.
  const docs = new Map();
  let createdCount = 0;
  let beganCount = 0;
  const fakeService = {
    startRuntime() {},
    presets:{
      list:() => ({ presets:[{ id:"claude-1", agent:"claude", name:"Claude", available:true, showInPicker:true }] }),
      get:id => (id === "claude-1" ? { id:"claude-1", agent:"claude", name:"Claude", available:true, showInPicker:true } : null),
    },
    store:{
      scan:() => ({
        topics:[...docs.entries()].map(([slug, md]) => ({ slug, doc:F.parseLine(md) })),
      }),
      exists:() => false,
    },
    heldWorks:() => [],
    createTopic:async (_proj, _opts, front) => {
      createdCount++;
      const slug = `job-${createdCount}`;
      const frontLines = Object.entries(front || {}).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`).join("\n");
      docs.set(slug, `---\nstatus: not-started\n${frontLines}\n---\n\n# Job\n\n## [ ] Work 1 · @claude\n`);
      return { slug };
    },
    readDoc:(_proj, slug) => docs.get(slug) || "",
    writeDoc:(_proj, slug, md) => { docs.set(slug, md); },
    parsedDoc:(_proj, slug) => F.parseLine(docs.get(slug) || "---\nstatus: not-started\n---\n"),
    pickPreset() {},
    begin:async () => { beganCount++; },
  };
  let failTransferOnce = false;
  const wrappedWs = {
    dispatch:async (body, opts) => {
      if (body.action === "transfer" && failTransferOnce) {
        failTransferOnce = false;
        const err = new Error("Desktop link temporarily disconnected.");
        err.code = "LINK_DOWN";
        err.status = 503;
        throw err;
      }
      return ws.dispatch(body, opts);
    },
  };
  const orch = createOrchestrator({
    service:fakeService,
    directory:path.join(temp, "orch-fail-dir"),
    getBrowserWorkspace:() => wrappedWs,
  });
  closers.push(async () => { orch.close?.(); });

  await assert.rejects(
    orch.start({ id:"proj1", name:"Demo" }, { goal:"Check open page", preset:"claude-1", attachBrowser:true }),
    err => err.code === "BROWSER_ATTACH_FAILED" && err.status === 409,
  );
  await assert.rejects(
    orch.start({ id:"proj1", name:"Demo" }, { goal:"Save for later", preset:"claude-1", attachBrowser:true }, { deferred:true }),
    err => err.code === "BROWSER_ATTACH_FAILED" && err.status === 409,
  );
  assert.equal(createdCount, 0, "pre-check prevents creating an orphan Line when browser is missing");
  assert.equal(beganCount, 0, "agent must never start when browser attachment fails");

  // 4. If transfer fails transiently AFTER createTopic, service.begin is NOT called; retrying with the same requestId completes transfer and starts the Line!
  await host.runAction("open", { conversationId:"proj1/orchestrator", url:"https://app.example/checkout" });
  failTransferOnce = true;
  const reqId = "11111111-2222-3333-4444-555555555555";
  await assert.rejects(
    orch.start({ id:"proj1", name:"Demo" }, { goal:"Review checkout", preset:"claude-1", requestId:reqId, attachBrowser:true }),
    err => err.code === "BROWSER_ATTACH_FAILED" && err.status === 503,
  );
  assert.equal(beganCount, 0, "failed transfer must abort before service.begin");
  assert.ok(host.state().windows.some(w => w.conversationId === "proj1/orchestrator"), "prepared orchestrator browser stays intact on failed transfer");

  const retried = await orch.start({ id:"proj1", name:"Demo" }, { goal:"Review checkout", preset:"claude-1", requestId:reqId, attachBrowser:true });
  assert.equal(retried.line, "job-1");
  assert.equal(retried.browserAttached, true);
  assert.equal(beganCount, 1, "retry with same requestId finishes transfer and starts the Line");
  assert.ok(host.state().windows.some(w => w.conversationId === "proj1/job-1"));
  assert.ok(!host.state().windows.some(w => w.conversationId === "proj1/orchestrator"));
});

test("Hibernation protects prepared/unsaved/audible tabs and preserves full navigation history across sleep and wake", async () => {
  let clock = 2_000_000;
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
    maxLiveTabs:2,
    idleSleepMs:60_000,
    overBudgetMinIdleMs:5_000,
    maintenanceIntervalMs:0,
    nowFn:() => clock,
  });
  closers.push(() => host.closeAll());

  // 1. Clean tab navigates through 3 pages (builds real history + pageState).
  await host.runAction("open", { conversationId:"p1/history-line", url:"https://site.example/step-1" });
  await host.runAction("navigate", { conversationId:"p1/history-line", url:"https://site.example/step-2" });
  await host.runAction("navigate", { conversationId:"p1/history-line", url:"https://site.example/step-3" });
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/history-line").canGoBack, true);

  // 2. Prepared Orchestrator draft browser, unsaved-form tab, beforeunload tab, and audible tab.
  clock += 10_000;
  await host.runAction("open", { conversationId:"p1/orchestrator", url:"https://draft.example/work" });
  clock += 10_000;
  await host.runAction("open", { conversationId:"p1/dirty-form", url:"https://form.example/edit" });
  const dirtyView = fake.createdViews.at(-1);
  dirtyView.webContents._unsaved = true;
  clock += 10_000;
  await host.runAction("open", { conversationId:"p1/beforeunload-tab", url:"https://docs.example/doc" });
  const unloadView = fake.createdViews.at(-1);
  unloadView.webContents._blockUnload = true;
  clock += 10_000;
  await host.runAction("open", { conversationId:"p1/audible-tab", url:"https://media.example/video" });
  const audibleView = fake.createdViews.at(-1);
  audibleView.webContents._audible = true;

  // Trigger idle sweep well past idleSleepMs: ONLY the clean history-line should sleep!
  clock += 120_000;
  await host.runAction("sleep_inactive", {});
  const st = host.state();
  assert.equal(st.windows.find(w => w.conversationId === "p1/history-line").sleeping, true, "clean idle tab sleeps");
  assert.equal(st.windows.find(w => w.conversationId === "p1/history-line").canGoBack, true, "sleeping tab retains canGoBack");
  assert.equal(st.windows.find(w => w.conversationId === "p1/orchestrator").sleeping, false, "prepared orchestrator browser is protected from auto-sleep");
  assert.equal(st.windows.find(w => w.conversationId === "p1/dirty-form").sleeping, false, "tab with unsaved form input is protected from auto-sleep");
  assert.equal(st.windows.find(w => w.conversationId === "p1/beforeunload-tab").sleeping, false, "tab with beforeunload handler is protected from auto-sleep");
  assert.equal(st.windows.find(w => w.conversationId === "p1/audible-tab").sleeping, false, "audible tab is protected from auto-sleep");
  assert.equal(dirtyView.webContents.isDestroyed(), false);
  assert.equal(unloadView.webContents.isDestroyed(), false);
  assert.equal(audibleView.webContents.isDestroyed(), false);

  // 3. Transferring a prepared orchestrator browser refreshes lastActiveAt & protects it until opened in syncHost.
  await host.runAction("transfer", { fromConversationId:"p1/orchestrator", toConversationId:"p1/prepared-job" });
  clock += 120_000;
  await host.runAction("sleep_inactive", {});
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/prepared-job").sleeping, false, "newly transferred browser stays live until user opens the Line");

  // Once the user opens the Line (syncHost) and then leaves it idle, normal auto-sleep resumes.
  await host.syncHost({ conversationId:"p1/prepared-job", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  await host.syncHost({ conversationId:"", visible:false, occluded:false, bounds:null });
  clock += 120_000;
  await host.runAction("sleep_inactive", {});
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/prepared-job").sleeping, true, "after user views the Line and leaves it idle, auto-sleep reclaims RAM");

  // 4. Waking p1/history-line restores its full 3-entry navigation history + pageState, so Back goes to step-2!
  const backRes = await host.runAction("back", { conversationId:"p1/history-line" });
  assert.equal(backRes.url, "https://site.example/step-2", "woken tab restores full navigation history so Back navigates to step-2");
  const wokenView = fake.createdViews.at(-1);
  assert.equal(wokenView.webContents._restoredEntries.length, 4, "restored full history stack including pageState");
  assert.equal(wokenView.webContents._restoredEntries[3].pageState, "state:https://site.example/step-3");
});

test("A slow page still goes to sleep, one that never answers stays, and a tab used while its page closes comes back", async () => {
  let clock = 3_000_000;
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:temp, detectBrowsers:() => [],
    maxLiveTabs:2, idleSleepMs:60_000, overBudgetMinIdleMs:0, maintenanceIntervalMs:0, nowFn:() => clock,
  });
  closers.push(() => host.closeAll());
  const sleeping = id => host.state().windows.find(w => w.conversationId === id).sleeping;
  const open = async id => { await host.runAction("open", { conversationId:id, url:`https://${id.slice(3)}.example/` }); return fake.createdViews.at(-1).webContents; };
  const own = await open("p1/own-handler");
  own._blockUnload = true;
  own.executeJavaScript = async () => ({ __penechoUnsavedCheck:true, unsaved:false, reason:"", used:false });
  const worked = await open("p1/agent-worked");
  worked._blockUnload = true;
  worked.executeJavaScript = own.executeJavaScript;
  await host.runAction("eval", { conversationId:"p1/agent-worked", expression:"1" });
  const slow = await open("p1/slow"), stuck = await open("p1/stuck");
  const answer = slow.executeJavaScript;
  slow.executeJavaScript = async (...args) => { await new Promise(resolve => setTimeout(resolve, 600)); return answer(...args); };
  let asked = 0;
  stuck.executeJavaScript = () => { asked++; return new Promise(() => {}); };
  clock += 120_000;
  await host.runAction("sleep_inactive", {});
  assert.equal(sleeping("p1/slow"), true, "a page that needs 0.6 s to answer is not taken for one with typed text");
  assert.equal(sleeping("p1/own-handler"), true, "a page nobody used cannot keep itself awake");
  assert.equal(sleeping("p1/agent-worked"), false, "a page an agent worked in can");
  await host.runAction("close_window", { conversationId:"p1/agent-worked" });
  assert.equal(sleeping("p1/stuck"), false, "a page that gives no answer stays awake");
  assert.equal(asked, 1, "and is asked once in a sweep");

  // Over the budget with a page that never answers: the action is not held up by it.
  await open("p1/a");
  const from = Date.now();
  await open("p1/b");
  assert.ok(Date.now() - from < 1_900, `the action waited ${Date.now() - from} ms`);
  await host.runAction("close_window", { conversationId:"p1/stuck" });
  await host.runAction("sleep_inactive", {});

  // The page takes a while to close; meanwhile an agent uses the tab, and the person opens another one.
  const later = wc => { const close = wc.close; wc.close = (...args) => { setTimeout(() => close(...args), 200); }; };
  const used = await open("p1/used"), shown = await open("p1/shown");
  later(used); later(shown);
  clock += 120_000;
  const sweep = host.runAction("sleep_inactive", {});
  await new Promise(resolve => setTimeout(resolve, 60));
  const snap = host.runAction("snapshot", { conversationId:"p1/used" });
  await host.syncHost({ conversationId:"p1/shown", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  assert.equal((await snap).url, "https://used.example/", "the agent gets the page, not an error");
  await sweep;
  assert.equal(used.isDestroyed() && shown.isDestroyed(), true);
  assert.equal(sleeping("p1/shown"), false, "the tab on screen is awake again");
  assert.equal(fake.childViews.at(-1).webContents.isDestroyed(), false, "and its new page is the one shown");
});

test("A page somebody filled in is frozen instead of closed, so it comes back with its data instead of loading again", async () => {
  let clock = 4_000_000;
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:temp, detectBrowsers:() => [],
    maxLiveTabs:1, idleSleepMs:60_000, overBudgetMinIdleMs:0, maintenanceIntervalMs:0, nowFn:() => clock,
  });
  closers.push(() => host.closeAll());
  const sleeping = id => host.state().windows.find(w => w.conversationId === id).sleeping;
  const open = async id => { await host.runAction("open", { conversationId:id, url:`https://${id.slice(3)}.example/` }); return fake.createdViews.at(-1).webContents; };
  const cycle = wc => { const sent = [], send = wc.debugger.sendCommand; wc.debugger.sendCommand = async (method, params) => { if (method === "Page.setWebLifecycleState") sent.push(params.state); return send.call(wc.debugger, method, params); }; return sent; };
  // Each page answers "nothing in my fields": the text went into an editor, a frame or an upload list.
  const agent = await open("p1/agent");
  await host.runAction("fill", { conversationId:"p1/agent", selector:"#post", text:"Our launch post" });
  const person = await open("p1/person");
  person.ipc.emit("penecho-page-filled", {}, true);
  const script = await open("p1/script");
  script.ipc.emit("penecho-page-filled", {}, false);
  const field = await open("p1/field");
  field._unsaved = true;
  await open("p1/last");
  const states = [agent, person, field].map(cycle);
  clock += 120_000;
  await host.runAction("sleep_inactive", {});
  assert.deepEqual(states, [[], [], []], "two minutes away: still running, an upload can end");
  clock += 3_600_000;
  await host.runAction("sleep_inactive", {});
  await host.runAction("sleep_inactive", {});
  assert.deepEqual(states, [["frozen"], ["frozen"], ["frozen"]], "after a longer time away each stops running, once");
  assert.deepEqual(["agent", "person", "field", "script"].map(k => sleeping(`p1/${k}`)), [false, false, false, true], "only the page nobody filled sleeps");
  await host.runAction("sleep_others", { conversationId:"p1/last" });
  assert.deepEqual(["agent", "person", "field"].map(k => sleeping(`p1/${k}`)), [false, false, false], "also when the others are sent to sleep by hand");
  const views = fake.createdViews.length;
  await host.syncHost({ conversationId:"p1/agent", visible:true, occluded:false, bounds:{ x:400, y:80, width:600, height:700 } });
  assert.equal(fake.childViews[0].webContents, agent, "the same page is shown again");
  assert.equal(fake.createdViews.length, views, "and nothing was loaded");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(states[0], ["frozen", "active"], "it runs again");
  await host.runAction("snapshot", { conversationId:"p1/person" });
  assert.deepEqual(states[1], ["frozen", "active"], "also when an agent goes on in it");
  assert.equal(person.isDestroyed(), false);
  await host.syncHost({ conversationId:"", visible:false, occluded:false, bounds:null });
  // Sent: the site went on to another page.
  await host.runAction("navigate", { conversationId:"p1/agent", url:"https://agent.example/posted" });
  clock += 3_600_000;
  await host.runAction("sleep_inactive", {});
  assert.equal(sleeping("p1/agent"), true, "a page that was sent or left sleeps as before");
});

test("The page helper reports that something was entered, once and without the text", () => {
  const vm = require("node:vm");
  const listeners = {}, sent = [];
  vm.runInNewContext(fs.readFileSync(EMBEDDED_BROWSER_PRELOAD, "utf8"), {
    Date, window:{ addEventListener:(type, fn, options) => { listeners[type] = fn; if (type !== "pageshow") assert.equal(options.capture, true); } },
    require:() => ({ webFrame:{ executeJavaScript:async () => {} }, ipcRenderer:{ send:(...args) => sent.push(args) } }),
  });
  listeners.input({ isTrusted:false, data:"secret" });
  listeners.input({ isTrusted:false, data:"secret" });
  assert.deepEqual(sent, [["penecho-page-filled", false]], "a page's own events are not sent one by one");
  listeners.paste({ isTrusted:true, data:"secret" });
  for (const type of ["input", "change", "drop"]) listeners[type]({ isTrusted:true, data:"secret" });
  assert.deepEqual(sent.slice(1), [["penecho-page-filled", true]]);
  listeners.pageshow({ persisted:false });
  listeners.pageshow({ persisted:true });
  assert.equal(sent.length, 3, "a page brought back by Back tells it again");
});

test("The unsaved check counts a page's leave handler only after someone used the page", () => {
  const vm = require("node:vm");
  const field = over => ({ tagName:"INPUT", type:"text", value:"", defaultValue:"", ...over });
  const check = ({ handler = false, used, fields = [] }) => vm.runInNewContext(UNSAVED_STATE_PROBE_SCRIPT, {
    window:{ onbeforeunload:handler ? () => {} : null },
    navigator:used === undefined ? {} : { userActivation:{ hasBeenActive:used } },
    document:{ querySelectorAll:sel => sel.startsWith("textarea") ? fields : [], activeElement:null },
  }).unsaved;
  assert.equal(check({ handler:true, used:false }), false, "a site's own handler on a page nobody touched");
  assert.equal(check({ handler:true, used:true }), true);
  assert.equal(check({ handler:true }), true, "unknown counts as used");
  assert.equal(check({ used:false, fields:[field({ value:"typed" })] }), true, "typed text always counts");
  assert.equal(check({ used:true, fields:[field()] }), false);
});

test("Orchestrator UI + browser-pane runtime: keeps prepared browser open on failed delivery and transfers on success", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const orchSrc = require("../helpers/source.js").source("apps/web/lines/orchestrator.js");
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  const makeEl = (id = "") => {
    const classes = new Set();
    return {
      id,
      hidden:false,
      innerHTML:"",
      value:"",
      placeholder:"What should get done or discussed?",
      dataset:{},
      style:{ setProperty() {} },
      classList:{
        add:c => classes.add(c),
        remove:c => classes.delete(c),
        toggle:(c, on) => (on === undefined ? (classes.has(c) ? (classes.delete(c), false) : (classes.add(c), true)) : (on ? classes.add(c) : classes.delete(c), Boolean(on))),
        contains:c => classes.has(c),
      },
      focus() {},
      closest:() => null,
      querySelector:() => null,
      querySelectorAll:() => [],
      addEventListener() {},
      getBoundingClientRect:() => ({ left:16, top:160, width:1100, height:620 }),
    };
  };

  const orchHost = makeEl("orchHost");
  const orchGoal = makeEl("orchGoal");
  const orchBrowserSlot = makeEl("orchBrowserSlot");
  const lpBrowser = makeEl("lpBrowser");
  const lpViewport = makeEl("lpBrowserViewport");
  const toasts = [];
  let apiMode = "fail";
  let stateCb = null;

  const doc = {
    readyState:"complete",
    hidden:false,
    body:makeEl("body"),
    activeElement:null,
    getElementById:id => ({ orchHost, orchGoal, orchBrowserSlot, lpBrowser, lpBrowserViewport:lpViewport }[id] || null),
    querySelector:sel => {
      if (sel === "#orchHost") return orchHost;
      if (sel === "#lpBrowser") return lpBrowser;
      if (sel === "#orchBrowserSlot") return orchBrowserSlot;
      if (sel === "#orchGoal") return orchGoal;
      if (sel === "#lpBrowserViewport") return lpViewport;
      return null;
    },
    addEventListener() {},
  };
  const win = {
    innerWidth:1280,
    innerHeight:860,
    addEventListener() {},
    dispatchEvent() {},
    penechoDesktop:{
      embeddedBrowser:{
        getState:async () => host.state(),
        onState:cb => { stateCb = cb; },
        syncHost:async params => host.syncHost(params),
      },
    },
  };
  const $ = (sel, root) => {
    if (root === orchHost && sel === "#orchGoal") return orchGoal;
    if (root === lpBrowser && sel === "#lpBrowserViewport") return lpViewport;
    return doc.querySelector(sel);
  };
  const ACT = {};
  const sandbox = {
    window:win,
    document:doc,
    ACT,
    S:{ thisComputer:true, route:{ view:"orchestrator" } },
    HOSTED:false,
    EMBED:false,
    $,
    $$:() => [],
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    esc:s => String(s),
    ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"Demo", rev:1 }),
    pathFor:id => `/api/lines/projects/${id}`,
    lineById:(_p, id) => ({ id, slug:id, title:"New Line" }),
    toast:(message, action) => toasts.push({ message, action }),
    switchProject() {},
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {}, length:0, key:() => null },
    setTimeout,
    clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
    fetch:async (_url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      const res = await host.runAction(body.action || "windows", body);
      return { ok:true, status:200, json:async () => res };
    },
    api:async (url, opts) => {
      if (url.endsWith("/orchestrator") && opts?.method === "POST") {
        if (apiMode === "fail") {
          const err = new Error("Could not attach the embedded browser because it is no longer open.");
          err.code = "BROWSER_ATTACH_FAILED";
          err.status = 409;
          throw err;
        }
        await host.runAction("transfer", { fromConversationId:"p1/orchestrator", toConversationId:"p1/attached-line" });
        return { line:"attached-line", status:"working", browserAttached:true };
      }
      return { sessions:[], tools:[], kinds:[] };
    },
  };
  vm.runInNewContext(paneSrc, sandbox);
  // Load only the orchDeliver/orchNotSent helpers from orchestrator.js? Run full orchestrator.js with minimal stubs.
  Object.assign(sandbox, {
    SEND:{},
    BOXES:new Map(),
    orchBoxKey:() => "orch:p1",
    takeBox() {},
    rememberBoxes() {},
    guessTitle:t => t.slice(0, 40),
    makeWords:() => "",
    releaseOrchPreview() {},
    forgetOrchFile() {},
    restoreOrchFile:async () => {},
    uploadFiles:async () => [],
    loadOrchestrator:async () => {},
    orchPaintSessions() {},
    previewBoxImage() {},
  });
  vm.runInNewContext(orchSrc, sandbox);

  // 1. User opens the Orchestrator browser from the composer slot -> stacks browser below input box & updates placeholder.
  await host.runAction("open", { conversationId:"p1/orchestrator", url:"https://app.example/dashboard" });
  stateCb(host.state());
  assert.equal(orchHost.classList.contains("has-browser"), true, "Orchestrator switches to stacked browser view");
  assert.equal(orchGoal.placeholder, "What should the agent do with this browser page?");
  assert.match(lpBrowser.innerHTML, /Attached to this new job/);
  assert.equal(win.isOrchestratorBrowserAttached({ id:"p1" }), true);

  // 2. Sending when server returns 409 BROWSER_ATTACH_FAILED keeps the prepared browser open and surfaces a Retry toast!
  const failJob = { id:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", project:"p1", at:Date.now(), goal:"Audit this dashboard", preset:"claude-1", attachBrowser:true, save:false, files:[], state:"sending" };
  await sandbox.orchDeliver(failJob);
  assert.equal(failJob.state, "failed");
  assert.equal(orchHost.classList.contains("has-browser"), true, "prepared browser must stay open after failed delivery");
  assert.equal(win.isOrchestratorBrowserAttached({ id:"p1" }), true);
  assert.match(toasts.at(-1).message, /Could not attach the embedded browser/);
  assert.equal(toasts.at(-1).action?.label, "Retry");

  // 3. Sending when server succeeds transfers the browser, leaves Orchestrator browser view, and opens the browser on the new Line without a routine start toast!
  apiMode = "ok";
  const toastsBeforeOk = toasts.length;
  const okJob = { id:"bbbbbbbb-cccc-dddd-eeee-ffffffffffff", project:"p1", at:Date.now() + 1, goal:"Audit this dashboard", preset:"claude-1", attachBrowser:true, save:false, files:[], state:"sending" };
  await sandbox.orchDeliver(okJob);
  assert.equal(okJob.state, "sent");
  assert.equal(orchHost.classList.contains("has-browser"), false, "Orchestrator returns to sessions after browser handoff");
  assert.equal(toasts.length, toastsBeforeOk, "no routine Autopilot started toast on normal browser handoff");

  // Switching to the newly created Line auto-opens its transferred browser pane.
  sandbox.S.route = { view:"line", line:"attached-line" };
  stateCb(host.state());
  win.mountLineBrowser();
  assert.equal(win.PenEchoEmbeddedBrowser.state().windows[0].conversationId, "p1/attached-line");
});

test("Quick Line New line page: the composer browser button docks the embedded browser on the right and hands it to the started Line", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const quickSrc = require("../helpers/source.js").source("apps/web/lines/quick-line.js");
  const paneCss = require("../helpers/source.js").source("apps/web/lines/browser-pane.css");

  assert.match(quickSrc, /id="qsBrowserSlot"/, "New line composer renders a browser slot beside Add/Canvas");
  assert.match(quickSrc, /<section class="lp-browser" id="lpBrowser"/, "New line page has its own right-hand browser pane");
  assert.match(quickSrc, /moveQuickLineBrowserToLine\(targetId, saved\.slug\)/, "a started Line receives the prepared browser");
  assert.match(paneCss, /\.qs-page\.has-browser\s*\{[^}]*grid-template-areas:\s*"stage"\s+"browser";/s, "browser docks in the right column, not below the page");

  const makeClassList = (...initial) => {
    const set = new Set(initial);
    return {
      add:cls => set.add(cls),
      remove:cls => set.delete(cls),
      toggle:(cls, force) => { if (force === undefined) { if (set.has(cls)) set.delete(cls); else set.add(cls); } else if (force) set.add(cls); else set.delete(cls); },
      contains:cls => set.has(cls),
    };
  };
  const makeEl = (id = "") => ({
    id,
    hidden:false,
    innerHTML:"",
    value:"",
    placeholder:"Start a new line. Type / for quick starts.",
    isConnected:true,
    dataset:{},
    clientWidth:1200,
    style:{ props:{}, setProperty(k, v) { this.props[k] = v; } },
    classList:makeClassList(),
    focus() {},
    closest:() => null,
    querySelector:() => null,
    querySelectorAll:() => [],
    addEventListener() {},
    getBoundingClientRect:() => ({ left:16, top:120, width:680, height:700 }),
  });

  const qsRoot = makeEl("qsRoot");
  const qsBrowserSlot = makeEl("qsBrowserSlot");
  const lpBrowser = makeEl("lpBrowser");
  const lpViewport = makeEl("lpBrowserViewport");
  const qsInput = makeEl("cmp-quick-start");
  const lineHost = makeEl("linePage");
  const doc = {
    readyState:"complete",
    hidden:false,
    body:makeEl("body"),
    activeElement:null,
    getElementById:() => null,
    querySelector:sel => {
      if (sel === "#qsRoot") return qsRoot;
      if (sel === "#lpBrowser") return lpBrowser;
      if (sel === "#qsBrowserSlot") return qsBrowserSlot;
      if (sel === "#lpBrowserViewport") return lpViewport;
      if (sel === "#linePage") return lineHost;
      return null;
    },
    addEventListener() {},
  };
  const windows = new Map();
  const state = () => ({ windows:[...windows.values()], installedBrowsers:[] });
  let stateCb = null;
  const win = {
    innerWidth:1280,
    innerHeight:860,
    addEventListener() {},
    dispatchEvent() {},
    penechoDesktop:{
      embeddedBrowser:{
        getState:async () => state(),
        onState:cb => { stateCb = cb; },
        syncHost:async () => ({ ok:true }),
      },
    },
  };
  const $ = (sel, root) => {
    if (root === qsRoot && sel === ".qs-input") return qsInput;
    if (root === lpBrowser && sel === "#lpBrowserViewport") return lpViewport;
    if (sel === "#qsRoot") return qsRoot;
    if (sel === "#lpBrowser") return lpBrowser;
    if (sel === "#qsBrowserSlot") return qsBrowserSlot;
    if (sel === "#lbUrlInput") return null;
    if (sel === "#lbResize") return null;
    if (sel === "#linePage") return lineHost;
    return null;
  };
  let rAF = 0;
  const sandbox = {
    window:win,
    document:doc,
    ACT:{},
    S:{ thisComputer:true, quickStart:true, route:{ view:"newline" } },
    HOSTED:false,
    EMBED:false,
    $,
    $$:() => [],
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    esc:s => String(s),
    ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"Demo" }),
    lineById:(_p, id) => ({ id, slug:id, title:"Made Line" }),
    localStorage:{ getItem:() => null, setItem() {} },
    toast() {},
    setTimeout:(fn) => { if (typeof fn === "function") fn(); return 0; },
    clearTimeout() {},
    requestAnimationFrame:fn => { queueMicrotask(fn); return ++rAF; },
    fetch:async (_url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      if (body.action === "open") {
        const conv = windows.get(body.conversationId) || { conversationId:body.conversationId, url:"about:blank", title:"New Tab", tabs:[{ tabId:"t1", active:true, url:"about:blank", title:"New Tab" }] };
        windows.set(body.conversationId, conv);
        return { ok:true, status:200, json:async () => ({ ok:true, window:conv }) };
      }
      if (body.action === "transfer") {
        const conv = windows.get(body.fromConversationId);
        if (!conv) return { ok:true, status:200, json:async () => ({ ok:true, transferred:false }) };
        windows.delete(body.fromConversationId);
        conv.conversationId = body.toConversationId;
        windows.set(body.toConversationId, conv);
        return { ok:true, status:200, json:async () => ({ ok:true, transferred:true, window:conv }) };
      }
      return { ok:true, status:200, json:async () => state() };
    },
  };
  vm.runInNewContext(paneSrc, sandbox);

  // The button is in the composer bar and targets the one prepared New line browser.
  const button = win.quickLineBrowserHeadHTML();
  assert.match(button, /data-act="browser-open"/);
  assert.match(button, /data-conv="quick-lines\/__new-line__"/);
  assert.match(button, /Attach embedded browser to this new Task/);

  // Clicking it opens the browser in the right-hand pane and changes the composer's prompt.
  sandbox.ACT["browser-open"]({ dataset:{ conv:"quick-lines/__new-line__" } });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(windows.has("quick-lines/__new-line__"), true);
  assert.equal(qsRoot.classList.contains("has-browser"), true);
  assert.equal(lpBrowser.hidden, false);
  assert.match(lpBrowser.innerHTML, /Attached to this new Task/);
  assert.equal(qsInput.placeholder, "What should the agent do with this browser page?");
  assert.equal(win.isQuickLineBrowserAttached(), true);

  // Starting the Line moves the browser to that Line, as the Orchestrator's prepared browser moves with its job.
  const moved = await win.moveQuickLineBrowserToLine("p1", "made-line");
  assert.equal(moved.transferred, true);
  assert.equal(windows.has("quick-lines/__new-line__"), false);
  assert.equal(windows.get("p1/made-line")?.conversationId, "p1/made-line");
  assert.equal(win.isQuickLineBrowserAttached(), false, "the New line page has no prepared browser after the handoff");
  assert.equal(qsRoot.classList.contains("has-browser"), false);
});

const requireBrowserTests = process.env.PENECHO_REQUIRE_BROWSER_TESTS === "1";
const liveOpts = requireBrowserTests ? { timeout:45000 } : { skip:"Run npm run test:browser for live Chromium checks" };

test("Real Chromium workspace: per-conversation isolation, shared instance cookies, incognito isolation, and ref snapshot/click/fill", liveOpts, async () => {
  // Local test site with cookie login + interactive form.
  const site = http.createServer((req, res) => {
    const cookie = String(req.headers.cookie || "");
    const user = /(?:^|;\s*)penecho_user=([^;]+)/.exec(cookie)?.[1] || "guest";
    if (req.url === "/login") {
      res.writeHead(200, { "content-type":"text/html; charset=utf-8", "set-cookie":"penecho_user=alice; Path=/" });
      res.end("<!doctype html><title>Logged In</title><h1>Welcome Alice</h1>");
      return;
    }
    if (req.url === "/me") {
      res.writeHead(200, { "content-type":"text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Profile</title><h1>User: ${user}</h1><input aria-label="Note" id="note" value="old"><select aria-label="Role" id="role"><option value="dev">Developer</option><option value="pm">Manager</option></select><button id="save" onclick="document.getElementById('out').textContent='Saved:'+document.getElementById('note').value+':'+document.getElementById('role').value">Save Note</button><div id="out"></div>`);
      return;
    }
    res.writeHead(200, { "content-type":"text/html; charset=utf-8" });
    res.end("<!doctype html><title>Other</title><h1>Other Page</h1>");
  });
  await listen(site);
  const siteUrl = `http://127.0.0.1:${site.address().port}`;
  closers.push(() => closeServer(site));

  const stateDir = path.join(temp, "live-state");
  fs.mkdirSync(stateDir, { recursive:true });
  const workspace = createBrowserWorkspace({ stateDirectory:stateDir, desktopLink:null });
  closers.push(() => workspace.close());

  // Conversation A logs in on /login (sets shared instance cookie).
  await workspace.dispatch({ action:"open", conversationId:"proj/conv-a", url:`${siteUrl}/login` });
  // Conversation B visits /me -> immediately sees shared login cookie ("User: alice") without logging in again!
  await workspace.dispatch({ action:"open", conversationId:"proj/conv-b", url:`${siteUrl}/me` });
  const snapB = await workspace.dispatch({ action:"snapshot", conversationId:"proj/conv-b" });
  assert.match(snapB.snapshot, /User: alice/);

  // Conversation A is STILL on /login (not overwritten by B!).
  const snapA = await workspace.dispatch({ action:"snapshot", conversationId:"proj/conv-a" });
  assert.match(snapA.url, /\/login$/);
  assert.match(snapA.snapshot, /Welcome Alice/);

  // Conversation C opens in incognito mode -> does NOT see shared cookie ("User: guest")!
  await workspace.dispatch({ action:"open", conversationId:"proj/conv-c", incognito:true, url:`${siteUrl}/me` });
  const snapC = await workspace.dispatch({ action:"snapshot", conversationId:"proj/conv-c" });
  assert.match(snapC.snapshot, /User: guest/);

  // Use snapshot refs to fill (replacing existing value), select dropdown via CDP ref, & click button in Conversation B!
  const inputRef = /textbox "Note" \[ref=(e\d+)/.exec(snapB.snapshot)?.[1];
  const roleRef = /combobox "Role" \[ref=(e\d+)/.exec(snapB.snapshot)?.[1];
  const btnRef = /button "Save Note" \[ref=(e\d+)/.exec(snapB.snapshot)?.[1];
  assert.ok(inputRef && roleRef && btnRef, `expected refs in snapshot:\n${snapB.snapshot}`);
  await workspace.dispatch({ action:"fill", conversationId:"proj/conv-b", ref:inputRef, text:"hello penecho" });
  await workspace.dispatch({ action:"select", conversationId:"proj/conv-b", ref:roleRef, value:"pm" });
  await workspace.dispatch({ action:"click", conversationId:"proj/conv-b", ref:btnRef });
  const out = await workspace.dispatch({ action:"eval", conversationId:"proj/conv-b", expression:"document.getElementById('out').textContent" });
  assert.equal(out.value, "Saved:hello penecho:pm");

  // Element selector screenshot & full screenshot both save real PNG files.
  const shot = await workspace.dispatch({ action:"screenshot", conversationId:"proj/conv-b", selector:"#save" });
  assert.ok(shot.png && fs.existsSync(shot.png));
  assert.equal(fs.readFileSync(shot.png).subarray(0, 4).toString("latin1"), "\x89PNG");

  // Closing Conversation A & C leaves Conversation B alive.
  await workspace.dispatch({ action:"close_window", conversationId:"proj/conv-a" });
  await workspace.dispatch({ action:"close_window", conversationId:"proj/conv-c" });
  const list = await workspace.dispatch({ action:"windows" });
  assert.deepEqual(list.windows.map(w => w.conversationId), ["proj/conv-b"]);
});

test("Real Chrome two-phase auth_handoff end-to-end carries persistent, session HttpOnly cookies and localStorage back into embedded browser", liveOpts, async () => {
  // Local OAuth-like login site requiring BOTH a persistent HttpOnly cookie, a session HttpOnly cookie, and a localStorage token.
  const site = http.createServer((req, res) => {
    const cookie = String(req.headers.cookie || "");
    const persistUser = /(?:^|;\s*)oauth_persist=([^;]+)/.exec(cookie)?.[1] || "";
    const sessionUser = /(?:^|;\s*)oauth_session=([^;]+)/.exec(cookie)?.[1] || "";
    if (req.url === "/login") {
      res.writeHead(302, { location:"/oauth/authorize?provider=google" });
      res.end();
      return;
    }
    if (req.url.startsWith("/oauth/authorize")) {
      res.writeHead(302, { location:"/oauth/callback?code=real-code-42" });
      res.end();
      return;
    }
    if (req.url.startsWith("/oauth/callback")) {
      res.writeHead(200, {
        "content-type":"text/html; charset=utf-8",
        "set-cookie":[
          "oauth_persist=alice_persist; Path=/; HttpOnly; Max-Age=3600; SameSite=Lax",
          "oauth_session=alice_session; Path=/; HttpOnly; SameSite=Lax",
        ],
      });
      res.end(`<!doctype html><title>Callback</title><script>localStorage.setItem("oauth_spa_token", "jwt-live-999"); location.replace("/dashboard");</script>`);
      return;
    }
    if (req.url === "/dashboard") {
      const status = (persistUser && sessionUser) ? `Authenticated:${persistUser}:${sessionUser}` : "Guest";
      res.writeHead(200, { "content-type":"text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Dashboard</title><h1>${status}</h1><div id="tok"></div><script>document.getElementById("tok").textContent = "Token:" + (localStorage.getItem("oauth_spa_token") || "none");</script>`);
      return;
    }
    res.writeHead(404); res.end("not found");
  });
  await listen(site);
  const siteUrl = `http://127.0.0.1:${site.address().port}`;
  closers.push(() => closeServer(site));

  const stateDir = path.join(temp, "live-handoff-state");
  fs.mkdirSync(stateDir, { recursive:true });
  // Launch Phase 1 real Chrome offscreen so the test doesn't steal desktop focus while exercising the exact real 2-phase binary flow.
  const workspace = createBrowserWorkspace({
    stateDirectory:stateDir,
    desktopLink:null,
    // Launch Phase 1 real Chrome offscreen with fast session polling so we also test ZERO-CLICK automatic sync!
    startAuthHandoff:opts => startAuthHandoffSession({
      ...opts,
      pollIntervalMs:250,
      autoCompleteSettleMs:500,
      extraArgs:["--headless=new"],
    }),
  });
  closers.push(() => workspace.close());

  // 1. Embedded Conversation A visits /dashboard -> initially logged out ("Guest", "Token:none").
  await workspace.dispatch({ action:"open", conversationId:"proj/auth-a", url:`${siteUrl}/dashboard` });
  const beforeSnap = await workspace.dispatch({ action:"snapshot", conversationId:"proj/auth-a" });
  assert.match(beforeSnap.snapshot, /Guest/);
  assert.match(beforeSnap.snapshot, /Token:none/);

  // 2. Start real Chrome handoff at /login (Phase 1: real Chrome with ZERO --remote-debugging-port!).
  const handoff = await workspace.dispatch({
    action:"auth_handoff",
    conversationId:"proj/auth-a",
    url:`${siteUrl}/login`,
    returnUrl:`${siteUrl}/login`,
  }, { fromUi:true });
  assert.equal(handoff.ok, true);
  assert.equal(handoff.authHandoff.status, "waiting");

  // 3. Wait for PenEcho's live SNSS session watcher to AUTOMATICALLY detect /dashboard, close Chrome,
  //    and import cookies + localStorage WITHOUT calling complete_auth_handoff or quitting Chrome manually!
  const deadline = Date.now() + 15000;
  let autoDone = false;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 300));
    const st = await workspace.dispatch({ action:"windows" });
    const winA = st.windows.find(w => w.conversationId === "proj/auth-a");
    if (winA && !winA.authHandoff && winA.url === `${siteUrl}/dashboard`) {
      autoDone = true;
      break;
    }
  }
  assert.equal(autoDone, true, "live session watcher should automatically complete handoff and navigate to /dashboard");

  // 4. Embedded Conversation A is NOW signed in with persistent HttpOnly cookie, session HttpOnly cookie, AND localStorage token!
  const afterSnapA = await workspace.dispatch({ action:"snapshot", conversationId:"proj/auth-a" });
  assert.match(afterSnapA.snapshot, /Authenticated:alice_persist:alice_session/);
  assert.match(afterSnapA.snapshot, /Token:jwt-live-999/);

  // 5. Embedded Conversation B automatically shares the imported sign-in (Baseline 2), while Incognito C stays isolated (Baseline 3)!
  await workspace.dispatch({ action:"open", conversationId:"proj/auth-b", url:`${siteUrl}/dashboard` });
  const snapB = await workspace.dispatch({ action:"snapshot", conversationId:"proj/auth-b" });
  assert.match(snapB.snapshot, /Authenticated:alice_persist:alice_session/);

  await workspace.dispatch({ action:"open", conversationId:"proj/auth-incog", incognito:true, url:`${siteUrl}/dashboard` });
  const snapIncog = await workspace.dispatch({ action:"snapshot", conversationId:"proj/auth-incog" });
  assert.match(snapIncog.snapshot, /Guest/);
});

test("CLI Service run strips inherited PENECHO_BROWSER_EMBEDDED/CONVERSATION from childEnv and ensures agent-help-cli.md exists without MEMORY.md", async () => {
  const { Service } = require("../../modules/lines/service.js");
  const runDir = path.join(temp, "cli-env-strip");
  const stateDir = path.join(runDir, "state");
  const docsDir = path.join(runDir, "docs");
  const outFile = path.join(runDir, "captured.json");
  const agentScript = path.join(runDir, "capture-agent.js");
  fs.mkdirSync(stateDir, { recursive:true });
  fs.mkdirSync(docsDir, { recursive:true });
  fs.writeFileSync(agentScript, `
const fs = require("fs");
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({
    prompt,
    embedded: process.env.PENECHO_BROWSER_EMBEDDED,
    conversation: process.env.PENECHO_BROWSER_CONVERSATION,
    browserFile: process.env.PENECHO_BROWSER_FILE,
    browserUrl: process.env.PENECHO_BROWSER_URL,
  }));
  console.log(JSON.stringify({ type:"system", subtype:"init", session_id:"sess-cli-env" }));
  console.log(JSON.stringify({ type:"result", subtype:"success", is_error:false, result:"Done.", session_id:"sess-cli-env" }));
});
`);
  const fakeAgents = createAgents({
    env:{ PATH:"" },
    extra:{
      fake:{
        name:"Fake", mono:"Fk", color:"#000", role:"Build",
        resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
        command:(launch, { workdir }) => ({ command:launch.command, args:launch.prefixArgs, cwd:workdir, stdin:true }),
      },
    },
  });
  const service = new Service({ directory:stateDir, agents:fakeAgents, autoWatch:false, docsBase:runDir });
  const project = service.store.create({ name:"NoMemCLI", docsPath:docsDir });
  // Remove MEMORY.md and .penecho so the run must install agent-help-cli.md on its own.
  fs.rmSync(path.join(docsDir, "MEMORY.md"), { force:true });
  fs.rmSync(path.join(docsDir, ".penecho"), { recursive:true, force:true });
  service.browserEnv = () => ({
    PENECHO_BROWSER_URL:"http://127.0.0.1:49999/api/browser",
    PENECHO_BROWSER_PASS:"a".repeat(64),
    PENECHO_BROWSER_FILE:path.join(stateDir, "browser-instance.json"),
  });

  const prev = {
    PENECHO_BROWSER_EMBEDDED:process.env.PENECHO_BROWSER_EMBEDDED,
    PENECHO_BROWSER_CONVERSATION:process.env.PENECHO_BROWSER_CONVERSATION,
    PENECHO_BROWSER_FILE:process.env.PENECHO_BROWSER_FILE,
  };
  process.env.PENECHO_BROWSER_EMBEDDED = "1";
  process.env.PENECHO_BROWSER_CONVERSATION = "leaked/conv";
  process.env.PENECHO_BROWSER_FILE = "/tmp/leaked-desktop-browser.json";
  try {
    const created = await service.createTopic(project, { text:"Check env", agent:"fake" });
    const deadline = Date.now() + 10000;
    while ((!fs.existsSync(outFile) || service.runs.size > 0) && Date.now() < deadline) await new Promise(r => setTimeout(r, 25));
    assert.equal(fs.existsSync(outFile), true, "fake agent should have run and written captured env");
    const captured = JSON.parse(fs.readFileSync(outFile, "utf8"));
    assert.equal(captured.embedded, undefined, "PENECHO_BROWSER_EMBEDDED must not leak into CLI childEnv");
    assert.equal(captured.conversation, undefined, "PENECHO_BROWSER_CONVERSATION must not leak into CLI childEnv");
    assert.equal(captured.browserFile, path.join(stateDir, "browser-instance.json"));
    assert.match(captured.prompt, /agent-help-cli\.md/);
    assert.doesNotMatch(captured.prompt, /embedded browser/i);
    const cliHelpPath = path.join(docsDir, ".penecho", AgentHelp.CLI_NAME);
    assert.equal(fs.existsSync(cliHelpPath), true, "agent-help-cli.md must be installed even without MEMORY.md");
    assert.doesNotMatch(fs.readFileSync(cliHelpPath, "utf8"), /Embedded browser/i);
    assert.ok(created.slug);
  } finally {
    service.close();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("in PenEcho Desktop a web link on a Line page opens in that Line's side browser; modifier clicks, PenEcho pages and other pages keep their own handling", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const clicks = [];
  const posts = [];
  const S = { thisComputer:true, route:{ view:"line", line:"a" } };
  const sandbox = {
    window:{ addEventListener() {}, dispatchEvent() {}, PenEchoCanvasShell:{ active:false }, penechoDesktop:{ embeddedBrowser:{ onState() {}, onFocus() {}, syncHost:() => Promise.resolve({ ok:true }), getState:() => Promise.resolve(null) } } },
    document:{ readyState:"complete", hidden:false, body:null, addEventListener(type, fn) { if (type === "click") clicks.push(fn); }, querySelector:() => null, getElementById:() => null },
    location:{ href:"http://127.0.0.1:3888/projects.html#p1/line/a", origin:"http://127.0.0.1:3888" },
    URL, ACT:{}, S, HOSTED:null, EMBED:null, $:() => null,
    fetch:(_url, opts) => { if (opts?.body) posts.push(JSON.parse(opts.body)); return Promise.resolve({ ok:true, json:() => Promise.resolve({ ok:true, windows:[] }) }); },
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:() => "",
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout:() => 0, setInterval:() => 0,
  };
  vm.runInNewContext(paneSrc, sandbox);
  const click = (href, extra = {}, dataset = {}) => {
    let prevented = false;
    const link = { href, dataset, hasAttribute:() => false };
    const event = { button:0, defaultPrevented:false, target:{ closest:() => link }, preventDefault() { prevented = true; }, ...extra };
    for (const fn of clicks) fn(event);
    return prevented;
  };
  assert.equal(click("https://www.v2ex.com/t/1262213"), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(posts.at(-1), { action:"open", conversationId:"p1/a", incognito:false, url:"https://www.v2ex.com/t/1262213" });
  assert.equal(click("https://www.v2ex.com/t/1", { metaKey:true }), false, "Cmd-click keeps the default browser");
  assert.equal(click("http://127.0.0.1:3888/page/x.html"), false, "PenEcho's own pages are not sent to the side browser");
  assert.equal(click("https://a.example/", {}, { act:"preview-work-file" }), false);
  S.route = { view:"settings" };
  assert.equal(click("https://example.com/key"), false, "pages without a side browser keep the default browser");
});

test("a Line's browser remembers its tabs across closing and restarting, loads only the shown tab, and keeps recent pages", async () => {
  const dir = fs.mkdtempSync(path.join(temp, "remember-"));
  const fake = makeFakeElectron({ zoomFactor:1 });
  const make = () => createEmbeddedBrowserHost({ electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:dir, detectBrowsers:() => [], remember:true });
  let host = make();
  await host.runAction("open", { conversationId:"p1/a", url:"https://example.com/one" });
  await host.runAction("new_tab", { conversationId:"p1/a", url:"https://example.org/two" });
  await host.runAction("new_tab", { conversationId:"p1/a", url:"about:blank" });
  await host.runAction("switch_tab", { conversationId:"p1/a", tabId:host.state().windows[0].tabs[1].tabId });
  await host.runAction("open", { conversationId:"p1/secret", incognito:true, url:"https://private.example/" });
  await host.runAction("open", { conversationId:"work:w1", url:"https://agent-only.example/" });
  await host.closeAll();

  const saved = JSON.parse(fs.readFileSync(path.join(dir, "browser-tabs.json"), "utf8"));
  assert.deepEqual(Object.keys(saved.conversations), ["p1/a"], "incognito windows and agents' own windows are not written down");
  assert.deepEqual(saved.conversations["p1/a"].tabs.map(t => t.url), ["https://example.com/one", "https://example.org/two"], "blank tabs are not kept");

  // After a restart the tabs are listed again; only the one that was shown loads.
  host = make();
  const views = fake.createdViews.length;
  let win = (await host.runAction("open", { conversationId:"p1/a" })).window;
  assert.deepEqual(win.tabs.map(t => t.url), ["https://example.com/one", "https://example.org/two"]);
  assert.equal(win.tabs[1].active, true);
  assert.deepEqual(win.tabs.map(t => t.sleeping), [true, false]);
  assert.equal(fake.createdViews.length - views, 1, "one page loads, not every remembered tab");
  win = (await host.runAction("switch_tab", { conversationId:"p1/a", tabId:win.tabs[0].tabId })).window;
  assert.equal(fake.createdViews.length - views, 2, "a remembered tab loads when picked");
  assert.deepEqual(fake.createdViews.at(-1).webContents._loads, ["https://example.com/one"]);

  // Closing the browser frees the pages but keeps the list; an agent's navigate reuses the shown tab.
  await host.runAction("close_window", { conversationId:"p1/a" });
  await host.runAction("navigate", { conversationId:"p1/a", url:"https://example.net/" });
  win = host.state().windows.find(w => w.conversationId === "p1/a");
  assert.deepEqual(win.tabs.map(t => t.url), ["https://example.net/", "https://example.org/two"]);

  // Closing every tab forgets the list.
  for (const tab of win.tabs) await host.runAction("close_tab", { conversationId:"p1/a", tabId:tab.tabId });
  win = (await host.runAction("open", { conversationId:"p1/a" })).window;
  assert.deepEqual(win.tabs.map(t => t.url), ["about:blank"]);

  // Recent pages: newest first, no incognito page, any one or all can be removed.
  let recent = (await host.runAction("recent", { limit:10 })).items.map(i => i.url);
  assert.deepEqual(recent, ["https://example.net/", "https://example.com/one", "https://example.org/two"], "newest first; no incognito or agent-only page");
  await host.runAction("forget_recent", { url:"https://example.com/one" });
  recent = (await host.runAction("recent", { limit:10 })).items.map(i => i.url);
  assert.equal(recent.includes("https://example.com/one"), false);
  assert.equal((await host.runAction("clear_recent")).cleared, 2);
  assert.deepEqual((await host.runAction("recent", {})).items, []);

  // The New line browser's tabs move with it to the Line it starts.
  await host.runAction("open", { conversationId:"quick-lines/__new-line__", url:"https://moved.example/" });
  await host.runAction("transfer", { fromConversationId:"quick-lines/__new-line__", toConversationId:"p1/b" });
  await host.closeAll();
  host = make();
  closers.push(() => host.closeAll());
  assert.deepEqual((await host.runAction("open", { conversationId:"p1/b" })).window.tabs.map(t => t.url), ["https://moved.example/"]);
  assert.deepEqual((await host.runAction("open", { conversationId:"quick-lines/__new-line__" })).window.tabs.map(t => t.url), ["about:blank"]);

  // Hosts made without remember (tests, Cloud) write nothing.
  const plainDir = fs.mkdtempSync(path.join(temp, "plain-"));
  const plain = createEmbeddedBrowserHost({ electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:plainDir, detectBrowsers:() => [] });
  await plain.runAction("open", { conversationId:"p1/c", url:"https://example.com/" });
  await plain.closeAll();
  assert.deepEqual(fs.readdirSync(plainDir), []);
});

test("a recent page never takes the last site's icon, and pages an agent opens in a Line's window stay out of recent pages", async () => {
  const dir = fs.mkdtempSync(path.join(temp, "recent-icon-"));
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({ electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:dir, detectBrowsers:() => [], remember:true });
  closers.push(() => host.closeAll());
  await host.runAction("open", { conversationId:"p1/icons", url:"https://first.example/" });
  fake.createdViews.at(-1).webContents.emit("page-favicon-updated", {}, ["https://first.example/favicon.ico"]);
  await host.runAction("navigate", { conversationId:"p1/icons", url:"https://second.example/" });
  let items = (await host.runAction("recent", {})).items;
  assert.equal(items.find(i => i.url === "https://first.example/").favicon, "https://first.example/favicon.ico");
  assert.equal(items.find(i => i.url === "https://second.example/").favicon, "", "the new page has no icon until it reports one");

  await host.runAction("set-busy", { conversationId:"p1/icons", busy:true, label:"navigate" });
  await host.runAction("navigate", { conversationId:"p1/icons", url:"https://agent-step.example/" });
  await host.runAction("set-busy", { conversationId:"p1/icons", busy:false });
  items = (await host.runAction("recent", {})).items;
  assert.equal(items.some(i => i.url === "https://agent-step.example/"), false);
});

test("recent page pictures are kept per page and dropped with it", () => {
  const { createBrowserMemory } = require("../../apps/desktop/browser-memory.js");
  const dir = fs.mkdtempSync(path.join(temp, "thumbs-"));
  const memory = createBrowserMemory({ dir });
  memory.noteVisit({ url:"https://example.com/a#part", title:"A" });
  assert.equal(memory.saveThumb("https://example.com/a", Buffer.from("jpeg")), true);
  assert.equal(memory.saveThumb("https://not-visited.example/", Buffer.from("jpeg")), false);
  const [item] = memory.list({ thumbs:true });
  assert.equal(item.url, "https://example.com/a", "the #part is not a different page");
  assert.equal(item.thumb, `data:image/jpeg;base64,${Buffer.from("jpeg").toString("base64")}`);
  assert.equal(fs.readdirSync(path.join(dir, "browser-thumbs")).length, 1);
  for (let i = 0; i < 30; i++) memory.noteVisit({ url:`https://example.com/p${i}` });
  assert.equal(memory.list({ limit:40, thumbs:true }).at(-1).thumb, undefined, "only the newest 30 pages keep a picture");
  assert.equal(fs.readdirSync(path.join(dir, "browser-thumbs")).length, 0);
  memory.noteVisit({ url:"https://example.com/a" });
  memory.saveThumb("https://example.com/a", Buffer.from("jpeg"));
  memory.forgetRecent("https://example.com/a");
  assert.equal(fs.readdirSync(path.join(dir, "browser-thumbs")).length, 0);
  memory.clearRecent();
  memory.noteVisit({ url:"file:///tmp/x.html" });
  memory.noteVisit({ url:"about:blank" });
  assert.deepEqual(memory.list({}), [], "only web pages are recent pages");
  memory.flush();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "browser-recent.json"), "utf8")).recent, []);
});

test("a blank tab shows the New Tab page in place of the native page, + puts the caret in the address bar, and the address bar completes from recent pages", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const posts = [];
  const syncs = [];
  const recentItems = [
    { url:"https://github.com/penecho/app", title:"PenEcho app", favicon:"", at:3, thumb:"data:image/jpeg;base64,QUJD" },
    { url:"http://localhost:3000/dash", title:"Dash", favicon:"", at:2 },
  ];
  const page = (tabs, activeTabId) => ({ engine:"electron-embedded", installedBrowsers:[], windows:[{
    conversationId:"p1/a", url:tabs.find(t => t.tabId === activeTabId).url, activeTabId,
    tabs:tabs.map(t => ({ ...t, active:t.tabId === activeTabId })),
  }] });
  let current = page([{ tabId:"t1", url:"https://example.com/", title:"Example" }], "t1");
  let focused = 0;
  const input = { focus() { focused++; } };
  const viewport = { id:"lpBrowserViewport", isConnected:true, dataset:{ conv:"p1/a" }, getBoundingClientRect:() => ({ left:400, top:88, width:520, height:620 }), querySelector:() => null };
  const pane = { hidden:true, dataset:{}, innerHTML:"", querySelector:() => null, querySelectorAll:() => [] };
  const pageNode = { id:"linePage", clientWidth:1280, classList:{ _s:new Set(), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } }, style:{ setProperty() {} } };
  let pushState = null;
  const json = value => Promise.resolve({ ok:true, json:() => Promise.resolve(value) });
  const ACT = {};
  const sandbox = {
    window:{ addEventListener() {}, dispatchEvent() {}, PenEchoCanvasShell:{ active:false }, penechoDesktop:{ embeddedBrowser:{
      onState:fn => { pushState = fn; },
      onFocus() {},
      syncHost:params => { syncs.push(params); return Promise.resolve({ ok:true }); },
      getState:() => Promise.resolve(current),
    } } },
    document:{ readyState:"complete", hidden:false, body:null, addEventListener() {}, querySelector:() => null, getElementById:() => null },
    URL, ACT, S:{ thisComputer:true, route:{ view:"line", line:"a" } }, HOSTED:null, EMBED:null, CSS:{ escape:s => String(s) },
    $:sel => sel === "#linePage" ? pageNode : sel === "#lpBrowser" ? pane : sel === "#lpBrowserViewport" ? (pane.hidden ? null : viewport) : sel === "#lbUrlInput" ? input : null,
    fetch:(_url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      posts.push(body);
      if (body.action === "recent") return json({ ok:true, items:recentItems });
      if (body.action === "new_tab") current = page([{ tabId:"t1", url:"https://example.com/", title:"Example" }, { tabId:"t2", url:"about:blank", title:"New Tab" }], "t2");
      return json({ ok:true });
    },
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout, clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
  };
  vm.runInNewContext(paneSrc, sandbox);
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));

  pushState(current);
  await settle();
  assert.equal(pane.hidden, false);
  assert.equal(syncs.at(-1).visible, true, "a page shows in the native view");
  assert.equal(pane.innerHTML.includes("lb-ntp"), false);
  assert.equal(pane.innerHTML.includes('data-act="browser-tab-list"'), false, "one tab needs no tab list");

  ACT["browser-new-tab"]({ dataset:{ conv:"p1/a" } });
  await settle();
  assert.ok(posts.some(b => b.action === "new_tab"));
  assert.ok(posts.some(b => b.action === "recent" && b.thumbs === true));
  assert.equal(syncs.at(-1).visible, false, "the native view steps aside for the New Tab page");
  assert.ok(pane.innerHTML.includes("lb-ntp") && pane.innerHTML.includes("https://github.com/penecho/app") && pane.innerHTML.includes("data:image/jpeg;base64,QUJD"));
  assert.ok(pane.innerHTML.includes('data-act="browser-recent-forget"') && pane.innerHTML.includes('data-act="browser-recent-clear"'));
  assert.ok(pane.innerHTML.includes('data-act="browser-tab-list"'), "two tabs get the tab list");
  assert.ok(focused > 0, "+ puts the caret in the address bar");

  ACT["browser-recent-forget"]({ dataset:{ url:"https://github.com/penecho/app" } });
  await settle();
  assert.deepEqual(posts.at(-1), { action:"forget_recent", url:"https://github.com/penecho/app" });
  assert.equal(pane.innerHTML.includes("https://github.com/penecho/app"), false);
  ACT["browser-recent-clear"]({ dataset:{} });
  await settle();
  assert.deepEqual(posts.at(-1), { action:"clear_recent" });

  const api = sandbox.window.PenEchoEmbeddedBrowser;
  assert.equal(api.inlineCompletion("git", recentItems), "github.com", "the site comes first");
  assert.equal(api.inlineCompletion("github.com/pe", recentItems), "github.com/penecho/app");
  assert.equal(api.inlineCompletion("GIT", recentItems), "GIThub.com", "what was typed stays as typed");
  assert.equal(api.inlineCompletion("zzz", recentItems), "");
  assert.equal(api.resolveTyped("github.com", recentItems), "https://github.com/");
  assert.equal(api.resolveTyped("localhost:3000/dash", recentItems), "http://localhost:3000/dash", "a recent page keeps its scheme");
  assert.equal(api.resolveTyped("weather today", recentItems), "weather today");
  assert.equal(api.suggestMatches("dash", recentItems)[0].url, "http://localhost:3000/dash");
  assert.equal(api.suggestMatches("app", recentItems).map(i => i.url).join(" "), "https://github.com/penecho/app");
});

test("the + button opens one tab at once while an agent's action or a slow page holds the Line's browser", async () => {
  // Server: the person's tab-strip clicks do not wait in the Line's queue behind an agent's navigate.
  let finishLoad;
  const calls = [];
  const backend = {
    async runAction(action, params) {
      calls.push(action);
      if (action === "navigate") { await new Promise(resolve => { finishLoad = resolve; }); return { ok:true }; }
      if (action === "windows") return { ok:true, windows:[] };
      return { ok:true, tab:{ tabId:`t${calls.length}` } };
    },
    async close() {},
  };
  const ws = createBrowserWorkspace({ stateDirectory:path.join(temp, "ui-tab-queue"), backend });
  const agentLoad = ws.dispatch({ action:"navigate", conversationId:"p1/a", url:"https://slow.example" });
  await new Promise(resolve => setImmediate(resolve));
  const opened = await Promise.race([
    ws.dispatch({ action:"new_tab", conversationId:"p1/a", url:"about:blank" }, { fromUi:true }),
    new Promise(resolve => setTimeout(() => resolve("waited"), 500)),
  ]);
  assert.notEqual(opened, "waited", "+ must not wait for the agent's page load");
  assert.equal(opened.conversationId, "p1/a");
  await ws.dispatch({ action:"switch_tab", conversationId:"p1/a", tabId:"t1" }, { fromUi:true });
  // An agent's own new_tab still waits its turn.
  const agentTab = ws.dispatch({ action:"new_tab", conversationId:"p1/a" });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls.filter(a => a === "new_tab").length, 1);
  finishLoad();
  await agentLoad;
  await agentTab;
  assert.equal(calls.filter(a => a === "new_tab").length, 2);
  await ws.close();

  // Pane: clicks made before the first + is answered do not open more tabs, and the pane does not repaint
  // between pressing and letting go of a button (the click was lost when the button was replaced under it).
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const posts = [];
  let answerNewTab;
  const docHandlers = {};
  const pageNode = { id:"linePage", clientWidth:1280, classList:{ _s:new Set(), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } }, style:{ setProperty() {} } };
  const pane = { hidden:true, dataset:{}, innerHTML:"", querySelector:() => null, querySelectorAll:() => [] };
  const state = title => ({ engine:"electron-embedded", installedBrowsers:[], windows:[{
    conversationId:"p1/a", url:"https://example.com/", activeTabId:"t1",
    tabs:[{ tabId:"t1", url:"https://example.com/", title, active:true }],
  }] });
  let pushState = null;
  const ACT = {};
  const sandbox = {
    window:{ addEventListener() {}, dispatchEvent() {}, PenEchoCanvasShell:{ active:false }, penechoDesktop:{ embeddedBrowser:{
      onState:fn => { pushState = fn; }, onFocus() {},
      syncHost:() => Promise.resolve({ ok:true }), getState:() => Promise.resolve(state("Loading")),
    } } },
    document:{ readyState:"complete", hidden:false, body:null, addEventListener(type, fn) { (docHandlers[type] ||= []).push(fn); }, querySelector:() => null, getElementById:() => null },
    URL, ACT, S:{ thisComputer:true, route:{ view:"line", line:"a" } }, HOSTED:null, EMBED:null, CSS:{ escape:s => String(s) },
    $:sel => sel === "#linePage" ? pageNode : sel === "#lpBrowser" ? pane : null,
    fetch:(_url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      posts.push(body);
      const reply = Promise.resolve({ ok:true, json:() => Promise.resolve({ ok:true, items:[] }) });
      if (body.action === "new_tab") return new Promise(resolve => { answerNewTab = () => resolve(reply); });
      return reply;
    },
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout, clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
  };
  vm.runInNewContext(paneSrc, sandbox);
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  pushState(state("Loading"));
  await settle();
  ACT["browser-new-tab"]({ dataset:{ conv:"p1/a" } });
  ACT["browser-new-tab"]({ dataset:{ conv:"p1/a" } });
  ACT["browser-new-tab"]({ dataset:{ conv:"p1/a" } });
  await settle();
  assert.equal(posts.filter(b => b.action === "new_tab").length, 1, "clicks before the answer open one tab");
  answerNewTab();
  await settle();
  ACT["browser-new-tab"]({ dataset:{ conv:"p1/a" } });
  await settle();
  assert.equal(posts.filter(b => b.action === "new_tab").length, 2, "+ works again once answered");
  answerNewTab();
  await settle();

  const plus = { button:0, target:{ closest:sel => sel === "#lpBrowser [data-act]" ? {} : null } };
  for (const fn of docHandlers.pointerdown) fn(plus);
  pushState(state("Still loading"));
  await settle();
  assert.equal(pane.innerHTML.includes("Still loading"), false, "no repaint while the button is held");
  for (const fn of docHandlers.pointerup) fn(plus);
  await settle();
  assert.equal(pane.innerHTML.includes("Still loading"), true, "the held repaint happens once it is let go");
});

test("embedded browser working never unfocuses the main window input, while the person's clicks and agent-picked fields focus it", async () => {
  // Build a focus-aware Electron stub that simulates real Chromium/Electron WebContentsView focus steals.
  const base = makeFakeElectron({ zoomFactor:1 });
  let winFocused = true;
  let mainWcFocused = true;
  let focusedViewWc = null;
  let mainFocusCalls = 0;
  let fieldFocused = false;
  let cursor = { x:100, y:600 }; // Over the Line detail input, left of the browser.
  const emulationCalls = [];
  const mainWinEmitter = new EventEmitter();
  const mainWcEmitter = new EventEmitter();
  const browserFocusCount = () => base.sentMessages.filter(m => m.channel === "penecho:embedded-browser-focus").length;

  const focusMain = () => {
    mainFocusCalls++;
    focusedViewWc = null;
    mainWcFocused = true;
    mainWcEmitter.emit("focus");
  };
  const stealFocusTo = wc => {
    mainWcFocused = false;
    focusedViewWc = wc;
    wc.emit("focus");
  };
  // The person clicks into the browser: the pointer is over it when it takes focus.
  const personClicks = wc => {
    cursor = { x:700, y:300 };
    stealFocusTo(wc);
  };

  const mainWindow = Object.assign(mainWinEmitter, {
    isDestroyed:() => false,
    isFocused:() => winFocused,
    getContentBounds:() => ({ x:0, y:0, width:1200, height:900 }),
    webContents:Object.assign(mainWcEmitter, {
      getZoomFactor:() => 1,
      isFocused:() => winFocused && mainWcFocused,
      focus:focusMain,
      send:(channel, payload) => base.sentMessages.push({ channel, payload }),
    }),
    contentView:{
      addChildView:view => {
        if (!base.childViews.includes(view)) base.childViews.push(view);
        // Simulate OS/Electron shifting first-responder to a newly mounted child WebContentsView.
        stealFocusTo(view.webContents);
      },
      removeChildView:view => {
        const i = base.childViews.indexOf(view);
        if (i >= 0) base.childViews.splice(i, 1);
      },
    },
  });

  const OrigView = base.electronModule.WebContentsView;
  const electronModule = {
    ...base.electronModule,
    screen:{ getCursorScreenPoint:() => cursor },
    WebContentsView:class FocusTrackingView extends OrigView {
      constructor(opts) {
        super(opts);
        const wc = this.webContents;
        wc.isFocused = () => winFocused && focusedViewWc === wc;
        wc.focus = () => stealFocusTo(wc);
        const origSend = wc.debugger.sendCommand;
        wc.debugger.sendCommand = async (method, params = {}) => {
          if (method === "Emulation.setFocusEmulationEnabled") {
            emulationCalls.push(Boolean(params.enabled));
            return {};
          }
          if (method === "Input.dispatchMouseEvent" && params.type === "mousePressed") {
            // Real Chromium CDP mousePressed emits input-event(mouseDown) and shifts focus to the child view.
            wc.emit("input-event", {}, { type:"mouseDown" });
            stealFocusTo(wc);
          }
          return origSend.call(wc.debugger, method, params);
        };
        const origExec = wc.executeJavaScript;
        wc.executeJavaScript = async (expr, userGesture) => {
          if (String(expr).includes("document.activeElement")) return fieldFocused;
          if (String(expr).includes(".focus()")) stealFocusTo(wc);
          return origExec.call(wc, expr, userGesture);
        };
      }
      getBounds() { return this.bounds; }
    },
  };

  let clock = 1000;
  const host = createEmbeddedBrowserHost({
    electronModule,
    getMainWindow:() => mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
    nowFn:() => clock,
  });
  closers.push(() => host.closeAll());
  // The person is writing in the Line input box.
  host.noteInputBox({ focused:true, empty:false, typed:true });

  // 1. Opening a browser tab sets focusOnNavigation:false and keeps main window focused even if mounting steals focus.
  await host.runAction("open", { conversationId:"p1/line-1", url:"https://example.com" });
  const view1 = base.createdViews[0];
  assert.equal(view1.webPreferences.focusOnNavigation, false, "embedded WebContentsView disables focusOnNavigation");
  await host.syncHost({ conversationId:"p1/line-1", visible:true, occluded:false, bounds:{ x:600, y:80, width:500, height:700 } });
  assert.equal(mainWindow.webContents.isFocused(), true, "mounting embedded browser keeps Line inputbox focused");
  assert.equal(browserFocusCount(), 0, "mounting does not emit browser-focus");

  // 2. Agent click & fill steal focus internally via mousePressed + synthetic mouseDown, but focus returns immediately
  //    and Blink focus emulation brackets CDP input so fill/type still work while mainWindow stays focused.
  await host.runAction("snapshot", { conversationId:"p1/line-1" });
  emulationCalls.length = 0;
  const plainClick = await host.runAction("click", { conversationId:"p1/line-1", ref:"e1" });
  assert.equal(mainWindow.webContents.isFocused(), true, "agent click never unfocuses Line inputbox");
  assert.equal(plainClick.keyboard, undefined, "a click on a button leaves the keyboard where it was");
  assert.deepEqual(emulationCalls, [true, false], "CDP click enables and cleanly disables focus emulation");

  emulationCalls.length = 0;
  fieldFocused = true;
  await host.runAction("fill", { conversationId:"p1/line-1", ref:"e1", text:"hello world" });
  fieldFocused = false;
  assert.equal(mainWindow.webContents.isFocused(), true, "agent fill never unfocuses Line inputbox");
  assert.deepEqual(emulationCalls, [true, false], "CDP fill keeps Blink focused while OS focus stays on main window");

  // 3. Agent eval calling el.focus() and opening/switching tabs keep Line inputbox focused.
  await host.runAction("eval", { conversationId:"p1/line-1", expression:"document.querySelector('input').focus()" });
  assert.equal(mainWindow.webContents.isFocused(), true, "agent eval calling el.focus() does not unfocus main window");
  await host.runAction("new_tab", { conversationId:"p1/line-1", url:"https://example.org" });
  assert.equal(mainWindow.webContents.isFocused(), true, "agent new_tab does not unfocus main window");
  assert.equal(browserFocusCount(), 0, "agent work never emits spurious browser-focus");

  // 4. The page takes focus by itself (autofocus, window.focus()) while the pointer is elsewhere: it goes straight back.
  const view2 = base.createdViews[1];
  stealFocusTo(view2.webContents);
  assert.equal(mainWindow.webContents.isFocused(), true, "page autofocus/window.focus() restores main window focus");
  assert.equal(browserFocusCount(), 0);

  // 5. The person clicks into the browser (a sign-in or payment form): it keeps focus, every time, with no input-event needed.
  personClicks(view2.webContents);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(mainWindow.webContents.isFocused(), false, "a click of the person's moves focus into the embedded browser");
  assert.equal(view2.webContents.isFocused(), true, "embedded browser stays focused after the click");
  assert.equal(browserFocusCount(), 1, "the click notifies the renderer");

  const focusCallsBefore = mainFocusCalls;
  await host.runAction("navigate", { conversationId:"p1/line-1", url:"https://example.net" });
  await host.runAction("click", { conversationId:"p1/line-1", ref:"e1" });
  assert.equal(mainFocusCalls, focusCallsBefore, "agent work while the person is in the browser does not yank focus back");
  assert.equal(view2.webContents.isFocused(), true);

  // 6. The person clicks back into the Line inputbox: protection resumes at once.
  focusMain();
  cursor = { x:100, y:600 };
  stealFocusTo(view2.webContents);
  assert.equal(mainWindow.webContents.isFocused(), true, "focus protection resumes after the person returns to the Line inputbox");

  // 7. The agent clicks an email field the person has to fill: the keyboard goes to the browser...
  const sentBefore = browserFocusCount();
  fieldFocused = true;
  clock += 10_000;
  const fieldClick = await host.runAction("click", { conversationId:"p1/line-1", ref:"e1" });
  assert.equal(fieldClick.keyboard, "browser", "the click result tells the agent the person can type now");
  assert.equal(view2.webContents.isFocused(), true, "agent click on a text field hands the keyboard to the browser");
  assert.equal(browserFocusCount(), sentBefore + 1, "the renderer hears the browser took focus");

  // ...but not while the person is typing in PenEcho.
  focusMain();
  mainWindow.webContents.emit("before-input-event", {}, { type:"keyDown", key:"a" });
  host.noteInputBox({ focused:true, empty:false, typed:true });
  clock += 500;
  const typingClick = await host.runAction("click", { conversationId:"p1/line-1", ref:"e1" });
  fieldFocused = false;
  assert.equal(typingClick.keyboard, undefined);
  assert.equal(mainWindow.webContents.isFocused(), true, "a field click mid-sentence leaves the Line inputbox focused");

  // 7b. Nothing written in the input box: the browser takes focus the ordinary way, from the agent or the page.
  host.noteInputBox({ focused:true, empty:true });
  clock += 10_000;
  await host.runAction("click", { conversationId:"p1/line-1", ref:"e1" });
  assert.equal(view2.webContents.isFocused(), true, "with an empty input box, an agent click leaves focus in the browser");
  focusMain();
  stealFocusTo(view2.webContents);
  assert.equal(view2.webContents.isFocused(), true, "with an empty input box, the page keeps the focus it took");
  focusMain();
  mainWindow.webContents.emit("before-input-event", {}, { type:"keyDown", key:"Backspace" });
  clock += 500;
  fieldFocused = true;
  const emptyBoxClick = await host.runAction("click", { conversationId:"p1/line-1", ref:"e1" });
  fieldFocused = false;
  assert.equal(emptyBoxClick.keyboard, "browser", "keys pressed in an empty input box do not hold the keyboard back");

  // 7c. Text in the input box and it has focus, but nobody typed in it for over ten seconds: no protection.
  focusMain();
  host.noteInputBox({ focused:true, empty:false, typed:true });
  clock += 10_001;
  host.noteInputBox({ focused:true, empty:false });
  stealFocusTo(view2.webContents);
  assert.equal(view2.webContents.isFocused(), true, "a focused input box nobody typed in for ten seconds is not protected");
  // A draft put back by script, focused but never typed in, is not protected either.
  focusMain();
  host.noteInputBox({ focused:true, empty:true });
  host.noteInputBox({ focused:true, empty:false });
  stealFocusTo(view2.webContents);
  assert.equal(view2.webContents.isFocused(), true, "a restored draft nobody typed in is not protected");
  // ...typed in less than ten seconds ago, it still is, focused or not.
  focusMain();
  host.noteInputBox({ focused:true, empty:false, typed:true });
  host.noteInputBox({ focused:false, empty:false });
  clock += 9_000;
  stealFocusTo(view2.webContents);
  assert.equal(mainWindow.webContents.isFocused(), true, "an input box typed in a moment ago stays protected");
  // Emptying it (Send) ends the protection at once.
  host.noteInputBox({ focused:true, empty:true });
  host.noteInputBox({ focused:true, empty:false });
  stealFocusTo(view2.webContents);
  assert.equal(view2.webContents.isFocused(), true, "a sent (emptied) box is not protected by typing before it");
  focusMain();
  host.noteInputBox({ focused:true, empty:false, typed:true });

  // 8. When the person switches to another OS app (mainWindow unfocused), embedded browser never steals OS focus back.
  winFocused = false;
  mainWindow.emit("blur");
  const focusCallsWhileBlurred = mainFocusCalls;
  await host.runAction("navigate", { conversationId:"p1/line-1", url:"https://example.com/bg" });
  view2.webContents.emit("focus");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(mainFocusCalls, focusCallsWhileBlurred, "never calls mainWindow.webContents.focus() while PenEcho is not the focused OS window");

  // 9. browser-pane.js: pending focusUrl from + / open does not steal focus if the user already focused an input outside #lpBrowser.
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  let urlFocused = 0;
  const lineTextarea = { tagName:"TEXTAREA", isContentEditable:false };
  const urlInput = { value:"", focus() { urlFocused++; }, addEventListener() {}, setAttribute() {} };
  const pane = {
    hidden:true, dataset:{}, innerHTML:"",
    contains:el => el === urlInput,
    querySelector:() => null,
    querySelectorAll:() => [],
  };
  const pageNode = { id:"linePage", clientWidth:1280, classList:{ _s:new Set(), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } }, style:{ setProperty() {} } };
  let pushState = null;
  const ACT = {};
  const sandbox = {
    window:{ addEventListener() {}, dispatchEvent() {}, PenEchoCanvasShell:{ active:false }, penechoDesktop:{ embeddedBrowser:{
      onState:fn => { pushState = fn; }, onFocus() {},
      syncHost:() => Promise.resolve({ ok:true }), getState:() => Promise.resolve({ engine:"electron-embedded", installedBrowsers:[], windows:[] }),
    } } },
    document:{ readyState:"complete", hidden:false, body:{}, activeElement:lineTextarea, addEventListener() {}, querySelector:() => null, getElementById:() => null },
    URL, ACT, S:{ thisComputer:true, route:{ view:"line", line:"a" } }, HOSTED:null, EMBED:null, CSS:{ escape:s => String(s) },
    $:sel => sel === "#linePage" ? pageNode : sel === "#lpBrowser" ? pane : sel === "#lbUrlInput" ? urlInput : null,
    fetch:() => Promise.resolve({ ok:true, json:() => Promise.resolve({ ok:true, items:[] }) }),
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout, clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
  };
  vm.runInNewContext(paneSrc, sandbox);
  ACT["browser-open"]({ dataset:{ conv:"p1/a" } });
  pushState({ engine:"electron-embedded", installedBrowsers:[], windows:[{
    conversationId:"p1/a", url:"about:blank", activeTabId:"t1",
    tabs:[{ tabId:"t1", url:"about:blank", title:"New Tab", active:true }],
  }] });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(urlFocused, 0, "pending focusUrl does not steal focus from Line detail textarea");
});

test("Viewport never shrinks to 1100x760 upper-left block: offscreen CDP override clears, nudges bounds, wins mount races, and uses real pane size", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const boundsLog = [];
  const cdpLog = [];
  let holdSetOverride = null;

  const OrigView = fake.electronModule.WebContentsView;
  const electronModule = {
    ...fake.electronModule,
    WebContentsView:class BoundsTrackingView extends OrigView {
      constructor(opts) {
        super(opts);
        const wc = this.webContents;
        const origSend = wc.debugger.sendCommand;
        wc.debugger.sendCommand = async (method, params = {}) => {
          cdpLog.push({ wc, method, params });
          if (method === "Emulation.setDeviceMetricsOverride" && holdSetOverride) {
            const gate = holdSetOverride;
            holdSetOverride = null;
            await gate;
          }
          return origSend.call(wc.debugger, method, params);
        };
      }
      setBounds(b) {
        super.setBounds(b);
        boundsLog.push({ view:this, bounds:{ ...b } });
      }
      getBounds() { return this.bounds; }
    },
  };

  const host = createEmbeddedBrowserHost({
    electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  // 1. Agent operates an offscreen tab -> sets Emulation.setDeviceMetricsOverride; mounting it clears override and nudges bounds to full DIP size.
  await host.runAction("open", { conversationId:"p1/vp", url:"https://open.weixin.qq.com/wxaopen/index" });
  const view1 = fake.createdViews[0];
  await host.runAction("snapshot", { conversationId:"p1/vp" });
  await host.runAction("click", { conversationId:"p1/vp", ref:"e1" });
  assert.ok(cdpLog.some(c => c.wc === view1.webContents && c.method === "Emulation.setDeviceMetricsOverride"));

  boundsLog.length = 0;
  await host.syncHost({ conversationId:"p1/vp", visible:true, occluded:false, bounds:{ x:20, y:107, width:1558, height:907 } });
  await new Promise(r => setTimeout(r, 20));
  const v1Clears = cdpLog.filter(c => c.wc === view1.webContents && c.method === "Emulation.clearDeviceMetricsOverride");
  assert.equal(v1Clears.length, 1, "mounting clears offscreen CDP device metrics override");
  const v1Bounds = boundsLog.filter(e => e.view === view1).map(e => e.bounds);
  assert.deepEqual(v1Bounds.at(-1), { x:20, y:107, width:1558, height:907 }, "final mounted bounds fill the full viewport");
  assert.ok(v1Bounds.some(b => b.width === 1557), "post-clear nudge forces Chromium VisualProperties resync");

  // 2. Newly created tab and its offscreen override inherit real last mounted pane size (1558x907), never shrinking to 1100x760.
  await host.runAction("open", { conversationId:"p1/vp-other", url:"https://console.aliyun.com/" });
  const view2 = fake.createdViews[1];
  assert.deepEqual(view2.bounds, { x:0, y:0, width:1558, height:907 });

  // 3. Race: agent starts offscreen click while tab is unmounted, and user mounts tab while Emulation.setDeviceMetricsOverride is in flight.
  await host.runAction("snapshot", { conversationId:"p1/vp-other" });
  let releaseOverride;
  holdSetOverride = new Promise(resolve => { releaseOverride = resolve; });
  cdpLog.length = 0;
  boundsLog.length = 0;
  const racingClick = host.runAction("click", { conversationId:"p1/vp-other", ref:"e1" });
  await new Promise(r => setTimeout(r, 15));
  await host.syncHost({ conversationId:"p1/vp-other", visible:true, occluded:false, bounds:{ x:20, y:107, width:1558, height:907 } });
  releaseOverride();
  await racingClick;
  await new Promise(r => setTimeout(r, 20));
  const v2Ops = cdpLog.filter(c => c.wc === view2.webContents && c.method.startsWith("Emulation."));
  const setIdx = v2Ops.findIndex(c => c.method === "Emulation.setDeviceMetricsOverride");
  const clearIdx = v2Ops.findIndex(c => c.method === "Emulation.clearDeviceMetricsOverride");
  assert.ok(setIdx >= 0 && clearIdx > setIdx, "mount racing with in-flight setDeviceMetricsOverride immediately clears override once it settles");
  assert.deepEqual(view2.bounds, { x:20, y:107, width:1558, height:907 });

  // 4. Desktop main.js does not apply stale pre-zoom host bounds inside penecho:set-page-scale.
  const mainSrc = fs.readFileSync(path.join(__dirname, "../../apps/desktop/main.js"), "utf8");
  const scaleHandler = mainSrc.slice(mainSrc.indexOf('ipcMain.handle("penecho:set-page-scale"'), mainSrc.indexOf('ipcMain.handle("penecho:embedded-browser-sync"'));
  assert.doesNotMatch(scaleHandler, /embeddedBrowserHost\.syncHost/, "set-page-scale must not multiply pre-zoom CSS bounds by the new zoom factor");
});

test("Blank page, failed load, chrome-error, hung loadURL, crash, unresponsive tab, and blank history restore all recover cleanly", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  // 1. Main-frame did-fail-load + chrome-error:// preserves intended URL, reports loadError, and reload uses loadURL instead of blank wc.reload().
  await host.runAction("open", { conversationId:"p1/blank-rec", url:"https://flaky.example/app" });
  const view1 = fake.createdViews[0];
  const wc1 = view1.webContents;
  let reloadCalls = 0;
  wc1.reload = () => { reloadCalls++; wc1.emit("did-finish-load"); };
  const origGetUrl = wc1.getURL;
  wc1.getURL = () => "chrome-error://chromewebdata/";
  wc1.emit("did-fail-load", {}, -100, "ERR_CONNECTION_CLOSED", "https://flaky.example/app", true);
  wc1.emit("did-stop-loading");
  const failedState = host.state().windows.find(w => w.conversationId === "p1/blank-rec");
  assert.equal(failedState.url, "https://flaky.example/app", "chrome-error:// must not overwrite the real URL");
  assert.equal(failedState.loadError?.code, -100);

  wc1.getURL = () => "chrome-error://chromewebdata/";
  const loadsBefore = wc1._loads.length;
  const origLoad = wc1.loadURL;
  wc1.loadURL = async u => { wc1.getURL = origGetUrl; return origLoad(u); };
  const reloaded = await host.runAction("reload", { conversationId:"p1/blank-rec" });
  assert.equal(reloadCalls, 0, "reload on chrome-error:// must loadURL instead of dead wc.reload()");
  assert.equal(wc1._loads.length, loadsBefore + 1);
  assert.equal(reloaded.url, "https://flaky.example/app");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/blank-rec").loadError, null);

  // 2. Hung wc.loadURL is bounded by timeoutMs and abort signal instead of hanging forever.
  wc1.loadURL = () => new Promise(() => {});
  const t0 = Date.now();
  await host.runAction("navigate", { conversationId:"p1/blank-rec", url:"https://hung.example/", timeoutMs:500 });
  assert.ok(Date.now() - t0 < 1500, `hung loadURL must settle at timeoutMs, took ${Date.now() - t0}ms`);

  const ac = new AbortController();
  const abortNav = host.runAction("navigate", { conversationId:"p1/blank-rec", url:"https://abort.example/", timeoutMs:15000 }, { signal:ac.signal });
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(abortNav, err => err.code === "ABORTED" && err.status === 499);
  wc1.loadURL = origLoad;

  // 3. Visible tab render-process-gone reports crashed loadError and reload recreates a healthy WebContentsView.
  await host.syncHost({ conversationId:"p1/blank-rec", visible:true, occluded:false, bounds:{ x:20, y:80, width:1200, height:800 } });
  wc1.emit("render-process-gone", {}, { reason:"oom" });
  const crashedState = host.state().windows.find(w => w.conversationId === "p1/blank-rec");
  assert.equal(crashedState.loadError?.crashed, true);
  const viewsBeforeCrashRec = fake.createdViews.length;
  const recoveredCrash = await host.runAction("reload", { conversationId:"p1/blank-rec" });
  assert.equal(recoveredCrash.recovered, true);
  assert.equal(fake.createdViews.length, viewsBeforeCrashRec + 1, "reloading a crashed tab creates a fresh WebContentsView");
  assert.equal(fake.childViews[0], fake.createdViews.at(-1), "recovered view mounts immediately");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/blank-rec").loadError, null);

  // 4. Unresponsive visible tab reports unresponsive and reload recreates a fresh view to unstick it.
  const view2 = fake.createdViews.at(-1);
  view2.webContents.emit("unresponsive");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/blank-rec").unresponsive, true);
  const viewsBeforeUnrespRec = fake.createdViews.length;
  const recoveredUnresp = await host.runAction("reload", { conversationId:"p1/blank-rec" });
  assert.equal(recoveredUnresp.recovered, true);
  assert.equal(fake.createdViews.length, viewsBeforeUnrespRec + 1, "reloading an unresponsive tab recreates its renderer");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/blank-rec").unresponsive, false);

  // 5. Background tab render-process-gone marks it sleeping so switching back wakes a fresh live view automatically.
  await host.runAction("open", { conversationId:"p1/bg-crash", url:"https://bg.example/page" });
  const bgView = fake.createdViews.at(-1);
  bgView.webContents.emit("render-process-gone", {}, { reason:"killed" });
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/bg-crash").sleeping, true);
  const bgSnap = await host.runAction("snapshot", { conversationId:"p1/bg-crash" });
  assert.equal(bgSnap.url, "https://bg.example/page");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/bg-crash").sleeping, false);

  // 6. Waking a sleeping tab whose navigationHistory.restore leaves about:blank falls back to loadURL so it never stays blank.
  await host.runAction("open", { conversationId:"p1/blank-wake", url:"https://restore.example/home" });
  await host.runAction("sleep_window", { conversationId:"p1/blank-wake" });
  const OrigWakeView = fake.electronModule.WebContentsView;
  let blankRestoreOnce = true;
  fake.electronModule.WebContentsView = class BlankRestoreView extends OrigWakeView {
    constructor(opts) {
      super(opts);
      if (blankRestoreOnce) {
        blankRestoreOnce = false;
        this.webContents.navigationHistory.restore = async () => {}; // Resolves without loading URL!
      }
    }
  };
  try {
    const wokeSnap = await host.runAction("snapshot", { conversationId:"p1/blank-wake" });
    assert.equal(wokeSnap.url, "https://restore.example/home", "blank history restore falls back to loadURL");
  } finally {
    fake.electronModule.WebContentsView = OrigWakeView;
  }
});

test("Tabs stay responsive while agents operate same or other pages: UI toolbar bypasses agent queue/dialogs, occluded active tab & syncHost never stall", async () => {
  // 1. Server workspace: UI reload, navigate, back, forward, handle_dialog bypass agent queue (preventing JS dialog deadlock!).
  let releaseAgentClick;
  const seen = [];
  const mockBackend = {
    async runAction(action) {
      seen.push(action);
      if (action === "click") {
        await new Promise(resolve => { releaseAgentClick = resolve; });
        return { ok:true };
      }
      if (action === "windows") return { ok:true, windows:[] };
      return { ok:true };
    },
    async close() {},
  };
  const ws = createBrowserWorkspace({ stateDirectory:path.join(temp, "ui-resp-ws"), backend:mockBackend });
  closers.push(() => ws.close());

  const agentClick = ws.dispatch({ action:"click", conversationId:"p1/a", selector:"#confirm" });
  await new Promise(r => setImmediate(r));
  for (const uiAct of ["handle_dialog", "reload", "back", "forward", "navigate", "devtools"]) {
    const res = await Promise.race([
      ws.dispatch({ action:uiAct, conversationId:"p1/a", url:"https://ok.example" }, { fromUi:true }),
      new Promise(r => setTimeout(() => r("blocked"), 300)),
    ]);
    assert.notEqual(res, "blocked", `fromUi ${uiAct} must never deadlock behind an in-flight agent action`);
  }
  releaseAgentClick();
  await agentClick;

  // 2. Desktop host: slow budget sweep triggered by another conversation NEVER stalls syncHost or live switch_tab,
  //    occluded active tab is protected from agent sweeps, hidden conversations sleep before current conversation's tabs,
  //    and per-tab syntheticInputDepth prevents cross-conversation focus interference.
  let clock = 5_000_000;
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
    maxLiveTabs:3,
    idleSleepMs:600_000,
    overBudgetMinIdleMs:5_000,
    maintenanceIntervalMs:0,
    nowFn:() => clock,
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/stuck-other", url:"https://stuck.example/" });
  const stuckWc = fake.createdViews.at(-1).webContents;
  stuckWc.executeJavaScript = () => new Promise(() => {}); // Never answers unsaved probe!

  clock += 10_000;
  await host.runAction("open", { conversationId:"p1/user-conv", url:"https://tab1.example/" });
  const tab1Id = host.state().windows.find(w => w.conversationId === "p1/user-conv").activeTabId;
  await host.runAction("new_tab", { conversationId:"p1/user-conv", url:"https://tab2.example/" });
  const tab2Id = host.state().windows.find(w => w.conversationId === "p1/user-conv").activeTabId;
  await host.syncHost({ conversationId:"p1/user-conv", visible:true, occluded:false, bounds:{ x:20, y:80, width:1200, height:800 } });

  // Open a hidden conversation that becomes idle older than user's sibling tab.
  clock += 10_000;
  await host.runAction("open", { conversationId:"p1/hidden-agent", url:"https://hidden.example/" });
  clock += 20_000;

  // User opens a menu (occluded=true, visible=false): active tab2 MUST remain protected when an agent opens another conversation!
  await host.syncHost({ conversationId:"p1/user-conv", visible:false, occluded:true, bounds:null, hasStill:true });
  const agentOpen = host.runAction("open", { conversationId:"p1/agent-busy", url:"https://agent.example/" });

  // While the budget sweep is stuck waiting on p1/stuck-other, syncHost (closing menu) and switching between live tabs return immediately (< 120ms)!
  const syncStart = Date.now();
  await host.syncHost({ conversationId:"p1/user-conv", visible:true, occluded:false, bounds:{ x:20, y:80, width:1200, height:800 } });
  const swStart = Date.now();
  await host.runAction("switch_tab", { conversationId:"p1/user-conv", tabId:tab1Id });
  await host.runAction("switch_tab", { conversationId:"p1/user-conv", tabId:tab2Id });
  assert.ok(Date.now() - syncStart < 150, `syncHost must not stall behind another conversation's sweep (took ${Date.now() - syncStart}ms)`);
  assert.ok(Date.now() - swStart < 150, `live switch_tab must not stall behind another conversation's sweep (took ${Date.now() - swStart}ms)`);
  await agentOpen;
  // Let the background sweep finish and verify hidden conversation slept before the user's open conversation's tabs.
  await host.runAction("sleep_inactive", {});

  const userWin = host.state().windows.find(w => w.conversationId === "p1/user-conv");
  assert.equal(userWin.tabs.find(t => t.tabId === tab2Id).sleeping, false, "occluded active tab must never be killed by an agent sweep");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/hidden-agent").sleeping, true, "hidden conversation sleeps before user's active conversation");

  // 3. freezeTab racing with user activation immediately unfreezes ("active") so a visible tab is never left stuck frozen.
  const freezeHost = createEmbeddedBrowserHost({
    electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:temp, detectBrowsers:() => [],
    maxLiveTabs:2, idleSleepMs:60_000, idleFreezeMs:60_000, overBudgetMinIdleMs:0, maintenanceIntervalMs:0, nowFn:() => clock,
  });
  closers.push(() => freezeHost.closeAll());
  await freezeHost.runAction("open", { conversationId:"p1/fz", url:"https://form.example/" });
  const fzWc = fake.createdViews.at(-1).webContents;
  fzWc.ipc.emit("penecho-page-filled", {}, true);
  let releaseFreeze;
  const fzStates = [];
  const origFzSend = fzWc.debugger.sendCommand;
  fzWc.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Page.setWebLifecycleState") {
      fzStates.push(params.state);
      if (params.state === "frozen" && !releaseFreeze) {
        await new Promise(resolve => { releaseFreeze = resolve; });
      }
      return {};
    }
    return origFzSend.call(fzWc.debugger, method, params);
  };
  clock += 120_000;
  const fzSweep = freezeHost.runAction("sleep_inactive", {});
  await new Promise(r => setTimeout(r, 20));
  await freezeHost.syncHost({ conversationId:"p1/fz", visible:true, occluded:false, bounds:{ x:20, y:80, width:1000, height:700 } });
  releaseFreeze();
  await fzSweep;
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(fzStates, ["frozen", "active"], "in-flight freeze immediately resumes active when user activates the tab");

  // 4. DesktopLink browser-host forwards AbortSignal to embedded-browser actions.
  const [dEnd, sEnd] = linkPair();
  const linkedHost = createEmbeddedBrowserHost({ electronModule:fake.electronModule, getMainWindow:() => fake.mainWindow, stateDir:temp, detectBrowsers:() => [] });
  closers.push(async () => { await linkedHost.closeAll(); dEnd.close(); sEnd.close(); });
  attachBrowserHost(dEnd, { getMainWindow:() => fake.mainWindow, stateDir:temp, embeddedHost:linkedHost });
  await sEnd.request("embedded-browser", { action:"open", conversationId:"p1/sig", url:"https://sig.example/" });
  const sigWc = fake.createdViews.at(-1).webContents;
  sigWc.executeJavaScript = () => new Promise(() => {});
  const linkAbort = new AbortController();
  const hungEval = sEnd.request("embedded-browser", { action:"eval", conversationId:"p1/sig", expression:"hang()" }, { signal:linkAbort.signal });
  setTimeout(() => linkAbort.abort(), 30);
  await assert.rejects(hungEval, err => err.code === "ABORTED");
});

test("browser-pane renders loadError/unresponsive recovery banners, mounts native view on pendingUrl, and self-heals when host reports unmounted", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const syncs = [];
  let pushState = null;
  let hostReply = { conversationId:"p1/a", visible:true, occluded:false, bounds:{ x:20, y:80, width:900, height:700 }, mounted:true, mountedTabId:"t1" };
  const viewport = { id:"lpBrowserViewport", isConnected:true, dataset:{ conv:"p1/a" }, getBoundingClientRect:() => ({ left:20, top:80, width:900, height:700 }), querySelector:() => null };
  const pane = { hidden:true, dataset:{}, innerHTML:"", querySelector:() => null, querySelectorAll:() => [] };
  const pageNode = { id:"linePage", clientWidth:1280, classList:{ _s:new Set(), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } }, style:{ setProperty() {} } };
  const winListeners = new Map();
  const sandbox = {
    window:{
      addEventListener(t, fn) { (winListeners.get(t) || winListeners.set(t, []).get(t)).push(fn); },
      dispatchEvent() {},
      PenEchoCanvasShell:{ active:false },
      penechoDesktop:{ embeddedBrowser:{
        onState:fn => { pushState = fn; },
        onFocus() {},
        syncHost:params => { syncs.push(params); return Promise.resolve({ ok:true, host:hostReply }); },
        getState:() => Promise.resolve(null),
      } },
    },
    document:{ readyState:"complete", hidden:false, body:null, addEventListener() {}, querySelector:() => null, getElementById:() => null },
    URL, ACT:{}, S:{ thisComputer:true, route:{ view:"line", line:"a" } }, HOSTED:null, EMBED:null, CSS:{ escape:s => String(s) },
    $:sel => sel === "#linePage" ? pageNode : sel === "#lpBrowser" ? pane : sel === "#lpBrowserViewport" ? (pane.hidden ? null : viewport) : null,
    fetch:() => Promise.resolve({ ok:true, json:() => Promise.resolve({ ok:true, items:[] }) }),
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout, clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
  };
  vm.runInNewContext(paneSrc, sandbox);
  const settle = () => new Promise(r => setTimeout(r, 20));

  // 1. Navigating from a blank New Tab (pendingUrl set) mounts the native view immediately instead of sticking on New Tab HTML.
  pushState({
    engine:"electron-embedded", installedBrowsers:[], host:{ conversationId:"", visible:false, occluded:false, mounted:false },
    windows:[{ conversationId:"p1/a", url:"about:blank", pendingUrl:"https://open.weixin.qq.com/", activeTabId:"t1", tabs:[{ tabId:"t1", url:"about:blank", pendingUrl:"https://open.weixin.qq.com/", title:"New Tab", loading:true, active:true }] }],
  });
  await settle();
  assert.equal(syncs.at(-1).visible, true, "pendingUrl switches off New Tab page and mounts native view while loading");

  // 2. Load error & unresponsive states render inline Reload banners.
  pushState({
    engine:"electron-embedded", installedBrowsers:[], host:hostReply,
    windows:[{ conversationId:"p1/a", url:"https://open.weixin.qq.com/", activeTabId:"t1", loadError:{ code:-100, description:"ERR_CONNECTION_CLOSED" }, tabs:[{ tabId:"t1", url:"https://open.weixin.qq.com/", title:"WeChat", active:true }] }],
  });
  await settle();
  assert.match(pane.innerHTML, /lb-banner is-error[\s\S]*ERR_CONNECTION_CLOSED[\s\S]*data-act="browser-reload"/);

  pushState({
    engine:"electron-embedded", installedBrowsers:[], host:hostReply,
    windows:[{ conversationId:"p1/a", url:"https://open.weixin.qq.com/", activeTabId:"t1", unresponsive:true, tabs:[{ tabId:"t1", url:"https://open.weixin.qq.com/", title:"WeChat", active:true }] }],
  });
  await settle();
  assert.match(pane.innerHTML, /This page is not responding[\s\S]*data-act="browser-reload"/);

  // 3. Self-heal: if main process ever reports mounted:false while pane is visible & unoccluded, renderer forces a fresh syncHost even if bounds match.
  const countBefore = syncs.length;
  pushState({
    engine:"electron-embedded", installedBrowsers:[], host:{ conversationId:"p1/a", visible:false, occluded:false, mounted:false },
    windows:[{ conversationId:"p1/a", url:"https://open.weixin.qq.com/", activeTabId:"t1", tabs:[{ tabId:"t1", url:"https://open.weixin.qq.com/", title:"WeChat", active:true }] }],
  });
  await settle();
  assert.ok(syncs.length > countBefore, "renderer self-heals mount desync when main process reports unmounted");

  // 4. Resize resets lastSyncSig so bounds re-sync even when coordinates appear unchanged.
  const countBeforeResize = syncs.length;
  for (const fn of winListeners.get("resize") || []) fn();
  await settle();
  assert.ok(syncs.length > countBeforeResize, "window resize forces fresh syncHost");
});

test("Background click sends ordered mouseMoved without awaiting ACK, keeps hover awaited, preserves draft guards, and flushes hidden-window frames", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  let winVisible = false;
  fake.mainWindow.isVisible = () => winVisible;
  let holdMove = null;
  let releaseMove = null;
  let draftDecision = "allow";
  let draftChecks = 0;
  const events = [];
  const captureRects = [];

  const OrigView = fake.electronModule.WebContentsView;
  const electronModule = {
    ...fake.electronModule,
    WebContentsView:class InputOrderView extends OrigView {
      constructor(opts) {
        super(opts);
        const wc = this.webContents;
        const origSend = wc.debugger.sendCommand;
        wc.debugger.sendCommand = async (method, params = {}) => {
          events.push({ method, type:params.type || "" });
          if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved" && holdMove) {
            return holdMove;
          }
          if (method === "DOM.getNodeForLocation") return { backendNodeId:77 };
          if (method === "DOM.resolveNode" && params.backendNodeId === 77) return { object:{ objectId:"obj-77" } };
          if (method === "Runtime.callFunctionOn") {
            const fn = String(params.functionDeclaration || "");
            if (fn.includes("targetControl")) return { result:{ objectId:"ctrl-77" } };
            if (fn.includes("targetDetails")) {
              draftChecks++;
              if (draftDecision === "submit") return { result:{ value:{ submit:true, enterMaySubmit:false, editor:false, text:"Publish" } } };
              if (draftDecision === "morph" && draftChecks >= 2) return { result:{ value:{ submit:true, enterMaySubmit:false, editor:false, text:"Publish" } } };
              return { result:{ value:{ submit:false, enterMaySubmit:false, editor:false, text:"Next" } } };
            }
          }
          if (method === "Accessibility.getPartialAXTree") {
            return { nodes:[{ name:{ value:draftDecision === "submit" ? "Publish" : "Next" } }] };
          }
          if (method === "Runtime.releaseObjectGroup") return {};
          return origSend.call(wc.debugger, method, params);
        };
        const origCapture = wc.capturePage;
        wc.capturePage = async rect => {
          captureRects.push(rect || null);
          return origCapture.call(wc, rect);
        };
      }
      getBounds() { return this.bounds; }
    },
  };

  const host = createEmbeddedBrowserHost({
    electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/bg-click", url:"https://example.com" });
  await host.runAction("snapshot", { conversationId:"p1/bg-click" });

  // 1. Click sends mouseMoved before mousePressed/mouseReleased without blocking on mouseMoved ACK (and swallows late rejection).
  let rejectMove;
  holdMove = new Promise((_resolve, reject) => { rejectMove = reject; });
  events.length = 0;
  const t0 = Date.now();
  await host.runAction("click", { conversationId:"p1/bg-click", ref:"e1" });
  assert.ok(Date.now() - t0 < 250, "click must not stall waiting for background mouseMoved ACK");
  const clickMouse = events.filter(e => e.method === "Input.dispatchMouseEvent").map(e => e.type);
  assert.deepEqual(clickMouse, ["mouseMoved", "mousePressed", "mouseReleased"]);
  rejectMove(new Error("late detach"));
  await new Promise(r => setImmediate(r));

  // 2. Hover still awaits mouseMoved so hover effects settle before returning.
  let hoverDone = false;
  holdMove = new Promise(resolve => { releaseMove = resolve; });
  events.length = 0;
  const hoverP = host.runAction("hover", { conversationId:"p1/bg-click", ref:"e1" }).then(r => { hoverDone = true; return r; });
  await new Promise(r => setTimeout(r, 25));
  assert.equal(hoverDone, false, "hover must await mouseMoved delivery");
  releaseMove({});
  await hoverP;
  assert.equal(hoverDone, true);
  assert.deepEqual(events.filter(e => e.method === "Input.dispatchMouseEvent").map(e => e.type), ["mouseMoved"]);

  // 3. Draft mode checks guardInput BEFORE sending any mouse event on click, and re-checks on click 2 of dblclick.
  holdMove = new Promise(() => {});
  draftDecision = "submit";
  draftChecks = 0;
  events.length = 0;
  await assert.rejects(
    host.runAction("click", { conversationId:"p1/bg-click", ref:"e1", draft:true }),
    err => err.code === "DRAFT_HAND_OVER_REQUIRED" && err.status === 403,
  );
  assert.deepEqual(events.filter(e => e.method === "Input.dispatchMouseEvent"), [], "refused draft click sends zero mouse events");

  draftDecision = "morph";
  draftChecks = 0;
  events.length = 0;
  await assert.rejects(
    host.runAction("dblclick", { conversationId:"p1/bg-click", ref:"e1", draft:true }),
    err => err.code === "DRAFT_HAND_OVER_REQUIRED" && err.status === 403,
  );
  assert.deepEqual(
    events.filter(e => e.method === "Input.dispatchMouseEvent").map(e => e.type),
    ["mouseMoved", "mousePressed", "mouseReleased"],
    "draft dblclick stops before the 2nd click when target morphs into a submit button",
  );
  holdMove = null;

  // 4. Hidden window mount/clear triggers 1x1 capturePage flush; visible window does not.
  captureRects.length = 0;
  winVisible = false;
  await host.syncHost({ conversationId:"p1/bg-click", visible:true, occluded:false, bounds:{ x:10, y:40, width:1240, height:800 } });
  await new Promise(r => setTimeout(r, 20));
  assert.ok(captureRects.some(r => r && r.width === 1 && r.height === 1), "hidden window flushes compositor frame with 1x1 capturePage");

  captureRects.length = 0;
  winVisible = true;
  await host.syncHost({ conversationId:"p1/bg-click", visible:true, occluded:false, bounds:{ x:10, y:40, width:1280, height:820 } });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(captureRects.length, 0, "visible window does not run hidden-window capturePage flush");
});

test("UI reload stays prompt during agent wait, pins tabId from chrome, and never falls back to wrong tab", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  const ws = createBrowserWorkspace({ stateDirectory:path.join(temp, "ui-reload-tab-target"), backend:host });
  closers.push(async () => { await host.closeAll(); });

  const opened = await host.runAction("open", { conversationId:"p1/tabs", url:"https://a.example/" });
  const tabA = opened.window.activeTabId;
  const createdB = await host.runAction("new_tab", { conversationId:"p1/tabs", url:"https://b.example/" });
  const tabB = createdB.tab.tabId;
  const wcA = fake.createdViews[0].webContents;
  const wcB = fake.createdViews[1].webContents;
  let reloadsA = 0, reloadsB = 0;
  wcA.reload = () => { reloadsA++; wcA.emit("did-finish-load"); };
  wcB.reload = () => { reloadsB++; setTimeout(() => wcB.emit("did-finish-load"), 20); };

  // 1. Agent wait on tab A does not block UI reload on tab B, and switching to tab A mid-reload never reloads tab A.
  const waiting = ws.dispatch({ action:"wait", conversationId:"p1/tabs", tabId:tabA, ms:2000 });
  await new Promise(r => setTimeout(r, 30));
  const t0 = Date.now();
  const reloadB = ws.dispatch({ action:"reload", conversationId:"p1/tabs" }, { fromUi:true });
  await ws.dispatch({ action:"switch_tab", conversationId:"p1/tabs", tabId:tabA }, { fromUi:true });
  const reloadRes = await reloadB;
  assert.ok(Date.now() - t0 < 400, "UI reload must not queue behind agent wait");
  assert.equal(reloadRes.tabId, tabB);
  assert.equal(reloadsA, 0, "switching to tab A must never cause tab A to reload");
  assert.equal(reloadsB, 1, "tab B must be reloaded");

  // 2. Explicit closed/nonexistent tabId rejects with 404 NOT_FOUND instead of falling back to active tab A.
  await ws.dispatch({ action:"close_tab", conversationId:"p1/tabs", tabId:tabB }, { fromUi:true });
  await assert.rejects(
    ws.dispatch({ action:"reload", conversationId:"p1/tabs", tabId:tabB }, { fromUi:true }),
    err => err.code === "NOT_FOUND" && err.status === 404,
  );
  assert.equal(reloadsA, 0, "stale tabId must never fall back to active tab A");

  // Same strict tabId rule on ChromiumWorkspaceBackend directly.
  const cdpBackend = new ChromiumWorkspaceBackend({ stateDirectory:path.join(temp, "cdp-strict-tab") });
  cdpBackend.windows.set("p1/x", { id:"p1/x", activeTabId:"ta", tabs:[{ tabId:"ta" }] });
  assert.throws(() => cdpBackend.resolveTab("p1/x", "gone"), err => err.code === "NOT_FOUND" && err.status === 404);
  await waiting;

  // 3. browser-pane.js stamps data-tab onto Reload/Back/Forward/URL controls and sends that exact tabId even if activeTab switched.
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const posts = [];
  let pushState = null;
  const ACT = {};
  const pane = { hidden:true, dataset:{}, innerHTML:"", querySelector:() => null, querySelectorAll:() => [] };
  const pageNode = { id:"linePage", clientWidth:1280, classList:{ _s:new Set(), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } }, style:{ setProperty() {} } };
  const sandbox = {
    window:{ addEventListener() {}, dispatchEvent() {}, PenEchoCanvasShell:{ active:false }, penechoDesktop:{ embeddedBrowser:{
      onState:fn => { pushState = fn; }, onFocus() {}, syncHost:() => Promise.resolve({ ok:true }), getState:() => Promise.resolve(null),
    } } },
    document:{ readyState:"complete", hidden:false, body:null, addEventListener() {}, querySelector:() => null, getElementById:() => null },
    URL, ACT, S:{ thisComputer:true, route:{ view:"line", line:"a" } }, HOSTED:null, EMBED:null, CSS:{ escape:s => String(s) },
    $:sel => sel === "#linePage" ? pageNode : sel === "#lpBrowser" ? pane : null,
    fetch:(_url, opts) => {
      posts.push(opts?.body ? JSON.parse(opts.body) : {});
      return Promise.resolve({ ok:true, json:() => Promise.resolve({ ok:true }) });
    },
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout, clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
  };
  vm.runInNewContext(paneSrc, sandbox);
  pushState({
    engine:"electron-embedded", installedBrowsers:[],
    windows:[{
      conversationId:"p1/a", url:"https://b.example/", activeTabId:"tb", canGoBack:true, canGoForward:true,
      loadError:{ code:-324, description:"ERR_EMPTY_RESPONSE" },
      tabs:[{ tabId:"ta", url:"https://a.example/", title:"A", active:false }, { tabId:"tb", url:"https://b.example/", title:"B", active:true }],
    }],
  });
  await new Promise(r => setTimeout(r, 15));
  assert.match(pane.innerHTML, /data-act="browser-reload"[^>]*data-tab="tb"/);
  assert.match(pane.innerHTML, /data-act="browser-back"[^>]*data-tab="tb"/);
  assert.match(pane.innerHTML, /class="lb-url-form[^"]*"[^>]*data-tab="tb"/);
  // Active tab changes to ta, but clicking the Reload button rendered for tb still targets tb!
  pushState({
    engine:"electron-embedded", installedBrowsers:[],
    windows:[{
      conversationId:"p1/a", url:"https://a.example/", activeTabId:"ta",
      tabs:[{ tabId:"ta", url:"https://a.example/", title:"A", active:true }, { tabId:"tb", url:"https://b.example/", title:"B", active:false }],
    }],
  });
  ACT["browser-reload"]({ dataset:{ conv:"p1/a", tab:"tb" } });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(posts.find(p => p.action === "reload")?.tabId, "tb");
});

test("Network disconnect during reload honestly rejects with NAVIGATION_FAILED, keeps loadError across error-page did-finish-load, and recovers on retry", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/net", url:"https://flaky.example/page" });
  const wc = fake.createdViews[0].webContents;
  let disconnect = true;
  // Simulate real Electron behavior: on network disconnect, wc.getURL() stays on the http URL while did-fail-load is
  // followed immediately by the error page's dom-ready, did-finish-load, and did-stop-loading (without did-navigate).
  wc.reload = () => {
    wc.emit("did-start-navigation", {}, "https://flaky.example/page", false, true);
    if (disconnect) {
      wc.emit("did-fail-load", {}, -324, "ERR_EMPTY_RESPONSE", "https://flaky.example/page", true);
      setImmediate(() => {
        wc.emit("dom-ready");
        wc.emit("did-finish-load");
        wc.emit("did-stop-loading");
      });
    } else {
      setImmediate(() => {
        wc.emit("did-navigate", {}, "https://flaky.example/page");
        wc.emit("dom-ready");
        wc.emit("did-finish-load");
        wc.emit("did-stop-loading");
      });
    }
  };

  // 1. Disconnected reload rejects with NAVIGATION_FAILED and keeps loadError intact even after error-page did-finish-load.
  await assert.rejects(
    host.runAction("reload", { conversationId:"p1/net", timeoutMs:2000 }),
    err => err.code === "NAVIGATION_FAILED" && err.status === 502 && /ERR_EMPTY_RESPONSE/.test(err.message),
  );
  await new Promise(r => setTimeout(r, 30));
  const errWin = host.state().windows.find(w => w.conversationId === "p1/net");
  assert.equal(errWin.loadError?.code, -324);
  assert.equal(errWin.loadError?.description, "ERR_EMPTY_RESPONSE");
  assert.equal(errWin.url, "https://flaky.example/page");

  // 2. Immediate retry after network recovers succeeds cleanly and clears loadError.
  disconnect = false;
  const recovered = await host.runAction("reload", { conversationId:"p1/net", timeoutMs:2000 });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.url, "https://flaky.example/page");
  assert.equal(host.state().windows.find(w => w.conversationId === "p1/net").loadError, null);

  // 3. Crash-recovery reload while network is still down also rejects honestly instead of reporting ok:true.
  await host.syncHost({ conversationId:"p1/net", visible:true, occluded:false, bounds:{ x:20, y:80, width:1200, height:800 } });
  wc.emit("render-process-gone", {}, { reason:"crashed" });
  const OrigView = fake.electronModule.WebContentsView;
  let failFreshOnce = true;
  fake.electronModule.WebContentsView = class FailingFreshView extends OrigView {
    constructor(opts) {
      super(opts);
      if (failFreshOnce) {
        failFreshOnce = false;
        const freshWc = this.webContents;
        freshWc.loadURL = async u => {
          freshWc.emit("did-start-navigation", {}, u, false, true);
          freshWc.emit("did-fail-load", {}, -106, "ERR_INTERNET_DISCONNECTED", u, true);
          freshWc.emit("did-finish-load");
          freshWc.emit("did-stop-loading");
          const err = new Error("ERR_INTERNET_DISCONNECTED");
          err.errno = -106;
          throw err;
        };
      }
    }
  };
  try {
    await assert.rejects(
      host.runAction("reload", { conversationId:"p1/net", timeoutMs:2000 }),
      err => err.code === "NAVIGATION_FAILED" && err.status === 502,
    );
    assert.equal(host.state().windows.find(w => w.conversationId === "p1/net").loadError?.code, -106);
  } finally {
    fake.electronModule.WebContentsView = OrigView;
  }
});

test("Background throttling turns off only for the mounted WebContentsView and restores true before detach across all lifecycle paths", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const throttleLog = [];
  const detachLog = [];
  const OrigView = fake.electronModule.WebContentsView;
  const electronModule = {
    ...fake.electronModule,
    WebContentsView:class ThrottleAuditView extends OrigView {
      constructor(opts) {
        super(opts);
        const view = this;
        const wc = this.webContents;
        const origSet = wc.setBackgroundThrottling;
        wc.setBackgroundThrottling = flag => {
          throttleLog.push({ view, flag:Boolean(flag), mounted:fake.childViews.includes(view) });
          origSet(flag);
        };
      }
      getBounds() { return this.bounds; }
    },
  };
  const origRemove = fake.mainWindow.contentView.removeChildView;
  fake.mainWindow.contentView.removeChildView = view => {
    detachLog.push({ view, throttledBeforeRemove:Boolean(view.webContents._throttled) });
    origRemove(view);
  };

  const host = createEmbeddedBrowserHost({
    electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  // 1. Off-screen open, set-busy, new_tab (active & inactive), switch_tab, sleep+wake never unthrottle off screen.
  const opened = await host.runAction("open", { conversationId:"p1/off", url:"https://a.example/" });
  const tabA = opened.window.activeTabId;
  const viewA = fake.createdViews.at(-1);
  assert.equal(viewA.webContents._throttled, true);
  await host.runAction("set-busy", { conversationId:"p1/off", busy:true, label:"screenshot" });
  assert.equal(viewA.webContents._throttled, true, "busy off-screen tab stays throttled");
  const tabB = (await host.runAction("new_tab", { conversationId:"p1/off", url:"https://b.example/" })).tab.tabId;
  const viewB = fake.createdViews.at(-1);
  const tabC = (await host.runAction("new_tab", { conversationId:"p1/off", url:"https://c.example/", activate:false })).tab.tabId;
  const viewC = fake.createdViews.at(-1);
  assert.equal(viewB.webContents._throttled, true);
  assert.equal(viewC.webContents._throttled, true);
  await host.runAction("switch_tab", { conversationId:"p1/off", tabId:tabA });
  assert.equal(viewA.webContents._throttled, true);
  await host.runAction("set-busy", { conversationId:"p1/off", busy:false });
  await host.runAction("sleep_window", { conversationId:"p1/off" });
  await host.runAction("set-busy", { conversationId:"p1/off", busy:true, label:"wake" });
  await host.runAction("snapshot", { conversationId:"p1/off", tabId:tabA });
  const wokenA = fake.createdViews.at(-1);
  assert.equal(wokenA.webContents._throttled, true, "woken off-screen tab stays throttled even while busy");

  // 2. Tiny bounds or occluded syncHost never unthrottles.
  await host.syncHost({ conversationId:"p1/off", visible:true, occluded:false, bounds:{ x:0, y:0, width:10, height:10 } });
  await host.syncHost({ conversationId:"p1/off", visible:true, occluded:true, bounds:{ x:0, y:40, width:1200, height:800 } });
  assert.equal(wokenA.webContents._throttled, true);

  // 3. Mounting unthrottles ONLY the mounted view, switching tabs throttles previous before removeChildView, and detach/transfer restore true first.
  await host.syncHost({ conversationId:"p1/off", visible:true, occluded:false, bounds:{ x:10, y:40, width:1200, height:800 } });
  assert.equal(wokenA.webContents._throttled, false, "mounted tab is unthrottled");
  await host.runAction("switch_tab", { conversationId:"p1/off", tabId:tabB });
  const wokenB = fake.childViews[0];
  assert.equal(wokenA.webContents._throttled, true, "switched-away tab is throttled again");
  assert.equal(wokenB.webContents._throttled, false, "newly mounted tab is unthrottled");

  // Background inactive new_tab while conversation is mounted stays throttled.
  await host.runAction("new_tab", { conversationId:"p1/off", url:"https://bg.example/", activate:false });
  assert.equal(fake.createdViews.at(-1).webContents._throttled, true);
  assert.equal(wokenB.webContents._throttled, false);

  host.detachHost();
  assert.equal(wokenB.webContents._throttled, true, "detachHost restores throttling before detaching");

  // Remount and transfer -> restores throttling before detaching.
  await host.syncHost({ conversationId:"p1/off", visible:true, occluded:false, bounds:{ x:10, y:40, width:1200, height:800 } });
  assert.equal(wokenB.webContents._throttled, false);
  await host.runAction("transfer", { fromConversationId:"p1/off", toConversationId:"p1/moved" });
  assert.equal(wokenB.webContents._throttled, true);
  assert.ok(tabC);

  // Global invariants: NEVER call setBackgroundThrottling while unmounted (neither false nor redundant true), ALWAYS throttled before removeChildView.
  assert.deepEqual(throttleLog.filter(e => !e.mounted), [], "setBackgroundThrottling must never run on an unmounted view");
  assert.ok(detachLog.length >= 3);
  assert.deepEqual(detachLog.filter(e => !e.throttledBeforeRemove), [], "every removed view must have backgroundThrottling=true before removeChildView");
});

test("Every unmounted page action sets offscreen viewport early and clears it on mount", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const cdpLog = [];
  const OrigView = fake.electronModule.WebContentsView;
  const electronModule = {
    ...fake.electronModule,
    WebContentsView:class ActionViewportView extends OrigView {
      constructor(opts) {
        super(opts);
        const wc = this.webContents;
        const origSend = wc.debugger.sendCommand;
        wc.debugger.sendCommand = async (method, params = {}) => {
          cdpLog.push({ wc, method, params });
          return origSend.call(wc.debugger, method, params);
        };
      }
      getBounds() { return this.bounds; }
    },
  };

  const host = createEmbeddedBrowserHost({
    electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  // 1. Background open triggers override early via did-start-navigation and before open returns.
  await host.runAction("open", { conversationId:"p1/all-act", url:"https://one.example/" });
  const view = fake.createdViews[0];
  const wc = view.webContents;
  assert.ok(cdpLog.some(e => e.wc === wc && e.method === "Emulation.setDeviceMetricsOverride"), "open sets offscreen override");

  // Early did-start-navigation on an unmounted tab sets override before did-finish-load, and mounting clears it cleanly.
  await host.syncHost({ conversationId:"p1/all-act", visible:true, occluded:false, bounds:{ x:10, y:40, width:1320, height:840 } });
  await new Promise(r => setTimeout(r, 15));
  await host.syncHost({ conversationId:"", visible:false, occluded:false, bounds:null });
  cdpLog.length = 0;
  wc.emit("did-start-navigation", {}, "https://early.example/", false, true);
  await new Promise(r => setTimeout(r, 15));
  assert.ok(cdpLog.some(e => e.wc === wc && e.method === "Emulation.setDeviceMetricsOverride" && e.params.width === 1320 && e.params.height === 840), "did-start-navigation sets offscreen override early");

  // 2. Every unmounted page action sets Emulation.setDeviceMetricsOverride after a mount+detach cycle (clearing prior override).
  const cases = [
    ["open", { url:"https://two.example/" }],
    ["navigate", { url:"https://three.example/" }],
    ["reload", {}],
    ["eval", { expression:"1+1" }],
    ["snapshot", {}],
    ["screenshot", {}],
    ["scroll", { deltaY:200 }],
    ["press", { key:"Enter" }],
    ["type", { text:"abc" }],
    ["hover", { x:80, y:90 }],
    ["click", { x:80, y:90 }],
    ["dblclick", { x:80, y:90 }],
  ];
  for (const [act, extra] of cases) {
    await host.syncHost({ conversationId:"p1/all-act", visible:true, occluded:false, bounds:{ x:10, y:40, width:1420, height:865 } });
    await new Promise(r => setTimeout(r, 10));
    await host.syncHost({ conversationId:"", visible:false, occluded:false, bounds:null });
    cdpLog.length = 0;
    await host.runAction(act, { conversationId:"p1/all-act", ...extra });
    const setIdx = cdpLog.findIndex(e => e.wc === wc && e.method === "Emulation.setDeviceMetricsOverride");
    assert.ok(setIdx >= 0, `${act} while unmounted must apply Emulation.setDeviceMetricsOverride`);
    assert.equal(cdpLog[setIdx].params.width, 1420, `${act} uses latest mounted pane width`);
    assert.equal(cdpLog[setIdx].params.height, 865, `${act} uses latest mounted pane height`);
    if (act === "screenshot") {
      const shotIdx = cdpLog.findIndex(e => e.wc === wc && e.method === "Page.captureScreenshot");
      assert.ok(shotIdx > setIdx, "screenshot applies offscreen override before Page.captureScreenshot");
    }
    if (act === "hover" || act === "click" || act === "dblclick") {
      const moveIdx = cdpLog.findIndex(e => e.wc === wc && e.method === "Input.dispatchMouseEvent");
      assert.ok(moveIdx > setIdx, `${act} by x,y applies offscreen override before mouse events`);
    }
  }
  // Final mount clears the offscreen override so the person gets full mounted size.
  cdpLog.length = 0;
  await host.syncHost({ conversationId:"p1/all-act", visible:true, occluded:false, bounds:{ x:10, y:40, width:1420, height:865 } });
  await new Promise(r => setTimeout(r, 15));
  assert.ok(cdpLog.some(e => e.wc === wc && e.method === "Emulation.clearDeviceMetricsOverride"), "mounting clears offscreen override");
});

test("Offscreen hover and click flush one frame via 1x1 clip Page.captureScreenshot, and mounted actions skip it", async () => {
  const fake = makeFakeElectron({ zoomFactor:1 });
  const cdpLog = [];
  let pendingMoveResolve = null;
  const OrigView = fake.electronModule.WebContentsView;
  const electronModule = {
    ...fake.electronModule,
    WebContentsView:class HoverFlushView extends OrigView {
      constructor(opts) {
        super(opts);
        const wc = this.webContents;
        const origSend = wc.debugger.sendCommand;
        wc.debugger.sendCommand = async (method, params = {}) => {
          cdpLog.push({ method, params });
          // Simulate Chromium offscreen mouseMoved waiting until a frame capture forces BeginMainFrame.
          if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved" && !fake.childViews.includes(this)) {
            return new Promise(resolve => { pendingMoveResolve = resolve; });
          }
          if (method === "Page.captureScreenshot" && params.clip?.width === 1 && params.clip?.height === 1 && pendingMoveResolve) {
            const r = pendingMoveResolve;
            pendingMoveResolve = null;
            setImmediate(() => r({}));
          }
          return origSend.call(wc.debugger, method, params);
        };
      }
      getBounds() { return this.bounds; }
    },
  };

  const host = createEmbeddedBrowserHost({
    electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());

  await host.runAction("open", { conversationId:"p1/hv", url:"https://hover.example/" });

  // 1. Off-screen hover unblocks immediately because 1x1 clip Page.captureScreenshot flushes a frame.
  cdpLog.length = 0;
  const t0 = Date.now();
  await host.runAction("hover", { conversationId:"p1/hv", x:50, y:40 });
  assert.ok(Date.now() - t0 < 250, `offscreen hover should settle via 1x1 frame flush, took ${Date.now() - t0}ms`);
  const flushCall = cdpLog.find(e => e.method === "Page.captureScreenshot");
  assert.ok(flushCall, "offscreen hover fires 1x1 clip Page.captureScreenshot");
  assert.deepEqual(flushCall.params.clip, { x:0, y:0, width:1, height:1, scale:1 });

  // 2. Off-screen click also fires 1x1 clip capture alongside mouseMoved.
  cdpLog.length = 0;
  await host.runAction("click", { conversationId:"p1/hv", x:50, y:40 });
  const clickFlush = cdpLog.find(e => e.method === "Page.captureScreenshot");
  assert.deepEqual(clickFlush?.params?.clip, { x:0, y:0, width:1, height:1, scale:1 });

  // 3. Mounted hover and click do NOT send 1x1 clip captures.
  await host.syncHost({ conversationId:"p1/hv", visible:true, occluded:false, bounds:{ x:10, y:40, width:1200, height:800 } });
  await new Promise(r => setTimeout(r, 15));
  cdpLog.length = 0;
  await host.runAction("hover", { conversationId:"p1/hv", x:50, y:40 });
  await host.runAction("click", { conversationId:"p1/hv", x:50, y:40 });
  assert.equal(cdpLog.some(e => e.method === "Page.captureScreenshot"), false, "mounted hover/click must not send offscreen 1x1 flush");
});

test("Frameless screenshot fails in bounded ~8s default budget and honors explicit timeoutMs and abort signal", async (t) => {
  const { DEFAULT_SCREENSHOT_TIMEOUT_MS, captureTabScreenshot } = require("../../apps/desktop/embedded-browser-control.js");
  assert.equal(DEFAULT_SCREENSHOT_TIMEOUT_MS, 8000);

  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  closers.push(() => host.closeAll());
  await host.runAction("open", { conversationId:"p1/shot-to", url:"https://hung-frame.example/" });
  const wc = fake.createdViews[0].webContents;
  const origSend = wc.debugger.sendCommand;
  const origCapture = wc.capturePage;

  // 1. Explicit timeoutMs caps total CDP + capturePage fallback time (never 2x).
  wc.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Page.captureScreenshot") return new Promise(() => {});
    return origSend.call(wc.debugger, method, params);
  };
  wc.capturePage = () => new Promise(() => {});
  const t0 = Date.now();
  await assert.rejects(
    host.runAction("screenshot", { conversationId:"p1/shot-to", timeoutMs:450 }),
    err => err.code === "TIMEOUT" && err.status === 504,
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 350 && elapsed < 800, `explicit timeoutMs=450 should fail near 450ms total, took ${elapsed}ms`);

  // 2. Explicit larger timeoutMs wins when CDP completes slowly (beyond 65% of a smaller timeout).
  wc.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Page.captureScreenshot") {
      await new Promise(r => setTimeout(r, 420));
      return { data:Buffer.from("\x89PNG\r\n\x1a\nslow-ok").toString("base64") };
    }
    return origSend.call(wc.debugger, method, params);
  };
  const slowOk = await host.runAction("screenshot", { conversationId:"p1/shot-to", timeoutMs:1200 });
  assert.equal(slowOk.ok, true);
  assert.ok(slowOk.pngBytes.includes(Buffer.from("slow-ok")));

  // 3. Fast CDP error falls back to capturePage with the remaining budget.
  wc.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Page.captureScreenshot") throw new Error("Surface unavailable");
    return origSend.call(wc.debugger, method, params);
  };
  wc.capturePage = origCapture;
  const fbOk = await host.runAction("screenshot", { conversationId:"p1/shot-to", timeoutMs:600 });
  assert.equal(fbOk.ok, true);
  assert.ok(fbOk.pngBytes.includes(Buffer.from("fallback")));

  // 4. Abort signal stops immediately without falling back to capturePage.
  let fallbackCalled = false;
  wc.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Page.captureScreenshot") return new Promise(() => {});
    return origSend.call(wc.debugger, method, params);
  };
  wc.capturePage = () => { fallbackCalled = true; return new Promise(() => {}); };
  const ac = new AbortController();
  const abP = host.runAction("screenshot", { conversationId:"p1/shot-to", timeoutMs:5000 }, { signal:ac.signal });
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(abP, err => err.code === "ABORTED" && err.status === 499);
  assert.equal(fallbackCalled, false);

  // 5. Default timeout (no timeoutMs) uses ~8000ms total across CDP + capturePage (verified deterministically with mock timers).
  t.mock.timers.enable({ apis:["setTimeout", "Date"] });
  try {
    const start = Date.now();
    const fakeTab = {
      webContents:{
        isDestroyed:() => false,
        debugger:{ isAttached:() => true, sendCommand:() => new Promise(() => {}) },
        capturePage:() => new Promise(() => {}),
      },
    };
    let rejected = null;
    const defP = captureTabScreenshot(fakeTab, { ensureDebugger:async () => true }).catch(e => { rejected = e; });
    await Promise.resolve();
    t.mock.timers.tick(5199);
    await Promise.resolve();
    assert.equal(rejected, null, "not timed out before 8s total");
    t.mock.timers.tick(2801);
    await defP;
    assert.equal(rejected?.code, "TIMEOUT");
    assert.equal(Date.now() - start, 8000, "default frameless screenshot fails in 8000ms total");
  } finally {
    t.mock.timers.reset();
  }
});

test("close_tabs closes other tabs or tabs to the right in one action and preserves keepTabId", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-close-tabs-"));
  const fake = makeFakeElectron({ zoomFactor:1 });
  const host = createEmbeddedBrowserHost({
    electronModule:fake.electronModule,
    getMainWindow:() => fake.mainWindow,
    stateDir:temp,
    detectBrowsers:() => [],
  });
  try {
    const convId = "p1/close-tabs";
    await host.runAction("open", { conversationId:convId, url:"https://a.example" });
    const t2 = await host.runAction("new_tab", { conversationId:convId, url:"https://b.example" });
    const t3 = await host.runAction("new_tab", { conversationId:convId, url:"https://c.example" });
    const t4 = await host.runAction("new_tab", { conversationId:convId, url:"https://d.example" });
    const before = await host.runAction("tabs", { conversationId:convId });
    assert.equal(before.tabs.length, 4);
    const [id1, id2, id3, id4] = before.tabs.map(t => t.tabId);
    assert.equal(id2, t2.tab.tabId);
    assert.equal(id3, t3.tab.tabId);
    assert.equal(id4, t4.tab.tabId);

    // Close tabs to the right of tab 2 while active tab was tab 4 -> keeps tab 1 & 2, switches active to keepTabId (tab 2).
    const rightRes = await host.runAction("close_tabs", { conversationId:convId, tabIds:[id3, id4], keepTabId:id2 });
    assert.equal(rightRes.ok, true);
    assert.deepEqual(rightRes.closedTabIds, [id3, id4]);
    assert.deepEqual(rightRes.window.tabs.map(t => t.tabId), [id1, id2]);
    assert.equal(rightRes.window.activeTabId, id2);

    // Close other tabs keeping tab 1 -> only tab 1 remains and becomes active.
    const otherRes = await host.runAction("close_tabs", { conversationId:convId, tabIds:[id2], keepTabId:id1 });
    assert.equal(otherRes.ok, true);
    assert.deepEqual(otherRes.closedTabIds, [id2]);
    assert.deepEqual(otherRes.window.tabs.map(t => t.tabId), [id1]);
    assert.equal(otherRes.window.activeTabId, id1);
  } finally {
    await host.closeAll();
    fs.rmSync(temp, { recursive:true, force:true });
  }
});

test("browser-pane.js contextmenu on a tab opens tab actions menu without ReferenceError and invokes close_tabs", async () => {
  const paneSrc = require("../helpers/source.js").source("apps/web/lines/browser-pane.js");
  const posts = [];
  const docListeners = new Map();
  let pushState = null;
  let openedMenu = null;
  const ACT = {};
  const pane = { hidden:true, dataset:{}, innerHTML:"", querySelector:() => null, querySelectorAll:() => [] };
  const pageNode = { id:"linePage", clientWidth:1280, classList:{ _s:new Set(), toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } }, style:{ setProperty() {} } };
  const sandbox = {
    window:{ addEventListener() {}, dispatchEvent() {}, PenEchoCanvasShell:{ active:false }, penechoDesktop:{ embeddedBrowser:{
      onState:fn => { pushState = fn; }, onFocus() {}, syncHost:() => Promise.resolve({ ok:true }), getState:() => Promise.resolve(null),
    } } },
    document:{
      readyState:"complete", hidden:false, body:null,
      addEventListener(type, fn) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); },
      querySelector:() => null, getElementById:() => null,
    },
    URL, ACT, S:{ thisComputer:true, route:{ view:"line", line:"a" } }, HOSTED:null, EMBED:null, CSS:{ escape:s => String(s) },
    $:sel => sel === "#linePage" ? pageNode : sel === "#lpBrowser" ? pane : null,
    openMenu(anchor, items, opts) { openedMenu = { anchor, items, opts }; },
    fetch:(_url, opts) => {
      posts.push(opts?.body ? JSON.parse(opts.body) : {});
      return Promise.resolve({ ok:true, json:() => Promise.resolve({ ok:true }) });
    },
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)), esc:s => String(s), ic:name => `<svg data-ic="${name}"></svg>`,
    project:() => ({ id:"p1", name:"PenEcho" }), lineById:(_p, id) => ({ id, slug:id, title:"Line A" }),
    localStorage:{ getItem:() => null, setItem() {} }, setTimeout, clearTimeout,
    requestAnimationFrame:fn => { queueMicrotask(fn); return 1; },
  };
  vm.runInNewContext(paneSrc, sandbox);
  pushState({
    engine:"electron-embedded", installedBrowsers:[],
    windows:[{
      conversationId:"p1/a", url:"https://c.example/", activeTabId:"tc",
      tabs:[
        { tabId:"ta", url:"https://a.example/", title:"A", active:false },
        { tabId:"tb", url:"https://b.example/", title:"B", active:false },
        { tabId:"tc", url:"https://c.example/", title:"C", active:true },
      ],
    }],
  });
  await new Promise(r => setTimeout(r, 15));

  const tabEl = { isConnected:true, dataset:{ conv:"p1/a", tab:"tb" }, closest:sel => sel === ".lb-tab[data-tab]" ? tabEl : null };
  let prevented = false;
  for (const fn of docListeners.get("contextmenu") || []) {
    fn({ target:tabEl, clientX:1020, clientY:64, preventDefault() { prevented = true; } });
  }
  assert.equal(prevented, true);
  assert.ok(openedMenu, "right-clicking a tab must open the context menu");
  assert.equal(openedMenu.opts.className, "lb-tab-menu");
  assert.deepEqual({ x:openedMenu.opts.point.x, y:openedMenu.opts.point.y }, { x:1020, y:64 });
  assert.equal(typeof openedMenu.opts.resolveAnchor, "function");
  const labels = Array.from(openedMenu.items).filter(i => !i.sep).map(i => ({ label:i.label, disabled:Boolean(i.disabled) }));
  assert.deepEqual(labels, [
    { label:"Reload", disabled:false },
    { label:"Duplicate tab", disabled:false },
    { label:"Close tab", disabled:false },
    { label:"Close other tabs", disabled:false },
    { label:"Close tabs to the right", disabled:false },
  ]);

  openedMenu.items.find(i => i.label === "Close tabs to the right").fn();
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual(JSON.parse(JSON.stringify(posts.find(p => p.action === "close_tabs"))), {
    action:"close_tabs", conversationId:"p1/a", tabIds:["tc"], keepTabId:"tb",
  });
});
