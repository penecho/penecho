"use strict";
require("./helpers/safety.js");
// PE-1299 Work 9: a big folder's pages are made from its everyday list (store.js everydayWalk), which leaves out the old versions in
// .history, an archived Line's Works and what is inside a folder of a Line's folder. Checked here:
// 1. a small folder's list is every file, as before;
// 2. a big folder's state leaves those out, and still has every Line, what a Line links, and an archived Line's Works;
// 3. the page that lists the files is given every one, an open Line gets its folder, and a file can still be put away;
// 4. a change beside the everyday list walks nothing, makes its Line again, and shows in the whole list;
// 5. Cloud's scope is made from every file without making the Lines again.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createFolderWatch } = require("../src/server/project-lines/folder-watch.js");
const { Service } = require("../src/server/project-lines/service.js");
const { syncScope } = require("../src/server/project-lines/sync-scope.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-everyday-")));
const closing = [];
after(async () => { for (const close of closing.reverse()) await close(); fs.rmSync(temp, { recursive:true, force:true }); });

function fakeWatch() {
  const listeners = [];
  const watch = (folder, options, listener) => { listeners.push({ folder, listener }); return { close() {}, on() {} }; };
  const say = (folder, name) => { for (const l of listeners) if (l.folder === folder) l.listener("change", name); };
  return { watch, say };
}
const write = (project, rel, text) => { const file = path.join(project.docsPath, rel); fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); };
const lineText = (slug, { status = "working", result = "" } = {}) => `---\nid: T-${slug}\nstatus: ${status}\nwho: "@claude"\n---\n\n# ${slug}\n\n## Ask · 2026-11-12 09:00\n\nDo it.\n\n## [x] Work 1 · @claude\n\n[Details](../works/${slug}/work-1.md)\n${result}`;
const workText = (slug, body = "Done.") => `---\nline: ../../lines/${slug}.md\nstep: Work 1\nwho: "@claude"\n---\n\n# Work 1\n\n## Result\n\n${body}\n`;
let made = 0;
function newService() {
  const n = ++made, watcher = fakeWatch();
  const service = new Service({ directory:path.join(temp, `state-${n}`), agents:createAgents({ env:{ PATH:"" } }), autoWatch:false, docsBase:path.join(temp, `docs-${n}`), folderWatch:{ watch:watcher.watch, enabled:true } });
  closing.push(() => service.close());
  const project = name => service.store.create({ name, docsPath:path.join(temp, `docs-${n}`, name) });
  const counts = { walks:0 }, walk = service.store.walk.bind(service.store);
  service.store.walk = (...args) => { counts.walks++; return walk(...args); };
  return { service, watcher, project, counts };
}
// A Line with a report in a folder of its folder that its Work links, a file right in its folder, an archived Line, and old versions.
function fill(project, logs, direct = 0) {
  for (let i = 0; i < direct; i++) write(project, `files/alpha/d-${i}.txt`, "d");
  write(project, "lines/alpha.md", lineText("alpha"));
  write(project, "works/alpha/work-1.md", workText("alpha", "See [the report](../../files/alpha/site/report.html)."));
  write(project, "files/alpha/notes.txt", "right in the folder");
  write(project, "files/alpha/site/report.html", "<p>report</p>");
  for (let i = 0; i < logs; i++) write(project, `files/alpha/logs/run-${i}.log`, "x");
  write(project, "archive/lines/omega.md", lineText("omega", { status:"archived" }));
  write(project, "archive/works/omega/work-1.md", workText("omega"));
  write(project, "archive/works/omega/work-1.tokens.json", "{}");
  write(project, ".history/2026-11-06T04-14-25-374Z__MEMORY.md", "old");
}
const paths = files => new Set(files.map(f => f.path));

