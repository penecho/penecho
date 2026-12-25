"use strict";
require("../helpers/safety.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const sharp = require("sharp");
const { widgetPatchFiles } = require("../../modules/canvas/widget-patch.js");

const ROOT = path.resolve(__dirname, "../..");
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const PERSONA = "Warm interdisciplinary knowledge guide. Favor intuition, memorable analogies, creative synthesis, conceptual connections across science and humanities, and exploratory alternatives while keeping facts and reasoning precise.";
const TEST_CODEX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-test-codex-home-"));
const TEST_STATE_DIRS = [];
fs.writeFileSync(path.join(TEST_CODEX_HOME, "auth.json"), '{"auth_mode":"test"}');
test.after(() => {
  fs.rmSync(TEST_CODEX_HOME, { recursive:true, force:true });
  for (const directory of TEST_STATE_DIRS) fs.rmSync(directory, { recursive:true, force:true });
});

function testStateDir(overrides) {
  if (Object.hasOwn(overrides, "PENECHO_STATE_DIR")) return overrides.PENECHO_STATE_DIR;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-server-state-"));
  TEST_STATE_DIRS.push(directory);
  return directory;
}

function serverEnv(overrides = {}) {
  const stateDir = testStateDir(overrides);
  return {
    ...process.env,
    AI_PROVIDER: "codex-cli",
    HOST: "127.0.0.1",
    PORT: "0",
    CODEX_HOME: TEST_CODEX_HOME,
    CODEX_CLI_TIMEOUT_SECONDS: "",
    AI_EFFORT: "",
    DEEPSEEK_SEARCH_PROVIDER: "",
    PENECHO_CONFIG_FILE: path.join(stateDir, "config.env"),
    NODE_ENV: "test",
    PENECHO_TEST_OPEN_ACCESS: "1",
    PENECHO_STATE_DIR: stateDir,
    ...overrides,
  };
}

function apiServerEnv(origin, overrides = {}) {
  const stateDir = testStateDir(overrides);
  return {
    ...process.env,
    AI_PROVIDER: "api",
    HOST: "127.0.0.1",
    PORT: "0",
    AI_API_KEY: "test-key",
    AI_API_URL: `${origin}/v1`,
    AI_API_MODEL: "test-model",
    AI_EFFORT: "",
    DEEPSEEK_SEARCH_PROVIDER: "",
    PENECHO_CONFIG_FILE: path.join(stateDir, "config.env"),
    NODE_ENV: "test",
    PENECHO_TEST_OPEN_ACCESS: "1",
    PENECHO_STATE_DIR: stateDir,
    ...overrides,
  };
}

function claudeServerEnv(fakeCli, overrides = {}) {
  const stateDir = testStateDir(overrides);
  return {
    ...process.env,
    AI_PROVIDER:"claude-cli",
    HOST:"127.0.0.1",
    PORT:"0",
    CLAUDE_CLI_PATH:fakeCli,
    CLAUDE_CLI_MODEL:"sonnet",
    CLAUDE_CLI_TIMEOUT_SECONDS:"",
    AI_EFFORT:"",
    DEEPSEEK_SEARCH_PROVIDER:"",
    PENECHO_CONFIG_FILE:path.join(stateDir, "config.env"),
    NODE_ENV:"test",
    PENECHO_TEST_OPEN_ACCESS:"1",
    PENECHO_STATE_DIR:stateDir,
    ...overrides,
  };
}

async function recoverableCodexCli(directory) {
  const bin = path.join(directory, "bin"), record = path.join(directory, "codex-invocations.txt"), windows = process.platform === "win32",
    command = path.join(bin, windows ? "codex.cmd" : "codex"),
    script = windows ? path.join(bin, "node_modules", "@openai", "codex", "bin", "codex.js") : command,
    communityMetadata = { name:"Recovered Widget", description:"A Widget whose metadata was generated after Codex CLI recovery.", category:"developer", tags:["codex","recovery"], continuationPrompt:"" };
  await fs.promises.mkdir(path.dirname(script), { recursive:true });
  await fs.promises.writeFile(script, `#!${process.execPath}\n"use strict";\nconst fs=require("node:fs");\nconst args=process.argv.slice(2),record=${JSON.stringify(record)};\nif(args[0]==="--version"){fs.appendFileSync(record,"version\\n");process.stdout.write("codex-cli 0.149.1\\n");process.exit(0);}\nif(args[0]==="login"&&args[1]==="status"){fs.appendFileSync(record,"login\\n");process.stdout.write("Logged in\\n");process.exit(0);}\nlet prompt="";process.stdin.setEncoding("utf8");process.stdin.on("data",chunk=>prompt+=chunk);process.stdin.on("end",()=>{const community=prompt.includes("public Craft metadata"),answer=community?${JSON.stringify(JSON.stringify(communityMetadata))}:'{"intent":"answer","observedText":"recovered","message":"Recovered Canvas AI","commands":[]}';fs.appendFileSync(record,community?"community\\n":"canvas\\n");const output=args[args.indexOf("-o")+1];fs.writeFileSync(output,answer);process.stdout.write(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:answer}})+"\\n");process.stdout.write(JSON.stringify({type:"turn.completed",usage:{}})+"\\n");});\n`, { mode:0o700 });
  if (windows) await fs.promises.writeFile(command, "@echo off\r\n", "utf8");
  else await fs.promises.chmod(command, 0o700);
  return { bin, command, record, communityMetadata };
}

function startApiServer(responseContent = '{"intent":"none","commands":[]}', options = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      const requestBody=Buffer.concat(chunks).toString("utf8");
      requests.push(requestBody);
      const reply=()=>{
        if(res.destroyed)return;
        const configured=typeof options.response==="function"?options.response({index:requests.length-1,requestBody}):null,status=configured?.status||options.status||200,responseBody=configured?.body;
        if(status===200&&options.stream){
          const content=responseBody??responseContent,half=Math.max(1,Math.floor(content.length/2)),events=options.format==="anthropic"?[
            `event: message_start\ndata: ${JSON.stringify({type:"message_start",message:{id:"test-response-id",model:"test-upstream-model",usage:{input_tokens:10}}})}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({type:"content_block_delta",index:0,delta:{type:"text_delta",text:content.slice(0,half)}})}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({type:"content_block_delta",index:0,delta:{type:"text_delta",text:content.slice(half)}})}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({type:"message_delta",delta:{stop_reason:options.stopReason||"end_turn"},usage:{output_tokens:5}})}\n\n`,
            `event: message_stop\ndata: ${JSON.stringify({type:"message_stop"})}\n\n`,
          ]:[
            `data: ${JSON.stringify({id:"test-response-id",model:"test-upstream-model",choices:[{delta:{role:"assistant"},finish_reason:null}]})}\n\n`,
            `data: ${JSON.stringify({id:"test-response-id",model:"test-upstream-model",choices:[{delta:{content:content.slice(0,half)},finish_reason:null}]})}\n\n`,
            `data: ${JSON.stringify({id:"test-response-id",model:"test-upstream-model",choices:[{delta:{content:content.slice(half)},finish_reason:null}]})}\n\n`,
            `data: ${JSON.stringify({id:"test-response-id",model:"test-upstream-model",choices:[{delta:{},finish_reason:"stop"}],usage:{prompt_tokens:10,completion_tokens:5}})}\n\n`,
            "data: [DONE]\n\n",
          ];
          res.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache","x-request-id":"test-upstream-request"});
          res.flushHeaders();
          let index=0;
          const writeNext=()=>{
            if(res.destroyed)return;
            if(index>=events.length){res.end();return}
            res.write(events[index++]);
            if(options.streamDelayMs)setTimeout(writeNext,options.streamDelayMs);
            else setImmediate(writeNext);
          };
          writeNext();
          return;
        }
        res.writeHead(status, { "Content-Type":"application/json", "x-request-id":"test-upstream-request" });
        const successfulBody=options.format==="anthropic"?{id:"test-response-id",model:"test-upstream-model",stop_reason:options.stopReason||"end_turn",content:options.contentBlocks??[{type:"text",text:responseBody??responseContent}]}:{id:"test-response-id",model:"test-upstream-model",choices:[{finish_reason:"stop",message:{content:responseBody??responseContent}}]};
        res.end(status===200?JSON.stringify(successfulBody):responseBody??responseContent);
      };
      if(options.delayMs)setTimeout(reply,options.delayMs);
      else reply();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, requests, origin:`http://127.0.0.1:${server.address().port}` }));
  });
}

function startModelDiscoveryServer() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      const request = {
        method:req.method,
        path:req.url,
        authorization:String(req.headers.authorization || ""),
        xApiKey:String(req.headers["x-api-key"] || ""),
        anthropicVersion:String(req.headers["anthropic-version"] || ""),
        accept:String(req.headers.accept || ""),
        body:Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(request);
      if (request.path === "/openai/v1/models") {
        res.writeHead(200, { "Content-Type":"application/json" });
        res.end(JSON.stringify({ data:[{ id:"zeta-model" }, { model:"alpha-model" }, "alpha-model", { name:"gamma-model" }] }));
        return;
      }
      if (request.path === "/anthropic/v1/models") {
        res.writeHead(200, { "Content-Type":"application/json; charset=utf-8" });
        res.end(JSON.stringify(["claude-4-model", "claude-3-model", "claude-4-model"]));
        return;
      }
      if (request.path === "/error/v1/models") {
        res.writeHead(401, { "Content-Type":"application/json" });
        res.end(JSON.stringify({ error:"provider-secret-error-body" }));
        return;
      }
      if (request.path === "/malformed/v1/models") {
        res.writeHead(200, { "Content-Type":"application/json" });
        res.end(JSON.stringify({ data:{ id:"invalid-envelope" } }));
        return;
      }
      if (request.path === "/plain/v1/models") {
        res.writeHead(200, { "Content-Type":"text/plain; charset=utf-8" });
        res.end("[]");
        return;
      }
      res.writeHead(404, { "Content-Type":"application/json" });
      res.end("{}");
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, requests, origin:`http://127.0.0.1:${server.address().port}` }));
  });
}

function outboundModelText(rawRequest) {
  const request = JSON.parse(rawRequest);
  return request.messages[1].content.find(part => part.type === "text").text;
}

function decodeLineNumberedReadView(readView, logicalLines, endsWithNewline) {
  if (!readView) {
    assert.equal(logicalLines, 0);
    return "";
  }
  const numberedLines = readView.split("\n");
  assert.equal(numberedLines.length, logicalLines);
  const lines = numberedLines.map((line,index) => {
    const prefix = `${String(index+1).padStart(6," ")}\t`;
    assert.equal(line.startsWith(prefix), true);
    return line.slice(prefix.length);
  });
  return `${lines.join("\n")}${endsWithNewline ? "\n" : ""}`;
}

function parseRefineModelText(text) {
  const stablePrefix = "PenEcho Refine stable context (JSON; cacheable across edits of this target):\n",
    filesIntroduction = "\n\nPenEcho virtual files follow.",
    stableEnd = text.indexOf(filesIntroduction), files = [];
  assert.equal(text.startsWith(stablePrefix), true);
  assert.ok(stableEnd > stablePrefix.length);
  const stableMetadata = JSON.parse(text.slice(stablePrefix.length, stableEnd));
  let cursor = text.indexOf("\n\nPenEcho virtual file:\n", stableEnd);
  assert.ok(cursor > stableEnd);
  while (text.startsWith("\n\nPenEcho virtual file:\n", cursor)) {
    cursor += 2;
    const header = /^PenEcho virtual file:\npath: ([^\n]+)\nutf8Bytes: (\d+)\nlogicalLines: (\d+)\nnumbering: nl -ba -w6 -s TAB\npatchBaselineEndsWithNewline: (true|false)\noriginalEndsWithNewline: (true|false)\n<<<BEGIN (PENECHO_VIRTUAL_FILE_[a-f0-9]{64})>>>\n/.exec(text.slice(cursor));
    assert.ok(header);
    const contentStart = cursor + header[0].length, endMarker = `\n<<<END ${header[6]}>>>`, contentEnd = text.indexOf(endMarker, contentStart);
    assert.ok(contentEnd >= contentStart);
    const readView = text.slice(contentStart, contentEnd), logicalLines = Number(header[3]),
      patchBaselineEndsWithNewline = header[4] === "true",
      content = decodeLineNumberedReadView(readView,logicalLines,patchBaselineEndsWithNewline);
    assert.equal(Buffer.byteLength(content, "utf8"), Number(header[2]));
    assert.equal(content.includes(header[6]), false);
    files.push({ path:header[1], content, readView, utf8Bytes:Number(header[2]), logicalLines, patchBaselineEndsWithNewline, originalEndsWithNewline:header[5] === "true", boundary:header[6] });
    cursor = contentEnd + endMarker.length;
  }
  const currentPrefix = "\n\nPenEcho current Refine request context (JSON; applies to the virtual files above):\n";
  assert.equal(text.startsWith(currentPrefix, cursor), true);
  const currentStart = cursor + currentPrefix.length,
    retryPrefix = "\n\nPenEcho Refine retry instruction:\n",
    retryStart = text.indexOf(retryPrefix, currentStart),
    currentEnd = retryStart < 0 ? text.length : retryStart,
    currentMetadata = JSON.parse(text.slice(currentStart, currentEnd)),
    metadata = {
      ...stableMetadata,
      ...currentMetadata,
      widgetEdit:{ ...stableMetadata.widgetEdit, ...currentMetadata.widgetEdit },
    };
  cursor = currentEnd;
  let retryInstruction = "";
  if (text.startsWith(retryPrefix, cursor)) {
    retryInstruction = text.slice(cursor + retryPrefix.length);
    cursor = text.length;
  }
  assert.equal(cursor, text.length);
  return { metadata, files, retryInstruction };
}

