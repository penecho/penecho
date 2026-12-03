"use strict";
require("./helpers/safety.js");
// Folder matching runs over every conversation on every look: these keep its meaning exact and keep path.relative out of it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { Conversations } = require("../src/server/project-lines/conversations.js");
const { kimiFolders, shortHash } = require("../src/server/project-lines/kimi-sessions.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-match-perf-"));
const open = [];
after(() => { for (const close of open.reverse()) close(); fs.rmSync(temp, { recursive:true, force:true }); });
let counter = 0;
const fresh = name => { const dir = path.join(temp, `${name}-${++counter}`); fs.mkdirSync(dir, { recursive:true }); return fs.realpathSync(dir); };

function fakeConversations(name) {
  const root = fresh(name), home = path.join(root, "home"), directory = path.join(root, "state");
  fs.mkdirSync(home, { recursive:true }); fs.mkdirSync(directory, { recursive:true });
  const project = (id, docs, code) => ({ id, name:id, docsPath:path.join(root, docs), codePaths:[path.join(root, code)] });
  const service = { store:{ projects:[], deleted:[] }, foldersHeld:true, isSessionRunning:() => false };
  const conv = new Conversations({ directory, service, env:{ HOME:home, PATH:"" }, home, idleMs:45000 });
  open.push(() => conv.close());
  return { root, home, project, conv };
}

// The Antigravity summary DB and a transcript file for each conversation, as listAntigravityConversations reads them.
function writeAntigravity(home, rows) {
  const desk = path.join(home, ".gemini", "antigravity"), cli = path.join(home, ".gemini", "antigravity-cli");
  for (const dir of [desk, cli]) {
    fs.mkdirSync(path.join(dir, "brain"), { recursive:true });
    const db = new DatabaseSync(path.join(dir, "conversation_summaries.db"));
    db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, step_count INTEGER, last_modified_time TEXT, workspace_uris TEXT, status TEXT, source TEXT, parent_conversation_id TEXT, nesting_depth INTEGER, app_data_dir TEXT)");
    db.close();
  }
  const db = new DatabaseSync(path.join(desk, "conversation_summaries.db"));
  const insert = db.prepare("INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, status, source, parent_conversation_id, nesting_depth, app_data_dir) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const at = new Date(Date.now() - 3600000).toISOString();
  db.exec("BEGIN");
  for (const row of rows) {
    insert.run(row.id, row.title || row.id, 1, at, JSON.stringify(row.uris || []), "CASCADE_RUN_STATUS_IDLE", "", "", 0, "antigravity");
    const file = path.join(desk, "brain", row.id, ".system_generated", "logs", "transcript_full.jsonl");
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, "");
  }
  db.exec("COMMIT");
  db.close();
}

// readFileOwned settles, for each transcript row, whether its cwd is inside the project's folders.
async function awayFor(folder, roots) {
  const line = JSON.stringify({ cwd:folder, at:1, changes:[] }), stat = { size:Buffer.byteLength(line) + 1, mtimeMs:1 };
  const rec = { offset:0, file:"/nowhere/transcript.jsonl", doneTurns:{}, lastAt:0, lastSay:"", active:false };
  const source = { agent:"claude", read:() => ({ lines:[line], next:stat.size }), line:value => JSON.parse(value) };
  await Conversations.prototype.readFileOwned.call({ named() {}, dirty:false }, source, { id:"p" }, roots, rec, stat, 0);
  return { away:Boolean(rec.foreign), rec };
}

test("folder containment is exact: same folder, child, sibling prefix, root, trailing slashes and .. segments", async () => {
  for (const [folder, roots, inside, why] of [
    ["/app", ["/app"], true, "the same folder"],
    ["/app/src", ["/app"], true, "a child"],
    ["/app/src/deep", ["/app"], true, "a deeper child"],
    ["/app2", ["/app"], false, "a sibling whose name starts the same"],
    ["/app2/src", ["/app"], false, "a child of that sibling"],
    ["/app/", ["/app"], true, "a trailing slash"],
    ["/app/src/", ["/app/"], true, "trailing slashes on both"],
    ["/app", ["/app/./"], true, "a dot segment"],
    ["/app/src/../lib", ["/app"], true, ".. back inside the root"],
    ["/app/../app/src", ["/app"], true, ".. and back"],
    ["/app/x/../y", ["/app/x"], false, ".. out of a child root"],
    ["/app", ["/app/sub", "/app"], true, "one of several roots"],
    ["/app/sub/file", ["/app/sub", "/app"], true, "the narrower root"],
    ["/", ["/"], true, "the root itself"],
    ["/anything", ["/"], true, "anything under /"],
    ["/app", [], false, "no roots"],
    ["/APP/src", ["/app"], false, "case is kept on macOS and Linux"],
  ]) {
    const { away, rec } = await awayFor(folder, roots);
    assert.equal(away, !inside, `${folder} vs ${JSON.stringify(roots)}: ${why}`);
    if (inside) assert.equal(rec.cwd, folder, "an inside row keeps its own folder");
    else assert.equal(rec.foreign, folder, "an outside row remembers where it happened");
  }
});

