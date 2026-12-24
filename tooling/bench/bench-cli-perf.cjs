#!/usr/bin/env node
"use strict";
// Run with Node 26. --report replays saved measurements without launching anything.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn, spawnSync, fork, execFile } = require("node:child_process");
const { once } = require("node:events");
const { parseArgs, promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(__dirname, "../..");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, 2) + "\n");
const mkdir = dir => fs.mkdirSync(dir, { recursive:true });
const remove = dir => fs.rmSync(dir, { recursive:true, force:true, maxRetries:4 });
const ms = n => Math.round(n * 100) / 100;
const elapsed = start => ms(performance.now() - start);
const distribution = samples => ({
  samples, p95:samples.toSorted((a,b) => a-b)[Math.ceil(samples.length * .95)-1] ?? null,
});
const api = "/api/lines/projects/large/";
const shelf = api + "shelf?limit=120";
const light = api + "state?for=light";
const children = new Set();
let scratch, env, isolation, keep, stopping;

async function stop(child) {
  if (!child || !children.has(child)) return;
  const exited = once(child, "close").catch(() => {});
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
  await exited;
  clearTimeout(timer);
}
function track(child) {
  children.add(child);
  child.once("close", () => children.delete(child));
  return child;
}
async function cleanup() {
  if (stopping) return stopping;
  stopping = (async () => {
    await Promise.all([...children].map(stop));
    if (scratch && !keep) remove(scratch);
  })();
  return stopping;
}

function prepare(source, siblings) {
  const docs = path.join(scratch, "docs-main");
  mkdir(docs);
  if (source) {
    // Never traverse hidden knowledge or carry source symlinks into the server.
    for (const entry of fs.readdirSync(source, { withFileTypes:true })) {
      if (["topics","understanding.md"].includes(entry.name) || entry.isSymbolicLink()) continue;
      const from = path.join(source, entry.name), to = path.join(docs, entry.name);
      if (process.platform === "darwin" && spawnSync("/bin/cp", ["-cR",from,to], { env }).status === 0) continue;
      remove(to);
      fs.cpSync(from,to,{ recursive:true, preserveTimestamps:true, mode:fs.constants.COPYFILE_FICLONE });
    }
    function sanitize(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes:true })) {
        const file = path.join(dir,e.name);
        if (e.isSymbolicLink() || (dir === path.join(docs,".penecho") && e.name.startsWith("runtime"))) remove(file);
        else if (e.isDirectory()) sanitize(file);
      }
    }
    sanitize(docs);
  } else {
    for (let i=0; i<3000; i++) {
      const dir = path.join(docs,"files","task-" + i%100);
      if (i<100) mkdir(dir);
      fs.writeFileSync(path.join(dir,"file-" + i + ".txt"), "fixture");
    }
  }
  isolation.codePath = path.join(scratch,"code-main");
  mkdir(isolation.codePath);
  const projects = Array.from({ length:siblings+1 }, (_,i) => {
    const id = i ? "sibling" + i : "large";
    const docsPath = i ? path.join(scratch,id) : docs;
    for (const name of ["files","docs","lines","works"]) mkdir(path.join(docsPath,name));
    if (i || !source) fs.writeFileSync(path.join(docsPath,"lines","example.md"), "---\nid: PB-1\nstatus: not-started\n---\n\n# Example\n\n## Ask 1\n\nA benchmark task.\n");
    return { id, name:id, docsPath, codePaths:i ? [] : [isolation.codePath], roles:{}, color:"#286abc", prefix:"PB",
      projectTopics:false, autoWake:false, createdAt:Date.now(), lastOpenedAt:Date.now()-i, seq:1 };
  });
  isolation.projects = projects.map(p => p.docsPath);
  mkdir(env.PENECHO_STATE_DIR);
  write(path.join(env.PENECHO_STATE_DIR,"projects.json"), { projects });
}

