require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
function fixture(t) {
  const tmp = path.join(root, ".tmp-test");
  fs.mkdirSync(tmp, { recursive:true });
  const dir = fs.mkdtempSync(path.join(tmp, "bench-test-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const file = path.join(dir, "report.json");
  function run(...args) {
    return spawnSync(process.execPath, ["tooling/bench/bench-cli-perf.cjs", ...args], {
      cwd:root, encoding:"utf8", timeout:90000,
      env:{ ...process.env, HOME:dir, TMPDIR:dir, PENECHO_STATE_DIR:path.join(dir,"state"),
        PENECHO_BROWSER_FILE:path.join(dir,"browser.json") },
    });
  }
  return { file, dir, run };
}

// The benchmark walls its server in with --permission --allow-net, which Node 22 and 24 do not have.
const noNetPermission = !process.allowedNodeEnvironmentFlags.has("--allow-net") && "the benchmark needs a Node with --allow-net";
test("isolated-smoke", { skip:noNetPermission }, t => {
  const { file, dir, run } = fixture(t);
  const result = run("--synthetic", "--no-browser", "--out", file);
  assert.equal(result.status, 0, result.stderr);
  const { isolation, scenarios, diagnostics } = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(Object.keys(scenarios).sort(), [
    "backgroundRefresh","cachedShelf","coldShelf","concurrency","normalTabs","statistics","visitedProject","warmRestart",
  ]);
  assert.equal(isolation.codePath, path.join(isolation.scratch, "code-main"));
  assert.equal(scenarios.coldShelf.light.partial, true);
  assert.ok(scenarios.coldShelf.light.characters > 0);
  assert.equal(scenarios.coldShelf.indexCold, true);
  assert.ok(diagnostics.firstEverShelf.httpMs > 0);
  assert.equal(diagnostics.firstEverShelf.items, 120);
  for (const key of ["coldShelf","cachedShelf","warmRestart"]) assert.equal(scenarios[key].items,120);
  assert.equal(scenarios.warmRestart.persisted,true);
  assert.equal(scenarios.backgroundRefresh.overlappingDuplicateShelfRequests, null);
  assert.ok(scenarios.backgroundRefresh.refreshMs > 0);
  assert.equal(scenarios.normalTabs.available, false);
  for (const key of ["static","state","shelf"]) assert.equal(scenarios.concurrency[key].samples.length, 75);
  assert.ok(scenarios.warmRestart.httpMs > 0);
  assert.equal(path.dirname(isolation.scratch), path.join(root, ".tmp-perf-bench"));
  assert.equal(fs.existsSync(isolation.scratch), false);
  assert.ok(isolation.ports.length >= 2 && isolation.ports.every(port => port > 0 && ![3888,3889].includes(port)));
  assert.equal(isolation.projects.length, 3);
  assert.ok(isolation.projects.every(p => p.startsWith(isolation.scratch + path.sep)));
  assert.deepEqual(isolation.violations, []);
  assert.deepEqual(fs.readdirSync(dir), ["report.json"]);
  assert.equal(run("--source", path.join(dir,"missing")).status, 2);
});

test("threshold-enforcement", t => {
  const { file, run } = fixture(t);
  const fast = { p95:10 };
  const diagnostics = { firstEverShelf:{ httpMs:12, items:120 } };
  const page = { items:120, cards:120 };
  const scenarios = {
    coldShelf:{ ...page, indexCold:true, light:{ partial:true, characters:500 }, httpMs:12, paintMs:22 }, cachedShelf:{ ...page, httpMs:7, paintMs:25 },
    backgroundRefresh:{ overlappingDuplicateShelfRequests:0 },
    normalTabs:{ ...fast, mainThread:fast }, visitedProject:{ ...fast, state:fast, rapidMs:40 },
    concurrency:{ static:fast, state:fast, shelf:fast }, statistics:{ coldMs:110, warmMs:12 },
    warmRestart:{ ...page, persisted:true, httpMs:12, paintMs:22 },
  };
  const settings = { siblings:2, maxSockets:5 };
  const save = () => fs.writeFileSync(file, JSON.stringify({ scenarios, diagnostics, settings }));
  save();
  fs.copyFileSync(file, file + ".before");
  const compare = () => run("--compare", file + ".before", "--report", file, "--enforce-targets");
  const pass = compare();
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /Before.*After/);
  diagnostics.firstEverShelf.httpMs = 300;
  save();
  const diagnostic = compare();
  assert.match(diagnostic.stdout,/firstEverShelf.*FAIL/);
  assert.equal(diagnostic.status,0,"fresh-server diagnostic is separate from the browser gate");
  diagnostics.firstEverShelf.httpMs = 12;
  settings.maxSockets = 10;
  save();
  assert.equal(compare().status,1,"different probe settings");
  settings.maxSockets = 5;
  for (const [group,key,value] of [
    ["coldShelf","items",119], ["cachedShelf","cards",119], ["warmRestart","persisted",false],
    ["coldShelf","indexCold",false], ["coldShelf","light",{ partial:false }],
    ["coldShelf","httpMs",300], ["coldShelf","paintMs",300], ["cachedShelf","paintMs",100], ["cachedShelf","httpMs",100], ["normalTabs","p95",50],
    ["visitedProject","p95",100], ["concurrency","state",{ p95:100 }],
    ["backgroundRefresh","overlappingDuplicateShelfRequests",1], ["statistics","warmMs",100],
    ["normalTabs","p95",null],
  ]) {
    const old = scenarios[group][key];
    scenarios[group][key] = value;
    save();
    assert.equal(compare().status, 1, group);
    scenarios[group][key] = old;
  }
});