test("a small folder's list is every file", () => {
  const { service, project } = newService(), p = project("small");
  fill(p, 3);
  const state = service.stateOf(p), has = paths(state.files);
  assert.equal(service.states.get(p.id).everyday, false);
  for (const rel of ["files/alpha/logs/run-0.log", "files/alpha/site/report.html", "works/omega/work-1.tokens.json", ".history/2026-11-06T04-14-25-374Z__MEMORY.md"]) assert.ok(has.has(rel), rel);
  assert.equal(service.wholeStateOf(p), state);
});

test("a big folder's everyday state leaves out what no page reads, and every file is there when asked for", () => {
  const { service, watcher, project, counts } = newService(), p = project("big");
  fill(p, 2100, 700);
  const state = service.stateOf(p), has = paths(state.files), entry = service.states.get(p.id);
  assert.equal(entry.everyday, true);
  assert.ok(state.files.length < 760, `the everyday state holds ${state.files.length} files`);
  for (const rel of ["lines/alpha.md", "works/alpha/work-1.md", "files/alpha/notes.txt", "lines/omega.md"]) assert.ok(has.has(rel), rel);
  for (const rel of ["files/alpha/logs/run-0.log", "works/omega/work-1.tokens.json", ".history/2026-11-06T04-14-25-374Z__MEMORY.md"]) assert.ok(!has.has(rel), rel);
  // What a Line links is found by its link: an archived Line's Work, and a report in a folder of the Line's folder.
  assert.ok(has.has("works/omega/work-1.md"));
  assert.equal(state.lines.find(l => l.slug === "omega").stations.find(s => s.detail)?.detail, "works/omega/work-1.md");

  // The page that lists the files.
  const page = service.stateFor(p, "light", { parts:"files" }), listed = paths(page.files);
  assert.equal(page.files.length, 2100 + 700 + 9);
  for (const rel of ["files/alpha/logs/run-2099.log", "files/alpha/site/report.html", "works/omega/work-1.tokens.json", ".history/2026-11-06T04-14-25-374Z__MEMORY.md"]) assert.ok(listed.has(rel), rel);
  assert.equal(page.files.find(f => f.path === "files/alpha/notes.txt").line, "alpha");
  assert.equal(page.lines[0], service.stateFor(p, "light", {}).lines[0], "the same Lines in both");
  // An open Line has its folder, and an archived one its Works.
  const open = service.stateFor(p, "light", { full:"alpha" }), own = paths(open.lineFiles);
  assert.ok(!open.files && own.size < 2900);
  for (const rel of ["files/alpha/notes.txt", "files/alpha/site/report.html", "files/alpha/logs/run-7.log", "works/alpha/work-1.md"]) assert.ok(own.has(rel), rel);
  assert.ok(paths(service.stateFor(p, "light", { full:"omega" }).lineFiles).has("works/omega/work-1.tokens.json"));
  // A file in a folder of the Line's folder can still be found to be put away.
  assert.equal(service.shownFile(p, "files/alpha/logs/run-1.log").rel, "files/alpha/logs/run-1.log");

  // An agent writes in that folder: nothing is walked, the Line is made again, and the list of every file has it.
  const walks = counts.walks, line = service.stateOf(p).lines[0];
  write(p, "files/alpha/logs/run-new.log", "more");
  write(p, "files/alpha/site/report.html", "<p>report, longer</p>");
  watcher.say(p.docsPath, "files/alpha/logs/run-new.log");
  watcher.say(p.docsPath, "files/alpha/site/report.html");
  const next = service.stateOf(p);
  assert.ok(!paths(next.files).has("files/alpha/logs/run-new.log"));
  assert.notEqual(next.lines[0], line);
  assert.equal(service.stateFor(p, "light", { parts:"files" }).files.find(f => f.path === "files/alpha/site/report.html").size, "<p>report, longer</p>".length);
  assert.ok(paths(service.stateFor(p, "light", { parts:"files" }).files).has("files/alpha/logs/run-new.log"));
  assert.ok(paths(service.stateFor(p, "light", { full:"alpha" }).lineFiles).has("files/alpha/logs/run-new.log"));
  assert.equal(counts.walks, walks, "no walk of the folder");
  // A Canvas drawn in a folder of the Line's folder is named for its picture.
  write(p, "files/alpha/site/flow.diagram.json", "{}");
  watcher.say(p.docsPath, "files/alpha/site/flow.diagram.json");
  service.stateOf(p);
  assert.ok(service.store.besideNamedTaken(p).includes("files/alpha/site/flow.diagram.json"));
  assert.deepEqual(service.store.besideNamedTaken(p), []);
  // A change in the everyday list still shows at once, with no walk.
  write(p, "files/alpha/notes.txt", "right in the folder, changed");
  watcher.say(p.docsPath, "files/alpha/notes.txt");
  assert.equal(service.stateOf(p).files.find(f => f.path === "files/alpha/notes.txt").size, 28);
  assert.equal(counts.walks, walks);
});

