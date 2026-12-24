"use strict";
require("../helpers/safety.js");
// The Personal agent is paused (modules/projects/legacy-flags.js personalAgent:false): its code stays in the folder, but the
// server never loads it, the page bundles are built without it, nothing of it ships, and what surrounds it keeps working. Its paused
// unit test files were removed from the default suite and can be restored from git history if the flag is turned back on.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const { Readable } = require("node:stream");

const F = require("../../modules/projects/format.js");
const ROOT = path.join(__dirname, "../..");
const FLAGS = require("../../modules/projects/legacy-flags.js");
const ON = FLAGS.personalAgent === true;
const PAUSED = { skip:ON ? "the Personal agent is on" : false };
const PERSONAL_FILES = ["apps/web/lines/personal.js", "apps/web/lines/personal.css", "modules/personal/personal.js"];
const read = file => require("../helpers/source.js").source(file);
const pkg = JSON.parse(read("package.json"));
const { inPackage, inDesktopApp } = require("../helpers/ships.js");
const web = require("../../tooling/build/web.cjs");

// The agent's source pieces stay in the folder, whatever the flag says: pausing is not deleting.
test("the Personal agent's source files are all still in the folder", () => {
  for (const file of PERSONAL_FILES) assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} is gone`);
});

// package.json cannot read the flag, so its "files" list carries one line for it; it must say what the flag says. Page sources never ship, only what is built from them.
test("package.json leaves the agent out of the npm package exactly when the flag is off", () => {
  assert.equal(pkg.files.includes("!modules/personal/"), !ON, ON ? "the flag is on: remove !modules/personal/ from files in package.json" : "the flag is off: package.json files must leave the Personal agent out");
  assert.equal(inPackage("modules/personal/personal.js"), ON);
});

test("the desktop app's ignore list leaves the agent out exactly when the flag is off", () => {
  const forge = read("forge.config.js");
  assert.match(forge, /legacyFlags\.personalAgent === true \? \[\] : \[/);
  assert.equal(inDesktopApp("modules/personal/personal.js"), ON);
  for (const file of ["public/build/lines.css", "public/build/lines.js", "modules/projects/always-yours.js"]) assert.equal(inDesktopApp(file), true, `${file} must always be packed`);
});

test("npm pack lists none of the agent's files and still lists the two files that stay shared", PAUSED, () => {
  const out = execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], { cwd:ROOT, encoding:"utf8", maxBuffer:64 << 20, stdio:["ignore", "pipe", "ignore"] });
  const files = JSON.parse(out)[0].files.map(f => f.path);
  assert.deepEqual(files.filter(file => /personal/i.test(file)), [], "personal files in the npm package");
  for (const file of ["modules/projects/always-yours.js", "public/build/lines.js", "public/build/lines.css", "modules/lines/service.js"]) assert.ok(files.includes(file), `${file} is not in the npm package`);
});

// The pages are built from the folder (tooling/build/web.cjs), which leaves the agent's page code out while it is paused.
test("the Lines bundles hold no Personal agent page code and the Workflows chip keeps its styles", PAUSED, () => {
  const js = web.readable("lines.js"), css = web.readable("lines.css");
  for (const name of ["personalPageHTML", "openPersonal", "paNewHTML", "paNewChipHTML", "paLineHTML", "paHomeHTML", "loadPersonal", "PA_LEVELS", "refreshPersonalPage"]) {
    assert.doesNotMatch(js, new RegExp(`(?:function\\s+|const\\s+|let\\s+|var\\s+)${name}\\b`), `${name} is defined in lines.js`);
  }
  assert.doesNotMatch(js, /pa-new-toggle|pa-line-toggle|pa-level|pa-smart|open-personal"\]=/, "a Personal agent action is in lines.js");
  assert.doesNotMatch(css, /\.pa-(?:page|hero|card|hd|new|line|rule|setup|y)\b/, "Personal agent styles are in lines.css");
  // The Workflows chip is drawn with .pa-chip: its rules and colours stay, once each.
  for (const rule of [".pa-chip.is-toggle.is-on{", ".pa-chip.is-toggle:hover{", ".pa-chip-x:hover{", "--pa-violet:#7c3aed"]) assert.equal(css.replace(/\s*([{:,>])\s*/g, "$1").split(rule).length - 1, 1, `${rule} appears once in lines.css`);
});

test("building with the flag on brings the agent's page code and styles back, with the chip rules still once", async () => {
  const compile = personalAgent => ({ bodyJs:web.joined("lines.js", { personalAgent }).code, css:web.joined("lines.css", { personalAgent }).code.replace(/\s*([{:,>])\s*/g, "$1") });
  const on = compile(true), off = compile(false);
  assert.match(on.bodyJs, /function personalPageHTML\b/);
  assert.match(on.css, /\.pa-page\{/);
  assert.doesNotMatch(off.bodyJs, /function personalPageHTML\b/);
  assert.doesNotMatch(off.css, /\.pa-page\{/);
  for (const built of [on, off]) assert.equal(built.css.split(".pa-chip.is-toggle.is-on{").length - 1, 1);
  assert.ok(on.bodyJs.length > off.bodyJs.length && on.css.length > off.css.length);
});

test("a link saved on the Personal agent's page opens Home, and opens its page again when it is built in", () => {
  const src = read("apps/web/lines/main.js"), from = src.indexOf("function hashToRoute"), to = src.indexOf("// Addresses that belong to no project");
  assert.ok(from > 0 && to > from);
  const route = extra => {
    const ctx = { S:{ projects:[{ id:"p1" }] }, HOSTED:false, VIEWS:{ home:() => "", personal:() => "" }, decodeURIComponent, ...extra };
    vm.runInNewContext(`${src.slice(from, to)}\nthis.out = hashToRoute("#p1/personal");`, ctx);
    return ctx.out;
  };
  assert.equal(JSON.stringify(route({})), JSON.stringify({ cur:"p1", route:{ view:"home" } }));
  assert.equal(JSON.stringify(route({ personalPageHTML:() => "" })), JSON.stringify({ cur:"p1", route:{ view:"personal" } }));
  assert.match(read("apps/web/lines/line.js"), /\$\{typeof paLineHTML !== 'function' \? '' : \(\(\) => \{[^\n]*id="lpPersonal"/, "a Line draws no empty Answered-for-you box without the agent");
});

// ---------- The server ----------
function tmpDir(name) { return fs.mkdtempSync(path.join(os.tmpdir(), `penecho-personal-off-${name}-`)); }
async function call(handle, method, url, body) {
  let status = 0, raw = "";
  const req = new Readable({ read() {} });
  req.method = method; req.url = url; req.headers = { host:"127.0.0.1", "content-type":"application/json" };
  const payload = body !== undefined ? JSON.stringify(body) : "";
  process.nextTick(() => { if (payload) req.push(payload); req.push(null); });
  const res = { headers:{}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, writeHead(code, h = {}) { status = code; Object.assign(this.headers, h); }, end(chunk) { if (chunk) raw += String(chunk); }, on() {} };
  const handled = await handle(req, res, new URL(`http://127.0.0.1${url}`));
  assert.equal(handled, true, `${method} ${url} handled`);
  return { status, body:raw ? JSON.parse(raw) : null };
}
function makeLines(dir) {
  const { createProjectLines } = require("../../modules/lines/http.js");
  const { createAgents } = require("../../modules/agents/agents.js");
  const lines = createProjectLines({
    directory:dir, agents:createAgents({ env:{ PATH:"" } }), serviceOptions:{ autoWatch:false },
    authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let s = ""; req.on("data", d => s += d).on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  return lines;
}

test("the server never loads the agent: no personal.js, no profile, the screens' calls say it is not available, saved data is left alone", PAUSED, async t => {
  const dir = tmpDir("server"), saved = path.join(dir, "personal.json");
  // What a person who used the agent before has on disk: it must survive untouched and stay readable.
  const before = JSON.stringify({ level:"all", rules:[{ id:"r1", facet:"habits", text:"Answer in English.", active:true }], answers:[], pending:[] }, null, 2);
  fs.writeFileSync(saved, before);
  const stamp = fs.statSync(saved).mtimeMs;
  const lines = makeLines(dir);
  t.after(() => { lines.close(); fs.rmSync(dir, { recursive:true, force:true }); });
  const { service } = lines, h = lines.handle;
  assert.equal(service.personal, null);
  assert.equal(service.personalOn(), false);
  assert.deepEqual(service.personalView(), { available:false });
  assert.equal(Object.keys(require.cache).some(file => /modules[\\/]personal[\\/]personal\.js$/.test(file)), false, "personal.js was required");

  const project = service.store.create({ name:"Off", docsPath:path.join(dir, "docs") });
  for (const [method, url, body] of [["GET", "/api/lines/personal"], ["PUT", "/api/lines/personal", { level:"suggest" }], ["POST", "/api/lines/personal/setup", { answers:{} }], ["POST", "/api/lines/personal/rules", { facet:"taste", text:"Calm" }]]) {
    const r = await call(h, method, url, body);
    assert.deepEqual([r.status, r.body], [200, { available:false }], `${method} ${url}`);
  }
  const { slug } = await service.createTopic(project, { text:"Make the page calmer", kinds:["ask"], start:false, unsent:true });
  const line = `/api/lines/projects/${project.id}/lines/${slug}/personal`;
  for (const [method, url, body] of [["GET", line], ["PUT", line, { off:true }], ["POST", `${line}/change`, { answerId:"x", answer:"y" }], ["POST", `${line}/not-a-problem`, { finding:"x" }]]) {
    const r = await call(h, method, url, body);
    assert.deepEqual([r.status, r.body], [200, { available:false }], `${method} ${url}`);
  }
  await assert.rejects(service.personalNotAProblem(project, slug, { finding:"Too busy (rule: r1)" }), { code:"UNAVAILABLE" });

  // Nothing draws on it: no preferences block in a prompt, no answering, no learning, no "Your taste" Second opinion.
  assert.equal(service.personalSays(project, F.parseLine(service.readDoc(project, slug)), new Set(), new Set(), { ask:"Design a page" }), null);
  assert.doesNotThrow(() => { service.personalLearn(project, slug); service.personalLive(project, slug, { stepId:"w1", pendingRequests:new Map() }, { id:"q1", questions:[{ id:"a", text:"Colour?", options:["Red", "Blue"] }] }); });
  assert.ok(!service.challengers.get("your-taste") && !service.challengers.byName("Your taste"), "no \"Your taste\" Second opinion");
  assert.equal(JSON.stringify(service.challengers.all()).includes("Your taste"), false);
  assert.equal(F.parseLine(service.readDoc(project, slug)).front.personal, undefined);
  assert.deepEqual(fs.readdirSync(dir).filter(name => /personal/i.test(name)), ["personal.json"], "only the person's own saved file is there");
  assert.equal(fs.readFileSync(saved, "utf8"), before);
  assert.equal(fs.statSync(saved).mtimeMs, stamp, "personal.json was written");
});

// personalEnd: with nothing to answer, a sub-Line's parent is still told, as when the agent tried and did not answer.
test("with the agent paused a Line that waits still wakes its parent", PAUSED, t => {
  const dir = tmpDir("end"), lines = makeLines(dir);
  t.after(() => { lines.close(); fs.rmSync(dir, { recursive:true, force:true }); });
  const { service } = lines, project = service.store.create({ name:"End", docsPath:path.join(dir, "docs") }), told = [];
  service.subLineAsked = (p, slug) => told.push(slug);
  service.personalEnd(project, "some-line");
  assert.deepEqual(told, ["some-line"]);
});

// The built-in "Always yours" fence is not the agent: it decides which sub-Line questions go to the person, with or without it.
test("the built-in Always yours fence still sends risky sub-Line questions to the person with the agent paused", () => {
  const Yours = require("../../modules/projects/always-yours.js");
  const mustFence = [
    "Should I git push to origin main?", "Deploy to production now?", "Delete the database table?", "Pay for the subscription upgrade?", "Enter your password and API token?",
    "要不要推送并合并分支到主干？", "要刪除整個資料庫嗎？", "このまま本番環境へデプロイしますか？", "운영 환경에 배포하고 결제할까요?",
    "Deseas desplegar a produccion y eliminar la cuenta?", "Voulez-vous publier en production et supprimer les donnees?", "Soll ich das Passwort loschen und auf das Produktivsystem veroffentlichen?",
  ];
  for (const text of mustFence) {
    assert.ok(Yours.dangerous(text), `must fence: ${text}`);
    assert.ok(Yours.isYours({ text, options:["Yes", "No"] }), `isYours: ${text}`);
  }
  for (const text of ["Which accent colour do you prefer?", "Use tabs or spaces?"]) assert.equal(Yours.isYours({ text, options:["A", "B"] }), false, text);
  // The header and the options count too, as they did for the agent's own isYours.
  assert.equal(Yours.isYours({ text:"Which one?", header:"Publish", options:["A", "B"] }), true);
  assert.equal(Yours.isYours({ text:"Which one?", options:["Push to origin", "Wait"] }), true);
  assert.equal(Yours.isYours("Enter your password"), true);
  if (ON) { const P = require("../../modules/personal/personal.js"); for (const text of mustFence) assert.equal(P.dangerous(text), Yours.dangerous(text)); }
});

test("service and orchestrator use that fence when there is no agent", PAUSED, t => {
  const dir = tmpDir("fence"), lines = makeLines(dir);
  t.after(() => { lines.close(); fs.rmSync(dir, { recursive:true, force:true }); });
  const { service } = lines;
  assert.equal(service.personal, null);
  const asking = text => ({ questions:[{ text, options:["Yes", "No"] }] });
  assert.equal(service.subLineAsksYou({ status:"waiting", front:{} }, asking("Push the branch to origin main now?")), true);
  assert.equal(service.subLineAsksYou({ status:"waiting", front:{} }, asking("Sign in with your password?")), true);
  assert.equal(service.subLineAsksYou({ status:"waiting", front:{} }, asking("Which heading size?")), false);
  assert.equal(service.subLineAsksYou({ status:"waiting", front:{ why:"Deploy to production?" } }, { questions:[] }), true);
  assert.equal(service.subLineAsksYou({ status:"closed", front:{} }, asking("Push to origin?")), false);
});