// Separate process so synchronous work on the server cannot delay the probe timer.
async function serveHelper() {
  const browser = require("../../modules/browser/browser.js").createBrowser({
    stateDirectory:process.env.PENECHO_STATE_DIR, browserFile:process.env.PENECHO_BROWSER_FILE,
    engineOptions:{ desktopLink:null }, workspaceOptions:{ desktopLink:null },
  });
  const server = http.createServer(async (req,res) => {
    if (!await browser.handle(req,res,new URL(req.url,"http://127.0.0.1"))) res.end();
  });
  const close = async () => { await browser.close(); process.exit(0); };
  process.on("SIGTERM",close);
  process.on("disconnect",close);
  server.listen(0,"127.0.0.1",async () => {
    const port = server.address().port;
    await browser.announce(port);
    process.send(port);
  });
}

function serve() {
  const directory = process.env.PENECHO_STATE_DIR, home = process.env.HOME;
  if (!process.permission || process.permission.has("fs.read",process.env.LIVE_DISCOVERY) ||
      process.permission.has("fs.write",process.env.LIVE_DISCOVERY)) throw new Error("Live discovery is accessible");
  const deny = () => { throw new Error("External actions disabled in benchmark"); };
  require("node:net").Socket.prototype.connect = deny;
  global.fetch = deny;
  // The empty code fixture must never discover the enclosing checkout via Git.
  const git = require("../../packages/platform/git.js");
  const emptyCode = value => async dir => {
    if (dir !== path.join(home,"..","code-main")) deny();
    return value;
  };
  git.isRepo = emptyCode(false);
  git.commonDir = emptyCode("");
  const { createProjectLines } = require("../../modules/lines/http.js");
  const { createAgents } = require("../../modules/agents/agents.js");
  function send(res, code, data, type, headers) {
    res.writeHead(code, { "Content-Type":type || "application/json", ...headers });
    res.end(typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data));
  }
  const lines = createProjectLines({
    directory, agents:createAgents({ env:{ PATH:"" } }), agentPaths:{ home, stateDir:directory },
    serviceOptions:{ home, docsBase:home, memory:{ home, env:{} }, conversations:{ home, env:{} },
      autoWatch:false, recoverOnStart:false, carryOn:false, keepAgents:false, schedules:false, spawnFn:deny },
    computerRounds:0, authorizeRead:() => null, authorizeWrite:() => "Read only", readJson:deny, send,
  });
  const pub = path.join(root,"public");
  const server = http.createServer(async (req,res) => {
    try {
      const url = new URL(req.url,"http://127.0.0.1");
      res.setHeader("Content-Security-Policy", "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; frame-src 'none'");
      if (req.method !== "GET") return send(res,403,{ error:"Read only" });
      if (url.pathname === "/api/config.js") return send(res,200,'window.PENECHO_CONFIG={runtime:"local",sandbox:true};',"text/javascript");
      if (url.pathname === "/api/config") return send(res,200,{ runtime:"local", sandbox:true });
      if (await lines.handle(req,res,url)) return;
      const file = path.resolve(pub,"." + (url.pathname === "/" ? "/index.html" : url.pathname));
      if (!file.startsWith(pub + path.sep) || !fs.statSync(file,{ throwIfNoEntry:false })?.isFile()) return send(res,404,{});
      const mime = { ".js":"text/javascript", ".css":"text/css", ".html":"text/html", ".svg":"image/svg+xml", ".png":"image/png" };
      res.writeHead(200,{ "Content-Type":mime[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      if (!res.headersSent) send(res,500,{ error:e.message });
      else res.destroy();
    }
  });
  process.on("SIGTERM", () => { lines.close(); process.exit(0); });
  process.on("disconnect", () => process.exit(0));
  server.listen(0,"127.0.0.1", () => process.send(server.address().port));
}

async function launch(helper=false) {
  const child = track(fork(__filename,[helper?"--helper":"--worker"],{ cwd:scratch, env,
    execArgv:helper ? [] : ["--permission","--allow-net","--allow-worker","--allow-fs-read="+root,"--allow-fs-read="+path.dirname(path.dirname(require.resolve("cross-spawn"))),"--allow-fs-write="+scratch] }));
  const port = await new Promise((resolve,reject) => {
    child.once("message",resolve);
    child.once("error",reject);
    child.once("exit",code => reject(new Error("Server exited before listening: " + code)));
  });
  if (!Number.isInteger(port) || [3888,3889].includes(port)) throw new Error("Invalid benchmark port");
  isolation.ports.push(port);
  const origin = "http://127.0.0.1:" + port;
  const agent = new http.Agent({ keepAlive:true, maxSockets:5 });
  async function get(route, parse=true) {
    const start = performance.now();
    const body = await new Promise((resolve,reject) => {
      const req = http.get(origin+route,{ agent, signal:AbortSignal.timeout(240000) },res => {
        let text = "";
        res.setEncoding("utf8").on("data",part => { if (parse || res.statusCode!==200) text+=part; }).on("error",reject).on("end",() => {
          if (res.statusCode!==200) reject(new Error(route+" "+res.statusCode+" "+text.slice(0,300)));
          else resolve(text);
        });
      });
      req.on("error",reject);
    });
    const httpMs = elapsed(start);
    return { httpMs, characters:body.length, bytes:Buffer.byteLength(body), data:!parse || route === "/" ? null : JSON.parse(body) };
  }
  return { origin, get, close:() => { agent.destroy(); return stop(child); } };
}

async function ready(get) {
  for (let i=0; i<300; i++) {
    const { data } = await get(shelf);
    if (!data.warming) return data;
    await delay(100);
  }
  throw new Error("Shelf still warming");
}

async function probe(get) {
  const groups = { static:"/", state:light, shelf };
  const start = performance.now();
  const background = Promise.all([get(api+"home-statistics"),get(api+"orchestrator/index")]);
  const probes = Array.from({length:75}, async (_,i) => {
    await delay(Math.max(0,start+i*20-performance.now()));
    return Promise.all(Object.values(groups).map(route => get(route,false).then(r => r.httpMs)));
  });
  const [[home,index],rows] = await Promise.all([background,Promise.all(probes)]);
  return { homeMs:home.httpMs, indexMs:index.httpMs, intervalMs:20, maxSockets:5, includesQueueTime:true,
    ...Object.fromEntries(Object.keys(groups).map((key,i) => [key,distribution(rows.map(row => row[i]))])) };
}

function indexStatus() {
  const file = path.join(env.PENECHO_STATE_DIR,"shelf-index.sqlite");
  if (!fs.existsSync(file)) return { rows:0, metadata:false, complete:false };
  const db = new (require("node:sqlite").DatabaseSync)(file,{ readOnly:true });
  try {
    const meta = db.prepare("SELECT complete FROM shelf_meta WHERE project_id=?").get("large");
    const { rows } = db.prepare("SELECT count(*) rows FROM shelf_items WHERE project_id=?").get("large");
    return { rows, metadata:!!meta, complete:meta?.complete===1 };
  } finally { db.close(); }
}
function assertCold() {
  const index = indexStatus();
  if (index.metadata || index.rows) throw new Error("Shelf already indexed before first open");
  return true;
}
async function shelfPage(get) {
  const { httpMs, data } = await get(shelf);
  if (data.items?.length!==120) throw new Error("Expected 120 shelf items, got "+data.items?.length);
  return { httpMs, items:data.items.length, total:data.total };
}
async function measureHttp(server, scenarios, browser) {
  const { get } = server;
  const { data, characters, bytes, httpMs } = await get(light);
  const partial = data.view==="light" && Array.isArray(data.full) && !("files" in data) && !!data.project?.code;
  if (!partial) throw new Error("Expected partial light state for code project, got "+characters+" characters");
  const indexCold = assertCold();
  scenarios.coldShelf = { light:{ partial, characters, bytes, httpMs }, indexCold, ...await shelfPage(get) };
  await ready(get);
  if (!browser) {
    const start = performance.now();
    writeMarker();
    const refreshed = await waitForMarker(get);
    scenarios.backgroundRefresh = { refreshMs:elapsed(start), overlappingDuplicateShelfRequests:null,
      browserAvailable:false, httpMs:refreshed.httpMs };
  }
  scenarios.cachedShelf = await shelfPage(get);
  await get(light);
  console.error("Probing concurrent requests",scenarios.coldShelf);
  scenarios.concurrency = await probe(get);
  console.error("Concurrency p95",scenarios.concurrency.state.p95);
  const stats = () => get(api+"statistics?period=30d").then(r => r.httpMs);
  scenarios.statistics = { coldMs:await stats(), warmMs:await stats() };
}
const marker = "bench-refresh-" + process.pid + ".txt";
function writeMarker() {
  fs.writeFileSync(path.join(isolation.projects[0],"files",marker),"refresh");
}
async function waitForMarker(get) {
  const start = performance.now();
  while (elapsed(start)<150000) {
    const result = await get(shelf);
    if (result.data.items.some(item => item.path?.endsWith(marker))) return result;
    await delay(100);
  }
  throw new Error("Write missing from shelf refresh");
}

const budgets = [
  ["coldShelf.httpMs",300], ["coldShelf.paintMs",300],
  ["cachedShelf.httpMs",100], ["cachedShelf.paintMs",100],
  ["backgroundRefresh.overlappingDuplicateShelfRequests",1],
  ["normalTabs.p95",50], ["normalTabs.mainThread.p95",50],
  ["visitedProject.p95",100], ["visitedProject.state.p95",100], ["visitedProject.rapidMs",100],
  ["concurrency.static.p95",100], ["concurrency.state.p95",100], ["concurrency.shelf.p95",100],
  ["statistics.coldMs",150], ["statistics.warmMs",100],
  ["warmRestart.httpMs",null], ["warmRestart.paintMs",null],
];
function compare(before, after) {
  const value = (report,key) => key.split(".").reduce((v,k) => v?.[k], report?.scenarios);
  const lines = ["| Metric (ms except counts) | Before | After | Target | Result |","|---|---:|---:|---:|---|"];
  let passed = true;
  for (const [key,limit] of budgets) {
    const n = value(after,key);
    const ok = Number.isFinite(n) && n>=0 && (limit === null || n<limit);
    if (!ok) passed = false;
    lines.push("| " + [key,value(before,key)??"—",n??"—",limit === null ? "measured" : "< "+limit,ok?"PASS":"FAIL"].join(" | ")+" |");
  }
  const first = after.diagnostics?.firstEverShelf;
  const strict = Number.isFinite(first?.httpMs) && first.httpMs>=0 && first.httpMs<300;
  lines.push("| firstEverShelf.httpMs (diagnostic including init) | "+(before?.diagnostics?.firstEverShelf?.httpMs??"—")+" | "+(first?.httpMs??"—")+" | < 300 | "+(strict?"PASS":"FAIL")+" |");
  function guard(ok,label) {
    if (!ok) { passed = false; lines.push("", "FAIL "+label); }
  }
  guard(first?.items===120 && Number.isFinite(first.httpMs) && first.httpMs>=0,"fresh server sample");
  for (const name of ["coldShelf","cachedShelf","warmRestart"]) {
    const page = after.scenarios[name];
    guard(page?.items===120 && Number.isInteger(page.cards) && page.cards>=120,name+" requires 120 results and painted cards");
  }
  const cold = after.scenarios.coldShelf;
  guard(cold?.indexCold===true && cold.light?.partial===true && cold.light.characters>0,"cold index and partial light state");
  guard(after.scenarios.warmRestart?.persisted===true,"persisted shelf index");
  if (before && (before.settings || after.settings || before.source || after.source)) {
    const settings = r => [r.settings,r.source,r.node,r.browser?.runner,r.browser?.restart?.runner];
    guard(before.settings && require("node:util").isDeepStrictEqual(settings(before),settings(after)),"matching harness, fixture settings, Node and browser runners");
  }
  lines.push("", "Cached paint stretch goal ≤ 35 ms: "+(Number.isFinite(after.scenarios.cachedShelf?.paintMs) && after.scenarios.cachedShelf.paintMs<=35?"PASS":"MISS"));
  for (const mode of after.scenarios.normalTabs?.modes || []) {
    lines.push("",mode.lang+" unavailable tabs: "+(mode.unavailable.join(", ") || "none"));
  }
  console.log(lines.join("\n"));
  return passed;
}

async function benchmark(options) {
  const source = options.synthetic ? null : path.resolve(options.source || process.env.PENECHO_BENCH_SOURCE || "PASS --source DIRECTORY OR --synthetic");
  if (source && !fs.statSync(source,{throwIfNoEntry:false})?.isDirectory()) {
    throw Object.assign(new Error("Source directory not found: "+source),{ exitCode:2 });
  }
  const count = Number(options.siblings ?? 2);
  if (!Number.isSafeInteger(count) || count<0) throw new Error("Invalid sibling count");
  const base = path.join(root,".tmp-perf-bench");
  mkdir(base);
  if (fs.realpathSync(base)!==base || (source && base.startsWith(fs.realpathSync(source)+path.sep))) throw new Error("Unsafe scratch location");
  scratch = fs.mkdtempSync(path.join(base,"run-"));
  keep = options["keep-scratch"];
  env = { HOME:path.join(scratch,"home"), PATH:"/usr/bin:/bin", TMPDIR:path.join(scratch,"tmp"),
    PENECHO_STATE_DIR:path.join(scratch,"state"), PENECHO_BROWSER_FILE:path.join(scratch,"browser.json"), NODE_ENV:"test" };
  env.LIVE_DISCOVERY = path.join(require("node:os").userInfo().homedir,".penecho");
  mkdir(env.HOME);
  mkdir(env.TMPDIR);
  isolation = { scratch, ports:[], violations:[] };
  require("node:diagnostics_channel").subscribe("net.client.socket", ({ socket }) => {
    socket.once("connect", () => {
      if ([3888,3889].includes(socket.remotePort) || socket.remoteAddress !== "127.0.0.1") {
        isolation.violations.push("Unexpected connection to "+socket.remotePort);
      }
    });
  });
  const scenarios = {}, diagnostics = {};
  const report = {
    capturedAt:new Date().toISOString(), node:process.version, root, source:source || "synthetic", isolation, scenarios, diagnostics,
    methodology:{
      timeUnit:"ms", percentile:"nearest rank", paint:"target rendered across two animation frames",
      mainThread:"maximum of synchronous click duration and overlapping Long Tasks per switch",
      cold:"fresh server diagnostic including init, separate partial light then first shelf, separate browser state then restart",
      concurrency:"75 probes per route, including wait for a shared pool of five sockets",
    },
  };
  const browser = !options["no-browser"];
  prepare(source,count);
  report.settings = { siblings:count, browser, code:"empty scratch", limit:120, probes:75, intervalMs:20, maxSockets:5,
    harness:require("node:crypto").createHash("sha256").update(fs.readFileSync(__filename)).digest("hex") };
  const registry = fs.readFileSync(path.join(env.PENECHO_STATE_DIR,"projects.json"));
  function freshState(previous) {
    fs.renameSync(env.PENECHO_STATE_DIR,path.join(scratch,previous));
    mkdir(env.PENECHO_STATE_DIR);
    fs.writeFileSync(path.join(env.PENECHO_STATE_DIR,"projects.json"),registry);
  }
  let server = await launch();
  diagnostics.firstEverShelf = await shelfPage(server.get);
  diagnostics.firstEverShelf.strictPass = diagnostics.firstEverShelf.httpMs < 300;
  console.error("Fresh server including project init",diagnostics.firstEverShelf);
  await server.close();
  freshState("diagnostic-state");
  server = await launch();
  console.error("Measuring HTTP cold open, concurrency and statistics");
  await measureHttp(server,scenarios,browser);
  if (browser) {
    await server.close();
    freshState("http-state");
    server = await launch();
    await measureBrowser(server, report, count, false);
    await ready(server.get);
  } else {
    scenarios.normalTabs = { available:false };
    scenarios.visitedProject = { available:false };
  }
  await server.close();
  const index = indexStatus();
  const persisted = index.complete && index.rows>=120;
  server = await launch();
  scenarios.warmRestart = { persisted, index, ...await shelfPage(server.get) };
  if (browser) await measureBrowser(server, report, count, true);
  await server.close();
  return report;
}
async function main() {
  const string = { type:"string" }, flag = { type:"boolean" };
  const { values:o } = parseArgs({ options:{ source:string, siblings:string, out:string, compare:string, report:string,
    synthetic:flag, "enforce-targets":flag, "no-browser":flag, "keep-scratch":flag } });
  const before = o.compare && read(o.compare);
  const result = o.report ? read(o.report) : await benchmark(o);
  if (o.out) write(o.out,result);
  if (before || o["enforce-targets"]) {
    if (!compare(before,result) && o["enforce-targets"]) process.exitCode = 1;
  } else if (!o.out) console.log(JSON.stringify(result,null,2));
}
if (process.argv[2] === "--helper" && process.send) serveHelper();
else if (process.argv[2] === "--worker" && process.send) serve();
else {
  for (const [signal,code] of [["SIGINT",130],["SIGTERM",143]]) {
    process.once(signal, () => cleanup().finally(() => process.exit(code)));
  }
  main().catch(e => { console.error(e); process.exitCode = e.exitCode || 1; }).finally(cleanup);
}

async function openChrome(url) {
  const profile = path.join(scratch,"chrome-profile");
  const portFile = path.join(profile,"DevToolsActivePort");
  remove(portFile);
  const chrome = track(spawn(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
    "--headless=new","--remote-debugging-port=0","--user-data-dir="+profile,"--no-first-run",
    "--use-mock-keychain","--password-store=basic","--no-default-browser-check","--disable-background-networking","--disable-sync","--disable-component-update",
    "--disable-extensions","--disable-breakpad","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--window-size=1920,1080","about:blank",
  ], { env, stdio:"ignore" }));
  let failed;
  chrome.on("error",e => { failed = e; });
  try {
    const start = performance.now();
    while (!fs.existsSync(portFile)) {
      if (failed || !children.has(chrome) || elapsed(start)>15000) throw failed || new Error("Chrome failed to start");
      await delay(50);
    }
    const port = Number(fs.readFileSync(portFile,"utf8").split("\n")[0]);
    if (!port || [3888,3889].includes(port)) throw new Error("Invalid CDP port");
    const pages = await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
    const ws = new WebSocket(pages.find(p => p.type==="page").webSocketDebuggerUrl);
    await once(ws,"open");
    let id = 0;
    const pending = new Map();
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      pending.get(m.id)?.(m);
    };
    function send(method,params={}) {
      return new Promise((resolve,reject) => {
        const n = ++id;
        const timer = setTimeout(() => reject(new Error("CDP timeout: "+method)),method==="Runtime.evaluate"?180000:60000);
        pending.set(n,m => {
          pending.delete(n);
          clearTimeout(timer);
          if (m.error) reject(new Error(m.error.message));
          else resolve(m.result);
        });
        ws.send(JSON.stringify({ id:n,method,params }));
      });
    }
    await send("Page.enable");
    await send("Page.navigate",{ url });
    return {
      runner:"Chrome CDP",
      async evaluate(expression) {
        const result = await send("Runtime.evaluate",{ expression, awaitPromise:true, returnByValue:true, userGesture:true });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        return result.result.value;
      },
      async close() { ws.close(); await stop(chrome); },
    };
  } catch (e) {
    await stop(chrome);
    if (!process.env.PENECHO_BROWSER_HELPER) throw e;
    return helperBrowser(url,e.message);
  }
}

