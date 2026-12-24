"use strict";
require("../helpers/safety.js");
// Plugins: their manifest, their files, and the process each one lives in (modules/plugins, packages/plugin-sdk).
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { after, test } = require("node:test");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-plugins-")), hosts = [];
after(async () => { await Promise.all(hosts.map(host => host.stop())); fs.rmSync(temp, { recursive:true, force:true }); });
let count = 0;
const MANIFEST = { api:1, id:"helper", name:"Helper", version:"1.0.0", description:"Helps.", main:"main.mjs", contributes:{ capabilities:[{ id:"helper.run", title:"Run", description:"Runs." }] } };
function write(folder, manifest, main = "", more = {}) {
  fs.mkdirSync(folder, { recursive:true });
  fs.writeFileSync(path.join(folder, "penecho.plugin.json"), JSON.stringify(manifest));
  if (main) fs.writeFileSync(path.join(folder, "main.mjs"), `import { definePlugin } from "@penecho/plugin-sdk";\n${main}`);
  for (const [name, text] of Object.entries(more)) fs.writeFileSync(path.join(folder, name), text);
  return folder;
}
async function world(plugins = {}, options = {}) {
  const home = path.join(temp, `world-${++count}`), builtIn = path.join(home, "built-in"), { createPluginHost } = await import("../../modules/plugins/host.mjs"), { createKernel } = await import("../../packages/kernel/index.mjs");
  for (const [id, [manifest, main, more]] of Object.entries(plugins)) write(path.join(builtIn, id), { ...MANIFEST, id, ...manifest }, main, more);
  const kernel = createKernel({ log:{ error() {}, warn() {} } }), lent = new Map(), logged = [];
  kernel.events.define("task.finished", {});
  kernel.capabilities.define({ id:"projects.list", title:"List projects", scopes:["projects:read"], doors:["plugin"], run:(_input, { caller }) => ({ asked:caller.id }) });
  kernel.capabilities.define({ id:"tasks.add", title:"Add", effect:"write", scopes:["projects:write"], doors:["plugin"], run:() => "added" });
  const open = () => createPluginHost({ folder:path.join(home, "state"), builtIn, call:kernel.call, define:one => kernel.capabilities.define(one, "plugins"), listen:kernel.events.on, lend:(id, texts) => lent.set(id, texts), log:entry => logged.push(entry), ...options });
  const host = await open();
  hosts.push(host);
  const me = { kind:"person", id:"me", scopes:["*"] };
  return { home, host, kernel, lent, logged, open, run:(id, input) => kernel.call(id, input, me, { door:"ui" }) };
}
const until = async (check, ms = 8000) => { const end = Date.now() + ms; for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error("It did not happen in time."); await new Promise(done => setTimeout(done, 20)); } };

test("a manifest that is wrong names every field that is wrong", async () => {
  const { checkManifest } = await import("../../packages/plugin-sdk/manifest.mjs");
  assert.equal(checkManifest(MANIFEST).manifest.id, "helper");
  const { manifest, problems } = checkManifest({ ...MANIFEST, id:"Bad Id", version:"one", main:"../up.mjs", permissions:["everything"], hosts:["localhost"], extra:1, contributes:{ capabilities:[{ id:"other.run", title:"", description:"" }], magic:[] } });
  assert.equal(manifest, null);
  for (const field of ["id", "version", "main", "permissions", "hosts", "extra", "contributes.capabilities", "contributes.magic"]) assert.ok(problems.some(one => one.startsWith(field)), `${field} is not named in:\n${problems.join("\n")}`);
});

test("one file holds a whole plugin, and a file that reaches outside is refused", async () => {
  const { pack, unpack } = await import("../../modules/plugins/files.mjs"), folder = write(path.join(temp, "to-pack"), MANIFEST, "export default definePlugin({ capabilities:{ 'helper.run':() => 1 } });", { "notes.txt":"hello" });
  const packed = await pack(folder), back = unpack(packed.text);
  assert.equal(back.digest, packed.digest);
  assert.deepEqual([...back.files.keys()].sort(), ["main.mjs", "notes.txt", "penecho.plugin.json"]);
  const raw = JSON.parse(packed.text);
  for (const name of ["../out.txt", "/etc/x", "a/../../b", "C:\\x", "a//b"]) assert.throws(() => unpack(JSON.stringify({ ...raw, files:{ ...raw.files, [name]:"aGk=" } })), { code:"not_a_plugin" }, name);
  assert.throws(() => unpack("{}"), { code:"not_a_plugin" });
});