function startTruncatedApiServer() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      requests.push(Buffer.concat(chunks).toString("utf8"));
      const completeBody=JSON.stringify({id:"truncated-response",choices:[{message:{content:'{"intent":"answer","commands":[]}'}}]}),
        partialBody=completeBody.slice(0,Math.max(1,Math.floor(completeBody.length/2)));
      res.writeHead(200,{
        "Content-Type":"application/json",
        "Content-Length":String(Buffer.byteLength(completeBody)+100),
        "x-request-id":"truncated-upstream-request",
      });
      res.write(partialBody);
      setTimeout(()=>res.destroy(),20);
    });
  });
  return new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",()=>resolve({server,requests,origin:`http://127.0.0.1:${server.address().port}`}));
  });
}

function startServer(env) {
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  return new Promise((resolve, reject) => {
    let stdout = "", stderr = "";
    const timeout = setTimeout(() => finish(new Error(`Server did not start.\n${stdout}\n${stderr}`)), 10000);
    const finish = (error, value) => {
      clearTimeout(timeout);
      child.stdout.removeAllListeners("data");
      child.stderr.removeAllListeners("data");
      child.removeAllListeners("exit");
      if (error) { child.kill("SIGKILL"); reject(error); }   // one that came up too late would keep this file waiting for ever
      else resolve(value);
    };
    child.stdout.on("data", chunk => {
      stdout += chunk.toString("utf8");
      const match = stdout.match(/PenEcho: http:\/\/[^:]+:(\d+)/);
      if (match) finish(null, { child, origin: `http://127.0.0.1:${match[1]}`, stateDir:env.PENECHO_STATE_DIR });
    });
    child.stderr.on("data", chunk => { stderr += chunk.toString("utf8"); });
    child.once("exit", code => finish(new Error(`Server exited before listening (${code}).\n${stdout}\n${stderr}`)));
  });
}

function rawRequest(port, pathText, headers = {}) {
  const net = require("node:net");
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port }, () => {
      const headerLines = Object.entries(headers).map(([name, value]) => `${name}: ${value}`).join("\r\n");
      socket.write(`GET ${pathText} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n${headerLines}\r\n\r\n`);
    });
    let response = "";
    socket.setEncoding("utf8");
    socket.on("data", chunk => { response += chunk; });
    socket.on("end", () => resolve(response));
    socket.on("error", reject);
  });
}

function httpRequest(origin, { method = "GET", pathText = "/", headers = {}, body = "" } = {}) {
  const http = require("node:http"), target = new URL(origin);
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: target.hostname, port: target.port, method, path: pathText, headers }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise(resolve => child.once("exit", resolve));
  child.kill();
  await closed;
}

function validPayload() {
  const box = { x: 0, y: 0, w: 1, h: 1 };
  return {
    atlasImage: PNG,
    atlasSize: { w: 1, h: 1 },
    imageScale: 1,
    changedBox: box,
    visibleRect: box,
    captureRect: box,
    sourceRect: box,
    focusInset: null,
    hotspotGrid: { columns: 8, rows: 8, order: "oldest-to-newest", hotspots: [{ cell: [0, 0], imageRect: box }] },
    trigger: "user_paused",
    userAction: "auto",
    canvasSize: { w: 20000, h: 20000 },
    uiTheme: "arcane",
    persona: PERSONA,
  };
}

async function progressEvents(response) {
  assert.match(response.headers.get("content-type") || "", /^application\/x-ndjson\b/);
  return (await response.text()).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

function validSharedCanvas(id = `${Date.now()}-123e4567-e89b-12d3-a456-426614174000`, overrides = {}) {
  return {
    version:1,
    id,
    createdAt:Date.now(),
    name:"Shared design",
    theme:"studio",
    view:{scale:0.5,panX:120,panY:240},
    animations:[],
    widgets:[],
    images:[],
    tiles:[{k:"0,0",data:PNG}],
    preview:PNG,
    ...overrides,
  };
}

function validSharedCanvasBundle(id = `${Date.now()}-123e4567-e89b-12d3-a456-426614174200`, overrides = {}) {
  const createdAt=Date.now(),widget={id:"widget-1",pluginId:"general",widgetType:"html_widget",html:"<!doctype html><p>Portable</p>"};
  return {
    version:2,
    bundleVersion:2,
    mode:"snapshot",
    formatVersion:1,
    extensions:{"example.test":{portable:true}},
    id,createdAt,updatedAt:createdAt,name:"Portable bundle",
    manifest:{
      format:"penecho-raster-tiles",formatVersion:1,canvasSize:{width:20000,height:20000},tileSize:512,theme:"studio",
      view:{scale:.5,panX:120,panY:240,navigationLocked:false},animations:[],textBoxes:[],savedAt:new Date(createdAt).toISOString(),extensions:{},
    },
    assets:[
      {kind:"preview",contentType:"image/png",metadata:{width:1,height:1},dataBase64:PNG.split(",",2)[1]},
      {kind:"tile",contentType:"image/png",metadata:{tileKey:"0,0"},dataBase64:PNG.split(",",2)[1]},
      {kind:"widget",contentType:"application/json",metadata:{widgetId:widget.id},dataBase64:Buffer.from(JSON.stringify(widget)).toString("base64")},
    ],
    ...overrides,
  };
}

function weatherPluginDescriptor() {
  return {
    id:"weather",
    name:"Weather",
    version:"1",
    connect:["https://geocoding-api.open-meteo.com", "https://api.open-meteo.com"],
    recommendedRefreshSeconds:900,
    document:fs.readFileSync(path.join(ROOT, "public", "plugins", "weather", "plugin.md"), "utf8").trim(),
    styles:"",
  };
}

function builtInPluginDescriptor(id, connect = []) {
  const bundleDirectory = path.join(ROOT, "public/plugins", id),
    bundled = fs.existsSync(path.join(bundleDirectory, "plugin.md")),
    documentPath = bundled ? path.join(bundleDirectory, "plugin.md") : path.join(ROOT, "public/plugins", `${id}.md`),
    stylesPath = path.join(bundleDirectory, "styles.css");
  return {
    id,
    name:id,
    version:"1",
    connect,
    recommendedRefreshSeconds:86400,
    document:fs.readFileSync(documentPath, "utf8").trim(),
    ...(bundled && fs.existsSync(stylesPath) ? { styles:fs.readFileSync(stylesPath, "utf8").trim() } : {}),
  };
}

test.describe("server security", { concurrency: 4 }, () => {

test("server uses applied global configuration and one timeout for every executor", () => {
  const server = require("../helpers/source.js").source("apps/server/main.js"), packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.doesNotMatch(server, /loadEnv\(path\.join\(ROOT, ["']\.env["']\)\)/);
  assert.match(server, /process\.env\.AI_TIMEOUT_SECONDS/);
  assert.match(server, /MODEL_TIMEOUT_MS/);
  assert.match(server, /LAN access \(try these addresses from a device on the same network\)/);
  assert.match(server, /inbound TCP port/);
  assert.doesNotMatch(server, /offerWindowsLanAccess|listenErrorMessage/);
  assert.doesNotMatch(packageJson.files.join("\n"), /^\.env(?:\.|$)/m);
  assert.equal(packageJson.scripts.start, "node cli.js");
  for (const file of ["cli.js", "server.js", "apps/server/main.js", "modules/lines/service.js", "packages/kernel/index.mjs", "public/index.html", "public/build/app.js"]) assert.ok(require("../helpers/ships.js").inPackage(file), file);
  assert.equal(fs.existsSync(path.join(ROOT, "modules/canvas/typeset.js")), true);
  assert.equal(fs.existsSync(path.join(ROOT, "apps/cli/update.js")), true);
});

test("canvas settings expose no API secret and save validated configuration for restart", { timeout:10000 }, async () => {
  const { child, origin, stateDir } = await startServer(apiServerEnv("https://api.example.test", { AI_API_KEY:"saved-secret", DEEPSEEK_SEARCH_API_KEY:"saved-deepseek-secret", TAVILY_API_KEY:"saved-tavily-secret" }));
  try {
    const headers = { Origin:origin, "Content-Type":"application/json" };
    const currentResponse = await fetch(`${origin}/api/settings`, { headers:{ Origin:origin } }), current = await currentResponse.json();
    assert.equal(currentResponse.status, 200);
    assert.equal(current.hasApiKey, true);
    assert.equal(current.deepSeekSearchProvider, "deepseek-official");
    assert.equal(current.hasDeepSeekSearchApiKey, true);
    assert.equal(current.hasTavilyApiKey, true);
    assert.equal(current.webSearchAvailable, true);
    assert.equal(Object.hasOwn(current, "apiKey"), false);
    assert.equal(Object.hasOwn(current, "deepseekSearchApiKey"), false);
    assert.equal(Object.hasOwn(current, "tavilyApiKey"), false);
    assert.equal(current.maxTokens, 64000);
    assert.equal(current.canvasAgentTurnLimit,100);
    const invalidSearchTestResponse=await fetch(`${origin}/api/settings/search/test`,{method:"POST",headers,body:JSON.stringify({deepSeekSearchProvider:"opencode-go",deepseekSearchApiKey:"bad\nkey",tavilyApiKey:""})}),invalidSearchTest=await invalidSearchTestResponse.json();
    assert.equal(invalidSearchTestResponse.status,400);
    assert.doesNotMatch(JSON.stringify(invalidSearchTest),/saved-(?:deepseek|tavily)-secret/);
    const searchResponse = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ scope:"search", deepSeekSearchProvider:"opencode-go", deepseekSearchApiKey:"sk-deepseek-next-secret", tavilyApiKey:"tvly-next-secret" }) }), search = await searchResponse.json();
    assert.equal(searchResponse.status, 200, JSON.stringify(search));
    assert.equal(search.searchApplied, true);
    assert.equal(search.deepSeekSearchProvider, "opencode-go");
    assert.equal(search.hasDeepSeekSearchApiKey, true);
    assert.equal(search.hasTavilyApiKey, true);
    assert.equal(search.webSearchAvailable, true);
    assert.equal((await fetch(`${origin}/api/config`).then(response => response.json())).canvasAgentSearchConfigured, true);
    const savedResponse = await fetch(`${origin}/api/settings`, {
      method:"POST", headers,
      body:JSON.stringify({ scope:"api", provider:"api", apiFormat:"anthropic", apiUrl:"https://api.example.test/anthropic/", apiModel:"model-next", apiKey:"", effort:"high", timeoutSeconds:120, autoDelaySeconds:2.5, imageFormat:"png", requestTrace:true, requestTraceLimit:25 }),
    }), saved = await savedResponse.json();
    assert.equal(savedResponse.status, 200, JSON.stringify(saved));
    assert.equal(saved.providerApplied, true);
    assert.equal(saved.restartRequired, false);
    const text = await fs.promises.readFile(path.join(stateDir, "config.env"), "utf8");
    const apiStore = JSON.parse(await fs.promises.readFile(path.join(stateDir, "connections.json"), "utf8"));
    assert.equal(apiStore.connections[0].apiFormat, "anthropic");
    assert.equal(apiStore.connections[0].apiUrl, "https://api.example.test/anthropic");
    assert.equal(apiStore.connections[0].apiModel, "model-next");
    assert.equal(apiStore.connections[0].apiKey, "saved-secret");
    assert.doesNotMatch(text, /^AI_API_(?:FORMAT|URL|MODEL|KEY)=/m);
    const publicSettings = await fetch(`${origin}/api/settings`, { headers:{ Origin:origin } }).then(response => response.json());
    assert.doesNotMatch(JSON.stringify(publicSettings), /saved-secret|sk-deepseek-next-secret|tvly-next-secret/);
    assert.match(text, /^DEEPSEEK_SEARCH_API_KEY=sk-deepseek-next-secret$/m);
    assert.match(text, /^DEEPSEEK_SEARCH_PROVIDER=opencode-go$/m);
    assert.match(text, /^TAVILY_API_KEY=tvly-next-secret$/m);
    assert.doesNotMatch(text, /^AUTO_AI_DELAY_SECONDS=/m);
    const switchedResponse = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"api", provider:"codex-cli", codexModel:"gpt-hot", codexPath:"codex-next", effort:"high", timeoutSeconds:120, autoDelaySeconds:5, imageFormat:"webp", requestTrace:false, requestTraceLimit:100 }) });
    assert.equal(switchedResponse.status, 200);
    const hot = await fetch(`${origin}/api/config`).then(response => response.json());
    assert.equal(hot.aiProvider, "codex-cli");
    const systemResponse = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"system", timeoutSeconds:120, canvasAgentTurnLimit:1000000, autoDelaySeconds:2.5, imageFormat:"png", requestTrace:true, requestTraceLimit:25 }) });
    const system = await systemResponse.json();
    assert.equal(system.restartRequired, true);
    assert.equal(system.providerApplied, false);
    const afterSystem = await fetch(`${origin}/api/config`).then(response => response.json());
    assert.equal(afterSystem.aiProvider, "codex-cli");
    const updatedText = await fs.promises.readFile(path.join(stateDir, "config.env"), "utf8");
    assert.match(updatedText, /^AUTO_AI_DELAY_SECONDS=2\.5$/m);
    assert.match(updatedText, /^MAX_TOKENS=64000$/m);
    assert.match(updatedText, /^PENECHO_CANVAS_AGENT_TURN_LIMIT=1000000$/m);
    const invalidMaxTokens = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"system", maxTokens:14999 }) });
    assert.equal(invalidMaxTokens.status, 400);
    const invalidLowTurnLimit = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"system", canvasAgentTurnLimit:49 }) });
    assert.equal(invalidLowTurnLimit.status,400);
    const invalidFractionalTurnLimit = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"system", canvasAgentTurnLimit:50.5 }) });
    assert.equal(invalidFractionalTurnLimit.status,400);
    const invalidPreciseAutoDelay = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"system", autoDelaySeconds:2.55 }) });
    assert.equal(invalidPreciseAutoDelay.status,400);
    const invalid = await fetch(`${origin}/api/settings`, { method:"POST", headers, body:JSON.stringify({ ...current, scope:"api", apiKey:"", apiUrl:"file:///tmp/model", timeoutSeconds:120, autoDelaySeconds:5, imageFormat:"webp", requestTraceLimit:100 }) });
    assert.equal(invalid.status, 400);
  } finally { await stopServer(child); }
});

