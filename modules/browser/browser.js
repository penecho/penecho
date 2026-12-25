"use strict";
// Local agent browser endpoint. Loopback-only, guarded against cross-site calls and DNS rebinding,
// supports mutual server-identity verification (/api/browser/identity), Work-scoped folder-restricted
// signed tokens, and serialized atomic discovery file ownership in ~/.penecho/browser.json.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createBrowserEngine, browserError, ACTIONS, STEP_OPS, STEP_PARAMS } = require("./browser-engine.js");
const browserWorkspace = require("./browser-workspace.js");
const { createBrowserWorkspace, WORKSPACE_ACTIONS } = browserWorkspace;
const { BROWSER_HELPER_PATH, expectedBrowserProof } = require("./browser-call.js");
const DesktopLink = require("../../packages/platform/desktop-link.js");

const MAX_BODY = 4 * 1024 * 1024;
const TOKEN = /^[a-f0-9]{64}$/;
const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const LOCK_WAIT = new Int32Array(new SharedArrayBuffer(4));

function isLoopback(address) {
  const value = String(address || "").toLowerCase().split("%", 1)[0];
  const ip = value.startsWith("::ffff:") ? value.slice(7) : value;
  return ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.");
}
function hostOf(req) {
  const value = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  try { const url = new URL(`http://${value}`); return url.pathname === "/" && !url.username ? url : null; } catch { return null; }
}
function sameToken(given, token) {
  const a = Buffer.from(String(given || "")), b = Buffer.from(String(token || ""));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}
