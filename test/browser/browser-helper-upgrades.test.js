"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { execFile } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { test, after } = require("node:test");
const { createBrowser, help } = require("../../modules/browser/browser.js");
const {
  STEP_OPS,
  STEP_PARAMS,
  normalizeInput,
  requestPolicy,
  saveScreenshot,
  createBrowserEngine,
  ElectronAdapter,
} = require("../../modules/browser/browser-engine.js");
const AgentHelp = require("../../modules/projects/agent-help.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-browser-upgrades-")));
const closers = [];
let counter = 0;
let sharedLive = null;

after(async () => {
  for (const close of closers.splice(0).reverse()) await close().catch(() => {});
  fs.rmSync(temp, { recursive: true, force: true });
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
function pngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(1, 4).toString(), "PNG", `${filePath} must be a PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
function readPngPixel(filePath, px, py) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(1, 4).toString(), "PNG", `${filePath} must be a PNG`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bpp = buf[25] === 6 ? 4 : 3;
  const chunks = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    if (buf.subarray(off + 4, off + 8).toString("ascii") === "IDAT") chunks.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[srcOff + x];
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[dstOff - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[dstOff - stride + x - bpp] : 0;
      recon[dstOff + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 255;
    }
  }
  const x = Math.min(width - 1, Math.max(0, px));
  const y = Math.min(height - 1, Math.max(0, py));
  const i = y * stride + x * bpp;
  return { width, height, r: recon[i], g: recon[i + 1], b: recon[i + 2] };
}
async function raw(port, { method = "POST", headers = {}, body = "", route = "/api/browser" } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: route, method, headers: { "content-length": Buffer.byteLength(body), ...headers } },
      res => {
        let text = "";
        res.on("data", chunk => { text += chunk; });
        res.on("end", () => {
          let json = null;
          try { json = JSON.parse(text); } catch { /* Raw response. */ }
          resolve({ httpStatus: res.statusCode, status: res.statusCode, text, ...(json || {}) });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
async function setup({ live = false, engineOptions = {} } = {}) {
  const n = ++counter;
  const stateDirectory = path.join(temp, `state-${n}`);
  const home = path.join(temp, `home-${n}`);
  fs.mkdirSync(stateDirectory, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const browser = createBrowser({
    stateDirectory,
    home,
    browserFile: path.join(home, ".penecho", "browser.json"),
    engineOptions: {
      idleMs: 300,
      sessionTtlMs: 5000,
      ...(live ? {} : { inDesktopAppFn: () => false, browserPathFn: () => null }),
      ...engineOptions,
    },
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (await browser.handle(req, res, url)) return;
    res.writeHead(404);
    res.end();
  });
  await listen(server);
  const port = server.address().port;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await browser.close();
    await closeServer(server);
  };
  closers.push(close);
  const post = async (body, headers = {}) =>
    raw(port, {
      headers: { "content-type": "application/json", "x-penecho-token": browser.token, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { browser, server, port, stateDirectory, token: browser.token, post, close };
}
async function live() {
  if (!sharedLive) sharedLive = await setup({ live: true });
  return sharedLive;
}

const requireBrowserTests = process.env.PENECHO_REQUIRE_BROWSER_TESTS === "1";
const liveOptions = requireBrowserTests ? { timeout: 45000 } : { skip: "Run with PENECHO_REQUIRE_BROWSER_TESTS=1 for live Chromium checks" };

test("STEP_OPS, STEP_PARAMS, help() schemas (headless & embedded), and agent-help.js hints", () => {
  const expectedOps = ["click", "fill", "type", "select", "press", "hover", "scroll", "wait", "navigate", "viewport", "eval", "screenshot"];
  assert.deepEqual(STEP_OPS, expectedOps);
  assert.ok(STEP_PARAMS && typeof STEP_PARAMS === "object", "STEP_PARAMS must be exported");
  assert.deepEqual(Object.keys(STEP_PARAMS), expectedOps);
  assert.equal(STEP_PARAMS.click, "{selector | text, timeoutMs?}");
  assert.equal(STEP_PARAMS.hover, "{selector, timeoutMs?}");
  assert.equal(STEP_PARAMS.fill, "{selector, text | value, timeoutMs?}");
  assert.equal(STEP_PARAMS.type, "{selector, text | value, timeoutMs?}");
  assert.equal(STEP_PARAMS.select, "{selector, value, timeoutMs?}");
  assert.equal(STEP_PARAMS.press, "{key, selector?, timeoutMs?}");
  assert.equal(STEP_PARAMS.scroll, "{selector? | x?, y?, timeoutMs?}");
  assert.equal(STEP_PARAMS.wait, "{ms? | selector, timeoutMs?}");
  assert.equal(STEP_PARAMS.navigate, "{url, waitUntil?, timeoutMs?}");
  assert.equal(STEP_PARAMS.viewport, "{viewport | width, height}");
  assert.equal(STEP_PARAMS.eval, "{expression | code | js | script, timeoutMs?}");
  assert.equal(STEP_PARAMS.screenshot, "{name?, selector?, fullPage?, includeBase64?, timeoutMs?}");

  const headlessHelp = help({ embeddedBrowser: false });
  assert.equal(headlessHelp.ok, true);
  assert.deepEqual(headlessHelp.stepOps, expectedOps);
  assert.deepEqual(headlessHelp.stepParams, STEP_PARAMS);
  assert.equal(headlessHelp.screenshotParams, "{ boolean | { fullPage?, selector?, includeBase64?, tiles? } }");
  assert.ok(headlessHelp.multiCapture, "headless help must include multiCapture");
  assert.match(headlessHelp.multiCapture.viewports, /1440x900/);
  assert.match(headlessHelp.multiCapture.tiles, /maxHeight/);
  assert.match(headlessHelp.multiCapture.layoutCheck, /true/);
  assert.equal(typeof headlessHelp.sessions, "string", "headless help must document kept sessions");
  assert.match(headlessHelp.sessions, /120s/, "headless help must mention the 120s idle session TTL");
  assert.match(headlessHelp.sessions, /keepSession/, "headless help must mention keepSession");
  assert.match(headlessHelp.sessions, /sessionId/, "headless help must mention sessionId");
  assert.ok(Array.isArray(headlessHelp.examples) && headlessHelp.examples.length === 3, "headless help must include 3 copy-paste examples");
  assert.ok(headlessHelp.examples.some(ex => ex.includes("#") && ex.includes("wait") && ex.includes("eval")));
  assert.ok(headlessHelp.examples.some(ex => ex.includes("screenshot")));
  assert.ok(headlessHelp.examples.some(ex => ex.includes("viewports") && ex.includes("layoutCheck")));
  for (const key of ["fullPage", "viewports", "tiles"]) {
    assert.ok(headlessHelp.inputs.includes(key), `headless help inputs should include ${key}`);
  }

  const embeddedHelp = help({ embeddedBrowser: true });
  assert.equal(embeddedHelp.ok, true);
  assert.deepEqual(embeddedHelp.stepParams, STEP_PARAMS);
  assert.equal(embeddedHelp.screenshotParams, "{ boolean | { fullPage?, selector?, includeBase64?, tiles? } }");
  assert.ok(embeddedHelp.multiCapture);
  assert.equal(typeof embeddedHelp.sessions, "string", "embedded help must document kept sessions");
  assert.match(embeddedHelp.sessions, /120s/, "embedded help must mention the 120s idle session TTL");
  assert.ok(Array.isArray(embeddedHelp.examples) && embeddedHelp.examples.length === 3);
  const ws = require("../../modules/browser/browser-workspace.js");
  if (ws.UI_ONLY_ACTIONS instanceof Set) {
    for (const action of ws.UI_ONLY_ACTIONS) {
      assert.equal(embeddedHelp.workspaceActions.includes(action), false, `embedded help must omit UI-only action ${action}`);
    }
  }

  for (const embeddedBrowser of [false, true]) {
    const doc = AgentHelp.text({ embeddedBrowser });
    assert.match(doc, /#hash/);
    assert.match(doc, /\{"op":"screenshot"\}/);
    assert.match(doc, /viewports/);
    assert.match(doc, /tiles/);
    assert.match(doc, /"layoutCheck":true/);
  }
});

test("named validation errors identify rejected keys and list valid options", () => {
  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", steps: [{ op: "bogusOp" }] }),
    err => err.code === "BAD_STEP" && err.status === 400
      && err.message.includes('Step 1 has unsupported op "bogusOp"')
      && err.message.includes("Valid stepOps:")
      && err.message.includes("screenshot"),
  );

  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", steps: [{ op: "eval", snippet: "1+1" }] }),
    err => err.code === "BAD_STEP" && err.status === 400
      && err.message.includes('Step 1 ("eval") has unknown option "snippet"')
      && err.message.includes('Valid options for "eval":')
      && err.message.includes("expression")
      && err.message.includes("code")
      && err.message.includes("js")
      && err.message.includes("script"),
  );

  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", steps: [{ op: "click", url: "http://127.0.0.1/" }] }),
    err => err.code === "BAD_STEP" && err.status === 400
      && err.message.includes('Step 1 ("click") has unknown option "url"')
      && err.message.includes("selector")
      && err.message.includes("text"),
  );

  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", width: 1200 }),
    err => err.code === "BAD_ARGUMENT" && err.status === 400
      && err.message.includes('The browser request has unknown option "width"')
      && err.message.includes("Valid options:")
      && err.message.includes("fullPage")
      && err.message.includes("viewports")
      && err.message.includes("tiles"),
  );

  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", screenshot: { quality: 80 } }),
    err => err.code === "BAD_ARGUMENT" && err.status === 400
      && err.message === 'screenshot has unknown option "quality". Valid options: fullPage, selector, includeBase64, tiles.',
  );

  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", tiles: { badOpt: true } }),
    err => err.code === "BAD_ARGUMENT" && err.status === 400 && err.message.includes('"badOpt"'),
  );

  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", viewports: [] }),
    err => err.code === "BAD_VIEWPORT" && err.status === 400,
  );
  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", viewports: Array.from({ length: 9 }, () => "800x600") }),
    err => err.code === "BAD_VIEWPORT" && err.status === 400,
  );
});

test('url:"file://..." hints to use "file", and file#hash resolves local files while preserving #hash and scope checks', async () => {
  assert.throws(
    () => normalizeInput({ url: "file:///tmp/demo.html" }),
    err => err.code === "BAD_URL" && err.status === 403
      && /HTTP\(S\)/.test(err.message)
      && /"file"/.test(err.message),
  );
  // Other non-HTTP(S) schemes keep the generic HTTP(S) error without the file hint.
  assert.throws(
    () => normalizeInput({ url: "javascript:alert(1)" }),
    err => err.code === "BAD_URL" && err.status === 403 && !/"file"/.test(err.message),
  );

  const dir = path.join(temp, "file-hash-case");
  const allowedDir = path.join(dir, "allowed");
  const outsideDir = path.join(dir, "outside");
  const hashDir = path.join(allowedDir, "dir#1");
  fs.mkdirSync(hashDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  const page = path.join(allowedDir, "page.html");
  const hashNamePage = path.join(allowedDir, "report#1.html");
  const nestedHashDirPage = path.join(hashDir, "index.html");
  const outsidePage = path.join(outsideDir, "secret.html");
  for (const f of [page, hashNamePage, nestedHashDirPage, outsidePage]) fs.writeFileSync(f, "<h1>hi</h1>");

  // Basic file#hash and nested path/query fragments.
  const withTab = normalizeInput({ file: `${page}#tab` });
  assert.equal(withTab.source.kind, "file");
  assert.equal(withTab.source.file, page);
  assert.equal(withTab.source.root, allowedDir);
  assert.ok(withTab.source.url.startsWith("file://") && withTab.source.url.endsWith("/page.html#tab"), withTab.source.url);
  assert.equal(await requestPolicy(withTab)(withTab.source.url), true);

  const withDeepHash = normalizeInput({ file: `${page}#section/sub?a=1#b` });
  assert.equal(withDeepHash.source.file, page);
  assert.ok(withDeepHash.source.url.endsWith("/page.html#section/sub?a=1#b"), withDeepHash.source.url);

  // Literal "#" in a filename or parent directory still works, with or without a trailing #hash.
  const literalFile = normalizeInput({ file: hashNamePage });
  assert.equal(literalFile.source.file, hashNamePage);
  assert.ok(literalFile.source.url.endsWith("/report%231.html"), literalFile.source.url);

  const dirWithHashAndFragment = normalizeInput({ file: `${nestedHashDirPage}#view-2` });
  assert.equal(dirWithHashAndFragment.source.file, nestedHashDirPage);
  assert.ok(dirWithHashAndFragment.source.url.endsWith("/dir%231/index.html#view-2"), dirWithHashAndFragment.source.url);

  // Scoped runs allow in-scope file#hash (even when the hash contains "..") and block out-of-scope file#hash.
  const scope = { roots: [allowedDir] };
  const scopedOk = normalizeInput({ file: `${page}#../../outside/secret.html` }, { scope });
  assert.equal(scopedOk.source.file, page);
  assert.ok(scopedOk.source.url.endsWith("/page.html#../../outside/secret.html"), scopedOk.source.url);

  assert.throws(
    () => normalizeInput({ file: `${outsidePage}#tab` }, { scope }),
    err => err.code === "PATH_OUTSIDE_SCOPE" && err.status === 403,
  );

  // Missing file with #hash still returns 404 BAD_FILE.
  assert.throws(
    () => normalizeInput({ file: `${path.join(allowedDir, "missing.html")}#tab` }, { scope }),
    err => err.code === "BAD_FILE" && err.status === 404,
  );
});