test("canvas shares ten persistent API and CLI connections without a server-wide selection", { timeout:10000 }, async () => {
  const { child, origin, stateDir } = await startServer(apiServerEnv("https://api.example.test", { AI_API_KEY:"default-secret" })), headers = { Origin:origin, "Content-Type":"application/json" };
  try {
    const initial = await fetch(`${origin}/api/settings/connections`, { headers:{ Origin:origin } }).then(response => response.json());
    assert.equal(initial.connections.length, 1);
    assert.equal(initial.connections[0].id, "default");
    assert.equal(initial.connections[0].removable, true);
    assert.equal(Object.hasOwn(initial, "activeConnectionId"), false);
    assert.equal(Object.hasOwn(initial.connections[0], "active"), false);
    assert.equal(Object.hasOwn(initial.connections[0], "apiKey"), false);

    const emptyEffort = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", connection:{ provider:"codex-cli", cliPath:"codex", effort:"" } }) }), emptyEffortBody = await emptyEffort.json();
    assert.equal(emptyEffort.status, 200, JSON.stringify(emptyEffortBody));
    const defaultedConnection = emptyEffortBody.connections.find(connection => connection.id === emptyEffortBody.savedId);
    assert.equal(defaultedConnection?.effort, "medium");
    const defaultedStore = JSON.parse(await fs.promises.readFile(path.join(stateDir, "connections.json"), "utf8"));
    assert.equal(defaultedStore.connections.find(connection => connection.id === emptyEffortBody.savedId)?.effort, "medium");
    const removeDefaulted = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"delete", id:emptyEffortBody.savedId }) });
    assert.equal(removeDefaulted.status, 200);

    const customEffort = "Provider_Native";
    const customResponse = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", connection:{ provider:"api", apiFormat:"openai", apiUrl:"https://custom.example.test/v1", apiModel:"custom", apiKey:"custom", effort:customEffort } }) }), customBody = await customResponse.json();
    assert.equal(customResponse.status, 200, JSON.stringify(customBody));
    assert.equal(customBody.connections.find(connection => connection.id === customBody.savedId)?.effort, customEffort);
    const customStore = JSON.parse(await fs.promises.readFile(path.join(stateDir, "connections.json"), "utf8"));
    assert.equal(customStore.connections.find(connection => connection.id === customBody.savedId)?.effort, customEffort);
    const removeCustom = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"delete", id:customBody.savedId }) });
    assert.equal(removeCustom.status, 200);

    const missingCliTest = await fetch(`${origin}/api/settings/connections/test`, { method:"POST", headers, body:JSON.stringify({ connection:{ provider:"codex-cli", cliPath:path.join(stateDir, "missing-codex"), effort:"xhigh" } }) }), missingCliBody = await missingCliTest.json();
    assert.equal(missingCliTest.status, 400);
    assert.equal(missingCliBody.installable, true, JSON.stringify(missingCliBody));
    assert.equal(missingCliBody.provider, "codex-cli");
    assert.match(missingCliBody.guidance, /chatgpt\.com\/codex\/install\.sh/);
    assert.match(missingCliBody.guidance, /codex login/);
    assert.doesNotMatch(missingCliBody.guidance, /restart/i);
    assert.equal((await fetch(`${origin}/api/settings/connections`, { headers:{ Origin:origin } }).then(response => response.json())).connections.length, 1);

    const missingKimiTest = await fetch(`${origin}/api/settings/connections/test`, { method:"POST", headers, body:JSON.stringify({ connection:{ provider:"kimi-cli", cliPath:path.join(stateDir, "missing-kimi"), effort:"high" } }) }), missingKimiBody = await missingKimiTest.json();
    assert.equal(missingKimiTest.status, 400);
    assert.equal(missingKimiBody.installable, true, JSON.stringify(missingKimiBody));
    assert.equal(missingKimiBody.provider, "kimi-cli");
    assert.match(missingKimiBody.guidance, /code\.kimi\.com\/kimi-code\/install\.sh/);
    assert.match(missingKimiBody.guidance, /kimi login/);
    assert.doesNotMatch(missingKimiBody.error, /Install it|restart PenEcho/);
    assert.doesNotMatch(missingKimiBody.guidance, /restart/i);

    const create = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", connection:{ provider:"codex-cli", cliModel:"gpt-5.6-sol", cliPath:"codex", effort:"high" } }) }), created = await create.json();
    assert.equal(create.status, 200, JSON.stringify(created));
    const codex = created.connections.find(connection => connection.provider === "codex-cli");
    assert.ok(codex?.removable);
    assert.equal(codex.name, "gpt-5.6-sol");
    assert.equal(created.connections.length, 2);

    const edit = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", id:codex.id, connection:{ provider:"codex-cli", cliModel:"gpt-5.6-sol-edited", cliPath:"codex", effort:"high" } }) }), edited = await edit.json();
    assert.equal(edit.status, 200, JSON.stringify(edited));
    assert.equal(edited.connections.find(connection => connection.id === codex.id)?.name, "gpt-5.6-sol-edited");

    const activate = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"activate", id:codex.id }) }), activated = await activate.json();
    assert.equal(activate.status, 200, JSON.stringify(activated));
    assert.equal(Object.hasOwn(activated, "activeConnectionId"), false);
    assert.equal((await fetch(`${origin}/api/config`).then(response => response.json())).aiProvider, "api");

    for (let index = 2; index <= 9; index++) {
      const preset = index === 2 ? { apiPreset:"minimax-china-coding", apiFormat:"anthropic", apiUrl:"https://api.minimaxi.com/anthropic", apiModel:"MiniMax-M3" } : { apiFormat:"openai", apiUrl:`https://api${index}.example.test/v1`, apiModel:`model-${index}` };
      const response = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", connection:{ provider:"api", ...preset, apiKey:`key-${index}`, effort:index === 2 ? "medium" : "xhigh" } }) });
      assert.equal(response.status, 200, `connection ${index}`);
    }
    const full = await fetch(`${origin}/api/settings/connections`, { headers:{ Origin:origin } }).then(response => response.json());
    assert.equal(full.connections.length, 10);
    const minimax = full.connections.find(connection => connection.apiPreset === "minimax-china-coding");
    assert.equal(minimax?.name, "MiniMax-M3");
    assert.equal(minimax?.apiFormat, "anthropic");
    assert.equal(minimax?.apiUrl, "https://api.minimaxi.com/anthropic");
    const overflow = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", connection:{ provider:"api", apiFormat:"openai", apiUrl:"https://overflow.example.test/v1", apiModel:"overflow", apiKey:"overflow", effort:"xhigh" } }) });
    assert.equal(overflow.status, 400);

    const remove = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"delete", id:codex.id }) }), removed = await remove.json();
    assert.equal(remove.status, 200, JSON.stringify(removed));
    assert.equal(Object.hasOwn(removed, "activeConnectionId"), false);
    assert.equal((await fetch(`${origin}/api/config`).then(response => response.json())).aiProvider, "api");
    const stored = JSON.parse(await fs.promises.readFile(path.join(stateDir, "connections.json"), "utf8"));
    assert.equal(stored.connections.length, 9);
    assert.equal(Object.hasOwn(stored, "activeId"), false);
    const editDefault = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"save", id:"default", connection:{ provider:"api", apiFormat:"openai", apiUrl:"https://changed.example.test/v1", apiModel:"changed", apiKey:"changed", effort:"medium" } }) }), editDefaultBody = await editDefault.json();
    assert.equal(editDefault.status, 200, JSON.stringify(editDefaultBody));
    assert.equal(editDefaultBody.savedId, "default");
    const deleteDefault = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"delete", id:"default" }) });
    assert.equal(deleteDefault.status, 200);
    const afterDeleteDefault = JSON.parse(await fs.promises.readFile(path.join(stateDir, "connections.json"), "utf8"));
    assert.equal(afterDeleteDefault.connections.length, 8);
    assert.equal(afterDeleteDefault.connections.some(connection => connection.id === "default"), false);
    const missingDefault = await fetch(`${origin}/api/settings/connections`, { method:"POST", headers, body:JSON.stringify({ action:"delete", id:"default" }) });
    assert.equal(missingDefault.status, 400);
  } finally { await stopServer(child); }
});

test("Claude CLI mode sends the canvas to the authenticated local CLI with the selected model and effort", { timeout:20000 }, async () => {
  const directory=await fs.promises.mkdtemp(path.join(os.tmpdir(),"penecho-server-claude-")),fakeCli=path.join(directory,"fake-claude.js"),record=path.join(directory,"record.json");
  await fs.promises.writeFile(fakeCli, `"use strict";const fs=require("node:fs"),args=process.argv.slice(2),input=JSON.parse(fs.readFileSync(0,"utf8").trim()),image=input.message.content.find(part=>part.type==="image"),buffer=Buffer.from(image?.source?.data||"","base64");fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({args,mediaType:image?.source?.media_type,signature:buffer.toString("ascii",0,4)}));const result={intent:"answer",observedText:"hi",message:"hello",commands:[]};process.stdout.write(JSON.stringify({type:"result",subtype:"success",result:JSON.stringify(result)}));\n`);
  const {child,origin}=await startServer(claudeServerEnv(fakeCli,{AI_EFFORT:"max"}));
  try {
    const page=await fetch(origin),cookie=page.headers.get("set-cookie")?.split(";",1)[0];
    assert.ok(cookie);
    const payload=validPayload();payload.reasoningEffort="high";
    const response=await fetch(`${origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin,Cookie:cookie},body:JSON.stringify(payload)}),body=await response.json(),saved=JSON.parse(await fs.promises.readFile(record,"utf8"));
    assert.equal(response.status,200);
    assert.equal(body.message,"hello");
    assert.equal(saved.mediaType,"image/webp");
    assert.equal(saved.signature,"RIFF");
    assert.equal(saved.args[saved.args.indexOf("--model")+1],"sonnet");
    assert.equal(saved.args[saved.args.indexOf("--effort")+1],"high");
    assert.equal(saved.args[saved.args.indexOf("--tools")+1],"");
    const configuredResponse=await fetch(`${origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin,Cookie:cookie},body:JSON.stringify(validPayload())});
    assert.equal(configuredResponse.status,200);
    const configured=JSON.parse(await fs.promises.readFile(record,"utf8"));
    assert.equal(configured.args[configured.args.indexOf("--effort")+1],"max");
  } finally {
    await stopServer(child);
    await fs.promises.rm(directory,{recursive:true,force:true});
  }
});