// A helper must operate with this run's discovery file, never inherited live credentials.
async function helperBrowser(url,note) {
  const helper = await launch(true);
  async function call(input) {
    const options = { env, timeout:95000, maxBuffer:1024*1024 };
    const request = promisify(execFile)(process.execPath,[process.env.PENECHO_BROWSER_HELPER,JSON.stringify(input)],options);
    track(request.child);
    const { stdout } = await request;
    const result = JSON.parse(stdout);
    if (!result.ok) throw new Error(result.error?.message || "Isolated browser helper unavailable");
    return result;
  }
  const { sessionId } = await call({ url, viewport:{ width:1920,height:1080 }, keepSession:true, screenshot:false });
  if (!sessionId) throw new Error("Browser helper did not retain a session");
  return {
    runner:"PENECHO_BROWSER_HELPER", note,
    async evaluate(expression) {
      const r = await call({ sessionId, keepSession:true, screenshot:false, timeoutMs:60000,
        steps:[{ op:"eval", expression:"(async()=>JSON.stringify(await ("+expression+")))()" }] });
      return JSON.parse(r.steps[0].result);
    },
    close:() => call({ sessionId,action:"close" }).finally(helper.close),
  };
}

// Serialized into the actual Projects page. Observe the rendered target, then
// cross a frame boundary so the browser has had an opportunity to paint it.
async function instrument() {
  const one = selector => document.querySelector(selector);
  const cards = () => [...document.querySelectorAll("#view .fl-card")];
  const tab = name => one('.subnav [data-view="'+name+'"]');
  const rail = id => one('[data-act="switch-project"][data-p="'+id+'"]');
  const active = (id,name) => one(".subnav")?.getAttribute("aria-label") === id &&
    (tab(name)?.classList.contains("on") || (name==="stats" && one("#view .sx-page"))) && one("#view > :not(.sk-page)")?.getClientRects().length &&
    location.hash.split("/")[0] === "#"+id;
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function painted(test,label) {
    const start = performance.now();
    do {
      await frame();
      if (test()) {
        await frame();
        if (test()) return;
      }
    } while (performance.now()-start<150000);
    throw new Error("Timeout "+label+" "+location.hash+" cards="+cards().length+" view="+one("#view > *")?.className);
  }
  await painted(() => active("large","home"),"initial home");
  const tasks = [];
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
  observer.observe({ type:"longtask" });
  performance.setResourceTimingBufferSize(10000);
  const round = n => Math.round(n*100)/100;
  async function click(name,ids=[]) {
    const id = ids.at(-1) || "large";
    let target = tab(name);
    if (["stats","topics"].includes(name) && !target) {
      one(".subnav-more").click();
      target = [...document.querySelectorAll("#menu button")].find(b => b.textContent.trim()===window.linesT(name==="stats"?"Statistics":"Topics"));
    }
    const buttons = ids.length ? ids.map(rail) : [target];
    if (buttons.some(b => !b?.getClientRects().length)) throw new Error("Unavailable control "+name+" "+ids);
    let sync = 0;
    const start = performance.now();
    for (const [i,button] of buttons.entries()) {
      if (i) await frame();
      const dispatch = performance.now();
      (ids.length ? rail(ids[i]) : button).click();
      sync += performance.now()-dispatch;
    }
    const syncMs = round(sync);
    await painted(() => active(id,name) && (name!=="files" || (cards().length>=120 && cards()[119].getClientRects().length)),id+"/"+name);
    const end = performance.now();
    tasks.push(...observer.takeRecords());
    // The task dispatching a click can begin just before the timestamp above.
    const longTasks = tasks.filter(t => t.startTime+t.duration>start && t.startTime<end).map(t => t.duration);
    return { id, name, paintMs:round(end-start), syncMs, longTasks, ...(name==="files"?{ cards:cards().length }:{}) };
  }
  window.bench = {
    click,
    async refresh(marker) {
      document.dispatchEvent(new Event("visibilitychange"));
      await painted(() => cards().some(card => card.dataset.key.includes(marker) || card.textContent.includes(marker)),"refresh");
      return cards().length;
    },
    async tabs(lang) {
      window.linesSetLang(lang);
      await painted(() => document.documentElement.lang.startsWith(lang) && active("large","home"),lang);
      const samples = [], unavailable = [];
      const more = one(".subnav-more");
      if (more) more.click();
      const menu = [...document.querySelectorAll("#menu button")].filter(b => b.getClientRects().length);
      for (const name of ["orchestrator","topics"]) {
        const label = window.linesT(name==="topics"?"Topics":"Orchestrator");
        if (!tab(name)?.getClientRects().length && !menu.some(b => b.textContent.trim()===label)) unavailable.push(name);
      }
      if (one("#menu.more-views-menu")) more.click();
      for (let i=0; i<3; i++) {
        for (const name of ["docs","topics","stats","home"]) {
          if (unavailable.includes(name)) continue;
          samples.push(await click(name));
        }
      }
      return { lang, samples, unavailable };
    },
    network() {
      const requests = performance.getEntriesByType("resource").filter(r => new URL(r.name).pathname.endsWith("/shelf"));
      const last = new Map();
      let overlaps = 0;
      for (const r of requests) {
        const url = new URL(r.name);
        url.searchParams.sort();
        if (last.get(url.href)>r.startTime) overlaps++;
        last.set(url.href,Math.max(last.get(url.href)||0,r.responseEnd));
      }
      return { overlappingDuplicateShelfRequests:overlaps, requests:requests.map(r => ({
        startMs:round(r.startTime), durationMs:round(r.duration), limit:new URL(r.name).searchParams.get("limit"),
      })) };
    },
  };
  return true;
}