test("a few Lines beside a big folder are not sent as a whole project with half its files", () => {
  const { service, project } = newService(), p = project("few");
  fill(p, 2100);
  assert.ok(service.stateOf(p).files.length < 20);
  assert.equal(service.states.get(p.id).everyday, true);
  assert.equal(service.stateFor(p, "light", {}).files, undefined);
  assert.equal(service.stateFor(p, "light", { parts:"files" }).files.length, 2100 + 9);
});

test("Cloud's scope is made from every file, with the Lines the state has", () => {
  const { service, project } = newService(), p = project("synced");
  fill(p, 2100);
  const state = service.stateOf(p);
  let lineBuilds = 0;
  const lineFrom = service.lineFrom.bind(service);
  service.lineFrom = (...args) => { lineBuilds++; return lineFrom(...args); };
  const keep = syncScope(service, p);
  assert.ok(keep.has("files/alpha/site/report.html"), "a linked file in a folder of the Line's folder goes to Cloud");
  assert.ok(keep.has("lines/alpha.md") && keep.has("works/alpha/work-1.md"));
  assert.ok(!keep.has("files/alpha/logs/run-0.log") && keep.has("works/omega/work-1.tokens.json"));
  assert.equal(keep.state.lines[0], state.lines[0]);
  assert.equal(keep.baseRev, state.rev);
  assert.ok(paths(keep.state.files).has("files/alpha/logs/run-0.log"));
  syncScope(service, p);
  assert.equal(lineBuilds, 0, "no Line is made again for a round that found nothing changed");
  assert.equal(service.states.get(p.id).state, state);
  // A file written past the watcher is still seen by the round's own list.
  write(p, "files/alpha/notes.txt", "changed with nobody told");
  const after = syncScope(service, p);
  assert.equal(after.state.files.find(f => f.path === "files/alpha/notes.txt").size, 24);
});

test("one watcher keeps a second list of the folder", () => {
  const folder = path.join(temp, "two-lists"), w = fakeWatch();
  fs.mkdirSync(folder, { recursive:true });
  const watched = createFolderWatch({ watch:w.watch, enabled:true });
  const walks = { main:0, whole:0 }, named = { main:[], whole:[] };
  const ask = slot => watched.key(folder, () => { walks[slot]++; return [{ path:"a.md", mtime:1, size:1 }]; }, 1000, (files, names) => { named[slot].push([...names]); return files; }, slot === "main" ? "" : slot);
  ask("main");
  w.say(folder, "a.md");
  ask("main");
  assert.deepEqual([walks.main, walks.whole, named.main], [1, 0, [["a.md"]]]);
  ask("whole");
  w.say(folder, "b.md");
  watched.touch(folder, ["c.md"]);
  const whole = ask("whole"), main = ask("main");
  assert.deepEqual(walks, { main:1, whole:1 });
  assert.deepEqual(named, { main:[["a.md"], ["b.md", "c.md"]], whole:[["b.md", "c.md"]] });
  assert.equal(whole.key, main.key);
  watched.close();
});