test("Kimi CLI mode uses the documented prompt stream, no-tools agent, and temporary canvas reference", { timeout:20000 }, async () => {
  const directory=await fs.promises.mkdtemp(path.join(os.tmpdir(),"penecho-server-kimi-")),fakeCli=path.join(directory,"fake-kimi.js"),record=path.join(directory,"record.json");
  await fs.promises.writeFile(fakeCli, `"use strict";const fs=require("node:fs"),path=require("node:path"),args=process.argv.slice(2),prompt=args[args.indexOf("--prompt")+1]||"",agentFile=args[args.indexOf("--agent-file")+1],image=/@(canvas-[0-9]+[.](?:png|webp))/.exec(prompt)?.[1];fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({args,imageExists:Boolean(image&&fs.existsSync(path.join(process.cwd(),image))),agent:fs.readFileSync(agentFile,"utf8")}));process.stdout.write(JSON.stringify({type:"message",role:"assistant",content:[{type:"text",text:'{"intent":"answer","observedText":"hi","message":"hello","commands":[]}'}]})+"\\n");\n`);
  const {child,origin}=await startServer(serverEnv({AI_PROVIDER:"kimi-cli",KIMI_CLI_PATH:fakeCli,KIMI_CLI_MODEL:"kimi-code/k3",AI_EFFORT:"medium"}));
  try {
    const page=await fetch(origin),cookie=page.headers.get("set-cookie")?.split(";",1)[0],response=await fetch(`${origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin,Cookie:cookie},body:JSON.stringify(validPayload())}),body=await response.json(),saved=JSON.parse(await fs.promises.readFile(record,"utf8"));
    assert.equal(response.status,200);
    assert.equal(body.message,"hello");
    assert.equal(saved.imageExists,true);
    assert.equal(saved.args[saved.args.indexOf("--output-format")+1],"stream-json");
    assert.ok(saved.args.includes("--agent-file"));
    assert.match(saved.agent,/tools: \[\]/);
    assert.match(saved.agent,/subagents: \[\]/);
    assert.match(saved.agent,/Use only supplied content and images[\s\S]*Even if Kimi advertises built-in tools, never invoke them[\s\S]*If the prompt contains HARNESS REQUEST\.availableTools/);
    assert.doesNotMatch(saved.agent,/must not attempt to read files/);
    assert.equal(saved.args[saved.args.indexOf("--model")+1],"kimi-code/k3");
  } finally {
    await stopServer(child);
    await fs.promises.rm(directory,{recursive:true,force:true});
  }
});

test("API mode consumes true upstream SSE and reports receiving before validation", { timeout:20000 }, async () => {
  const responseContent=JSON.stringify({intent:"answer",commands:[{tool:"write_text",x:10,y:10,text:"streamed",fontSize:24,maxWidth:300,lineHeight:1.35}]}),
    upstream=await startApiServer(responseContent,{stream:true,streamDelayMs:10}),running=await startServer(apiServerEnv(upstream.origin));
  try {
    const response=await fetch(`${running.origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/x-ndjson"},body:JSON.stringify(validPayload())}),
      events=await progressEvents(response),phases=events.filter(event=>event.type==="progress").map(event=>event.phase),terminal=events.at(-1);
    assert.equal(response.status,200);
    assert.deepEqual(phases,["received","preparing-image","connecting","waiting","receiving","validating"]);
    assert.equal(terminal.type,"result");
    assert.equal(terminal.data.commands[0].text,"streamed");
    assert.equal(JSON.parse(upstream.requests[0]).stream,true);
  } finally { await stopServer(running.child); await new Promise(resolve=>upstream.server.close(resolve)); }
});

test("shared PenEcho server canvases support authorized metadata-first CRUD", { timeout:20000 }, async () => {
  const stateDir=testStateDir({}),
    {child,origin}=await startServer(serverEnv({PENECHO_STATE_DIR:stateDir})),
    snapshot=validSharedCanvas(undefined,{version:undefined,view:{scale:0.5,panX:120,panY:240,navigationLocked:true}}),
    mutationHeaders={"Content-Type":"application/json",Origin:origin};
  try {
    const created=await fetch(`${origin}/api/canvases`,{method:"POST",headers:mutationHeaders,body:JSON.stringify(snapshot)}),
      createdBody=await created.json();
    assert.equal(created.status,201,JSON.stringify(createdBody));
    assert.equal(createdBody.canvas.id,snapshot.id);
    assert.equal(createdBody.canvas.tileCount,1);
    assert.equal(Object.hasOwn(createdBody.canvas,"tiles"),false);
    assert.equal(Object.hasOwn(createdBody.canvas,"widgets"),false);

    const listed=await fetch(`${origin}/api/canvases`),
      listedBody=await listed.json();
    assert.equal(listed.status,200);
    assert.equal(listedBody.canvases.length,1);
    assert.equal(listedBody.canvases[0].id,snapshot.id);
    assert.equal(listedBody.canvases[0].preview,PNG);
    assert.equal(Object.hasOwn(listedBody.canvases[0],"tiles"),false);

    const loaded=await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`),
      loadedBody=await loaded.json();
    assert.equal(loaded.status,200);
    assert.deepEqual(loadedBody.canvas.tiles,snapshot.tiles);
    assert.deepEqual(loadedBody.canvas.widgets,[]);
    assert.equal(loadedBody.canvas.version,1);
    assert.equal(loadedBody.canvas.view.navigationLocked,true);

    const changed={...snapshot,name:"Updated shared design",theme:"future-theme",createdAt:Date.now(),view:{scale:0.5,panX:120,panY:240}};
    const updated=await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`,{method:"PUT",headers:mutationHeaders,body:JSON.stringify(changed)}),
      updatedBody=await updated.json();
    assert.equal(updated.status,200,JSON.stringify(updatedBody));
    assert.equal(updatedBody.canvas.name,"Updated shared design");
    assert.equal(updatedBody.canvas.theme,"studio");
    const legacyLoaded=await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`).then(response=>response.json());
    assert.equal(legacyLoaded.canvas.view.navigationLocked,false);
    assert.equal(legacyLoaded.canvas.theme,"studio");

    const renamed=await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`,{method:"PATCH",headers:mutationHeaders,body:JSON.stringify({name:"Renamed from History"})}),
      renamedBody=await renamed.json();
    assert.equal(renamed.status,200,JSON.stringify(renamedBody));
    assert.equal(renamedBody.canvas.name,"Renamed from History");
    assert.equal((await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`).then(response=>response.json())).canvas.name,"Renamed from History");
    const blankRename=await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`,{method:"PATCH",headers:mutationHeaders,body:JSON.stringify({name:"   "})});
    assert.equal(blankRename.status,400);

    const invalidId=await fetch(`${origin}/api/canvases/../../package.json`);
    assert.equal(invalidId.status,404);
    const invalidSnapshot=await fetch(`${origin}/api/canvases`,{method:"POST",headers:mutationHeaders,body:JSON.stringify({...validSharedCanvas(),preview:"data:text/plain;base64,SGk="})});
    assert.equal(invalidSnapshot.status,400);

    const removed=await fetch(`${origin}/api/canvases/${encodeURIComponent(snapshot.id)}`,{method:"DELETE",headers:{Origin:origin}});
    assert.equal(removed.status,200,await removed.text());
    assert.equal((await fetch(`${origin}/api/canvases`)).status,200);
    assert.deepEqual(await fetch(`${origin}/api/canvases`).then(response=>response.json()),{canvases:[]});
  } finally {
    await stopServer(child);
  }
});

test("Canvas metadata-only lists validated document identity without content and V2 keeps its saved view region", { timeout:20000 }, async () => {
  const stateDir=testStateDir({}),{child,origin}=await startServer(serverEnv({PENECHO_STATE_DIR:stateDir})),
    headers={"Content-Type":"application/json",Origin:origin},legacy=validSharedCanvas(),base=validSharedCanvasBundle(),
    documentId="document-identity-1",region={x:144,y:288,w:1200,h:800},
    modern={...base,extensions:{...base.extensions,penechoDocument:{version:1,documentId}},manifest:{...base.manifest,view:{...base.manifest.view,region}}},
    invalidBase=validSharedCanvasBundle(`${Date.now()}-123e4567-e89b-12d3-a456-426614174201`),
    invalidIdentity={...invalidBase,extensions:{...invalidBase.extensions,penechoDocument:{version:99,documentId:"unknown-version-document"}}};
  try {
    const legacyResponse=await fetch(`${origin}/api/canvases`,{method:"POST",headers,body:JSON.stringify(legacy)}),
      modernResponse=await fetch(`${origin}/api/canvases`,{method:"POST",headers,body:JSON.stringify(modern)}),
      invalidResponse=await fetch(`${origin}/api/canvases`,{method:"POST",headers,body:JSON.stringify(invalidIdentity)});
    assert.equal(legacyResponse.status,201,await legacyResponse.text());
    assert.equal(modernResponse.status,201,await modernResponse.text());
    assert.equal(invalidResponse.status,201,await invalidResponse.text());

    const metadataResponse=await fetch(`${origin}/api/canvases?metadataOnly=1`),metadata=await metadataResponse.json();
    assert.equal(metadataResponse.status,200);
    const legacyEntry=metadata.canvases.find(item=>item.id===legacy.id),modernEntry=metadata.canvases.find(item=>item.id===base.id),invalidEntry=metadata.canvases.find(item=>item.id===invalidBase.id);
    assert.deepEqual(Object.keys(legacyEntry).sort(),["animationCount","createdAt","documentId","hasPreview","id","imageCount","name","projectId","revisionId","textBoxCount","theme","tileCount","updatedAt","version","widgetCount"]);
    assert.equal(legacyEntry.documentId,null,"legacy snapshots without document identity remain valid");
    assert.deepEqual(Object.keys(modernEntry).sort(),["animationCount","createdAt","documentId","hasPreview","id","imageCount","name","projectId","revisionId","textBoxCount","theme","tileCount","updatedAt","version","widgetCount"]);
    assert.equal(modernEntry.documentId,documentId);
    for (const [entry, version, widgetCount] of [[legacyEntry,1,0],[modernEntry,2,1],[invalidEntry,2,1]]) {
      assert.equal(entry.version,version);
      assert.equal(entry.projectId,"uncategorized");
      assert.equal(entry.theme,"studio");
      assert.equal(entry.hasPreview,true);
      assert.equal(entry.tileCount,1);
      assert.equal(entry.widgetCount,widgetCount);
      for (const key of ["animationCount","textBoxCount","imageCount"]) assert.equal(entry[key],0);
      for (const key of ["preview","assets","tiles","widgets","manifest","extensions"]) assert.equal(Object.hasOwn(entry,key),false);
    }
    assert.equal(invalidEntry.documentId,null,"unknown identity versions are not advertised");
    assert.equal(Object.hasOwn(modernEntry,"preview"),false);
    assert.equal(Object.hasOwn(modernEntry,"assets"),false);

    const loaded=await fetch(`${origin}/api/canvases/${encodeURIComponent(base.id)}`).then(response=>response.json());
    assert.deepEqual(loaded.canvas.manifest.view.region,region);
    assert.equal(loaded.canvas.extensions.penechoDocument.documentId,documentId);
  } finally { await stopServer(child); }
});

test("shared canvas v2 is one portable bundle and server projects move without rewriting it", { timeout:20000 }, async () => {
  const stateDir=testStateDir({}),{child,origin}=await startServer(serverEnv({PENECHO_STATE_DIR:stateDir})),
    headers={"Content-Type":"application/json",Origin:origin},bundle=validSharedCanvasBundle();
  try {
    const initialProjects=await fetch(`${origin}/api/canvas-projects`).then(response=>response.json());
    assert.deepEqual(initialProjects.projects.map(project=>project.id),["uncategorized"]);
    const createdProjectResponse=await fetch(`${origin}/api/canvas-projects`,{method:"POST",headers,body:JSON.stringify({name:"Research"})}),
      createdProject=(await createdProjectResponse.json()).project;
    assert.equal(createdProjectResponse.status,201);
    assert.match(createdProject.id,/^project-/);

    const created=await fetch(`${origin}/api/canvases`,{method:"POST",headers,body:JSON.stringify({...bundle,projectId:createdProject.id})}),
      createdBody=await created.json();
    assert.equal(created.status,201,JSON.stringify(createdBody));
    assert.equal(createdBody.canvas.version,2);
    assert.equal(createdBody.canvas.projectId,createdProject.id);
    assert.equal(createdBody.canvas.widgetCount,1);

    const bundleFile=path.join(stateDir,"canvases","shared",`${bundle.id}.json`),
      stored=JSON.parse(await fs.promises.readFile(bundleFile,"utf8")),beforeMove=await fs.promises.readFile(bundleFile,"utf8");
    assert.equal(stored.version,2);
    assert.equal(stored.bundleVersion,2);
    assert.equal(stored.assets.filter(asset=>asset.kind==="widget").length,1);
    assert.equal(Object.hasOwn(stored,"projectId"),false);
    assert.equal(Object.hasOwn(stored,"id"),false);
    assert.deepEqual(stored.extensions,bundle.extensions);
    assert.deepEqual(stored.manifest.canvasSize,{width:20000,height:20000});

    const loaded=await fetch(`${origin}/api/canvases/${encodeURIComponent(bundle.id)}`).then(response=>response.json());
    assert.equal(loaded.canvas.version,2);
    assert.equal(loaded.canvas.id,bundle.id);
    assert.equal(loaded.canvas.projectId,createdProject.id);
    assert.equal(loaded.canvas.assets.find(asset=>asset.kind==="widget").metadata.widgetId,"widget-1");

    const moved=await fetch(`${origin}/api/canvases/${encodeURIComponent(bundle.id)}/project`,{method:"PUT",headers,body:JSON.stringify({projectId:"uncategorized"})});
    assert.equal(moved.status,200,await moved.text());
    assert.equal(await fs.promises.readFile(bundleFile,"utf8"),beforeMove);

    await fetch(`${origin}/api/canvases/${encodeURIComponent(bundle.id)}/project`,{method:"PUT",headers,body:JSON.stringify({projectId:createdProject.id})});
    const removed=await fetch(`${origin}/api/canvas-projects/${encodeURIComponent(createdProject.id)}`,{method:"DELETE",headers:{Origin:origin}}),removedBody=await removed.json();
    assert.equal(removed.status,200,JSON.stringify(removedBody));
    assert.equal(removedBody.project.movedCanvasCount,1);
    const listed=await fetch(`${origin}/api/canvases`).then(response=>response.json());
    assert.equal(listed.canvases[0].projectId,"uncategorized");
    assert.equal(await fs.promises.readFile(bundleFile,"utf8"),beforeMove);

    const cloudBundle=structuredClone(bundle);
    for(const key of ["version","id","createdAt","updatedAt","name"])delete cloudBundle[key];
    const importedResponse=await fetch(`${origin}/api/canvases`,{method:"POST",headers,body:JSON.stringify(cloudBundle)}),
      imported=(await importedResponse.json()).canvas;
    assert.equal(importedResponse.status,201);
    assert.match(imported.id,/^\d{13}-[a-f0-9-]{36}$/);
    assert.equal(imported.version,2);
    assert.equal(imported.projectId,"uncategorized");
    const importedBundle=await fetch(`${origin}/api/canvases/${encodeURIComponent(imported.id)}`).then(response=>response.json());
    assert.equal(importedBundle.canvas.manifest.format,"penecho-raster-tiles");
    assert.equal(importedBundle.canvas.assets.find(asset=>asset.kind==="widget").metadata.widgetId,"widget-1");
  } finally { await stopServer(child); }
});

test("enabled plugin documents reach the model and gate html_widget commands", { timeout:20000 }, async () => {
  const command = (pluginId="weather", html="<!doctype html><title>Weather</title>", placement = {}) => JSON.stringify({ intent:"answer", commands:[{ tool:"html_widget", pluginId, x:100, y:200, w:1200, h:700, title:"Weather", refreshSeconds:900, html, ...placement }] }),
    upstream = await startApiServer("", { response:({index}) => {
      const professional = placement => command("flowchart", undefined, { sourceFormat:"mermaid", copyText:"flowchart LR\nA --> B", ...placement });
      return { body:index === 0 ? command("weather", "x".repeat(200000)) : index === 2 ? command("stocks") : index === 3 ? command("weather", "x".repeat(200001)) : index === 4 ? command("weather", undefined, { x:17900, y:19300, w:2400, h:1150 }) : index === 5 ? command("image-search", undefined, { copyText:"aurora", copyLabel:"Copy query" }) : index === 6 ? command("flowchart", undefined, { diagramKind:"process", sourceFormat:"bpmn-xml", frameworkVersion:"penecho-professional-diagrams-v1", copyText:'<?xml version="1.0"?><definitions />' }) : index === 7 ? professional({ w:7800, h:2100 }) : index === 8 ? professional({ w:10000, h:20000 }) : index === 9 ? professional({ w:8000, h:6000 }) : command() };
    } }),
    {child,origin} = await startServer(apiServerEnv(upstream.origin));
  try {
    const descriptor = weatherPluginDescriptor(), enabled = validPayload();
    enabled.plugins = [descriptor];
    const acceptedResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(enabled) }),
      accepted = await acceptedResponse.json();
    assert.equal(acceptedResponse.status, 200);
    assert.equal(accepted.commands.length, 1);
    assert.equal(accepted.commands[0].tool, "html_widget");
    assert.equal(accepted.commands[0].html.length, 200000);
    const outbound = JSON.parse(upstream.requests[0]),
      modelInput = JSON.parse(outbound.messages[1].content.find(part => part.type === "text").text);
    const { styles:ignoredStyles, ...modelDescriptor } = descriptor;
    assert.equal(Object.keys(modelInput)[0], "languagePolicy");
    assert.ok(Object.keys(modelInput).indexOf("enabledPlugins") < Object.keys(modelInput).indexOf("trigger"));
    assert.deepEqual(modelInput.enabledPlugins, [modelDescriptor]);
    assert.equal("styles" in modelInput.enabledPlugins[0], false);
    assert.equal(Object.keys(modelInput).at(-1), "widgetGeometry");
    assert.deepEqual(modelInput.widgetGeometry.viewportBucket, { w:1000, h:1000, rounding:"ceil-to-1000-before-halving" });
    assert.deepEqual(modelInput.widgetGeometry.max, { w:500, h:500 });
    assert.match(modelInput.widgetRenderingPolicy, /Layout and typography must be designed together/);
    assert.match(modelInput.widgetRenderingPolicy, /clamp\(\) with container- or viewport-relative units/);
    assert.match(modelInput.widgetRenderingPolicy, /Width-only or height-only resizing changes the layout viewport[\s\S]*?SVG or professional-graphic bounds tight on every side with only slight padding/);
    assert.match(modelInput.widgetRenderingPolicy, /prominent without crowding[\s\S]*comfortably readable/);
    assert.match(modelInput.widgetRenderingPolicy, /Do not fix overflow by making text excessively small[\s\S]*do not use oversized text/);
    assert.match(modelInput.widgetRenderingPolicy, /reflowing, regrouping, shortening secondary copy, or choosing a more appropriate widget size/);
    assert.match(modelInput.widgetRenderingPolicy, /verify the longest labels and every section at the actual widget dimensions/);
    assert.match(modelInput.widgetRenderingPolicy, /For SVG, size text relative to its viewBox, not browser defaults/);
    assert.match(modelInput.widgetRenderingPolicy, /Match the current uiTheme and nearby Canvas visual language/);
    assert.doesNotMatch(modelInput.widgetRenderingPolicy, /180-240px|at least 100px|at least 80px/);
    assert.match(modelInput.widgetRenderingPolicy, /visualization backdrop transparent by default[\s\S]*smallest necessary opaque or translucent backing[\s\S]*materially improves contrast, legibility, semantic grouping, or media presentation/);
    assert.match(modelInput.widgetRenderingPolicy, /no outer background, border, corner radius, or box shadow/);

    const disabledResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(validPayload()) }),
      disabled = await disabledResponse.json();
    assert.equal(disabledResponse.status, 200);
    assert.deepEqual(disabled.commands, []);

    for (const index of [2, 3]) {
      const response = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(enabled) }),
        body = await response.json();
      assert.equal(response.status, 200, `request ${index}`);
      assert.deepEqual(body.commands, [], `request ${index}`);
    }

    const edgeResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(enabled) }),
      edge = await edgeResponse.json();
    assert.equal(edgeResponse.status, 200);
    assert.deepEqual({ x:edge.commands[0].x, y:edge.commands[0].y, w:edge.commands[0].w, h:edge.commands[0].h }, { x:17600, y:18850, w:2400, h:1150 });

    const imagePayload = validPayload();
    imagePayload.plugins = [builtInPluginDescriptor("image-search", ["https://commons.wikimedia.org", "https://upload.wikimedia.org", "https://api.openverse.org"])];
    const imageResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(imagePayload) }),
      imageBody = await imageResponse.json();
    assert.equal(imageResponse.status, 200);
    assert.equal(imageBody.commands[0].pluginId, "image-search");
    assert.equal("copyText" in imageBody.commands[0], false);
    assert.equal("copyLabel" in imageBody.commands[0], false);

    const flowchartPayload = validPayload();
    flowchartPayload.visibleRect = { x:0, y:0, w:10000, h:10000 };
    flowchartPayload.plugins = [builtInPluginDescriptor("flowchart")];
    const flowchartResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(flowchartPayload) }),
      flowchartBody = await flowchartResponse.json();
    assert.equal(flowchartResponse.status, 200);
    assert.equal(flowchartBody.commands[0].pluginId, "flowchart");
    assert.equal(flowchartBody.commands[0].sourceFormat, "bpmn-xml");
    assert.equal(flowchartBody.commands[0].copyText, '<?xml version="1.0"?><definitions />');
    assert.equal(flowchartBody.commands[0].copyLabel, "Copy bpmn-xml");

    const wideFlowchartResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(flowchartPayload) }),
      wideFlowchart = await wideFlowchartResponse.json(),
      wideOutbound = JSON.parse(upstream.requests[7]),
      wideModelInput = JSON.parse(wideOutbound.messages[1].content.find(part => part.type === "text").text);
    assert.equal(wideFlowchartResponse.status, 200);
    assert.deepEqual({ w:wideFlowchart.commands[0].w, h:wideFlowchart.commands[0].h }, { w:7800, h:2100 });
    assert.deepEqual(wideModelInput.widgetGeometry.max, { w:5000, h:5000 });
    assert.equal(wideOutbound.messages[0].content, outbound.messages[0].content);
    assert.match(wideOutbound.messages[0].content, /Follow the request-specific min and max dimensions in modelInput\.widgetGeometry/);
    assert.match(wideOutbound.messages[0].content, /bounds are not size targets[\s\S]*?do not make a widget large[\s\S]*?do not minimize it/);
    assert.match(wideOutbound.messages[0].content, /semantic source[\s\S]*?appropriate browser library loaded on demand inside that widget/);
    assert.match(wideOutbound.messages[0].content, /following any matching plugin renderer contract first/);
    assert.match(wideOutbound.messages[0].content, /mature, fixed, documented browser entries[\s\S]*?never use latest tags[\s\S]*?guess internal \/lib or \/dist paths[\s\S]*?invent library APIs/);
    assert.match(wideOutbound.messages[0].content, /never clear a successful render because a non-rendering follow-up fails/);

    const oversizedFlowchartResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(flowchartPayload) }),
      oversizedFlowchart = await oversizedFlowchartResponse.json();
    assert.equal(oversizedFlowchartResponse.status, 200);
    assert.deepEqual({ w:oversizedFlowchart.commands[0].w, h:oversizedFlowchart.commands[0].h }, { w:2500, h:5000 });

    const areaPayload = { ...flowchartPayload, visibleRect:{ x:0, y:0, w:20000, h:20000 } },
      areaResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(areaPayload) }),
      areaBody = await areaResponse.json();
    assert.equal(areaResponse.status, 200);
    assert.deepEqual({ w:areaBody.commands[0].w, h:areaBody.commands[0].h }, { w:7302, h:5477 });
    assert.ok(areaBody.commands[0].w * areaBody.commands[0].h <= 40000000);

    const malformed = validPayload();
    malformed.plugins = [{ ...descriptor, connect:["https://*.open-meteo.com"] }];
    const rejected = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(malformed) });
    assert.equal(rejected.status, 400);
    const oversized = validPayload();
    oversized.plugins = [{ ...descriptor, document:"x".repeat(100001) }];
    const oversizedResponse = await fetch(`${origin}/api/ai/command`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(oversized) });
    assert.equal(oversizedResponse.status, 400);
    assert.equal(upstream.requests.length, 10);
  } finally {
    await stopServer(child);
    await new Promise(resolve => upstream.server.close(resolve));
  }
});

