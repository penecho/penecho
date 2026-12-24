"use strict";
require("../helpers/safety.js");
// A Task written into a big project's folder from outside PenEcho shows on an open page at its next look, for one Task's work and not
// the project's. Run from the watcher's notice through the light answer to the rows the page patches. Beside it, task-table.test.js
// covers which rows are keyed again and task-replay.test.js each kind of change, both against an independent read.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createProjectLines } = require("../../modules/lines/http.js");
const { STATE_FRESH_MS } = require("../../modules/lines/service/state-inputs.js");
const { createAgents } = require("../../modules/agents/agents.js");
const F = require("../../modules/projects/format.js");

const TASKS = 2000;

// The real routes over a real folder, without a socket. `notify` stands in for the operating system's watcher and the clock moves only
// when told, so a slow machine can neither miss a notice nor fall out of the second in which what was read is trusted. (A clock that
// stands still also stops the safety helper's one-minute limit, so the test has its own.)
function setup(t) {
  t.mock.timers.enable({ apis:["Date"], now:Date.now() });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-external-task-")), docsPath = path.join(root, "docs");
  let notify;
  const watch = (_folder, _options, callback) => { notify = callback; return { close() {} }; };
  const lines = createProjectLines({
    directory:path.join(root, "state"), agents:createAgents({ env:{ PATH:"" } }), authorizeRead:() => null, authorizeWrite:() => null,
    send:(res, code, data) => Object.assign(res, { code, text:JSON.stringify(data) }),
    serviceOptions:{ docsBase:root, autoWatch:false, schedules:false, folderWatch:{ enabled:true, watch } },
  });
  t.after(async () => { await lines.close(); fs.rmSync(root, { recursive:true, force:true }); });
  const { service } = lines, project = service.store.create({ name:"Visibility", docsPath });
  // Finished Works without token counts are looked up in the background, one after another, whatever a page asks.
  service.queueTokenBackfill = () => {};
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(docsPath, name)), { recursive:true });
    fs.writeFileSync(path.join(docsPath, name), text);
  };
  return {
    service, project, notify:name => notify("rename", name),
    // A finished Task with one Work, as an agent leaves them.
    task(slug, title = slug) {
      write(`works/${slug}/work-1.md`, `---\nwho: "@fake"\n---\n\n# Work\n\n## Result\n\nDone.\n`);
      write(`lines/${slug}.md`, F.initialLine({ id:"X-" + slug, title, status:"done", steps:[F.askStep({ words:"Check " + slug })] })
        + `\n## [x] Work 1 · @fake\n\nDone.\n\n[Details](../works/${slug}/work-1.md)\n`);
    },
    async get(query) {
      const res = {};
      await lines.handle({ method:"GET", headers:{} }, res, new URL(`http://local/api/lines/projects/${project.id}/${query}`));
      assert.equal(res.code, 200, res.text);
      return { ...JSON.parse(res.text), bytes:Buffer.byteLength(res.text) };
    },
  };
}