test("folder containment follows Windows drives, UNC paths, extended paths and case", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  const results = [];
  try {
    Object.defineProperty(process, "platform", { value:"win32", configurable:true });
    for (const [folder, roots, inside, why] of [
      ["C:\\app", ["C:\\app"], true, "the same folder"],
      ["C:\\app\\src", ["C:\\app"], true, "a child"],
      ["C:\\APP\\src", ["C:\\app"], true, "Windows keeps case aside"],
      ["C:\\app2", ["C:\\app"], false, "a sibling prefix"],
      ["C:\\app2\\src", ["C:\\app"], false, "a child of the sibling"],
      ["C:\\app\\src\\..\\lib", ["C:\\app"], true, ".. inside the root"],
      ["C:\\", ["C:\\"], true, "the drive root"],
      ["C:\\Windows", ["C:\\"], true, "anything on the drive"],
      ["D:\\app", ["C:\\app"], false, "another drive"],
      ["C:\\app\\src", ["C:\\app\\"], true, "a trailing slash"],
      ["\\\\server\\share\\repo\\src", ["\\\\server\\share\\repo"], true, "a UNC child"],
      ["\\\\SERVER\\Share\\Repo\\src", ["\\\\server\\share\\repo"], true, "UNC case"],
      ["\\\\server\\share\\repo2", ["\\\\server\\share\\repo"], false, "a UNC sibling"],
      ["C:\\app\\src", ["\\\\?\\C:\\app"], true, "an extended drive path"],
      ["\\\\server\\share\\repo\\src", ["\\\\?\\UNC\\server\\share\\repo"], true, "an extended UNC path"],
    ]) {
      const { away } = await awayFor(folder, roots);
      results.push({ folder, roots, away, inside, why });
    }
  } finally {
    Object.defineProperty(process, "platform", descriptor);
  }
  for (const { folder, roots, away, inside, why } of results) assert.equal(away, !inside, `${folder} vs ${JSON.stringify(roots)}: ${why}`);
});

test("Antigravity conversations route by exact folder containment, including / as a root", async () => {
  const { root, home, project, conv } = fakeConversations("agy-match");
  const app = path.join(root, "app"), other = path.join(root, "other");
  const rows = [
    { id:"exact", uris:[app] },
    { id:"child", uris:[path.join(app, "src")] },
    { id:"sibling", uris:[`${app}2`] },
    { id:"sibling-child", uris:[`${app}2/src`] },
    { id:"trailing", uris:[`${app}/`] },
    { id:"dots", uris:[path.join(app, "src", "..", "lib")] },
    { id:"elsewhere", uris:[other] },
    { id:"slash", uris:["/"] },
  ];
  writeAntigravity(home, rows);
  const projectA = project("a", "docs-a", "code-a"), projectB = project("b", "docs-b", "code-b");
  const routed = new Map();
  conv.readAntigravity = async (project, roots, entry) => routed.set(entry.id, project.id);
  const linked = [
    { project:projectA, roots:[projectA.docsPath, app] },
    { project:projectB, roots:[projectB.docsPath, other] },
  ];
  await conv.scanAntigravity(linked);
  assert.deepEqual([...routed].sort(), [
    ["child", "a"],
    ["dots", "a"],
    ["elsewhere", "b"],
    ["exact", "a"],
    ["trailing", "a"],
  ]);
  assert.equal(routed.has("sibling"), false, "a sibling prefix is not a child");
  assert.equal(routed.has("sibling-child"), false, "nor is its child");
  // A project linked at / is the last one: only what no earlier project has falls to it.
  const rootProject = project("root", "docs-root", "code-root");
  routed.clear();
  await conv.scanAntigravity([...linked, { project:rootProject, roots:["/"] }]);
  assert.equal(routed.get("slash"), "root");
  assert.equal(routed.get("sibling"), "root", "/ takes a conversation no earlier project has");
  assert.equal(routed.get("exact"), "a", "an earlier project still wins where it matches");
});