test("a plugin does nothing until it is turned on with the permissions it names, and nothing after it is turned off", async () => {
  const { host, kernel, run } = await world({ helper:[{ permissions:["projects:read"] }, `export default definePlugin({ capabilities:{ "helper.run":async (_input, { call }) => {
    const { asked } = await call("projects.list"), refused = await call("tasks.add", {}).catch(error => error.code);
    return { asked, refused };
  } } });`] });
  assert.equal(kernel.capabilities.has("helper.run"), false);
  await assert.rejects(host.switchOn("helper", []), error => error.code === "needs_permission" && error.details.permissions[0] === "projects:read");
  assert.equal((await host.switchOn("helper", ["projects:read"])).on, true);
  assert.deepEqual(await run("helper.run"), { asked:"helper", refused:"not_allowed" });
  await assert.rejects(kernel.call("helper.run", {}, { kind:"plugin", id:"other", scopes:[] }, { door:"plugin" }), { code:"not_allowed" }, "a plugin with fewer permissions uses another one as a way around them");
  await host.switchOff("helper");
  assert.equal(kernel.capabilities.has("helper.run"), false);
});

test("a plugin's process has no files, no network, no environment and no other programs", async () => {
  fs.writeFileSync(path.join(temp, "outside.mjs"), "export default 1;");
  const { host, run } = await world({ helper:[{}, `
    import * as crypto from "node:crypto";
    const tries = { files:() => import("node:fs"), network:() => import("node:net"), web:() => import("node:https"), programs:() => import("node:child_process"), modules:() => import("node:module"), up:() => import("../../../outside.mjs") };
    export default definePlugin({ capabilities:{ "helper.run":async () => {
      const out = {}; for (const [name, go] of Object.entries(tries)) out[name] = await go().then(() => "open", error => error.code);
      return { ...out, fetch:typeof fetch, socket:typeof WebSocket, builtin:typeof process.getBuiltinModule, kill:typeof process.kill, secret:process.env.HOME ?? null, compute:crypto.createHash("sha256").update("a").digest("hex").slice(0, 4) };
    } } });`] });
  await host.switchOn("helper", []);
  // Where Node's own permissions look first (Node 24), they refuse the file outside before the plugin's loader does.
  const { up, ...rest } = await run("helper.run");
  assert.ok(["not_allowed", "ERR_ACCESS_DENIED"].includes(up), up);
  assert.deepEqual(rest, { files:"not_allowed", network:"not_allowed", web:"not_allowed", programs:"not_allowed", modules:"not_allowed", fetch:"undefined", socket:"undefined", builtin:"undefined", kill:"undefined", secret:null, compute:"ca97" });
});

