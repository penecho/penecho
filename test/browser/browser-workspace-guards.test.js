"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const { createBrowser } = require("../../modules/browser/browser.js");
const { callBrowser } = require("../../modules/browser/browser-call.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");
const {
  WORKSPACE_ACTIONS,
  UI_ONLY_ACTIONS,
  createBrowserWorkspace,
} = require("../../modules/browser/browser-workspace.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-browser-guards-test-")));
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
  return new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

function makeStubBackend() {
  const calls = [];
  const windows = new Map();
  return {
    calls,
    windows,
    available:() => true,
    async runAction(action, params = {}) {
      calls.push({ action, params });
      const convId = String(params.conversationId || "").trim();
      if (action === "windows") {
        return { ok:true, windows:[...windows.values()] };
      }
      if (action === "open") {
        const win = windows.get(convId) || { conversationId:convId, paused:false, url:params.url || "about:blank" };
        if (params.url) win.url = params.url;
        windows.set(convId, win);
        return { ok:true, window:{ ...win } };
      }
      if (action === "clear-profile") {
        return { ok:true, cleared:true };
      }
      if (action === "pause" || action === "resume") {
        const win = windows.get(convId) || { conversationId:convId, paused:false, url:"about:blank" };
        win.paused = action === "pause";
        windows.set(convId, win);
        return { ok:true, paused:win.paused, window:{ ...win } };
      }
      if (action === "set-waiting" || action === "set-busy") {
        return { ok:true };
      }
      if (action === "close_window") {
        const existed = windows.delete(convId);
        return { ok:true, closed:existed, conversationId:convId };
      }
      return { ok:true, action, conversationId:convId };
    },
    async close() {
      windows.clear();
    },
  };
}