test("normalization preserves #hash, wait.selector, step.timeoutMs, forgiving aliases, fullPage, viewports, and tiles", () => {
  const hashed = normalizeInput({ url: "http://127.0.0.1:3889/projects.html#p1/line/demo" });
  assert.equal(hashed.source.url, "http://127.0.0.1:3889/projects.html#p1/line/demo");
  assert.equal(hashed.source.loopback, true);

  assert.throws(() => normalizeInput({ url: "http://user:pass@127.0.0.1:3889/#hash" }), err => err.code === "BAD_URL" && err.status === 403);

  const waited = normalizeInput({
    html: "<p>x</p>",
    steps: [
      { op: "wait", selector: "#late", timeoutMs: 1500 },
      { op: "wait", selector: "#late2", ms: 2000 },
      { op: "wait", ms: 300 },
      { op: "wait" },
    ],
  });
  assert.deepEqual(waited.steps[0], { op: "wait", selector: "#late", timeoutMs: 1500 });
  assert.deepEqual(waited.steps[1], { op: "wait", selector: "#late2", timeoutMs: 2000 });
  assert.deepEqual(waited.steps[2], { op: "wait", ms: 300 });
  assert.deepEqual(waited.steps[3], { op: "wait", ms: 250 });

  const aliased = normalizeInput({
    html: "<p>x</p>",
    fullPage: true,
    steps: [
      { op: "eval", code: "1+1" },
      { op: "eval", js: "2+2" },
      { op: "eval", script: "3+3" },
      { op: "eval", expression: "4+4", timeoutMs: 1200 },
      { op: "click", text: "  Save  " },
      { op: "navigate", url: "http://127.0.0.1:3000/#a", waitUntil: "domcontentloaded", timeoutMs: 3000 },
      { op: "screenshot", name: "after-open", fullPage: true, includeBase64: true, timeoutMs: 4000 },
    ],
  });
  assert.equal(aliased.screenshot.fullPage, true);
  assert.equal(aliased.steps[0].expression, "1+1");
  assert.equal(aliased.steps[1].expression, "2+2");
  assert.equal(aliased.steps[2].expression, "3+3");
  assert.equal(aliased.steps[3].expression, "4+4");
  assert.equal(aliased.steps[3].timeoutMs, 1200);
  assert.equal(aliased.steps[4].text, "Save");
  assert.equal(aliased.steps[5].waitUntil, "domcontentloaded");
  assert.equal(aliased.steps[5].timeoutMs, 3000);
  assert.deepEqual(aliased.steps[6], { op: "screenshot", name: "after-open", fullPage: true, includeBase64: true, timeoutMs: 4000 });

  // Top-level fullPage respects screenshot:false and explicit screenshot.fullPage:false
  const offShot = normalizeInput({ html: "<p>x</p>", fullPage: true, screenshot: false });
  assert.equal(offShot.screenshot.enabled, false);
  const explicitFalse = normalizeInput({ html: "<p>x</p>", fullPage: true, screenshot: { fullPage: false } });
  assert.equal(explicitFalse.screenshot.fullPage, false);

  // Click validation when neither selector nor non-empty text is provided
  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", steps: [{ op: "click" }] }),
    err => err.code === "BAD_STEP" && err.message === "click needs a non-empty CSS selector or text string.",
  );
  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", steps: [{ op: "click", text: "   " }] }),
    err => err.code === "BAD_STEP" && err.message === "click needs a non-empty CSS selector or text string.",
  );
  assert.throws(
    () => normalizeInput({ html: "<p>x</p>", steps: [{ op: "click", text: "x".repeat(501) }] }),
    err => err.code === "BAD_STEP" && err.message === "click needs a non-empty CSS selector or text string.",
  );

  // Viewports and tiles normalization
  const batched = normalizeInput({
    html: "<p>x</p>",
    viewports: ["1440x900", { width: 390, height: 844, name: "mobile" }],
    tiles: { maxHeight: 400, overlap: 300, selector: "#lpScroll" },
  });
  assert.deepEqual(batched.viewports, [
    { name: "1440x900", width: 1440, height: 900 },
    { name: "mobile", width: 390, height: 844 },
  ]);
  assert.deepEqual(batched.tiles, { maxHeight: 400, overlap: 200, selector: "#lpScroll" });

  const nestedTiles = normalizeInput({ html: "<p>x</p>", screenshot: { tiles: true } });
  assert.deepEqual(nestedTiles.tiles, { maxHeight: 900, overlap: 0, selector: "" });
});