test("widget refinement applies an exact uniquely located patch without a model retry", { timeout:20000 }, async () => {
  const patch = [
      "--- a/widget.html",
      "+++ b/widget.html",
      "@@ -40,99 +42,70 @@",
      " <main>",
      "-<h1>Old</h1>",
      "+<h1>Updated</h1>",
      " <p>Keep</p>",
      "",
    ].join("\n"),
    upstream = await startApiServer(JSON.stringify({ intent:"answer", commands:[{ tool:"widget_patch", patch }] })),
    running = await startServer(apiServerEnv(upstream.origin)), payload = validPayload();
  payload.trigger = "manual";
  payload.userAction = "answer";
  payload.plugins = [builtInPluginDescriptor("general")];
  payload.widgetEdit = {
    mode:"replace",
    widgetType:"html_widget",
    pluginId:"general",
    title:"Existing widget",
    instructionMode:"nearby-dirty",
    box:{ x:120, y:240, w:1200, h:700 },
    html:"<!doctype html>\n<main>\n<h1>Old</h1>\n<p>Keep</p>\n</main>\n",
    sourceFormat:"html",
    sourceMirrorsHtml:true,
    refreshSeconds:0,
  };
  try {
    const response = await fetch(`${running.origin}/api/ai/command`, { method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(payload) }),
      result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.attempts, 1);
    assert.equal(upstream.requests.length, 1);
    assert.match(result.commands[0].html, /<h1>Updated<\/h1>/);
    const { metadata:modelInput, files } = parseRefineModelText(outboundModelText(upstream.requests[0]));
    assert.equal("html" in modelInput.widgetEdit, false);
    assert.equal("source" in modelInput.widgetEdit, false);
    assert.deepEqual(files.map(file => ({ path:file.path, content:file.content, originalEndsWithNewline:file.originalEndsWithNewline })),
      widgetPatchFiles(payload.widgetEdit).map(file => ({ path:file.path, content:file.content, originalEndsWithNewline:file.originalEndsWithNewline })));
  } finally {
    await stopServer(running.child);
    await new Promise(resolve => upstream.server.close(resolve));
  }
});