async function setupHttpWorkspace(label) {
  const stateDirectory = path.join(temp, label);
  fs.mkdirSync(stateDirectory, { recursive:true });
  const backend = makeStubBackend();
  const browser = createBrowser({
    stateDirectory,
    home:stateDirectory,
    browserFile:path.join(stateDirectory, "browser.json"),
    engineOptions:{ inDesktopAppFn:() => false, browserPathFn:() => null },
    workspaceOptions:{ backend },
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    browser.handle(req, res, url).catch(() => {
      if (!res.headersSent) { res.writeHead(500); res.end(); }
    });
  });
  await listen(server);
  const port = server.address().port;
  closers.push(async () => {
    await closeServer(server);
    await browser.close();
  });
  const post = async (body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/browser`, {
      method:"POST",
      headers:{ "content-type":"application/json", "x-penecho-token":browser.token, ...headers },
      body:JSON.stringify(body),
    });
    return { status:res.status, json:await res.json() };
  };
  return { browser, backend, port, post, stateDirectory };
}

test("UI_ONLY_ACTIONS is exported and contains clear_profile, complete_user_wait, pause, resume", () => {
  assert.ok(UI_ONLY_ACTIONS instanceof Set, "UI_ONLY_ACTIONS must be exported as a Set");
  const expected = [
    "clear_profile",
    "complete_user_wait",
    "pause",
    "resume",
    "dismiss_hand_over",
    "transfer",
    "sleep_window",
    "sleep_others",
    "sleep_inactive",
    "recent",
    "forget_recent",
    "clear_recent",
  ];
  for (const action of expected) {
    assert.ok(WORKSPACE_ACTIONS.includes(action), `WORKSPACE_ACTIONS should include ${action}`);
    assert.ok(UI_ONLY_ACTIONS.has(action), `UI_ONLY_ACTIONS must include ${action}`);
  }
});

test("Agent calls (fromUi: false and HTTP POST /api/browser) to UI-only actions fail with 403 FORBIDDEN_ACTION", async () => {
  const { browser, backend, post, stateDirectory } = await setupHttpWorkspace("ui-only-block");
  const scopedToken = browser.issueScope({ roots:[stateDirectory], workId:"w1" });
  const guardedActions = ["clear_profile", "complete_user_wait", "pause", "resume"];

  for (const action of guardedActions) {
    await assert.rejects(
      browser.workspace.dispatch({ action, conversationId:"proj/line-a" }, { fromUi:false }),
      err => err.code === "FORBIDDEN_ACTION" && err.status === 403,
      `dispatch(fromUi:false) must reject ${action} with 403 FORBIDDEN_ACTION`,
    );
    await assert.rejects(
      browser.workspace.dispatch(
        { action, conversationId:"proj/line-a" },
        { scope:{ kind:"scoped", workId:"w1", conversationId:"proj/line-a", roots:[stateDirectory] }, fromUi:false },
      ),
      err => err.code === "FORBIDDEN_ACTION" && err.status === 403,
      `scoped dispatch(fromUi:false) must reject ${action} with 403 FORBIDDEN_ACTION`,
    );

    const httpGlobal = await post({ action, conversationId:"proj/line-a" });
    assert.equal(httpGlobal.status, 403, `HTTP POST /api/browser (global token) must reject ${action} with 403`);
    assert.equal(httpGlobal.json.code, "FORBIDDEN_ACTION");

    const httpScoped = await post(
      { action, conversationId:"proj/line-a" },
      { "x-penecho-token":scopedToken, "x-penecho-conversation":"proj/line-a" },
    );
    assert.equal(httpScoped.status, 403, `HTTP POST /api/browser (scoped token) must reject ${action} with 403`);
    assert.equal(httpScoped.json.code, "FORBIDDEN_ACTION");
  }

  assert.equal(backend.calls.length, 0, "blocked UI-only actions must never reach the backend");
});

test("Desktop UI calls (fromUi: true) to clear_profile, complete_user_wait, pause, resume succeed", async () => {
  const stateDirectory = path.join(temp, "ui-only-allow");
  fs.mkdirSync(stateDirectory, { recursive:true });
  const backend = makeStubBackend();
  const ws = createBrowserWorkspace({ stateDirectory, backend });
  closers.push(() => ws.close());

  const opened = await ws.dispatch({ action:"open", conversationId:"proj/line-a", url:"https://example.test" }, { fromUi:true });
  assert.equal(opened.ok, true);

  const paused = await ws.dispatch({ action:"pause", conversationId:"proj/line-a" }, { fromUi:true });
  assert.equal(paused.ok, true);
  assert.equal(paused.paused, true);

  const resumed = await ws.dispatch({ action:"resume", conversationId:"proj/line-a" }, { fromUi:true });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.paused, false);

  const waitPromise = ws.dispatch({ action:"wait_for_user", conversationId:"proj/line-a", reason:"Sign in", timeoutMs:5000 }, { fromUi:false });
  await new Promise(r => setTimeout(r, 20));
  const completed = await ws.dispatch({ action:"complete_user_wait", conversationId:"proj/line-a" }, { fromUi:true });
  assert.equal(completed.ok, true);
  assert.equal(completed.resumed, true);
  const waitResult = await waitPromise;
  assert.equal(waitResult.ok, true);
  assert.equal(waitResult.resumed, true);

  const cleared = await ws.dispatch({ action:"clear_profile" }, { fromUi:true });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.cleared, true);
});

test("browser helper routes Unicode Task names without losing the conversation boundary", async () => {
  const { browser, backend, port } = await setupHttpWorkspace("unicode-slug");
  const conversationId = "proj/新系统的任务-🌿";
  const pass = browser.issueScope({ roots:null, workId:"w1", conversationId });
  const options = { url:"http://127.0.0.1:" + port + "/api/browser", proofKey:browser.proofKey, instanceId:browser.instanceId, pass, env:{ PENECHO_BROWSER_CONVERSATION:conversationId } };
  const opened = await callBrowser({ ...options, body:JSON.stringify({ action:"open", url:"https://a.test/" }) });
  assert.equal(opened.status, 200, opened.text);
  assert.ok(backend.windows.has(conversationId));
  for (const action of [undefined, "inspect"]) {
    const invalid = await callBrowser({ ...options, body:{ action, url:42 } });
    assert.notEqual(invalid.status, 200);
    assert.doesNotMatch(invalid.json.error, /conversationId/);
  }
  const other = "proj/另一条";
  assert.equal((await callBrowser({ ...options, body:{ action:"open", conversationId:other } })).status, 403);
  assert.equal((await callBrowser({ ...options, conversationId:other, body:{ action:"open" } })).status, 403);
  assert.deepEqual([...backend.windows.keys()], [conversationId]);
});

test("Caller conversationId ownership enforcement in dispatch() and HTTP /api/browser", async () => {
  const { browser, post, stateDirectory } = await setupHttpWorkspace("conv-guards");

  // 1. Bound via x-penecho-conversation header (conversationId param) rejects mismatched body.conversationId.
  await assert.rejects(
    browser.workspace.dispatch({ action:"open", conversationId:"proj/line-b" }, { conversationId:"proj/line-a", fromUi:false }),
    err => err.code === "FORBIDDEN_CONVERSATION" && err.status === 403,
  );
  const httpHeaderMismatch = await post(
    { action:"open", conversationId:"proj/line-b" },
    { "x-penecho-conversation":"proj/line-a" },
  );
  assert.equal(httpHeaderMismatch.status, 403);
  assert.equal(httpHeaderMismatch.json.code, "FORBIDDEN_CONVERSATION");

  // 2. Bound via scope.conversationId rejects mismatched body.conversationId.
  await assert.rejects(
    browser.workspace.dispatch(
      { action:"open", conversationId:"proj/line-b" },
      { scope:{ kind:"scoped", workId:"w1", conversationId:"proj/line-a", roots:[stateDirectory] }, fromUi:false },
    ),
    err => err.code === "FORBIDDEN_CONVERSATION" && err.status === 403,
  );

  // 3. Mismatched header conversationId vs scope.conversationId fails with 403 FORBIDDEN_CONVERSATION even when body omits conversationId.
  await assert.rejects(
    browser.workspace.dispatch(
      { action:"open" },
      {
        scope:{ kind:"scoped", workId:"w1", conversationId:"proj/line-a", roots:[stateDirectory] },
        conversationId:"proj/line-b",
        fromUi:false,
      },
    ),
    err => err.code === "FORBIDDEN_CONVERSATION" && err.status === 403,
  );

  // 4. Omitting body.conversationId or matching "proj/line-a" succeeds.
  const omitWithHeader = await post({ action:"open", url:"https://a.test" }, { "x-penecho-conversation":"proj/line-a" });
  assert.equal(omitWithHeader.status, 200);
  assert.equal(omitWithHeader.json.conversationId, "proj/line-a");

  const matchWithHeader = await post(
    { action:"open", conversationId:"proj/line-a", url:"https://a2.test" },
    { "x-penecho-conversation":"proj/line-a" },
  );
  assert.equal(matchWithHeader.status, 200);
  assert.equal(matchWithHeader.json.conversationId, "proj/line-a");

  const omitWithScope = await browser.workspace.dispatch(
    { action:"open", url:"https://scope-a.test" },
    { scope:{ kind:"scoped", workId:"w1", conversationId:"proj/line-a", roots:[stateDirectory] }, fromUi:false },
  );
  assert.equal(omitWithScope.ok, true);
  assert.equal(omitWithScope.conversationId, "proj/line-a");

  const matchWithScopeAndHeader = await browser.workspace.dispatch(
    { action:"open", conversationId:"proj/line-a", url:"https://scope-a2.test" },
    {
      scope:{ kind:"scoped", workId:"w1", conversationId:"proj/line-a", roots:[stateDirectory] },
      conversationId:"proj/line-a",
      fromUi:false,
    },
  );
  assert.equal(matchWithScopeAndHeader.ok, true);
  assert.equal(matchWithScopeAndHeader.conversationId, "proj/line-a");

  // 5. Unscoped caller (boundConv === "") allows body.conversationId (preserves backward compatibility such as test/browser/browser-api.test.js:168).
  const unscopedDraft = await browser.workspace.dispatch(
    { action:"open", conversationId:"demo/draft", url:"https://draft.test" },
    { scope:{ kind:"scoped", workId:"draft-work", draft:true, roots:[stateDirectory] }, fromUi:false },
  );
  assert.equal(unscopedDraft.ok, true);
  assert.equal(unscopedDraft.conversationId, "demo/draft");

  const unscopedWorkFallback = await browser.workspace.dispatch(
    { action:"open", url:"https://work.test" },
    { scope:{ kind:"scoped", workId:"w-only", roots:[stateDirectory] }, fromUi:false },
  );
  assert.equal(unscopedWorkFallback.ok, true);
  assert.equal(unscopedWorkFallback.conversationId, "work:w-only");

  // 6. Desktop UI (fromUi: true) retains unrestricted conversationId selection and defaults to "default".
  const uiOverride = await browser.workspace.dispatch(
    { action:"open", conversationId:"proj/line-b", url:"https://ui.test" },
    { scope:{ kind:"scoped", conversationId:"proj/line-a" }, conversationId:"proj/line-a", fromUi:true },
  );
  assert.equal(uiOverride.ok, true);
  assert.equal(uiOverride.conversationId, "proj/line-b");

  const uiDefault = await browser.workspace.dispatch(
    { action:"open", url:"https://ui-default.test" },
    { scope:{ kind:"scoped", workId:"w1" }, fromUi:true },
  );
  assert.equal(uiDefault.ok, true);
  assert.equal(uiDefault.conversationId, "default");
});

test("apps/server/main.js wires conversationId into all four browserRoutes.issueScope() calls in projectLines.service.browserEnv (including embedded full-access)", () => {
  const mainSource = require("../helpers/source.js").source("apps/server/main.js");
  const start = mainSource.indexOf("projectLines.service.browserEnv =");
  assert.ok(start >= 0, "projectLines.service.browserEnv definition not found in apps/server/main.js");
  const end = mainSource.indexOf("function currentRunningJobs()", start);
  assert.ok(end > start, "end of projectLines.service.browserEnv not found in apps/server/main.js");
  const snippet = mainSource.slice(start, end);
  const calls = [...snippet.matchAll(/browserRoutes\.issueScope\(\{([^}]*)\}\)/g)].map(m => m[1]);
  assert.equal(calls.length, 4, "expected 4 browserRoutes.issueScope calls in service.browserEnv (draft, workspace-off, restricted, and embedded full-access)");
  for (const args of calls) {
    assert.match(args, /\bconversationId\b/, `issueScope({${args}}) must pass conversationId`);
  }
  assert.match(snippet, /if\s*\(\s*embedded\s*&&\s*conversationId\s*\)/, "service.browserEnv must bind embedded full-access runs to a conversationId-scoped token");
});

test("[P2 #14] full-access embedded token (roots: null, conversationId) keeps full file access while blocking cross-conversation curl without header", async () => {
  const { browser, backend, post, stateDirectory } = await setupHttpWorkspace("full-access-conv-bind");

  const fullAccessConvToken = browser.issueScope({
    roots:null,
    workId:"proj/line-a/work-1",
    conversationId:"proj/line-a",
  });
  const verified = browser.verifyToken(fullAccessConvToken);
  assert.ok(verified, "issueScope({ roots: null, conversationId }) must verify cleanly");
  assert.equal(verified.kind, "scoped");
  assert.equal(verified.roots, null, "full-access conversation-bound token must preserve roots: null");
  assert.equal(verified.conversationId, "proj/line-a");

  // 1. Curl-style POST without x-penecho-conversation header trying to close another Task's window -> 403 FORBIDDEN_CONVERSATION
  const spoofClose = await post(
    { action:"close_window", conversationId:"proj/line-b" },
    { "x-penecho-token":fullAccessConvToken },
  );
  assert.equal(spoofClose.status, 403);
  assert.equal(spoofClose.json.code, "FORBIDDEN_CONVERSATION");
  assert.equal(backend.calls.length, 0, "spoofed close_window must never reach backend");

  // 2. Omitting header & body.conversationId automatically binds to the token's own conversationId
  const ownOpen = await post(
    { action:"open", url:"https://own.test" },
    { "x-penecho-token":fullAccessConvToken },
  );
  assert.equal(ownOpen.status, 200);
  assert.equal(ownOpen.json.conversationId, "proj/line-a");

  // 3. Full filesystem access is preserved (file: outside stateDirectory does NOT return PATH_OUTSIDE_SCOPE)
  const outsideFile = path.join(temp, "full-access-outside.html");
  fs.writeFileSync(outsideFile, "<p>ok</p>");
  const fileCheck = await post(
    { file:outsideFile },
    { "x-penecho-token":fullAccessConvToken },
  );
  assert.notEqual(fileCheck.json.code, "PATH_OUTSIDE_SCOPE", "roots: null token must allow full filesystem access");
});

test("[P3 #19] HTTP POST /api/lines/browser route wires fromUi:true for UI-only actions and cross-conversation control", async () => {
  const dir = path.join(temp, "lines-browser-route");
  const home = path.join(dir, "home");
  fs.mkdirSync(home, { recursive:true });
  const backend = makeStubBackend();
  const ws = createBrowserWorkspace({ stateDirectory:dir, backend });
  const agents = createAgents({ env:{ PATH:"", HOME:home }, paths:{ home, stateDir:dir }, appFolders:[], isRunning:() => false });
  const send = (res, code, data, type = "application/json; charset=utf-8", extra = {}) => {
    const body = typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data);
    res.writeHead(code, { "content-type":type, "cache-control":"no-store", ...extra });
    res.end(body);
  };
  const readJson = async req => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString("utf8").trim();
    return text ? JSON.parse(text) : {};
  };
  const api = createProjectLines({
    directory:dir,
    agents,
    agentPaths:{ home, stateDir:dir },
    browserWorkspace:ws,
    authorizeRead:() => null,
    authorizeWrite:() => null,
    isThisComputer:() => true,
    readJson,
    send,
    computerRounds:0,
    serviceOptions:{ autoWatch:false, recoverOnStart:false, schedules:false, home },
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (await api.handle(req, res, url)) return;
    res.writeHead(404);
    res.end();
  });
  await listen(server);
  const port = server.address().port;
  closers.push(async () => {
    await closeServer(server);
    api.close();
    await ws.close();
  });

  const postUi = async body => {
    const res = await fetch(`http://127.0.0.1:${port}/api/lines/browser`, {
      method:"POST",
      headers:{ "content-type":"application/json" },
      body:JSON.stringify(body),
    });
    return { status:res.status, json:await res.json() };
  };

  const openRes = await postUi({ action:"open", conversationId:"proj/line-ui", url:"https://ui-route.test" });
  assert.equal(openRes.status, 200);
  assert.equal(openRes.json.ok, true);

  const pauseRes = await postUi({ action:"pause", conversationId:"proj/line-ui" });
  assert.equal(pauseRes.status, 200);
  assert.equal(pauseRes.json.paused, true);

  const resumeRes = await postUi({ action:"resume", conversationId:"proj/line-ui" });
  assert.equal(resumeRes.status, 200);
  assert.equal(resumeRes.json.paused, false);

  const waitPromise = ws.dispatch({ action:"wait_for_user", conversationId:"proj/line-ui", reason:"Sign in", timeoutMs:5000 }, { fromUi:false });
  await new Promise(r => setTimeout(r, 20));
  const completeRes = await postUi({ action:"complete_user_wait", conversationId:"proj/line-ui" });
  assert.equal(completeRes.status, 200);
  assert.equal(completeRes.json.resumed, true);
  assert.equal((await waitPromise).resumed, true);

  const clearRes = await postUi({ action:"clear_profile" });
  assert.equal(clearRes.status, 200);
  assert.equal(clearRes.json.cleared, true);
});