test("a plugin reaches the hosts it names and the address the person typed, and is not led elsewhere", async t => {
  const seen = [], server = http.createServer((req, res) => { let body = ""; req.on("data", chunk => { body += chunk; }).on("end", () => { seen.push({ url:req.url, body, auth:req.headers.authorization }); if (req.url === "/away") { res.writeHead(302, { location:"http://127.0.0.1:1/" }); res.end(); } else res.end("ok"); }); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { host, run } = await world({ helper:[{ permissions:["network"], hosts:["localtest.me"], settings:{ address:{ type:"address", title:"Address" }, token:{ type:"secret", title:"Token" } } }, `export default definePlugin({ capabilities:{ "helper.run":async ({ url }, { fetch, settings }) => {
    try { const answer = await fetch(url, { method:"POST", headers:{ authorization:settings.token, host:"evil.example" }, body:"hi" }); return { status:answer.status, text:await answer.text() }; } catch (error) { return { code:error.code }; }
  } } });`] });
  await host.switchOn("helper", ["network"]);
  assert.deepEqual(await run("helper.run", { url:`${origin}/a` }), { code:"not_allowed" });
  await assert.rejects(host.fill("helper", { address:"ftp://x" }), { code:"wrong_setting" });
  const filled = await host.fill("helper", { address:`${origin}/hook`, token:"secret-1" });
  assert.equal(JSON.stringify(filled).includes("secret-1"), false, "a secret goes back to the page");
  assert.deepEqual(await run("helper.run", { url:`${origin}/a` }), { status:200, text:"ok" });
  assert.deepEqual(seen, [{ url:"/a", body:"hi", auth:"secret-1" }]);
  assert.equal((await run("helper.run", { url:`${origin}/away` })).status, 302);
  assert.deepEqual(await run("helper.run", { url:"https://example.com/" }), { code:"not_allowed" });
  const { mayReach, pluginFetch } = await import("../../modules/plugins/network.mjs"), manifest = { name:"Helper", permissions:["network"], hosts:["api.example.com", "*.example.org"], settings:{} };
  assert.deepEqual(["https://api.example.com/x", "https://a.example.org/", "https://example.org/", "http://api.example.com/", "https://api.example.com:8443/", "https://api.example.com.evil.net/"].map(url => mayReach(new URL(url), manifest, {})), ["named", "named", "", "", "", ""]);
  await assert.rejects(pluginFetch({ manifest:{ ...manifest, hosts:["localhost"] }, settings:{} }, { url:"https://localhost/" }), /private/);
});

test("events wake a plugin, and an idle one has no process", async () => {
  const { host, kernel, run } = await world({ helper:[{ permissions:["projects:read", "storage"], contributes:{ ...MANIFEST.contributes, events:["task.finished"] } }, `export default definePlugin({
    on:{ "task.finished":async (task, { store }) => { await store.set("titles", [...(await store.get("titles") || []), task.title]); } },
    capabilities:{ "helper.run":(_input, { store }) => store.get("titles") },
  });`] }, { idleMs:120 });
  await host.switchOn("helper", ["projects:read", "storage"]);
  assert.equal((await host.view("helper")).running, false);
  kernel.events.emit("task.finished", { title:"One" }); kernel.events.emit("task.finished", { title:"Two" });
  await kernel.events.settled();
  assert.deepEqual(await run("helper.run"), ["One", "Two"]);
  await until(async () => !(await host.view("helper")).running);
  assert.deepEqual(await run("helper.run"), ["One", "Two"], "what it kept is gone with its process");
});

test("a plugin that keeps breaking is paused and says why, and PenEcho goes on", async () => {
  const { host, run } = await world({ helper:[{}, `export default definePlugin({ capabilities:{ "helper.run":({ how }) => { if (how === "exit") process.exit(3); if (how === "throw") throw new Error("Not today"); return "fine"; } } });`] });
  await host.switchOn("helper", []);
  await assert.rejects(run("helper.run", { how:"throw" }), /Not today/);
  assert.equal(await run("helper.run"), "fine");
  for (let i = 0; i < 3; i++) await assert.rejects(run("helper.run", { how:"exit" }), { code:"plugin_stopped" });
  await assert.rejects(run("helper.run"), { code:"plugin_paused" });
  assert.match((await host.view("helper")).problem, /stopped unexpectedly/);
  await host.switchOff("helper"); await host.switchOn("helper", []);
  assert.equal(await run("helper.run"), "fine");
});

test("an installed plugin runs only as the files that were allowed, and asks again when a new version wants more", async () => {
  const { pack } = await import("../../modules/plugins/files.mjs"), { home, host, open, run } = await world();
  const main = "export default definePlugin({ capabilities:{ 'helper.run':() => VALUE } });", make = async (version, value, permissions = []) => (await pack(write(path.join(temp, `v-${++count}`), { ...MANIFEST, version, permissions }, main.replace("VALUE", value)))).text;
  await assert.rejects(host.add({ text:await make("1.0.0", 1), expected:"0".repeat(64) }), { code:"changed_file" });
  assert.equal((await host.add({ text:await make("1.0.0", 1) })).on, false);
  await host.switchOn("helper", []);
  assert.equal(await run("helper.run"), 1);
  assert.equal((await host.add({ text:await make("1.1.0", 2) })).on, true);
  assert.equal(await run("helper.run"), 2);
  assert.equal((await host.add({ text:await make("1.2.0", 3, ["projects:write"]) })).on, false);
  await host.switchOn("helper", ["projects:write"]);
  fs.appendFileSync(path.join(home, "state/installed/helper/main.mjs"), "\n// changed");
  await host.stop();
  const again = await open();
  hosts.push(again);
  assert.equal((await again.view("helper")).on, false);
  assert.match((await again.view("helper")).problem, /changed after you allowed it/);
  assert.deepEqual(await again.remove("helper"), { removed:"helper" });
  assert.deepEqual(await again.list(), []);
});

test("Skills of a plugin are there while it is on", async () => {
  const { host, lent } = await world({ helper:[{ main:undefined, contributes:{ skills:["skills.md"] } }, "", { "skills.md":"---\nname: Say it short\n---\nUse one sentence." }] });
  const { createSkills } = require("../../modules/skills/skills.js"), directory = fs.mkdtempSync(path.join(temp, "skills-")), skills = createSkills({ directory });
  await host.switchOn("helper", []);
  skills.lend("helper", lent.get("helper"));
  assert.equal(skills.byName("Say it short").from, "helper");
  assert.throws(() => skills.update(skills.byName("Say it short").id, { text:"x" }), { code:"FROM_PLUGIN" });
  skills.create({ name:"Mine", text:"Words" });
  assert.equal(fs.readFileSync(path.join(directory, "skills.json"), "utf8").includes("Say it short"), false, "a plugin's Skill was saved as the person's own");
  await host.switchOff("helper");
  skills.lend("helper", lent.get("helper"));
  assert.equal(skills.byName("Say it short"), null);
});