test("widget host CSP permits on-demand HTTPS resources inside the isolated widget", { timeout:10000 }, async () => {
  const {child,origin} = await startServer(serverEnv());
  try {
    const query = new URLSearchParams();
    query.append("connect", "https://geocoding-api.open-meteo.com");
    query.append("connect", "https://api.open-meteo.com");
    const response = await fetch(`${origin}/widget-host.html?${query}`), policy = response.headers.get("content-security-policy");
    assert.equal(response.status, 200);
    assert.match(policy, /script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https:/);
    assert.match(policy, /style-src 'unsafe-inline' https:/);
    assert.match(policy, /connect-src 'self' https:/);
    assert.match(policy, /img-src data: blob: https:/);
    assert.match(policy, /frame-ancestors 'self'/);
    const offlinePolicy = (await fetch(`${origin}/widget-host.html`)).headers.get("content-security-policy");
    assert.match(offlinePolicy, /connect-src 'self' https:/);
    const renderer = await fetch(`${origin}/widget-renderer.js`);
    assert.equal(renderer.status, 200);
    assert.match(renderer.headers.get("content-type"), /^application\/javascript/);
    assert.equal(renderer.headers.get("cross-origin-resource-policy"), "cross-origin");
    assert.equal(renderer.headers.get("access-control-allow-origin"), "*");
    assert.match(await renderer.text(), /html2canvas/);
    const visualVendor=await fetch(`${origin}/visual-explainer-vendor.js`),visualRuntime=await fetch(`${origin}/visual-explainer-runtime.js`);
    assert.equal(visualVendor.status,200);
    assert.match(visualVendor.headers.get("content-type"),/^application\/javascript/);
    assert.equal(visualVendor.headers.get("cross-origin-resource-policy"),"cross-origin");
    assert.match(await visualVendor.text(),/AntVInfographic/);
    assert.equal(visualRuntime.status,200);
    assert.equal(visualRuntime.headers.get("cross-origin-resource-policy"),"cross-origin");
    assert.match(await visualRuntime.text(),/penecho-visual-explainer-diagnostics/);

    const privateData = await fetch(`${origin}/api/widget-fetch?url=${encodeURIComponent("https://127.0.0.1/")}`, { headers:{ Origin:origin } });
    assert.equal(privateData.status, 403);
    assert.match(await privateData.text(), /Local and private destinations/);
    const configScript = await fetch(`${origin}/api/config.js`).then(response => response.text()),
      accessSession = /"accessSessionToken":"([A-Za-z0-9_-]+)"/.exec(configScript)?.[1];
    assert.match(accessSession, /^[A-Za-z0-9_-]{40,}$/);
    const staleSessionHost = await fetch(`${origin}/widget-host.html?access-session=${accessSession}stale`);
    assert.equal(staleSessionHost.status, 200, "an open Canvas survives a server restart with its previous process token");
    assert.match(await staleSessionHost.text(), /widget-host\.js/);
    const duplicateSession = new URLSearchParams();
    duplicateSession.append("access-session", accessSession);
    duplicateSession.append("access-session", accessSession);
    const duplicateSessionHost = await fetch(`${origin}/widget-host.html?${duplicateSession}`);
    assert.equal(duplicateSessionHost.status, 400);
    assert.match(await duplicateSessionHost.text(), /Invalid widget host session/);
    const sandboxedWidgetData = await fetch(`${origin}/api/widget-fetch`, {
      method:"POST",
      headers:{ "Content-Type":"application/json", "X-PenEcho-Session":accessSession },
      body:JSON.stringify({ url:"https://127.0.0.1:8443/image.png" }),
    });
    assert.equal(sandboxedWidgetData.status, 403);
    assert.match(await sandboxedWidgetData.text(), /Local and private destinations/);
    assert.equal((await fetch(`${origin}/api/widget-fetch?url=${encodeURIComponent("http://example.com/")}`, { headers:{ Origin:origin } })).status, 400);
    assert.equal((await fetch(`${origin}/api/widget-fetch?url=${encodeURIComponent("https://example.com/")}`)).status, 403);

    for (const values of [
      ["https://*.open-meteo.com"],
      ["https://api.open-meteo.com/v1"],
      ["https://api.open-meteo.com", "https://api.open-meteo.com"],
      ["http://api.open-meteo.com"],
    ]) {
      const invalid = new URLSearchParams();
      for (const value of values) invalid.append("connect", value);
      assert.equal((await fetch(`${origin}/widget-host.html?${invalid}`)).status, 400);
    }
  } finally {
    await stopServer(child);
  }
});

test("request tracing retains the configured number of complete image and model exchanges", { timeout: 20000 }, async () => {
  const directory=await fs.promises.mkdtemp(path.join(os.tmpdir(),"penecho-request-trace-")),responseContent=JSON.stringify({intent:"answer",observedText:"trace input",message:"trace reply",commands:[]}),upstream=await startApiServer(responseContent),{child,origin}=await startServer(apiServerEnv(upstream.origin,{PENECHO_STATE_DIR:directory,PENECHO_REQUEST_TRACE:"true",PENECHO_REQUEST_TRACE_LIMIT:"2",PENECHO_DEBUG_ARTIFACTS:"false"}));
  try {
    const responses=[];
    for(let index=0;index<3;index++){
      const response=await fetch(`${origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(validPayload())});
      assert.equal(response.status,200);
      responses.push(await response.json());
    }
    const root=path.join(directory,"logs","requests"),directories=(await fs.promises.readdir(root,{withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
    assert.equal(directories.length,2);
    assert.equal(directories.some(name=>name.endsWith(responses[0].requestId)),false);
    const newest=directories.find(name=>name.endsWith(responses[2].requestId));
    assert.ok(newest);
    const trace=JSON.parse(await fs.promises.readFile(path.join(root,newest,"trace.json"),"utf8")),serialized=JSON.stringify(trace);
    assert.equal(trace.status,"completed");
    assert.equal(trace.image.file,"atlas.png");
    assert.equal(trace.image.mimeType,"image/png");
    assert.ok(trace.image.bytes>0);
    assert.equal(trace.image.preferredFile,"atlas.webp");
    assert.equal(trace.image.preferredMimeType,"image/webp");
    assert.ok(trace.image.preferredBytes>0);
    assert.equal(trace.image.encoding.lossless,true);
    assert.ok((await fs.promises.stat(path.join(root,newest,"atlas.png"))).size>0);
    assert.ok((await fs.promises.stat(path.join(root,newest,"atlas.webp"))).size>0);
    const pngPixels=await sharp(await fs.promises.readFile(path.join(root,newest,"atlas.png"))).toColourspace("srgb").ensureAlpha().raw().toBuffer({resolveWithObject:true}),webpPixels=await sharp(await fs.promises.readFile(path.join(root,newest,"atlas.webp"))).toColourspace("srgb").ensureAlpha().raw().toBuffer({resolveWithObject:true});
    assert.deepEqual(webpPixels.info,pngPixels.info);
    assert.deepEqual(webpPixels.data,pngPixels.data);
    assert.equal(trace.attempts.length,1);
    assert.equal(trace.attempts[0].outbound.provider,"api");
    assert.equal(trace.attempts[0].outbound.image,"atlas.webp");
    assert.equal(trace.attempts[0].outbound.imageMimeType,"image/webp");
    assert.equal(trace.attempts[0].outbound.imageBytes,trace.image.preferredBytes);
    assert.match(serialized,/<saved as atlas\.webp>/);
    assert.equal(serialized.includes("test-key"),false);
    assert.equal(trace.attempts[0].response.rawContent,responseContent);
    assert.equal(trace.attempts[0].response.parsed.observedText,"trace input");
    assert.equal(trace.final.httpStatus,200);
    assert.equal(trace.final.body.requestId,responses[2].requestId);
    const outbound=JSON.parse(upstream.requests.at(-1)),imageUrl=outbound.messages[1].content.find(part=>part.type==="image_url").image_url.url;
    assert.match(imageUrl,/^data:image\/webp;base64,/);
  } finally {
    await stopServer(child);
    await new Promise(resolve=>upstream.server.close(resolve));
    await fs.promises.rm(directory,{recursive:true,force:true});
  }
});

test("model parsing recovers a complete final JSON object from wrapper text and trailing junk", { timeout: 20000 }, async () => {
  const message='Keep literal braces { and }, a backslash \\, and an escaped quote " intact.',command={tool:"write_text",x:10,y:10,text:"Recovered",fontSize:80,maxWidth:400,lineHeight:1.35},responseContent=`Model response:\n${JSON.stringify({intent:"answer",observedText:"robust JSON",message,commands:[command]})}]}`,
    upstream=await startApiServer(responseContent),{child,origin}=await startServer(apiServerEnv(upstream.origin));
  try {
    const response=await fetch(`${origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(validPayload())}),body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.message,message);
    assert.equal(body.commands.length,1);
    assert.equal(body.commands[0].tool,"write_text");
    assert.equal(body.commands[0].text,"Recovered");
  } finally {
    await stopServer(child);
    await new Promise(resolve=>upstream.server.close(resolve));
  }
});

test("API mode accepts a valid simple native draw", { timeout: 20000 }, async () => {
  const responseContent=JSON.stringify({intent:"plot",commands:[{tool:"draw",origin:[100,100],types:["rect"],items:[[0,0,4000,4000]]}]}),upstream=await startApiServer(responseContent),{child,origin}=await startServer(apiServerEnv(upstream.origin));
  try {
    const payload=validPayload();payload.trigger="manual";payload.userAction="plot";
    const response=await fetch(`${origin}/api/ai/command`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}),body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.attempts,1);
    assert.equal(body.commands[0]?.tool,"draw");
  } finally {
    await stopServer(child);
    await new Promise(resolve=>upstream.server.close(resolve));
  }
});

