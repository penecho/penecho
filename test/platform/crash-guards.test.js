"use strict";
require("../helpers/safety.js");
// Things that used to kill the whole PenEcho process (CLI, Desktop server or Desktop app) with an unhandled 'error' event.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), net = require("node:net"), { EventEmitter } = require("node:events"), { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "../..");
const temp = prefix => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); test.after(() => fs.rmSync(dir, { recursive:true, force:true })); return dir; };

async function startServer(dir) {
  fs.writeFileSync(path.join(dir, "config.env"), "");
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], { cwd:ROOT, stdio:["ignore", "pipe", "pipe"], env:{ ...process.env, HOME:path.join(dir, "home"), NODE_ENV:"test", PENECHO_TEST_OPEN_ACCESS:"1",
    PENECHO_STATE_DIR:path.join(dir, "state"), PENECHO_CLOUD_STATE_DIR:path.join(dir, "state"), PENECHO_CONFIG_FILE:path.join(dir, "config.env"), HOST:"127.0.0.1", PORT:"0", PENECHO_LINES_EXAMPLES:"0",
    AI_PROVIDER:"api", AI_API_KEY:"fixture", AI_API_URL:"http://127.0.0.1:1/v1", AI_API_MODEL:"fixture", PENECHO_JEVISION_ENABLED:"false", PENECHO_CANVAS_AGENT_AUTO_OPEN:"false", PENECHO_REQUEST_TRACE:"false" } });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(Error("server startup timed out")), 20000);
    child.stdout.on("data", chunk => { output += chunk; const match = output.match(/PenEcho: http:\/\/127\.0\.0\.1:(\d+)/); if (match) { clearTimeout(timer); resolve(Number(match[1])); } });
    child.once("exit", code => reject(Error(`server exited ${code}: ${stderr}`)));
  });
  return { child, port, stderr:() => stderr };
}
async function stop(child) {
  if (child.exitCode === null && child.signalCode === null) { const exited = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGKILL"); await exited; }
}
function rawUpgrade(port, target, { reset = false } = {}) {
  return new Promise(resolve => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    socket.on("error", () => {});
    socket.on("data", chunk => { data += chunk; });
    socket.on("close", () => resolve(data));
    socket.on("connect", () => {
      socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      if (reset) setTimeout(() => socket.resetAndDestroy(), 50);
    });
    setTimeout(() => socket.destroy(), 3000).unref();
  });
}

test("a WebSocket upgrade to an unknown path is answered 404, and a reset on it does not stop the server", async t => {
  const { child, port, stderr } = await startServer(temp("penecho-upgrade-guard-"));
  t.after(() => stop(child));
  assert.match(await rawUpgrade(port, "/no-such-socket"), /^HTTP\/1\.1 404/);
  for (const target of ["/no-such-socket", "//[bad", "/api/other"]) await rawUpgrade(port, target, { reset:true });
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(child.exitCode, null, stderr());
  const res = await fetch(`http://127.0.0.1:${port}/api/server/running-jobs`).catch(error => ({ status:0, error }));
  assert.ok(res.status > 0, "the server still answers");
  assert.doesNotMatch(stderr(), /Unhandled 'error' event/);
});

test("the CLI says the port is taken instead of crashing", async t => {
  const dir = temp("penecho-cli-port-");
  const holder = net.createServer();
  await new Promise(resolve => holder.listen(0, "0.0.0.0", resolve));
  t.after(() => holder.close());
  const port = holder.address().port;
  const child = spawn(process.execPath, [path.join(ROOT, "cli.js"), "--port", String(port)], { cwd:dir, stdio:["ignore", "pipe", "pipe"],
    env:{ ...process.env, HOME:path.join(dir, "home"), NODE_ENV:"test", PENECHO_STATE_DIR:path.join(dir, "state"), PENECHO_LINES_EXAMPLES:"0" } });
  t.after(() => stop(child));
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  const code = await new Promise(resolve => child.once("exit", resolve));
  assert.equal(code, 1);
  assert.match(stderr, new RegExp(`Port ${port} is already in use`));
  assert.doesNotMatch(stderr, /EADDRINUSE|node:events/);
});

test("Kimi ACP closing its input fails the request instead of crashing on EPIPE", async () => {
  const dir = temp("penecho-kimi-epipe-"), file = path.join(dir, "fake-kimi.js");
  // Reads initialize directly from fd 0, closes fd 0 before answering, then stays alive so the next write reliably hits EPIPE.
  fs.writeFileSync(file, `const fs=require("fs"),buf=Buffer.alloc(4096);let line="";while(!line.includes("\\n")){const n=fs.readSync(0,buf,0,buf.length,null);if(!n)break;line+=buf.toString("utf8",0,n);}const msg=JSON.parse(line.split("\\n")[0]);fs.closeSync(0);fs.writeSync(1,JSON.stringify({jsonrpc:"2.0",id:msg.id,result:{protocolVersion:1}})+"\\n");setInterval(()=>{},1000);`);
  const { KimiAcpClient } = require("../../packages/providers/kimi-acp.js");
  const client = new KimiAcpClient({ launch:{ command:process.execPath, prefixArgs:[file] }, env:{ PATH:process.env.PATH, HOME:os.homedir() }, workDir:dir, kimiHome:path.join(dir, "kimi-home") });
  try {
    await assert.rejects(client.request({ prompt:"hello" }), /EPIPE/);
  } finally {
    await client.close();
  }
});

test("a Windows Setup that cannot start leaves PenEcho open and reports an update error", async () => {
  const { installDownloadedUpdate } = require("../../apps/desktop/update-manager.js");
  const app = { quit:() => { app.quitCalled = true; } };
  await assert.rejects(installDownloadedUpdate({
    app, platform:"win32", downloadedPath:"C:\\Temp\\PenEcho-Setup-1.5.1-win-arm64.exe",
    spawnImpl:() => { const child = new EventEmitter(); child.unref = () => {}; process.nextTick(() => child.emit("error", Object.assign(new Error("spawn EACCES"), { code:"EACCES" }))); return child; },
  }), /could not run the update installer \(EACCES\)/);
  assert.equal(app.quitCalled, undefined);
  const started = { quit:() => { started.quitCalled = true; } };
  assert.equal(await installDownloadedUpdate({
    app:started, platform:"win32", downloadedPath:"C:\\Temp\\PenEcho-Setup-1.5.1-win-arm64.exe",
    spawnImpl:() => { const child = new EventEmitter(); child.unref = () => {}; process.nextTick(() => child.emit("spawn")); return child; },
  }), true);
  assert.equal(started.quitCalled, true);
});