async function measureBrowser(server, report, count, restart) {
  const s = report.scenarios;
  const browser = await openChrome(server.origin+"/projects.html#large");
  const evaluate = browser.evaluate;
  if (!restart) report.browser = { runner:browser.runner, note:browser.note };
  else report.browser.restart = { runner:browser.runner, note:browser.note };
  try {
    console.error("Measuring browser",restart?"restart":"cold open");
    await evaluate("("+instrument.toString()+")()");
    if (!restart) {
      assertCold();
      if ((await evaluate("bench.network()")).requests.length) throw new Error("Browser preloaded shelf");
    }
    const files = await evaluate('bench.click("files")');
    console.error("Files painted", files.cards, files.paintMs);
    Object.assign(restart ? s.warmRestart : s.coldShelf,files);
    if (restart) return;
    await ready(server.get);
    const start = performance.now();
    writeMarker();
    await evaluate("bench.refresh("+JSON.stringify(marker)+")");
    const refreshMs = elapsed(start);
    await ready(server.get);
    await evaluate('bench.click("home")');
    Object.assign(s.cachedShelf,await evaluate('bench.click("files")'));
    await evaluate('bench.click("home")');
    s.backgroundRefresh = { refreshMs, ...await evaluate("bench.network()") };
    console.error("Measuring tabs");
    const modes = [await evaluate('bench.tabs("en")'),await evaluate('bench.tabs("zh")')];
    const tabs = modes.flatMap(m => m.samples);
    s.normalTabs = { modes, ...distribution(tabs.map(t => t.paintMs)),
      mainThread:distribution(tabs.map(t => Math.max(t.syncMs,...t.longTasks))) };
    if (!count) { s.visitedProject = { available:false }; return; }
    console.error("Measuring project switches");
    const ids = count>1 ? ["sibling1","sibling2"] : ["sibling1"];
    const switchTo = list => evaluate('bench.click("home",'+JSON.stringify(list)+')');
    for (const id of ids) await switchTo([id]);
    await switchTo(["large"]);
    const visits = [], states = [];
    for (let i=0;i<3;i++) {
      for (const id of ids) {
        visits.push(await switchTo([id]),await switchTo(["large"]));
        states.push((await server.get(light)).httpMs);
      }
    }
    // Begin away from Large so a stale Large frame cannot satisfy the burst.
    await switchTo([ids.at(-1)]);
    const burst = await switchTo([...ids,"large"]);
    states.push((await server.get(light)).httpMs);
    s.visitedProject = { visits, ...distribution(visits.filter(t => t.id==="large").map(t => t.paintMs)),
      rapidMs:burst.paintMs, state:distribution(states) };
  } finally { await browser.close(); }
}