test("external Task visibility: one named Markdown file reaches a warm page of 2,000 Tasks as one row", { timeout:120_000 }, async t => {
  const { service, project, notify, task, get } = setup(t);
  for (let i = 0; i < TASKS; i++) task("seed-" + i);
  // The Unused filter waits for every file, so nothing is left to warm up behind the page, which opens on the actual state.
  await get("shelf?filter=unused");

  // The page names the state it holds and patches its rows with the answer.
  const page = { rev:"", tag:"", rows:[] };
  async function look() {
    const answer = await get(`state?for=light&rev=${page.rev}&base=${page.tag}`), change = answer.lists?.lines;
    const byId = new Map([...page.rows, ...(change?.put || [])].map(row => [row.id, row])), ids = page.rows.map(row => row.id);
    for (const [at, id] of change?.insert || []) ids.splice(at, 0, id);
    Object.assign(page, { rev:answer.rev, tag:answer.tag, rows:answer.lines || ids.map(id => byId.get(id)) });
    return answer;
  }
  const whole = await look();
  assert.equal(page.rows.length, TASKS);
  assert.doesNotMatch(whole.rev, /^startup-/, "the actual revision, not the startup preview");

  // The Task's files are written, the watcher names its Markdown, and the next look brings that row and no other.
  async function arrive(slug) {
    task(slug);
    const base = page.tag, start = performance.now();
    notify(`lines/${slug}.md`);
    const answer = await look(), ms = performance.now() - start, change = answer.lists?.lines;
    assert.deepEqual([answer.base, change?.put.map(row => row.id), change?.insert?.map(([, id]) => id)], [base, [slug], [slug]]);
    assert.ok(answer.bytes < whole.bytes / 100, `${answer.bytes} bytes for one Task`);
    return ms;
  }

  // What a look costs: walks of the folder, files scanned for a Task's header, and Tasks whose row was keyed again.
  const walks = ["walk", "walkAsync"].map(name => t.mock.method(service.store, name));
  const scans = t.mock.method(service.store, "scanAsync"), keys = t.mock.method(service.store, "besideCount");
  async function cost(act) {
    for (const method of [...walks, scans, keys]) method.mock.resetCalls();
    await act();
    return {
      walks:walks.reduce((sum, method) => sum + method.mock.callCount(), 0),
      scanned:scans.mock.calls.flatMap(call => call.arguments[1].map(file => file.path)),
      keyed:[...new Set(keys.mock.calls.map(call => call.arguments[1]))],
    };
  }
  const held = async () => (await service.stateForAsync(project, "light")).lines, before = new Set(await held());
  const disk = [[fs, ["lstatSync", "statSync", "readFileSync", "readdirSync"]], [fs.promises, ["lstat", "stat", "readFile", "readdir"]]]
    .flatMap(([api, names]) => names.map(name => t.mock.method(api, name)));
  assert.deepEqual(await cost(() => arrive("outside")), { walks:0, scanned:["lines/outside.md"], keyed:["outside"] });
  for (const method of [fs.readdirSync, fs.promises.readdir]) {
    assert.ok(!method.mock.calls.some(call => path.resolve(String(call.arguments[0])) === path.resolve(project.docsPath, "lines")),
      "a warm addition must not list the Task directory again to look for legacy files");
  }
  const touched = disk.flatMap(method => method.mock.calls.map(call => String(call.arguments[0])));
  for (const method of disk) method.mock.restore();
  assert.ok(touched.some(file => file.endsWith("outside.md")));
  assert.deepEqual(touched.filter(file => /seed-\d/.test(file)), [], "no other Task's files were looked at");
  assert.deepEqual((await held()).filter(row => !before.has(row)).map(row => row.id), ["outside"], "every other row is the one held before");

  // An edit right behind it shows at once, and a look with nothing new is told so.
  task("outside", "Edited outside");
  notify("lines/outside.md");
  const edit = (await look()).lists?.lines;
  assert.deepEqual([edit?.put.map(row => row.title), edit?.insert], [["Edited outside"], undefined]);
  assert.equal((await look()).same, true);

  // After a quiet second the headers are checked against the disk again, in case a notice was missed. Still no walk, and one row.
  t.mock.timers.tick(STATE_FRESH_MS);
  const later = await cost(() => arrive("later"));
  assert.deepEqual([later.walks, later.keyed], [0, ["later"]]);

  // A notice without a name can be about anything: the folder is walked, and the Task nobody named is found.
  task("unnamed");
  const recovery = await cost(async () => { notify(null); await look(); });
  assert.ok(recovery.walks > 0);
  assert.ok(page.rows.some(row => row.id === "unnamed"));
  assert.deepEqual(page.rows, (await get("state?for=light")).lines, "the page holds what one opened now is given");

  // Timed without the counting, and only reported: how long it takes is the machine's business.
  t.mock.restoreAll();
  async function median(name, quiet) {
    const all = [];
    for (let i = 0; i < 9; i++) { t.mock.timers.tick(quiet); all.push(await arrive(`${name}-${i}`)); }
    return all.sort((a, b) => a - b)[4].toFixed(1);
  }
  t.diagnostic(`${TASKS} Tasks, from the notice to the patched page, median of 9: ${await median("burst", 0)} ms while trusted, `
    + `${await median("spaced", STATE_FRESH_MS)} ms after a quiet second`);
});