test("Codex LAN mode accepts the machine address and rejects attacker-selected Hosts and origins", { timeout: 20000 }, async () => {
  const lanAddress = Object.values(os.networkInterfaces()).flat().find(entry => !entry.internal && (entry.family === 4 || entry.family === "IPv4"))?.address || os.hostname();
  const { child, origin } = await startServer(serverEnv({ HOST: "0.0.0.0" }));
  try {
    const port = new URL(origin).port;
    const attackerPage = await httpRequest(origin, { headers: { Host: `attacker.example:${port}` } });
    assert.equal(attackerPage.status, 421);
    assert.equal(attackerPage.headers["set-cookie"], undefined);

    const canonicalPage = await httpRequest(origin, { headers: { Host: `${lanAddress}:3888` } }), setCookie = canonicalPage.headers["set-cookie"]?.[0], cookie = setCookie?.split(";", 1)[0];
    assert.equal(canonicalPage.status, 200);
    assert.ok(cookie);

    const firstLocalCookie = (await httpRequest(origin, { headers: { Host:"localhost:3888" } })).headers["set-cookie"]?.[0].split("=",1)[0],
      secondLocalCookie = (await httpRequest(origin, { headers: { Host:"localhost:4000" } })).headers["set-cookie"]?.[0].split("=",1)[0];
    assert.ok(firstLocalCookie);
    assert.ok(secondLocalCookie);
    assert.notEqual(firstLocalCookie,secondLocalCookie);

    const attackerPost = await httpRequest(origin, { method: "POST", pathText: "/api/ai/command", headers: { Host: `attacker.example:${port}`, Origin: `http://attacker.example:${port}`, Cookie: cookie, "Content-Type": "application/json", "Content-Length": 2 }, body: "{}" });
    assert.equal(attackerPost.status, 421);

    const wrongOrigin = await httpRequest(origin, { method: "POST", pathText: "/api/ai/command", headers: { Host: `${lanAddress}:3888`, Origin: "http://attacker.example", Cookie: cookie, "Content-Type": "application/json", "Content-Length": 2 }, body: "{}" });
    assert.equal(wrongOrigin.status, 403);

    const authorized = await httpRequest(origin, { method: "POST", pathText: "/api/ai/command", headers: { Host: `${lanAddress}:3888`, Origin: `http://${lanAddress}:3888`, Cookie: cookie, "Content-Type": "application/json", "Content-Length": 2 }, body: "{}" });
    assert.equal(authorized.status, 400);
  } finally {
    await stopServer(child);
  }
});

test("debug persistence redacts recognized and generated text", { timeout: 20000 }, async () => {
  const marker = `sensitive-${Date.now()}-${Math.random()}`;
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "penecho-redaction-test-")), fakeCli = path.join(directory, "fake-codex.js"), promptFile = path.join(directory, "prompt.txt");
  await fs.promises.writeFile(fakeCli, `"use strict";const fs=require("node:fs"),path=require("node:path");let input="";process.stdin.setEncoding("utf8");process.stdin.on("data",chunk=>input+=chunk);process.stdin.on("end",()=>{fs.writeFileSync(path.join(__dirname,"prompt.txt"),input);const at=process.argv.indexOf("-o");fs.writeFileSync(process.argv[at+1],'{"intent":"none","commands":[]}');});\n`);
  const { child, origin, stateDir } = await startServer(serverEnv({ PENECHO_DEBUG_ARTIFACTS: "true", CODEX_CLI_PATH: fakeCli }));
  try {
    const page = await fetch(origin), cookie = page.headers.get("set-cookie")?.split(";", 1)[0], malformed = validPayload();
    malformed.userAction = { value: marker };
    const malformedResponse = await fetch(`${origin}/api/ai/command`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: JSON.stringify(malformed) });
    assert.equal(malformedResponse.status, 400);
    const invalidEffort = validPayload();
    invalidEffort.reasoningEffort = `${marker}\ninvalid`;
    const invalidEffortResponse = await fetch(`${origin}/api/ai/command`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: JSON.stringify(invalidEffort) });
    assert.equal(invalidEffortResponse.status, 400);
    const extra = validPayload(), nested = { value: marker };
    extra.atlasSize.extra = nested;
    extra.changedBox.extra = nested;
    extra.visibleRect.extra = nested;
    extra.captureRect.extra = nested;
    extra.sourceRect.extra = nested;
    extra.hotspotGrid.attention = marker;
    extra.hotspotGrid.extra = nested;
    extra.hotspotGrid.hotspots[0].extra = nested;
    extra.hotspotGrid.hotspots[0].imageRect.extra = nested;
    extra.focusInset = { sourceRect:{ x:0, y:0, w:1, h:1, extra:nested }, imageRect:{ x:0, y:0, w:1, h:1, extra:nested }, imageScale:2, purpose:marker, extra:nested };
    const extraResponse = await fetch(`${origin}/api/ai/command`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: JSON.stringify(extra) }), extraBody = await extraResponse.json();
    assert.equal(extraResponse.status, 200);
    const prompt = await fs.promises.readFile(promptFile, "utf8");
    assert.equal(prompt.includes(marker), false);
    const atlasMetadataPath = path.join(stateDir, "logs", "latest-atlas.json"), deadline = Date.now() + 3000;
    let atlasMetadata = "";
    while (Date.now() < deadline) {
      try { atlasMetadata = await fs.promises.readFile(atlasMetadataPath, "utf8"); } catch {}
      if (atlasMetadata.includes(extraBody.requestId)) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.match(atlasMetadata, new RegExp(extraBody.requestId));
    assert.equal(atlasMetadata.includes(marker), false);
    const log = await fetch(`${origin}/api/debug/log`, { headers:{ Cookie:cookie } }), text = await log.text();
    assert.equal(log.status, 200);
    assert.equal(text.includes(marker), false);
  } finally {
    await stopServer(child);
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});