test("Integration (Part 1 + Part 2): embedded help omits UI_ONLY_ACTIONS and signed scope.conversationId enforces 403 over HTTP", async () => {
  const { browser, post, stateDirectory } = await setupHttpWorkspace("p1-p2-join");

  const helpRes = await post({ action:"help" });
  assert.equal(helpRes.status, 200);
  assert.ok(Array.isArray(helpRes.json.workspaceActions));
  for (const action of UI_ONLY_ACTIONS) {
    assert.equal(helpRes.json.workspaceActions.includes(action), false, `embedded help.workspaceActions must omit UI-only action ${action}`);
  }

  const scopedToken = browser.issueScope({ roots:[stateDirectory], workId:"w-join", conversationId:"proj/line-a" });
  const verified = browser.verifyToken(scopedToken);
  assert.equal(verified?.conversationId, "proj/line-a");

  const spoofBody = await post(
    { action:"open", conversationId:"proj/line-b", url:"https://spoof.test" },
    { "x-penecho-token":scopedToken },
  );
  assert.equal(spoofBody.status, 403);
  assert.equal(spoofBody.json.code, "FORBIDDEN_CONVERSATION");

  const spoofHeader = await post(
    { action:"open", url:"https://spoof-hdr.test" },
    { "x-penecho-token":scopedToken, "x-penecho-conversation":"proj/line-b" },
  );
  assert.equal(spoofHeader.status, 403);
  assert.equal(spoofHeader.json.code, "FORBIDDEN_CONVERSATION");

  const valid = await post(
    { action:"open", url:"https://valid.test" },
    { "x-penecho-token":scopedToken },
  );
  assert.equal(valid.status, 200);
  assert.equal(valid.json.conversationId, "proj/line-a");
});