test("issueScope signs conversationId and verifyToken extracts it cleanly", async () => {
  const t = await setup();
  const tok = t.browser.issueScope({ roots: [temp], workId: "proj/line/work-1", conversationId: "proj/line-42" });
  const verified = t.browser.verifyToken(tok);
  assert.equal(verified.kind, "scoped");
  assert.equal(verified.workId, "proj/line/work-1");
  assert.equal(verified.conversationId, "proj/line-42");

  const tokNoConv = t.browser.issueScope({ roots: [temp], workId: "proj/line/work-2" });
  const verifiedNoConv = t.browser.verifyToken(tokNoConv);
  assert.equal(verifiedNoConv.conversationId, "");

  // Tampering with payload breaks HMAC verification
  const parts = tok.split(".");
  const data = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  data.c = "proj/other-line";
  const forged = `v1.${Buffer.from(JSON.stringify(data)).toString("base64url")}.${parts[2]}`;
  assert.equal(t.browser.verifyToken(forged), null);
  await t.close();
});

test("saveScreenshot sanitizes optional prefix and prunes named/viewport/tile PNGs under MAX_SHOT_FILES", () => {
  const shotState = path.join(temp, "shot-retention");
  const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

  const named = saveScreenshot(shotState, pngBytes, { prefix: "after-open" });
  assert.match(path.basename(named), /^after-open-[a-f0-9]{8}\.png$/i);

  const sanitized = saveScreenshot(shotState, pngBytes, { prefix: "../../evil! path/name" });
  assert.equal(path.dirname(sanitized), path.join(shotState, "browser-shots"));
  assert.doesNotMatch(path.basename(sanitized), /\.\.|\/|\\/);

  // Seed 110 old named/tile/viewport PNGs older than freshGraceMs (60s)
  const dir = path.join(shotState, "browser-shots");
  const oldDate = new Date(Date.now() - 120000);
  for (let i = 0; i < 110; i++) {
    const file = path.join(dir, `tile-${i}-deadbeef.png`);
    fs.writeFileSync(file, pngBytes);
    fs.utimesSync(file, oldDate, oldDate);
  }
  const latest = saveScreenshot(shotState, pngBytes, { prefix: "vp-1440x900" });
  assert.ok(fs.existsSync(latest));
  const remaining = fs.readdirSync(dir).filter(f => f.endsWith(".png"));
  assert.ok(remaining.length <= 100, `expected <=100 PNGs after pruning, got ${remaining.length}`);
});