test("static page keeps strict styles while serving pinned MathJax locally", () => {
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8"), css = require("../helpers/source.js").source("apps/web/canvas/styles/style.css"), app = require("../../tooling/build/web.cjs").readable("app.js"), pageScale=require("../helpers/source.js").source("packages/shared/page-scale.js"), config=require("../helpers/source.js").source("apps/web/canvas/kit/mathjax-config.js"), server=require("../helpers/source.js").source("apps/server/main.js"), elementStyleWrites=[...app.matchAll(/([A-Za-z_$][\w$?.]*)\.style\.(?:setProperty|removeProperty|[A-Za-z_$][\w$]*\s*=)/g)].filter(([,owner])=>!owner.endsWith(".styleRule")).map(([write])=>write);
  assert.doesNotMatch(html, /\sstyle=/i);
  assert.match(css, /\.color-blue\s*\{/);
  // CSP permits individual CSSOM property writes, but blocks inline style text:
  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src-attr
  assert.equal(elementStyleWrites.some(write=>/\.style\.cssText\s*=/.test(write)),false);
  // Note-card source records use a data field named style, not a DOM style.
  const styleAssignments = [...app.matchAll(/([A-Za-z_$][\w$?.]*)\.style\s*=(?!=)/g)];
  assert.deepEqual(styleAssignments.map(([, owner]) => owner).filter(owner => !["value", "note"].includes(owner)), []);
  assert.match(app, /noteCardUpdate\(widget, value => \{ value\.style = value\.style === "card" \? "note" : "card"/);
  assert.doesNotMatch(app, /setAttribute\(\s*["']style["']/);
  assert.doesNotMatch(pageScale,/\.style\.|setAttribute\(\s*["']style["']/);
  assert.doesNotMatch(html, /mathjax/i, "2 MB that most Canvases never need are loaded with the page");
  assert.match(config, /script\.src = "vendor\/mathjax-3\.2\.2\/es5\/tex-svg\.js"/);
  assert.match(config, /script\.integrity = "sha384-KKWa9jJ1MZvssLeOoXG6FiOAZfAgmzsIIfw8BXwI9\+kYm0lPCbC6yTQPBC00F1\/L"/);
  assert.match(config, /script\.crossOrigin = "anonymous"/);
  assert.match(config, /fontCache:\s*"none"/);
  assert.doesNotMatch(config, /renderActions/);
  assert.match(app, /MathJax\?\.tex2svgPromise/);
  assert.match(server, /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  for (const hash of [
    "sha256-JLEjeN9e5dGsz5475WyRaoA4eQOdNPxDIeUhclnJDCE=",
    "sha256-mQyxHEuwZJqpxCw3SLmc4YOySNKXunyu2Oiz1r3/wAE=",
    "sha256-OCf+kv5Asiwp++8PIevKBYSgnNLNUZvxAp4a7wMLuKA=",
  ]) assert.ok(server.includes(`'${hash}'`), hash);
  assert.doesNotMatch(server, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(app, /newClientRequestId|X-PenEcho-Client-Request|X-PenEcho-Replaces/);
  assert.doesNotMatch(app, /\/api\/debug\/client|stroke-summary|stroke-outside-canvas/);
  assert.doesNotMatch(server, /\/api\/debug\/client/);
  assert.doesNotMatch(server, /activeCliRequests|pendingCli|cliBusyError|MAX_CONCURRENCY|X-PenEcho-Replaces/);
});

test("the Projects page lets the Code map board's own <style> apply, so its shapes are not filled black", { timeout:40000 }, async () => {
  const {STYLE}=require("../../modules/code-map/board.js"),
    hash=require("node:crypto").createHash("sha256").update(STYLE).digest("base64"),
    running=await startServer(serverEnv({PENECHO_TEST_OPEN_ACCESS:"1"}));
  try {
    const response=await fetch(`${running.origin}/projects.html`),policy=response.headers.get("content-security-policy");
    assert.match(await response.text(),/Projects · PenEcho<\/title>/);
    const styleSrc=policy.split(";").map(part=>part.trim()).find(part=>part.startsWith("style-src "));
    assert.ok(styleSrc.includes(`'sha256-${hash}'`),styleSrc);
    for (const kind of ["architecture", "workflow", "sequence"]) {
      const source = fs.readFileSync(path.join(ROOT, "packages/diagrams", kind, "render.mjs"), "utf8");
      const styles = [...source.matchAll(/<style>(.*?)<\/style>/gs)];
      assert.equal(styles.length, 1, kind);
      const sheet = styles[0][1];
      assert.ok(!sheet.includes("${"), "only a fixed stylesheet may be allowed");
      const digest = require("node:crypto").createHash("sha256").update(sheet).digest("base64");
      assert.ok(styleSrc.includes(`'sha256-${digest}'`), kind + " Code map stylesheet " + digest);
    }
    assert.doesNotMatch(styleSrc,/unsafe-inline/);
  } finally { await stopServer(running.child); }
});

// F5. "Another device" here is a request from loopback that a proxy forwarded (X-Forwarded-For), or that names a host which is not this
// computer: the rule counts both as another device. Its remembered-device cookie is what a tablet's browser would keep.
const OTHER = { "X-Forwarded-For":"192.168.1.50" };
const cookiesOf = response => (typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie")].filter(Boolean)).map(cookie => cookie.split(";", 1)[0]);
const deviceCookieOf = response => cookiesOf(response).find(cookie => cookie.startsWith("penecho_device_"));

test("F5: this computer is never asked, also after a restart; another device needs the code, is remembered across restarts, and New code forgets it", { timeout:40000 }, async () => {
  const stateDir=testStateDir({}),env=serverEnv({PENECHO_STATE_DIR:stateDir,PENECHO_TEST_OPEN_ACCESS:"0"});
  let running=await startServer(env),code,device,session;
  try {
    const page=await fetch(running.origin);
    assert.match(await page.text(),/Projects · PenEcho<\/title>/,"this computer opens on its first page");
    assert.ok(cookiesOf(page).some(cookie=>cookie.startsWith("penecho_ai_session_")));
    const mine=await fetch(`${running.origin}/api/local-access/status`).then(r=>r.json());
    assert.deepEqual([mine.unlocked,mine.thisComputer,mine.setupRequired,mine.mode],[true,true,false,"pin"]);
    const network=await fetch(`${running.origin}/api/local-access/network`).then(r=>r.json());
    assert.match(network.code,/^\d{6}$/);
    assert.deepEqual([network.on,network.askCode,network.devices],[true,true,[]]);
    code=network.code;
    // Another device: the code page, nothing else.
    const theirs=await fetch(running.origin,{headers:OTHER});
    assert.doesNotMatch(await theirs.text(),/Projects · PenEcho<\/title>/);
    const locked=await fetch(`${running.origin}/api/local-access/status`,{headers:OTHER}).then(r=>r.json());
    assert.deepEqual([locked.unlocked,locked.thisComputer,locked.mode,locked.setupRequired],[false,false,"pin",false]);
    assert.doesNotMatch(await fetch(`${running.origin}/api/config.js`,{headers:OTHER}).then(r=>r.text()),/accessSessionToken/);
    assert.equal((await fetch(`${running.origin}/api/canvases`,{headers:OTHER})).status,403);
    assert.equal((await fetch(`${running.origin}/api/local-access/network`,{headers:OTHER})).status,403,"Settings → Other devices is this computer's only");
    const unlock=await fetch(`${running.origin}/api/local-access/unlock`,{method:"POST",headers:{...OTHER,"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify({pin:code})});
    const unlocked=await unlock.json();
    assert.equal(unlock.status,200,JSON.stringify(unlocked));
    device=deviceCookieOf(unlock);
    assert.ok(device,"the device is remembered");
    const raw=(unlock.headers.getSetCookie?.()||[]).find(cookie=>cookie.startsWith("penecho_device_"));
    assert.match(raw,/; Max-Age=7776000; HttpOnly; SameSite=Strict/);
    session=unlocked.accessSessionToken;
    const withDevice={...OTHER,Cookie:device};
    assert.match(await fetch(running.origin,{headers:withDevice}).then(r=>r.text()),/Projects · PenEcho<\/title>/);
    assert.equal((await fetch(`${running.origin}/api/canvases`,{headers:{...withDevice,"X-PenEcho-Session":session}})).status,200);
    assert.equal((await fetch(`${running.origin}/api/ai/command`,{method:"POST",headers:{...withDevice,"X-PenEcho-Session":session,"Content-Type":"application/json",Origin:running.origin},body:"{}"})).status,400,"past the access check");
    // Wrong codes: the limits as before (five in five minutes, then a wait).
    const statuses=[];
    for(let attempt=1;attempt<=5;attempt++)statuses.push((await fetch(`${running.origin}/api/local-access/unlock`,{method:"POST",headers:{...OTHER,"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify({pin:code==="000000"?"111111":"000000"})})).status);
    assert.deepEqual(statuses,[401,401,401,401,429]);
    assert.equal((await fetch(running.origin+"/api/local-access/unlock",{method:"POST",headers:{...OTHER,"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify({pin:code})})).status,429,"even the right code waits");
  } finally { await stopServer(running.child); }
  // The same address after the restart, as PenEcho always has (3888): the browser's cookies belong to it.
  running=await startServer({...env,PORT:new URL(running.origin).port});
  try {
    const mine=await fetch(`${running.origin}/api/local-access/status`).then(r=>r.json());
    assert.deepEqual([mine.unlocked,mine.thisComputer,mine.setupRequired],[true,true,false],"never asked, also after a restart");
    const network=await fetch(`${running.origin}/api/local-access/network`).then(r=>r.json());
    assert.equal(network.code,code,"the same code");
    assert.equal(network.devices.length,1);
    const withDevice={...OTHER,Cookie:device};
    const back=await fetch(`${running.origin}/api/local-access/status`,{headers:withDevice});
    assert.equal((await back.json()).unlocked,true,"the device is still remembered");
    assert.match(await fetch(running.origin,{headers:withDevice}).then(r=>r.text()),/Projects · PenEcho<\/title>/);
    const fresh=await fetch(`${running.origin}/api/local-access/network`,{method:"POST",headers:{"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify({newCode:true})}).then(r=>r.json());
    assert.notEqual(fresh.code,code);
    assert.deepEqual(fresh.devices,[]);
    assert.equal((await fetch(`${running.origin}/api/local-access/status`,{headers:withDevice}).then(r=>r.json())).unlocked,false,"New code forgets every device");
    assert.equal((await fetch(`${running.origin}/api/canvases`,{headers:{...withDevice,"X-PenEcho-Session":session}})).status,403);
  } finally { await stopServer(running.child); }
});

test("F5: a loopback connection with a forwarding header or a foreign Host counts as another device", { timeout:20000 }, async () => {
  const running=await startServer(serverEnv({PENECHO_TEST_OPEN_ACCESS:"0"})),port=new URL(running.origin).port;
  try {
    for(const header of ["X-Forwarded-For","Forwarded","X-Real-IP","CF-Connecting-IP"]) {
      const status=await fetch(`${running.origin}/api/local-access/status`,{headers:{[header]:header==="Forwarded"?"for=192.168.1.50":"192.168.1.50"}}).then(r=>r.json());
      assert.deepEqual([status.thisComputer,status.unlocked],[false,false],header);
    }
    // A Host that is not this computer (a tunnel that passes its public name, or DNS rebinding) is not served at all.
    for(const pathText of ["/api/local-access/status","/api/local-access/network","/api/local-access/network/key","/"]) {
      const foreign=await httpRequest(running.origin,{pathText,headers:{Host:`attacker.example:${port}`}});
      assert.ok([403,421].includes(foreign.status),`${pathText} ${foreign.status}`);
      assert.doesNotMatch(foreign.body,/"code"|Handwritten AI Canvas|k=/,pathText);
    }
    const plain=await fetch(`${running.origin}/api/local-access/status`).then(r=>r.json());
    assert.deepEqual([plain.thisComputer,plain.unlocked],[true,true]);
    // Another site's page that includes config.js as a script does not get the session token.
    assert.doesNotMatch(await fetch(`${running.origin}/api/config.js`,{headers:{"Sec-Fetch-Site":"cross-site"}}).then(r=>r.text()),/accessSessionToken/);
    assert.match(await fetch(`${running.origin}/api/config.js`,{headers:{"Sec-Fetch-Site":"same-origin"}}).then(r=>r.text()),/accessSessionToken/);
    // Another site's page in this computer's browser cannot trigger Settings → Other devices.
    assert.equal((await fetch(`${running.origin}/api/local-access/network`,{headers:{"Sec-Fetch-Site":"cross-site"}})).status,403);
    assert.equal((await fetch(`${running.origin}/api/local-access/network`,{headers:{Origin:"https://evil.example"}})).status,403);
    assert.equal((await fetch(`${running.origin}/api/local-access/network`,{method:"POST",headers:{"Content-Type":"application/json",Origin:"https://evil.example"},body:JSON.stringify({on:false})})).status,403);
    assert.equal((await fetch(`${running.origin}/api/local-access/network`,{method:"POST",headers:{"Content-Type":"text/plain"},body:JSON.stringify({askCode:false})})).status,403,"no Origin: a form post from nowhere is refused");
    // setup-pin and open answer this computer only.
    assert.equal((await fetch(`${running.origin}/api/local-access/open`,{method:"POST",headers:{...OTHER,"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify({acknowledgeRisk:true})})).status,403);
    assert.equal((await fetch(`${running.origin}/api/local-access/setup-pin`,{method:"POST",headers:{...OTHER,"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify({pin:"271828",confirmation:"271828"})})).status,403);
  } finally { await stopServer(running.child); }
});

test("F5: the QR key opens PenEcho on a tablet once, remembers it, and leaves no key in the address", { timeout:20000 }, async () => {
  const running=await startServer(serverEnv({PENECHO_TEST_OPEN_ACCESS:"0",PENECHO_TEST_LAN_HOSTS:"192.168.1.23"})),port=new URL(running.origin).port;
  try {
    const network=await fetch(`${running.origin}/api/local-access/network`).then(r=>r.json());
    assert.deepEqual(network.addresses,[`http://192.168.1.23:${port}`]);
    const issued=await fetch(`${running.origin}/api/local-access/network/key`).then(r=>r.json());
    assert.match(issued.url,new RegExp(`^http://192\\.168\\.1\\.23:${port}/\\?k=[A-Za-z0-9_-]{24}$`));
    assert.ok(issued.expiresAt-Date.now()>9*60_000&&issued.expiresAt-Date.now()<=10*60_000);
    assert.equal((await fetch(`${running.origin}/api/local-access/network/key`,{headers:OTHER})).status,403);
    const qr=await fetch(`${running.origin}/api/local-access/network/qr.svg?u=${encodeURIComponent(issued.url)}`);
    assert.equal(qr.status,200);
    assert.match(qr.headers.get("content-type"),/^image\/svg\+xml/);
    assert.match(await qr.text(),/^<svg /);
    for(const elsewhere of ["https://evil.example/?k=x","http://10.9.9.9:1/",`http://192.168.1.23:${port}/other`,`http://192.168.1.23:${port}/?k=a&x=1`])
      assert.equal((await fetch(`${running.origin}/api/local-access/network/qr.svg?u=${encodeURIComponent(elsewhere)}`)).status,400,elsewhere);
    const key=new URL(issued.url).searchParams.get("k");
    const opened=await fetch(`${running.origin}/?k=${key}`,{headers:OTHER,redirect:"manual"});
    assert.equal(opened.status,303);
    assert.equal(opened.headers.get("location"),"/","sent on without the key");
    const device=deviceCookieOf(opened);
    assert.ok(device,"remembered");
    assert.equal((await fetch(`${running.origin}/api/local-access/status`,{headers:{...OTHER,Cookie:device}}).then(r=>r.json())).unlocked,true);
    for(const sneaky of ["/.//evil.example","/x/..//evil.example","/%2e//evil.example"]) {
      const bounced=await httpRequest(running.origin,{pathText:`${sneaky}?k=${"A".repeat(24)}`,headers:OTHER});
      assert.equal(bounced.status,303);
      assert.match(bounced.headers.location,/^\/(?![/\\])/,`${sneaky} stays on this PenEcho: ${bounced.headers.location}`);
    }
    const again=await fetch(`${running.origin}/?k=${key}`,{headers:OTHER,redirect:"manual"});
    assert.equal(again.status,303);
    assert.equal(deviceCookieOf(again),undefined,"a key works once");
  } finally { await stopServer(running.child); }
});

test("F5: network access off and on without a restart; this computer's page keeps working; Without a code", { timeout:20000 }, async () => {
  const running=await startServer(serverEnv({PENECHO_TEST_OPEN_ACCESS:"0"}));
  const set=body=>fetch(`${running.origin}/api/local-access/network`,{method:"POST",headers:{"Content-Type":"application/json",Origin:running.origin},body:JSON.stringify(body)}).then(r=>r.json());
  try {
    // A tablet's open connection (keep-alive here, a live socket alike) is closed when access is turned off.
    const agent=new http.Agent({keepAlive:true,maxSockets:1}),port=new URL(running.origin).port;
    const tablet=()=>new Promise((resolve,reject)=>{const r=http.get({host:"127.0.0.1",port,path:"/api/local-access/status",headers:OTHER,agent},res=>{res.resume();res.on("end",()=>resolve(r.socket));});r.on("error",reject);});
    const socket=await tablet();
    const closed=new Promise(resolve=>socket.once("close",resolve));
    assert.equal((await set({on:false})).on,false);
    assert.equal(await Promise.race([closed.then(()=>"closed"),new Promise(r=>setTimeout(()=>r("still open"),1500))]),"closed","at once, not at the keep-alive timeout");
    agent.destroy();
    const refused=await fetch(running.origin,{headers:OTHER});
    assert.equal(refused.status,403);
    assert.match(await refused.text(),/not open to other devices/);
    assert.equal((await fetch(`${running.origin}/api/local-access/status`,{headers:OTHER})).status,403);
    assert.match(await fetch(running.origin).then(r=>r.text()),/Projects · PenEcho<\/title>/,"this computer is not cut off");
    assert.equal((await fetch(`${running.origin}/api/canvases`)).status,200);
    assert.equal((await set({on:true})).on,true);
    assert.equal((await fetch(`${running.origin}/api/local-access/status`,{headers:OTHER}).then(r=>r.json())).mode,"pin");
    // Without a code: any device on the network.
    await set({askCode:false});
    const open=await fetch(`${running.origin}/api/local-access/status`,{headers:OTHER}).then(r=>r.json());
    assert.deepEqual([open.mode,open.unlocked],["open",true]);
    assert.equal((await fetch(`${running.origin}/api/canvases`,{headers:OTHER})).status,200);
  } finally { await stopServer(running.child); }
});

});