function sendJson(res, status, value) {
  const data = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { "content-type":"application/json; charset=utf-8", "content-length":data.length, "cache-control":"no-store", "x-content-type-options":"nosniff" });
  res.end(data);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, done = false;
    req.on("data", chunk => {
      if (done) return;
      size += chunk.length;
      if (size > limit) { done = true; reject(browserError("TOO_LARGE", "The browser request is larger than 4 MiB.", 413)); req.resume(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on("error", error => { if (!done) { done = true; reject(error); } });
  });
}
function pidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try { process.kill(n, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}
function withDiscoveryLock(lockFile, fn) {
  fs.mkdirSync(path.dirname(lockFile), { recursive:true, mode:0o700 });
  const owner = JSON.stringify({ pid:process.pid, nonce:crypto.randomBytes(8).toString("hex") });
  const deadline = Date.now() + 2000;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockFile, "wx", 0o600);
      try { fs.writeSync(fd, owner); } finally { fs.closeSync(fd); }
      acquired = true;
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") break;
      try {
        const held = JSON.parse(fs.readFileSync(lockFile, "utf8"));
        if (held?.pid && !pidAlive(held.pid)) { fs.rmSync(lockFile, { force:true }); continue; }
      } catch {
        // Corrupt or disappearing lock file: remove if older than 5s.
        try { if (Date.now() - fs.statSync(lockFile).mtimeMs > 5000) fs.rmSync(lockFile, { force:true }); } catch { /* Gone. */ }
      }
      Atomics.wait(LOCK_WAIT, 0, 0, 15);
    }
  }
  if (!acquired) return { locked:false, value:null };
  try { return { locked:true, value:fn() }; }
  finally {
    try { if (fs.readFileSync(lockFile, "utf8") === owner) fs.rmSync(lockFile, { force:true }); } catch { /* Already gone. */ }
  }
}
function loadOrCreateSecretFile(file, field) {
  try {
    const lst = fs.lstatSync(file);
    if (lst.isSymbolicLink() || !lst.isFile()) throw new Error("Token file must be a regular file.");
    if (process.platform !== "win32" && (lst.mode & 0o077) !== 0) {
      try { fs.chmodSync(file, 0o600); } catch { /* Best-effort tighten. */ }
    }
    const kept = JSON.parse(fs.readFileSync(file, "utf8"))?.[field];
    if (TOKEN.test(kept)) return kept;
  } catch { /* Create fresh below. */ }
  const made = crypto.randomBytes(32).toString("hex");
  fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ [field]:made }), { mode:0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows keeps its own rights. */ }
  fs.renameSync(tmp, file);
  return made;
}
function verifyLiveOwner(entry) {
  const port = Number(entry?.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return Promise.resolve(false);
  if (!entry.proofKey || !entry.instanceId) return Promise.resolve(false);
  const nonce = crypto.randomBytes(12).toString("base64url");
  return new Promise(resolve => {
    let done = false;
    const finish = ok => { if (done) return; done = true; clearTimeout(timer); resolve(ok); };
    const req = http.request({
      hostname:"127.0.0.1",
      port,
      method:"GET",
      path:`/api/browser/identity?nonce=${encodeURIComponent(nonce)}`,
      headers:{ connection:"close" },
    }, res => {
      let text = "";
      res.on("data", chunk => { text = (text + chunk).slice(0, 4096); });
      res.on("end", () => {
        if (res.statusCode !== 200) return finish(false);
        try {
          const data = JSON.parse(text);
          const want = expectedBrowserProof(entry.proofKey, nonce, port, entry.instanceId);
          finish(Boolean(data?.ok && data.instanceId === entry.instanceId && sameToken(data.proof, want)));
        } catch { finish(false); }
      });
      res.on("error", () => finish(false));
    });
    const timer = setTimeout(() => { req.destroy(); finish(false); }, 800);
    timer.unref?.();
    req.on("error", () => finish(false));
    req.end();
  });
}
function help({ embeddedBrowser = false } = {}) {
  const screenshotParams = "{ boolean | { fullPage?, selector?, includeBase64?, tiles? } }";
  const multiCapture = {
    viewports:"[\"1440x900\", \"390x844\"]",
    tiles:"{ maxHeight?: 900, overlap?: 0, selector?: \"#scroll\" }",
    layoutCheck:"auto (prototypes) | true (any page overflow/overlap check) | false",
  };
  const sessions = 'keepSession:true returns sessionId (120s idle TTL); reuse with { sessionId, steps } or release with { action:"close", sessionId }.';
  const examples = [
    `node "$PENECHO_BROWSER_HELPER" '{"url":"http://127.0.0.1:3000/projects.html#p1/line/demo","steps":[{"op":"wait","selector":"#app","timeoutMs":5000},{"op":"eval","code":"location.hash"}]}'`,
    `node "$PENECHO_BROWSER_HELPER" '{"url":"http://127.0.0.1:3000/","steps":[{"op":"click","text":"Open"},{"op":"screenshot","name":"after-open"}]}'`,
    `node "$PENECHO_BROWSER_HELPER" '{"url":"http://127.0.0.1:3000/","viewports":["1440x900","390x844"],"tiles":{"maxHeight":900},"layoutCheck":true}'`,
  ];
  if (!embeddedBrowser) {
    return {
      ok:true,
      actions:ACTIONS,
      stepOps:STEP_OPS,
      stepParams:STEP_PARAMS,
      screenshotParams,
      multiCapture,
      sessions,
      inputs:["url", "file", "html", "dir", "entry", "sessionId", "viewport", "viewports", "waitUntil", "waitFor", "settleMs", "waitMs", "steps", "screenshot", "fullPage", "tiles", "includeText", "includeHtml", "layoutCheck", "offline", "allowExternal", "keepSession", "timeoutMs"],
      usage:{
        helper:`node "$PENECHO_BROWSER_HELPER" '{"file":"/absolute/page.html"}'`,
        powershell:`'{"file":"C:/absolute/page.html"}' | node "$env:PENECHO_BROWSER_HELPER"`,
        curl:`curl -s "$PENECHO_BROWSER_URL" -H "x-penecho-token: $PENECHO_BROWSER_PASS" -H "content-type: application/json" -d '{"url":"http://127.0.0.1:3000"}'`,
        discovery:"$PENECHO_BROWSER_FILE (or ~/.penecho/browser.json)",
      },
      examples,
    };
  }
  const uiOnly = browserWorkspace.UI_ONLY_ACTIONS instanceof Set ? browserWorkspace.UI_ONLY_ACTIONS : new Set();
  return {
    ok:true,
    actions:ACTIONS,
    workspaceActions:WORKSPACE_ACTIONS.filter(a => !uiOnly.has(a)),
    workspaceParams:{
      open:"{url?, incognito?, replace?, waitUntil?}",
      navigate:"{url, tabId?, waitUntil?}",
      back:"{tabId?}",
      forward:"{tabId?}",
      reload:"{tabId?, waitUntil?}",
      snapshot:"{tabId?, maxChars?}",
      screenshot:"{fullPage?, selector?, includeBase64?, tabId?}",
      click:"{ref|selector|x,y, button?, tabId?}",
      dblclick:"{ref|selector|x,y, button?, tabId?}",
      hover:"{ref|selector|x,y, tabId?}",
      fill:"{ref?, selector?, text, submit?, tabId?}",
      type:"{ref?, selector?, text, submit?, tabId?}",
      press:"{key, ref?, selector?, tabId?}",
      select:"{ref|selector, value, tabId?}",
      scroll:"{ref?, selector?, deltaX?, deltaY?, tabId?}",
      upload:"{ref|selector, files, tabId?}",
      eval:"{expression, tabId?}",
      console:"{clear?, tabId?}",
      network:"{clear?, tabId?}",
      handle_dialog:"{accept?, promptText?, tabId?}",
      tabs:"{}",
      new_tab:"{url?, activate?}",
      switch_tab:"{tabId}",
      close_tab:"{tabId?}",
      wait:"{ms|selector|text|url, timeoutMs?, tabId?}",
      hand_over:"{message?} — keep this draft open for the person to review and post",
      wait_for_user:"{reason, timeoutMs?}",
      close_window:"{}",
      windows:"{}",
      open_external:"{browser?:'system'|'chrome'|'edge', url}",
      open_incognito:"{browser?:'auto'|'chrome'|'edge', url?}",
      auth_handoff:"{browser?:'auto'|'chrome'|'edge', url?, tabId?}",
      complete_auth_handoff:"{tabId?}",
      cancel_auth_handoff:"{tabId?}",
      recover_auth:"{url?, tabId?}",
    },
    stepOps:STEP_OPS,
    stepParams:STEP_PARAMS,
    screenshotParams,
    multiCapture,
    sessions,
    inputs:["url", "file", "html", "dir", "entry", "sessionId", "conversationId", "incognito", "browser", "tabId", "ref", "selector", "text", "value", "key", "files", "expression", "reason", "viewport", "viewports", "waitUntil", "waitFor", "settleMs", "waitMs", "steps", "screenshot", "fullPage", "tiles", "includeText", "includeHtml", "layoutCheck", "offline", "allowExternal", "keepSession", "timeoutMs"],
    usage:{
      helper:`node "$PENECHO_BROWSER_HELPER" '{"action":"open","url":"http://127.0.0.1:3000"}'`,
      snapshot:`node "$PENECHO_BROWSER_HELPER" '{"action":"snapshot"}'`,
      headless:`node "$PENECHO_BROWSER_HELPER" '{"file":"/absolute/page.html"}'`,
      powershell:`'{"action":"snapshot"}' | node "$env:PENECHO_BROWSER_HELPER"`,
      curl:`curl -s "$PENECHO_BROWSER_URL" -H "x-penecho-token: $PENECHO_BROWSER_PASS" -H "content-type: application/json" -d '{"url":"http://127.0.0.1:3000"}'`,
      discovery:"$PENECHO_BROWSER_FILE (or ~/.penecho/browser.json)",
    },
    examples,
  };
}

function createBrowser({ stateDirectory, home = os.homedir(), browserFile = null, engineOptions = {}, workspaceOptions = {} }) {
  if (!stateDirectory) throw new TypeError("createBrowser needs stateDirectory.");
  const engine = createBrowserEngine({ stateDirectory, ...engineOptions });
  const workspace = createBrowserWorkspace({ stateDirectory, ...workspaceOptions });
  const hasEmbeddedBrowser = () => {
    if (workspaceOptions && Object.prototype.hasOwnProperty.call(workspaceOptions, "desktopLink")) {
      const link = workspaceOptions.desktopLink;
      return Boolean(typeof link?.open === "function" ? link.open() : link);
    }
    if (workspaceOptions?.backend) return true;
    return Boolean(DesktopLink.active());
  };
  const tokenFile = path.join(stateDirectory, "browser-token.json");
  const proofFile = path.join(stateDirectory, "browser-proof.json");
  const endpointFile = path.join(stateDirectory, "browser-endpoint.json");
  const instanceFile = path.join(stateDirectory, "browser-instance.json");
  const homeFile = browserFile || process.env.PENECHO_BROWSER_FILE || (process.env.NODE_ENV === "test" ? path.join(stateDirectory, "penecho-browser.json") : path.join(home, ".penecho", "browser.json"));
  const lockFile = `${homeFile}.lock`;
  const token = loadOrCreateSecretFile(tokenFile, "token");
  const proofKey = loadOrCreateSecretFile(proofFile, "proofKey");
  const instanceId = crypto.randomUUID();
  const named = () => { try { return JSON.parse(fs.readFileSync(homeFile, "utf8")); } catch { return null; } };
  let announcedPort = 0, retry = null, closed = false;

  // Issue a Work-scoped signed token bound to approved filesystem roots (survives PenEcho restarts).
  // workspace:false: a pass the embedded browser refuses (a scheduled run whose schedule keeps it off).
  function issueScope({ roots = [], workId = "", conversationId = "", draft = false, workspace = true } = {}) {
    const conv = String(conversationId || "").trim();
    const allowNullRoots = roots === null && (draft === true || workspace === false || Boolean(conv));
    const normalizedRoots = allowNullRoots ? null : [...new Set((Array.isArray(roots) ? roots : []).filter(r => typeof r === "string" && path.isAbsolute(r)).map(r => {
      try { return fs.realpathSync(r); } catch { return path.resolve(r); }
    }))];
    const payload = Buffer.from(JSON.stringify({ r:normalizedRoots, ...(draft === true ? { draft:true } : {}), ...(workspace === false ? { nw:true } : {}), w:String(workId || ""), ...(conv ? { c:conv } : {}), n:crypto.randomBytes(12).toString("hex") })).toString("base64url");
    const sig = crypto.createHmac("sha256", token).update(payload).digest("base64url");
    return `v1.${payload}.${sig}`;
  }
  function verifyToken(given) {
    const raw = String(given || "");
    if (!raw) return null;
    if (sameToken(raw, token)) return { kind:"global", id:"global", roots:null };
    if (!raw.startsWith("v1.")) return null;
    const parts = raw.split(".");
    if (parts.length !== 3) return null;
    const want = crypto.createHmac("sha256", token).update(parts[1]).digest("base64url");
    if (!sameToken(parts[2], want)) return null;
    try {
      const data = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      const draft = data?.draft === true, noWorkspace = data?.nw === true;
      const conv = typeof data?.c === "string" ? data.c.trim() : "";
      if (!((draft || noWorkspace || Boolean(conv)) && data.r === null) && (!Array.isArray(data?.r) || data.r.some(r => typeof r !== "string" || !path.isAbsolute(r)))) return null;
      return { kind:"scoped", id:`scope:${data.w || ""}:${parts[2].slice(0, 16)}`, roots:data.r, draft, ...(noWorkspace ? { workspace:false } : {}), workId:String(data.w || ""), conversationId:conv };
    } catch { return null; }
  }

  function writeJsonAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 });
    const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(data)}\n`, { mode:0o600 });
    try { fs.chmodSync(temporary, 0o600); } catch { /* Windows keeps its own rights. */ }
    fs.renameSync(temporary, file);
  }
  function writeEndpointFile(port) {
    const url = `http://127.0.0.1:${port}/api/browser`;
    // Token-less endpoint metadata for same-instance restart recovery (safe for scoped built-in runners).
    writeJsonAtomic(endpointFile, { port, url, instanceId, proofKey, pid:process.pid });
    // Instance-pinned discovery file for child agents so CLI and Desktop never cross-route via ~/.penecho/browser.json.
    writeJsonAtomic(instanceFile, { port, token, url, instanceId, proofKey, pid:process.pid });
  }
  async function announce(port) {
    announcedPort = Number(port);
    writeEndpointFile(announcedPort);
    const other = named();
    const otherWasLive = Boolean(
      other && (Number(other.port) !== announcedPort || other.instanceId !== instanceId) && other.token !== token && await verifyLiveOwner(other)
    );
    if (otherWasLive) {
      if (!retry) { retry = setInterval(() => { announce(announcedPort).catch(() => {}); }, 60000); retry.unref?.(); }
      return { written:false, file:homeFile, port:Number(other.port) };
    }
    const locked = withDiscoveryLock(lockFile, () => {
      const current = named();
      // If a DIFFERENT instance appeared since our check above, defer to the next verification cycle;
      // if it is the exact stale entry we just verified dead/non-PenEcho, replace it cleanly.
      const racedNewOwner = Boolean(
        current && current.instanceId && current.instanceId !== instanceId && current.token !== token
        && current.instanceId !== other?.instanceId
      );
      if (racedNewOwner) return { written:false, file:homeFile, port:Number(current.port) };
      writeJsonAtomic(homeFile, { port:announcedPort, token, url:`http://127.0.0.1:${announcedPort}/api/browser`, instanceId, proofKey, pid:process.pid });
      return { written:true, file:homeFile, port:announcedPort };
    });
    const result = locked.locked ? locked.value : { written:false, file:homeFile, port:Number(named()?.port) || announcedPort };
    if (result.written && retry) { clearInterval(retry); retry = null; }
    if (!result.written && !retry) { retry = setInterval(() => { announce(announcedPort).catch(() => {}); }, 60000); retry.unref?.(); }
    return result;
  }
  function withdraw() {
    if (retry) { clearInterval(retry); retry = null; }
    try {
      withDiscoveryLock(lockFile, () => {
        const now = named();
        if (now && now.token === token && Number(now.port) === announcedPort && (!now.instanceId || now.instanceId === instanceId)) {
          try { fs.rmSync(homeFile, { force:true }); } catch { /* Next start replaces it. */ }
        }
      });
    } catch { /* Best-effort cleanup. */ }
    try {
      const ep = JSON.parse(fs.readFileSync(endpointFile, "utf8"));
      if (ep?.instanceId === instanceId) fs.rmSync(endpointFile, { force:true });
    } catch { /* Already gone. */ }
    try {
      const inst = JSON.parse(fs.readFileSync(instanceFile, "utf8"));
      if (inst?.instanceId === instanceId) fs.rmSync(instanceFile, { force:true });
    } catch { /* Already gone. */ }
  }
  const onExit = () => { withdraw(); void engine.close(); void workspace.close(); };
  process.once("exit", onExit);

  function refusedOrigin(req) {
    if (!isLoopback(req.socket?.remoteAddress)) return { status:403, code:"LOCAL_ONLY", error:"The browser endpoint is only for agents on the computer running PenEcho." };
    const host = hostOf(req);
    if (!host || !LOOPBACK_NAMES.has(host.hostname.toLowerCase())) return { status:403, code:"LOCAL_ONLY", error:"Use http://127.0.0.1 to reach PenEcho's browser endpoint." };
    const from = req.headers.origin, site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
    if (from !== undefined) {
      let same = false;
      try {
        const origin = new URL(String(from));
        same = origin.protocol === "http:" && origin.host === host.host && LOOPBACK_NAMES.has(origin.hostname.toLowerCase());
      } catch { /* Not an origin. */ }
      if (!same) return { status:403, code:"CROSS_SITE", error:"A page of another site cannot use PenEcho's browser." };
    }
    if (site === "cross-site" || site === "same-site") return { status:403, code:"CROSS_SITE", error:"A page of another site cannot use PenEcho's browser." };
    return null;
  }
  function refused(req) {
    const originErr = refusedOrigin(req);
    if (originErr) return originErr;
    const scope = verifyToken(req.headers["x-penecho-token"]);
    if (!scope) return { status:401, code:"BAD_TOKEN", error:`Send the token from ${homeFile} as the x-penecho-token header.` };
    return null;
  }
  async function handle(req, res, url) {
    if (url.pathname === "/api/browser/identity" && req.method === "GET") {
      const originErr = refusedOrigin(req);
      if (originErr) { req.resume(); sendJson(res, originErr.status, { ok:false, error:originErr.error, code:originErr.code }); return true; }
      const nonce = String(url.searchParams.get("nonce") || "");
      if (!nonce || nonce.length > 128) { sendJson(res, 400, { ok:false, error:"Missing nonce.", code:"BAD_NONCE" }); return true; }
      const port = announcedPort || Number(req.socket?.localPort) || 0;
      sendJson(res, 200, { ok:true, instanceId, proof:expectedBrowserProof(proofKey, nonce, port, instanceId) });
      return true;
    }
    if (url.pathname !== "/api/browser") return false;
    const originErr = refusedOrigin(req);
    if (originErr) { req.resume(); sendJson(res, originErr.status, { ok:false, error:originErr.error, code:originErr.code }); return true; }
    const scope = verifyToken(req.headers["x-penecho-token"]);
    if (!scope) { req.resume(); sendJson(res, 401, { ok:false, error:`Send the token from ${homeFile} as the x-penecho-token header.`, code:"BAD_TOKEN" }); return true; }
    const controller = new AbortController();
    const abortRequest = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", abortRequest);
    res.once("close", abortRequest);
    try {
      if (req.method === "GET") { sendJson(res, 200, engine.status()); return true; }
      if (req.method !== "POST") { req.resume(); sendJson(res, 405, { ok:false, error:"Use GET or POST.", code:"METHOD" }); return true; }
      if (!/^application\/json(?:\s*;|\s*$)/i.test(String(req.headers["content-type"] || ""))) { req.resume(); throw browserError("BAD_JSON", "Send the browser request as application/json."); }
      const raw = (await readBody(req, MAX_BODY)).toString("utf8");
      let body;
      try { body = raw ? JSON.parse(raw) : {}; } catch { throw browserError("BAD_JSON", "The browser request is not valid JSON."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw browserError("BAD_REQUEST", "Send a JSON object.");
      const action = body.action === undefined ? "inspect" : String(body.action);
      const embedded = hasEmbeddedBrowser();
      if (WORKSPACE_ACTIONS.includes(action)) {
        if (!embedded) throw browserError("EMBEDDED_BROWSER_UNAVAILABLE", "PenEcho's embedded browser is only available in the PenEcho Desktop app.", 503);
        if (scope.workspace === false) throw browserError("EMBEDDED_BROWSER_OFF", "This run may not use PenEcho's embedded browser.", 403);
        const headerConv = typeof req.headers["x-penecho-conversation"] === "string" ? req.headers["x-penecho-conversation"].trim() : "";
        sendJson(res, 200, await workspace.dispatch(body, { scope, conversationId:headerConv, signal:controller.signal }));
      } else if (!ACTIONS.includes(action)) {
        throw browserError("BAD_ACTION", embedded ? "action must be inspect, close, status, help, or an embedded browser workspace action." : "action must be inspect, close, status, or help.");
      } else if (action === "status") sendJson(res, 200, engine.status());
      else if (action === "help") sendJson(res, 200, help({ embeddedBrowser:embedded && scope.workspace !== false }));
      else if (action === "close") {
        if (typeof body.sessionId !== "string" || !body.sessionId) throw browserError("BAD_SESSION", "close needs a sessionId.");
        sendJson(res, 200, { ok:true, closed:await engine.closeSession(body.sessionId, { scope }) });
      } else sendJson(res, 200, await engine.inspect(body, { scope, signal:controller.signal }));
    } catch (error) {
      if (!res.headersSent) sendJson(res, error.status || 500, { ok:false, error:error.status ? error.message : "The browser request failed.", code:error.code || "FAILED", ...(error.browserSteps ? { steps:error.browserSteps } : {}) });
      else res.destroy();
    } finally {
      req.removeListener("aborted", abortRequest);
      res.removeListener("close", abortRequest);
    }
    return true;
  }
  async function close() {
    if (closed) return;
    closed = true;
    withdraw();
    process.removeListener("exit", onExit);
    await Promise.allSettled([engine.close(), workspace.close()]);
  }
  return {
    handle, announce, withdraw, close, status:engine.status,
    issueScope, verifyToken, closeScopeSessions:engine.closeScopeSessions,
    token, proofKey, instanceId, homeFile, endpointFile, instanceFile, refused, engine, workspace, helperPath:BROWSER_HELPER_PATH,
  };
}

module.exports = { createBrowser, isLoopback, sameToken, readBody, help };