test("ElectronAdapter.capture uses CDP debugger without resizing window, preserves scroll, and detaches cleanly", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const resizeLog = [];
  const cdpLog = [];
  const attachLog = [];
  let attached = false;
  let scrollX = 0;
  let scrollY = 1200;
  let shouldFail = false;

  const fakeWin = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    setContentSize(w, h) { resizeLog.push([w, h]); },
    destroy() {},
    webContents: {
      id: 1,
      isDestroyed: () => false,
      debugger: {
        isAttached: () => attached,
        attach(ver) { attachLog.push(["attach", ver]); attached = true; },
        detach() { attachLog.push(["detach"]); attached = false; },
        async sendCommand(method, params) {
          cdpLog.push({ method, params });
          if (shouldFail) throw new Error("cdp boom");
          if (method === "Page.getLayoutMetrics") {
            return { cssContentSize: { width: 800, height: 1800 } };
          }
          // Simulate Blink captureBeyondViewport mutating scrollY
          scrollY = 19;
          return { data: png.toString("base64") };
        },
      },
      async executeJavaScript(expr) {
        if (expr.includes("window.scrollX||0") && expr.startsWith("({x:")) return { x: scrollX, y: scrollY };
        const restoreMatch = expr.match(/tx=(\d+),ty=(\d+)/);
        if (restoreMatch) {
          scrollX = Number(restoreMatch[1]);
          scrollY = Number(restoreMatch[2]);
          return true;
        }
        if (expr.includes("document.querySelector")) {
          return { x: 10, y: 1500, width: 300, height: 200 };
        }
        return true;
      },
      async capturePage() {
        throw new Error("capturePage should not be called when CDP debugger handles clip/selector/fullPage");
      },
    },
  });
  const fakeElectron = { app: { isReady: () => true }, BrowserWindow: class {}, session: { fromPartition: () => ({}) } };
  const adapter = new ElectronAdapter({ stateDirectory: path.join(temp, "el-cdp"), electronModule: fakeElectron });
  const context = { handle: { win: fakeWin, contents: fakeWin.webContents }, viewport: { width: 800, height: 600 } };

  // 1. Clip well beyond 8192px does NOT resize window, attaches/detaches cleanly, and restores scrollY
  const bytes = await adapter.capture(context, { clip: { x: 0, y: 10500, width: 800, height: 900 } }, 5000);
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  assert.equal(resizeLog.length, 0, "must never grow BrowserWindow for clips");
  assert.deepEqual(attachLog, [["attach", "1.3"], ["detach"]]);
  assert.equal(attached, false);
  assert.equal(scrollY, 1200, "scrollY restored after CDP captureBeyondViewport");
  assert.deepEqual(cdpLog[0], {
    method: "Page.captureScreenshot",
    params: { format: "png", fromSurface: true, captureBeyondViewport: true, clip: { x: 0, y: 10500, width: 800, height: 900, scale: 1 } },
  });

  // 2. Below-the-fold selector uses document coordinates via CDP without resizing
  cdpLog.length = 0;
  attachLog.length = 0;
  const selBytes = await adapter.capture(context, { selector: "#box" }, 5000);
  assert.equal(selBytes.subarray(1, 4).toString(), "PNG");
  assert.equal(resizeLog.length, 0);
  assert.deepEqual(cdpLog[0].params.clip, { x: 10, y: 1500, width: 300, height: 200, scale: 1 });
  assert.equal(scrollY, 1200);

  // 3. fullPage uses Page.getLayoutMetrics + Page.captureScreenshot without resizing
  cdpLog.length = 0;
  const fpBytes = await adapter.capture(context, { fullPage: true }, 5000);
  assert.equal(fpBytes.subarray(1, 4).toString(), "PNG");
  assert.equal(resizeLog.length, 0);
  assert.equal(cdpLog[0].method, "Page.getLayoutMetrics");
  assert.deepEqual(cdpLog[1].params.clip, { x: 0, y: 0, width: 800, height: 1800, scale: 1 });

  // 4. Already-attached debugger is neither re-attached nor detached
  attached = true;
  attachLog.length = 0;
  await adapter.capture(context, { clip: { x: 0, y: 600, width: 800, height: 600 } }, 5000);
  assert.deepEqual(attachLog, []);
  assert.equal(attached, true);
  attached = false;

  // 5. CDP sendCommand error detaches cleanly, restores scroll, and throws structured SCREENSHOT_FAILED (500)
  attachLog.length = 0;
  shouldFail = true;
  await assert.rejects(
    adapter.capture(context, { clip: { x: 0, y: 9000, width: 800, height: 600 } }, 5000),
    err => err.code === "SCREENSHOT_FAILED" && err.status === 500 && /cdp boom/.test(err.message),
  );
  assert.deepEqual(attachLog, [["attach", "1.3"], ["detach"]]);
  assert.equal(attached, false);
  assert.equal(scrollY, 1200);
  assert.equal(resizeLog.length, 0);
});

test("ElectronAdapter.capture fallback (without debugger) scrolls, clamps viewport rect, never resizes, and restores scroll", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const resizeLog = [];
  const captureLog = [];
  const evalLog = [];
  let scrollX = 0;
  let scrollY = 500;
  let shouldFail = false;
  let scrolledIntoView = false;

  const fakeWin = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    setContentSize(w, h) { resizeLog.push([w, h]); },
    destroy() {},
    webContents: {
      id: 2,
      isDestroyed: () => false,
      // Debugger attach fails -> forces scroll-and-capturePage fallback
      debugger: {
        isAttached: () => false,
        attach() { throw new Error("debugger busy"); },
        detach() {},
        async sendCommand() { throw new Error("unused"); },
      },
      async executeJavaScript(expr) {
        evalLog.push(expr);
        if (expr.startsWith("({x:window.scrollX")) return { x: scrollX, y: scrollY };
        const directScroll = expr.match(/window\.scrollTo\(\{left:(\d+),top:(\d+),behavior:"instant"\}\)/);
        if (directScroll && !expr.includes("tx=")) {
          // Simulate document max scrollY of 9000 (viewport 800x600)
          scrollX = Math.min(Number(directScroll[1]), 0);
          scrollY = Math.min(Number(directScroll[2]), 9000);
          return true;
        }
        const restoreMatch = expr.match(/tx=(\d+),ty=(\d+)/);
        if (restoreMatch) {
          scrollX = Number(restoreMatch[1]);
          scrollY = Number(restoreMatch[2]);
          return true;
        }
        if (expr.includes("scrollX:window.scrollX")) {
          return { scrollX, scrollY, innerWidth: 800, innerHeight: 600 };
        }
        if (expr.includes("scrollIntoView")) {
          scrolledIntoView = true;
          scrollY = 1400;
          return true;
        }
        if (expr.includes("getBoundingClientRect")) {
          return { x: 20, y: 100, width: 300, height: 200, innerWidth: 800, innerHeight: 600 };
        }
        return true;
      },
      async capturePage(rect) {
        captureLog.push(rect);
        if (shouldFail) throw new Error("capture boom");
        return { isEmpty: () => false, toPNG: () => png };
      },
    },
  });
  const fakeElectron = { app: { isReady: () => true }, BrowserWindow: class {}, session: { fromPartition: () => ({}) } };
  const adapter = new ElectronAdapter({ stateDirectory: path.join(temp, "el-fallback"), electronModule: fakeElectron });
  const context = { handle: { win: fakeWin, contents: fakeWin.webContents }, viewport: { width: 800, height: 600 } };

  // Clip at y=9200 (document max scroll 9000) -> viewport-relative y=200, clamped height=400; no resize; scroll restored to 500
  const bytes = await adapter.capture(context, { clip: { x: 0, y: 9200, width: 800, height: 500 } }, 5000);
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  assert.equal(resizeLog.length, 0, "fallback must never resize window");
  assert.deepEqual(captureLog[0], { x: 0, y: 200, width: 800, height: 400 });
  assert.equal(scrollY, 500, "original scrollY restored after fallback clip capture");

  // Selector fallback scrolls into view before measuring and restores scroll
  captureLog.length = 0;
  await adapter.capture(context, { selector: "#below" }, 5000);
  assert.equal(scrolledIntoView, true, "fallback selector must call scrollIntoView before capture");
  assert.deepEqual(captureLog[0], { x: 20, y: 100, width: 300, height: 200 });
  assert.equal(scrollY, 500, "original scrollY restored after fallback selector capture");
  assert.equal(resizeLog.length, 0);

  // Restores scroll and wraps error cleanly on capturePage failure
  shouldFail = true;
  await assert.rejects(
    adapter.capture(context, { clip: { x: 0, y: 1200, width: 800, height: 400 } }, 5000),
    err => err.code === "SCREENSHOT_FAILED" && err.status === 500 && /capture boom/.test(err.message),
  );
  assert.equal(scrollY, 500);
  assert.equal(resizeLog.length, 0);
});