test("Antigravity matches thousands of repeated folders without path.relative", async () => {
  const { root, project, home, conv } = fakeConversations("agy-perf");
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo, { recursive:true });
  const folders = Array.from({ length:25 }, (_, i) => path.join(repo, `package-${i}`, "src"));
  const rows = [];
  for (let i = 0; i < 600; i++) rows.push({ id:`perf-${i}`, uris:[0, 1, 2, 3, 4, 5].map(k => folders[(i + k * 7) % folders.length]) });
  writeAntigravity(home, rows);
  const linked = [];
  for (let i = 0; i < 18; i++) linked.push({ project:project(`noise-${i}`, `docs-${i}`, `code-${i}`), roots:[path.join(root, `docs-${i}`), path.join(root, `code-${i}`)] });
  const target = project("target", "docs-target", "code-target");
  linked.push({ project:target, roots:[target.docsPath, repo] });
  const routed = new Map();
  conv.readAntigravity = async (project, roots, entry) => routed.set(entry.id, project.id);
  await conv.scanAntigravity(linked);
  routed.clear();
  let relativeCalls = 0;
  const original = path.relative;
  path.relative = function (...args) { relativeCalls++; return original.apply(this, args); };
  const started = process.hrtime.bigint();
  try { await conv.scanAntigravity(linked); }
  finally { path.relative = original; }
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(routed.size, rows.length, "every conversation still finds its project");
  assert.deepEqual([...new Set(routed.values())], ["target"], "and finds the right one");
  assert.equal(relativeCalls, 0, "matching no longer calls path.relative");
  assert.ok(elapsed < 400, `matching 600 conversations with ${rows.length * 6} folder entries took ${elapsed.toFixed(1)} ms`);
});

test("kimiFolders keeps exact folder containment by hash and by Kimi's own folder list", () => {
  const home = fresh("kimi-match"), app = path.join(temp, "kapp"), app2 = `${app}2`, sub = path.join(app, "src"), other = path.join(temp, "kother");
  const listed = {
    exact:app,
    nested:sub,
    sibling:app2,
    "sibling-child":path.join(app2, "src"),
    trailing:`${app}/`,
    dots:path.join(app, "src", "..", "lib"),
    outside:other,
    upper:app.toUpperCase(),
    slash:"/",
  };
  const projects = {};
  for (const [name, root] of Object.entries(listed)) projects[`wd_${name}_000000000000`] = { root };
  fs.writeFileSync(path.join(home, "projects.json"), JSON.stringify({ projects }));
  const names = Object.keys(projects), byName = out => new Map(out.map(row => [row.name, row.cwd]));
  let found = byName(kimiFolders(home, [app], names));
  for (const name of ["exact", "nested", "trailing", "dots"]) assert.equal(found.get(`wd_${name}_000000000000`), listed[name], `${name} belongs to ${app}`);
  for (const name of ["sibling", "sibling-child", "outside", "upper", "slash"]) assert.equal(found.has(`wd_${name}_000000000000`), false, `${name} does not belong to ${app}`);
  found = byName(kimiFolders(home, ["/"], names));
  assert.equal(found.size, names.length, "/ holds every absolute folder");
  assert.equal(found.get("wd_slash_000000000000"), "/");
  // A name made from a root's hash is the root's own conversation, even when Kimi's list knows the name too.
  const direct = path.join(temp, "kdirect"), directName = `wd_direct_${shortHash(direct)}`;
  assert.deepEqual(kimiFolders(home, [direct], [directName]), [{ name:directName, cwd:direct }]);
});

test("kimiFolders matches thousands of listed folders without path.relative", () => {
  const home = fresh("kimi-perf"), base = path.join(temp, "kimiscale");
  const roots = Array.from({ length:20 }, (_, i) => path.join(base, `root-${i}`));
  const projects = {};
  for (let i = 0; i < 5000; i++) {
    const root = i % 3 === 0 ? roots[i % roots.length] : i % 3 === 1 ? path.join(roots[i % roots.length], "src") : path.join(base, `elsewhere-${i % 20}`);
    projects[`wd_f${i}_${i.toString(16).padStart(12, "0")}`] = { root };
  }
  fs.writeFileSync(path.join(home, "workspaces.json"), JSON.stringify({ workspaces:projects }));
  const names = Object.keys(projects), expected = Object.values(projects).filter(entry => entry.root.startsWith(base) && !entry.root.includes("elsewhere-")).length;
  kimiFolders(home, roots, names);
  let relativeCalls = 0;
  const original = path.relative;
  path.relative = function (...args) { relativeCalls++; return original.apply(this, args); };
  const started = process.hrtime.bigint();
  let out;
  try { out = kimiFolders(home, roots, names); }
  finally { path.relative = original; }
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(out.length, expected, "exactly the folders under the linked roots");
  assert.equal(relativeCalls, 0, "matching no longer calls path.relative");
  assert.ok(elapsed < 400, `matching 5000 listed folders took ${elapsed.toFixed(1)} ms`);
});