test("live Chromium: #hash preserved, wait.selector matches & times out 504, eval aliases, click.text, fullPage, step screenshot", liveOptions, async () => {
  const t = await live();
  const app = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
      <head><title>Upgrade Test</title><style>body{margin:0;height:1800px;font-family:sans-serif;}</style></head>
      <body>
        <div id="hashOut"></div>
        <button id="saveBtn" onclick="document.getElementById('status').textContent='saved'">Save</button>
        <a id="moreLink" href="#details" onclick="event.preventDefault();document.getElementById('status').textContent='details'">Open Project Details</a>
        <div id="leafWrap"><span id="leafItem" onclick="document.getElementById('status').textContent='leaf'">Exact Leaf</span></div>
        <div id="status">idle</div>
        <script>
          document.getElementById("hashOut").textContent = "HASH=" + location.hash;
          setTimeout(() => {
            const el = document.createElement("div");
            el.id = "late";
            el.textContent = "arrived";
            document.body.appendChild(el);
          }, 180);
        </script>
      </body>
      </html>`);
  });
  await listen(app);
  closers.push(() => closeServer(app));
  const baseUrl = `http://127.0.0.1:${app.address().port}`;

  const res = await t.post({
    url: `${baseUrl}/projects.html#p1/line/demo`,
    viewport: "800x500",
    fullPage: true,
    steps: [
      { op: "wait", selector: "#late", timeoutMs: 2000 },
      { op: "eval", code: "location.hash" },
      { op: "eval", js: "document.getElementById('late').textContent" },
      { op: "click", text: "Save" },
      { op: "screenshot", name: "after-save", includeBase64: true },
      { op: "click", text: "project details" },
      { op: "eval", script: "document.getElementById('status').textContent" },
      { op: "click", text: "Exact Leaf" },
      { op: "eval", expression: "document.getElementById('status').textContent" },
    ],
  });
  assert.equal(res.httpStatus, 200, res.error);
  assert.equal(res.ok, true);
  assert.match(res.url, /#p1\/line\/demo$/);
  assert.match(res.text, /HASH=#p1\/line\/demo/);
  assert.deepEqual(res.steps[0].result, { selector: "#late", matched: true });
  assert.equal(res.steps[1].result, "#p1/line/demo");
  assert.equal(res.steps[2].result, "arrived");
  assert.deepEqual(res.steps[3].result, { text: "Save", tag: "button" });
  assert.equal(res.steps[4].result.name, "after-save");
  assert.ok(fs.existsSync(res.steps[4].result.png));
  assert.deepEqual(res.steps[4].result.viewport, { width: 800, height: 500 });
  assert.equal(Buffer.from(res.steps[4].result.pngBase64, "base64").subarray(1, 4).toString(), "PNG");
  assert.deepEqual(res.steps[5].result, { text: "project details", tag: "a" });
  assert.equal(res.steps[6].result, "details");
  assert.deepEqual(res.steps[7].result, { text: "Exact Leaf", tag: "span" });
  assert.equal(res.steps[8].result, "leaf");

  assert.ok(Array.isArray(res.stepScreenshots) && res.stepScreenshots.length === 1);
  assert.equal(res.stepScreenshots[0].name, "after-save");
  assert.equal(res.stepScreenshots[0].png, res.steps[4].result.png);
  assert.deepEqual(res.stepScreenshots[0].viewport, { width: 800, height: 500 });

  // Top-level fullPage:true captured full 1800px document height
  const dims = pngDimensions(res.png);
  assert.ok(dims.height >= 1700, `expected fullPage height >=1700, got ${dims.height}`);

  // Absent wait.selector fails with 504 WAIT_FAILED
  const waitMiss = await t.post({
    url: `${baseUrl}/`,
    steps: [{ op: "wait", selector: "#never-exists", timeoutMs: 350 }],
    screenshot: false,
  });
  assert.equal(waitMiss.httpStatus, 504);
  assert.equal(waitMiss.code, "WAIT_FAILED");

  // Missing click.text fails with 404 NOT_FOUND
  const clickMiss = await t.post({
    url: `${baseUrl}/`,
    steps: [{ op: "click", text: "Nonexistent Button" }],
    screenshot: false,
  });
  assert.equal(clickMiss.httpStatus, 404);
  assert.equal(clickMiss.code, "NOT_FOUND");
  assert.match(clickMiss.error, /Nonexistent Button/);

  // Local file#hash opens the file and preserves location.hash in live Chromium.
  const localDir = path.join(temp, "live-file-hash");
  fs.mkdirSync(localDir, { recursive: true });
  const localPage = path.join(localDir, "demo.html");
  fs.writeFileSync(localPage, `<!doctype html><html><body><div id="h"></div><script>document.getElementById("h").textContent="FILE_HASH="+location.hash;</script></body></html>`);
  const fileHashRes = await t.post({
    file: `${localPage}#tab/demo`,
    steps: [{ op: "eval", code: "location.hash" }],
    screenshot: false,
  });
  assert.equal(fileHashRes.httpStatus, 200, fileHashRes.error);
  assert.equal(fileHashRes.ok, true);
  assert.match(fileHashRes.text, /FILE_HASH=#tab\/demo/);
  assert.equal(fileHashRes.steps[0].result, "#tab/demo");
});

test("live Chromium: multi-viewport batching with layoutCheck:true, viewport restore on keepSession, and document/inner-container tiles", liveOptions, async () => {
  const t = await live();
  const app = http.createServer((req, res) => {
    if (req.url === "/very-tall") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="margin:0;height:6000px;background:linear-gradient(#f00,#00f)">Tall</body></html>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
      <head>
        <title>Multi Capture</title>
        <style>
          body { margin: 0; font-family: sans-serif; }
          .wide { width: 900px; height: 60px; background: #eee; }
          .band { height: 420px; border-bottom: 4px solid #333; box-sizing: border-box; padding: 16px; }
          #lpScroll { width: 320px; height: 220px; overflow-y: auto; border: 2px solid #222; }
          .inner-item { height: 220px; padding: 12px; box-sizing: border-box; }
        </style>
      </head>
      <body>
        <div class="wide">Wide content causing overflow at 390px</div>
        <div id="lpScroll">
          <div class="inner-item" style="background:#fde68a">Inner 1</div>
          <div class="inner-item" style="background:#bfdbfe">Inner 2</div>
          <div class="inner-item" style="background:#bbf7d0">Inner 3</div>
        </div>
        <div class="band" style="background:#fee2e2">Band 1</div>
        <div class="band" style="background:#dcfce7">Band 2</div>
        <div class="band" style="background:#dbeafe">Band 3</div>
      </body>
      </html>`);
  });
  await listen(app);
  closers.push(() => closeServer(app));
  const baseUrl = `http://127.0.0.1:${app.address().port}`;

  // 1. Multi-viewport + document tiles + layoutCheck:true + keepSession viewport restore
  const vpRes = await t.post({
    url: `${baseUrl}/`,
    viewport: "1000x700",
    viewports: ["1440x900", { width: 390, height: 844, name: "mobile" }],
    tiles: { maxHeight: 500, overlap: 50 },
    layoutCheck: true,
    keepSession: true,
  });
  assert.equal(vpRes.httpStatus, 200, vpRes.error);
  assert.ok(Array.isArray(vpRes.viewports) && vpRes.viewports.length === 2);
  assert.equal(vpRes.viewports[0].name, "1440x900");
  assert.deepEqual(vpRes.viewports[0].viewport, { width: 1440, height: 900 });
  assert.equal(vpRes.viewports[1].name, "mobile");
  assert.deepEqual(vpRes.viewports[1].viewport, { width: 390, height: 844 });
  assert.equal(vpRes.png, vpRes.viewports[0].png, "top-level png mirrors viewports[0].png");
  assert.deepEqual(vpRes.layoutChecks, vpRes.viewports[0].layoutChecks);
  assert.equal(pngDimensions(vpRes.viewports[0].png).width, 1440);
  assert.equal(pngDimensions(vpRes.viewports[1].png).width, 390);
  assert.ok(vpRes.viewports[0].tiles.length >= 2, "document tiles captured per viewport");
  assert.ok(vpRes.viewports[1].layoutChecks.some(c => c.kind === "page-overflow"), `expected page-overflow on 390px mobile, got ${JSON.stringify(vpRes.viewports[1].layoutChecks)}`);

  // Verify kept session restored pre-batch viewport (1000x700)
  const follow = await t.post({
    sessionId: vpRes.sessionId,
    steps: [{ op: "eval", code: "({w:innerWidth,h:innerHeight})" }],
    screenshot: false,
  });
  assert.equal(follow.httpStatus, 200, follow.error);
  assert.deepEqual(follow.viewport, { width: 1000, height: 700 });
  const innerSize = JSON.parse(follow.steps[0].result);
  assert.deepEqual(innerSize, { w: 1000, h: 700 });
  await t.post({ action: "close", sessionId: vpRes.sessionId });

  // 2. Inner scroll container tiles & scrollTop restoration
  const innerRes = await t.post({
    url: `${baseUrl}/`,
    viewport: "900x700",
    steps: [{ op: "eval", code: "document.getElementById('lpScroll').scrollTop = 45" }],
    tiles: { maxHeight: 300, selector: "#lpScroll" },
    keepSession: true,
  });
  assert.equal(innerRes.httpStatus, 200, innerRes.error);
  assert.ok(Array.isArray(innerRes.tiles) && innerRes.tiles.length >= 3, `expected >=3 inner scroll tiles, got ${innerRes.tiles?.length}`);
  assert.equal(innerRes.tiles[0].selector, "#lpScroll");
  assert.equal(innerRes.tiles[0].y, 0);
  assert.ok(innerRes.tiles[1].y > 0);
  for (const tile of innerRes.tiles) assert.ok(fs.existsSync(tile.png));
  // Verify original scrollTop (45) was restored
  const afterScroll = await t.post({
    sessionId: innerRes.sessionId,
    steps: [{ op: "eval", code: "document.getElementById('lpScroll').scrollTop" }],
    screenshot: false,
  });
  assert.equal(afterScroll.steps[0].result, 45);
  await t.post({ action: "close", sessionId: innerRes.sessionId });

  // 3. Tall page tiling caps at MAX_TILES (12) and sets tilesTruncated: true
  const tallRes = await t.post({
    url: `${baseUrl}/very-tall`,
    viewport: "600x400",
    tiles: { maxHeight: 300, overlap: 0 },
    screenshot: false,
  });
  assert.equal(tallRes.httpStatus, 200, tallRes.error);
  assert.equal(tallRes.tiles.length, 12);
  assert.equal(tallRes.tilesTruncated, true);
  assert.equal(tallRes.tiles[0].index, 0);
  assert.equal(tallRes.tiles[11].index, 11);
});

test("live Chromium [P1/P2/P3]: inner-container tiles clip to maxHeight with overlap and instant smooth scroll, sessionId viewports restore, one-shot viewport matches png, and click.text works on SVG", liveOptions, async () => {
  const t = await live();
  const app = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (req.url === "/tall-box") {
      const bands = Array.from({ length: 10 }, (_, i) => {
        const bg = i === 0 ? "#ff0000" : i === 9 ? "#0000ff" : i % 2 ? "#00ff00" : "#ffff00";
        return `<div style="height:800px;background:${bg};box-sizing:border-box;padding:16px">Section ${i}</div>`;
      }).join("");
      res.end(`<!doctype html><html><body style="margin:0"><div id="tallBox" style="width:320px;height:800px;overflow-y:auto">${bands}</div></body></html>`);
      return;
    }
    if (req.url === "/clipped-overlap-box") {
      res.end(`<!doctype html><html><body style="margin:0">
        <div id="clippedBox" style="width:320px;height:800px;overflow-y:auto">
          <div style="height:350px;background:#ff0000"></div>
          <div style="height:50px;background:#ffff00"></div>
          <div style="height:300px;background:#00ff00"></div>
          <div style="height:50px;background:#00ffff"></div>
          <div style="height:250px;background:#0000ff"></div>
        </div>
      </body></html>`);
      return;
    }
    if (req.url === "/smooth-box") {
      res.end(`<!doctype html><html><body style="margin:0">
        <div id="smoothBox" style="width:300px;height:300px;overflow-y:auto;scroll-behavior:smooth">
          <div style="height:300px;background:#ff0000">Red</div>
          <div style="height:300px;background:#00ff00">Green</div>
          <div style="height:300px;background:#0000ff">Blue</div>
        </div>
      </body></html>`);
      return;
    }
    res.end(`<!doctype html><html><body style="margin:0">
      <svg width="180" height="50">
        <g id="svgGroup" onclick="window.__svgClicked = (window.__svgClicked || 0) + 1">
          <rect width="180" height="50" fill="#e2e8f0" />
          <text x="16" y="30" font-size="16" fill="#111">SVG Action</text>
        </g>
      </svg>
    </body></html>`);
  });
  await listen(app);
  closers.push(() => closeServer(app));
  const baseUrl = `http://127.0.0.1:${app.address().port}`;

  // 1a. P1 (#12): 800px container with 8000px content + maxHeight:400 clips each strip to 400px, steps by 400px, and marks tilesTruncated at MAX_TILES
  const tallBoxClipped = await t.post({
    url: `${baseUrl}/tall-box`,
    viewport: "900x900",
    tiles: { maxHeight: 400, selector: "#tallBox" },
    screenshot: false,
  });
  assert.equal(tallBoxClipped.httpStatus, 200, tallBoxClipped.error);
  assert.equal(tallBoxClipped.tiles.length, 12, `expected 12 clipped tiles for 8000px / 400px, got ${tallBoxClipped.tiles.length}`);
  assert.equal(tallBoxClipped.tilesTruncated, true, "8000px at maxHeight:400 exceeds MAX_TILES (12) and must set tilesTruncated");
  assert.deepEqual(tallBoxClipped.tiles.map(tile => tile.y), [0, 400, 800, 1200, 1600, 2000, 2400, 2800, 3200, 3600, 4000, 4400]);
  for (const tile of tallBoxClipped.tiles) {
    assert.equal(tile.height, 400);
    assert.deepEqual(pngDimensions(tile.png), { width: 320, height: 400 });
  }
  assert.deepEqual(readPngPixel(tallBoxClipped.tiles[0].png, 100, 200), { width: 320, height: 400, r: 255, g: 0, b: 0 });
  assert.deepEqual(readPngPixel(tallBoxClipped.tiles[1].png, 100, 200), { width: 320, height: 400, r: 255, g: 0, b: 0 });
  assert.deepEqual(readPngPixel(tallBoxClipped.tiles[2].png, 100, 200), { width: 320, height: 400, r: 0, g: 255, b: 0 });
  assert.deepEqual(readPngPixel(tallBoxClipped.tiles[4].png, 100, 200), { width: 320, height: 400, r: 255, g: 255, b: 0 });

  // 1b. P1 (#12): 800px container with 8000px content + maxHeight:800 covers all 8000px in 10 non-duplicated 800px tiles (no truncation)
  const tallBoxFull = await t.post({
    url: `${baseUrl}/tall-box`,
    viewport: "900x900",
    tiles: { maxHeight: 800, selector: "#tallBox" },
    screenshot: false,
  });
  assert.equal(tallBoxFull.httpStatus, 200, tallBoxFull.error);
  assert.equal(tallBoxFull.tiles.length, 10, `expected 10 tiles for 8000px / 800px box, got ${tallBoxFull.tiles.length}`);
  assert.equal(tallBoxFull.tilesTruncated, undefined, "8000px in 800px container at maxHeight:800 must not truncate");
  assert.deepEqual(tallBoxFull.tiles.map(tile => tile.y), [0, 800, 1600, 2400, 3200, 4000, 4800, 5600, 6400, 7200]);
  assert.deepEqual(readPngPixel(tallBoxFull.tiles[0].png, 100, 400), { width: 320, height: 800, r: 255, g: 0, b: 0 });
  assert.deepEqual(readPngPixel(tallBoxFull.tiles[9].png, 100, 400), { width: 320, height: 800, r: 0, g: 0, b: 255 });

  // 1c. P1 (#12): 800px container with 1000px content + maxHeight:400, overlap:50 advances by 350px and clips tail past maxScrollTop
  const clippedOverlap = await t.post({
    url: `${baseUrl}/clipped-overlap-box`,
    viewport: "900x900",
    tiles: { maxHeight: 400, overlap: 50, selector: "#clippedBox" },
    screenshot: false,
  });
  assert.equal(clippedOverlap.httpStatus, 200, clippedOverlap.error);
  assert.equal(clippedOverlap.tilesTruncated, undefined);
  assert.equal(clippedOverlap.tiles.length, 3);
  assert.deepEqual(clippedOverlap.tiles.map(tile => ({ y: tile.y, height: tile.height })), [
    { y: 0, height: 400 },
    { y: 350, height: 400 },
    { y: 700, height: 300 },
  ]);
  assert.deepEqual(pngDimensions(clippedOverlap.tiles[0].png), { width: 320, height: 400 });
  assert.deepEqual(pngDimensions(clippedOverlap.tiles[1].png), { width: 320, height: 400 });
  assert.deepEqual(pngDimensions(clippedOverlap.tiles[2].png), { width: 320, height: 300 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[0].png, 100, 100), { width: 320, height: 400, r: 255, g: 0, b: 0 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[0].png, 100, 375), { width: 320, height: 400, r: 255, g: 255, b: 0 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[1].png, 100, 25), { width: 320, height: 400, r: 255, g: 255, b: 0 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[1].png, 100, 200), { width: 320, height: 400, r: 0, g: 255, b: 0 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[1].png, 100, 375), { width: 320, height: 400, r: 0, g: 255, b: 255 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[2].png, 100, 25), { width: 320, height: 300, r: 0, g: 255, b: 255 });
  assert.deepEqual(readPngPixel(clippedOverlap.tiles[2].png, 100, 150), { width: 320, height: 300, r: 0, g: 0, b: 255 });

  // 2. P2 #12: scroll-behavior: smooth container scrolls instantly and captures exact RGB tiles + real scrollTop
  const smoothBox = await t.post({
    url: `${baseUrl}/smooth-box`,
    viewport: "600x600",
    tiles: { maxHeight: 300, selector: "#smoothBox" },
    screenshot: false,
  });
  assert.equal(smoothBox.httpStatus, 200, smoothBox.error);
  assert.equal(smoothBox.tiles.length, 3);
  assert.deepEqual(smoothBox.tiles.map(tile => tile.y), [0, 300, 600]);
  assert.deepEqual(readPngPixel(smoothBox.tiles[0].png, 150, 150), { width: 300, height: 300, r: 255, g: 0, b: 0 });
  assert.deepEqual(readPngPixel(smoothBox.tiles[1].png, 150, 150), { width: 300, height: 300, r: 0, g: 255, b: 0 });
  assert.deepEqual(readPngPixel(smoothBox.tiles[2].png, 150, 150), { width: 300, height: 300, r: 0, g: 0, b: 255 });

  // 3. P2 #13: viewports on existing sessionId WITHOUT repeating keepSession:true must restore session viewport
  const kept = await t.post({
    url: `${baseUrl}/`,
    viewport: "1000x700",
    keepSession: true,
    screenshot: false,
  });
  assert.equal(kept.httpStatus, 200, kept.error);
  const vpFollow = await t.post({
    sessionId: kept.sessionId,
    viewports: ["500x500"],
  });
  assert.equal(vpFollow.httpStatus, 200, vpFollow.error);
  const afterVp = await t.post({
    sessionId: kept.sessionId,
    steps: [{ op: "eval", code: "({w:innerWidth,h:innerHeight})" }],
    screenshot: false,
  });
  assert.equal(afterVp.httpStatus, 200, afterVp.error);
  assert.deepEqual(afterVp.viewport, { width: 1000, height: 700 });
  assert.deepEqual(JSON.parse(afterVp.steps[0].result), { w: 1000, h: 700 });
  await t.post({ action: "close", sessionId: kept.sessionId });

  // 4. P3 #18: one-shot viewports returns viewports[0].viewport beside viewports[0].png
  const oneShot = await t.post({
    url: `${baseUrl}/`,
    viewports: ["1200x700", "400x600"],
  });
  assert.equal(oneShot.httpStatus, 200, oneShot.error);
  assert.equal(oneShot.png, oneShot.viewports[0].png);
  assert.deepEqual(oneShot.viewport, { width: 1200, height: 700 });

  // 5. P3 #18: click.text succeeds on SVG <text> element and triggers click listener
  const svgRes = await t.post({
    url: `${baseUrl}/`,
    steps: [
      { op: "click", text: "SVG Action" },
      { op: "eval", code: "window.__svgClicked || 0" },
    ],
    screenshot: false,
  });
  assert.equal(svgRes.httpStatus, 200, svgRes.error);
  assert.deepEqual(svgRes.steps[0].result, { text: "SVG Action", tag: "text" });
  assert.equal(svgRes.steps[1].result, 1);
});

const electronBinName = process.platform === "win32" ? "electron.cmd" : "electron";
const electronBin = [
  path.resolve(__dirname, "../../apps/desktop/packaging/node_modules/.bin", electronBinName),
  path.resolve(__dirname, "../../node_modules/.bin", electronBinName),
].find(candidate => fs.existsSync(candidate)) || "";
const realElectronOptions = requireBrowserTests && electronBin
  ? { timeout: 45000 }
  : { skip: electronBin ? "Run with PENECHO_REQUIRE_BROWSER_TESTS=1 for real Electron checks" : "Electron binary not installed" };

test("live Electron: ElectronAdapter tiles 3x100vh colors, >10,000px page, #end scroll restore, and below-the-fold selector", realElectronOptions, async () => {
  const enginePath = path.resolve(__dirname, "../../modules/browser/browser-engine.js");
  const scriptPath = path.join(temp, "real-electron-tiles-check.js");
  const stateDir = path.join(temp, "real-electron-state");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(scriptPath, `"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const zlib = require("node:zlib");
const electron = require("electron");
const { createBrowserEngine } = require(${JSON.stringify(enginePath)});

function readPngPixel(filePath, px, py) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(1, 4).toString(), "PNG");
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bpp = buf[25] === 6 ? 4 : 3;
  const chunks = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    if (buf.subarray(off + 4, off + 8).toString("ascii") === "IDAT") chunks.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[srcOff + x];
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[dstOff - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[dstOff - stride + x - bpp] : 0;
      recon[dstOff + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 255;
    }
  }
  const x = Math.min(width - 1, Math.max(0, px));
  const y = Math.min(height - 1, Math.max(0, py));
  const i = y * stride + x * bpp;
  return { width, height, r: recon[i], g: recon[i + 1], b: recon[i + 2] };
}

electron.app.whenReady().then(async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (req.url.startsWith("/vh")) {
      res.end('<!doctype html><html><body style="margin:0"><div style="height:100vh;background:#ff0000">Red</div><div style="height:100vh;background:#00ff00">Green</div><div style="height:100vh;background:#0000ff" id="end">Blue</div></body></html>');
    } else if (req.url.startsWith("/tall")) {
      res.end('<!doctype html><html><body style="margin:0"><div style="height:4000px;background:#ff0000">Top</div><div style="height:4000px;background:#00ff00">Mid</div><div style="height:4000px;background:#0000ff">Bot</div></body></html>');
    } else if (req.url.startsWith("/clipped-selector")) {
      res.end('<!doctype html><html><body style="margin:0"><div style="height:1500px;background:#eeeeee">Spacer</div><div id="tallSel" style="width:300px;height:400px;overflow-y:auto"><div style="height:200px;background:#ff0000">R</div><div style="height:200px;background:#00ff00">G</div><div style="height:200px;background:#0000ff">B</div></div></body></html>');
    } else {
      res.end('<!doctype html><html><body style="margin:0"><div style="height:1500px;background:#eeeeee">Spacer</div><div id="box" style="width:300px;height:200px;overflow-y:auto"><div style="height:200px;background:#ff0000">R</div><div style="height:200px;background:#00ff00">G</div><div style="height:200px;background:#0000ff">B</div></div></body></html>');
    }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const engine = createBrowserEngine({
    stateDirectory: ${JSON.stringify(stateDir)},
    electronModule: electron,
    inDesktopAppFn: () => true,
    desktopLink: null,
  });
  try {
    assert.equal(engine.engine, "electron-offscreen");

    // 1. 3x100vh distinct RGB tiles
    const vh = await engine.inspect({ url: base + "/vh", viewport: "800x600", tiles: { maxHeight: 600, overlap: 0 }, screenshot: false });
    assert.equal(vh.tiles.length, 3);
    assert.deepEqual(readPngPixel(vh.tiles[0].png, 400, 300), { width: 800, height: 600, r: 255, g: 0, b: 0 });
    assert.deepEqual(readPngPixel(vh.tiles[1].png, 400, 300), { width: 800, height: 600, r: 0, g: 255, b: 0 });
    assert.deepEqual(readPngPixel(vh.tiles[2].png, 400, 300), { width: 800, height: 600, r: 0, g: 0, b: 255 });

    // 2. >10,000px tall page (12,000px) without UnknownVizError
    const tall = await engine.inspect({ url: base + "/tall", viewport: "800x600", tiles: { maxHeight: 1100, overlap: 0 }, screenshot: false });
    assert.equal(tall.tiles.length, 11);
    assert.deepEqual(readPngPixel(tall.tiles[0].png, 400, 300), { width: 800, height: 1100, r: 255, g: 0, b: 0 });
    assert.deepEqual(readPngPixel(tall.tiles[5].png, 400, 300), { width: 800, height: 1100, r: 0, g: 255, b: 0 });
    assert.deepEqual(readPngPixel(tall.tiles[10].png, 400, 300), { width: 800, height: 1000, r: 0, g: 0, b: 255 });

    // 3. Scrolled #end page tiles top-to-bottom accurately and restores window.scrollY
    const end = await engine.inspect({ url: base + "/vh#end", viewport: "800x600", tiles: { maxHeight: 600, overlap: 0 }, screenshot: false, keepSession: true });
    assert.equal(end.tiles.length, 3);
    assert.deepEqual(readPngPixel(end.tiles[0].png, 400, 300), { width: 800, height: 600, r: 255, g: 0, b: 0 });
    assert.deepEqual(readPngPixel(end.tiles[1].png, 400, 300), { width: 800, height: 600, r: 0, g: 255, b: 0 });
    assert.deepEqual(readPngPixel(end.tiles[2].png, 400, 300), { width: 800, height: 600, r: 0, g: 0, b: 255 });
    const afterEnd = await engine.inspect({ sessionId: end.sessionId, steps: [{ op: "eval", code: "window.scrollY" }], screenshot: false });
    assert.equal(afterEnd.steps[0].result, 1200);
    await engine.closeSession(end.sessionId);

    // 4. Below-the-fold tiles:{selector} captures distinct RGB tiles and restores scrollTop
    const sel = await engine.inspect({
      url: base + "/selector",
      viewport: "800x600",
      steps: [{ op: "eval", code: "document.getElementById('box').scrollTop = 45" }],
      tiles: { maxHeight: 200, selector: "#box" },
      screenshot: false,
      keepSession: true,
    });
    assert.equal(sel.tiles.length, 3);
    assert.deepEqual(readPngPixel(sel.tiles[0].png, 150, 100), { width: 300, height: 200, r: 255, g: 0, b: 0 });
    assert.deepEqual(readPngPixel(sel.tiles[1].png, 150, 100), { width: 300, height: 200, r: 0, g: 255, b: 0 });
    assert.deepEqual(readPngPixel(sel.tiles[2].png, 150, 100), { width: 300, height: 200, r: 0, g: 0, b: 255 });
    const afterSel = await engine.inspect({ sessionId: sel.sessionId, steps: [{ op: "eval", code: "document.getElementById('box').scrollTop" }], screenshot: false });
    assert.equal(afterSel.steps[0].result, 45);
    await engine.closeSession(sel.sessionId);

    // 5. Below-the-fold inner container taller than maxHeight clips strips to maxHeight (400px box, maxHeight:200 -> 3x 300x200 RGB tiles)
    const clippedSel = await engine.inspect({
      url: base + "/clipped-selector",
      viewport: "800x600",
      steps: [{ op: "eval", code: "document.getElementById('tallSel').scrollTop = 30" }],
      tiles: { maxHeight: 200, selector: "#tallSel" },
      screenshot: false,
      keepSession: true,
    });
    assert.equal(clippedSel.tiles.length, 3);
    assert.deepEqual(clippedSel.tiles.map(t => ({ y: t.y, height: t.height })), [
      { y: 0, height: 200 },
      { y: 200, height: 200 },
      { y: 400, height: 200 },
    ]);
    assert.deepEqual(readPngPixel(clippedSel.tiles[0].png, 150, 100), { width: 300, height: 200, r: 255, g: 0, b: 0 });
    assert.deepEqual(readPngPixel(clippedSel.tiles[1].png, 150, 100), { width: 300, height: 200, r: 0, g: 255, b: 0 });
    assert.deepEqual(readPngPixel(clippedSel.tiles[2].png, 150, 100), { width: 300, height: 200, r: 0, g: 0, b: 255 });
    const afterClippedSel = await engine.inspect({ sessionId: clippedSel.sessionId, steps: [{ op: "eval", code: "document.getElementById('tallSel').scrollTop" }], screenshot: false });
    assert.equal(afterClippedSel.steps[0].result, 30);
    await engine.closeSession(clippedSel.sessionId);

    process.stdout.write("REAL_ELECTRON_OK\\n");
  } finally {
    await engine.close();
    server.close();
    electron.app.quit();
  }
}).catch(err => {
  console.error(err);
  process.exit(1);
});
`);

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const output = await new Promise((resolve, reject) => {
    execFile(electronBin, [scriptPath], { env, timeout: 40000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`Real Electron test failed: ${error.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
      else resolve(stdout);
    });
  });
  assert.match(output, /REAL_ELECTRON_OK/);
});
