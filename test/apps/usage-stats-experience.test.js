require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createUsageStats } = require("../../modules/usage/usage-stats.js");

const NOW = Date.UTC(2026, 11, 10, 12);
const DAY = "2026-12-05";
const INSTALL = "0123456789abcdef0123456789abcdef";
function stateDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-usage-exp-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  fs.writeFileSync(path.join(dir, "usage-stats.json"), JSON.stringify({
    enabled:false, ratingsEnabled:true, installation:INSTALL, agentsFrom:"2026-12-01", agentsFromAt:Date.UTC(2026, 11, 1), ranOnFrom:"2026-12-01", agentsSent:{},
  }));
  return dir;
}
const row = (extra = {}) => ({
  day:DAY, runner:"codex", model:"gpt-6.2-sol", effort:"xhigh", kind:"code", scope:"standard",
  works:10, finished:9, failed:1, stopped:0, followups:2, scoreSum:0, scoreCount:0, good:0, bad:0, minutes:30, tokens:0, costUsd:0, ...extra,
});
const posts = () => {
  const sent = [];
  const fetchImpl = async (_url, init) => { sent.push(JSON.parse(init.body)); return { ok:true, status:204 }; };
  return { sent, fetchImpl };
};

test("exp counts of the same day and setting merge across projects into one uploaded row", t => {
  const projectA = row({ works:6, exp:{ d0:[1, 2, 1], o1:[0, 0, 1] }, expShort:2, expKept:2, expMoved:1 });
  const projectB = row({ works:4, exp:{ d0:[0, 1, 2] }, expShort:0, expKept:1, expMoved:0 });
  const legacy = row({ runner:"claude", model:"claude-opus-5-5", effort:"high", works:3 });
  const stats = createUsageStats({ stateDirectory:stateDir(t), agentRows:() => [projectA, projectB, legacy], now:() => NOW, fetchImpl:posts().fetchImpl });
  const agents = stats.report({ completeOnly:true }).agents;
  const sol = agents.find(r => r.model === "gpt-6.2-sol");
  assert.equal(sol.works, 10);
  assert.deepEqual(sol.exp, { d0:[1, 3, 3], o1:[0, 0, 1] });
  assert.deepEqual([sol.expShort, sol.expKept, sol.expMoved], [2, 3, 1]);
  // A row with no Work the person reacted to stays a plain (legacy-shaped) row.
  const opus = agents.find(r => r.model === "claude-opus-5-5");
  for (const key of ["exp", "expShort", "expKept", "expMoved"]) assert.equal(key in opus, false, key);
  stats.close();
});

test("tampered or impossible experience counts are refused, row by row", t => {
  const good = row({ exp:{ d0:[1, 2, 3] }, expShort:2, expKept:2, expMoved:1, works:6 });
  const bad = [
    row({ exp:{ d0:[5, 5, 5] }, expShort:5, expKept:0, expMoved:0, works:10 }),             // expN 15 > works 10
    row({ exp:{ d0:[2, 1, 3] }, expShort:1, expKept:0, expMoved:0, works:6 }),              // expShort < Σy0
    row({ exp:{ d0:[2, 1, 3] }, expShort:4, expKept:0, expMoved:0, works:6 }),              // expShort > Σy0 + ΣyHalf
    row({ exp:{ d0:[0, 1, 1] }, expShort:0, expKept:3, expMoved:0, works:6 }),              // expKept > ΣyHalf + Σy1
    row({ exp:{ d0:[1, 0, 2] }, expShort:1, expKept:0, expMoved:2, works:6 }),              // expMoved > Σy0 + ΣyHalf
    row({ exp:{ d0:[1, 1, 1] }, expShort:1, expKept:2, expMoved:2, works:6 }),              // kept + moved > expN
    row({ exp:{ u:[1, 1, 1] }, expShort:1, expKept:0, expMoved:0, works:6 }),               // the unknown stratum is Cloud's, never uploaded
    row({ exp:{ zz:[1, 1, 1] }, expShort:1, expKept:0, expMoved:0, works:6 }),              // not a stratum
    row({ exp:{ d0:[1, -1, 1] }, expShort:1, expKept:0, expMoved:0, works:6 }),             // negative
    row({ exp:{ d0:[1.5, 0, 1] }, expShort:1, expKept:0, expMoved:0, works:6 }),            // not an integer
    row({ exp:{ d0:[1, 1] }, expShort:1, expKept:0, expMoved:0, works:6 }),                 // not a triple
    row({ exp:{ d0:[1, 0, 1] }, works:6 }),                                                 // counts missing
    row({ exp:[[1, 0, 1]], expShort:1, expKept:0, expMoved:0, works:6 }),                   // not an object
    row({ expShort:3, works:6 }),                                                           // counts without exp
  ].map((r, i) => ({ ...r, model:`m-${i}` }));
  const stats = createUsageStats({ stateDirectory:stateDir(t), agentRows:() => [good, ...bad], now:() => NOW, fetchImpl:posts().fetchImpl });
  const agents = stats.report({ completeOnly:true }).agents;
  assert.deepEqual(agents.map(r => r.model), ["gpt-6.2-sol"]);
  // An empty exp is the same as none.
  const empty = createUsageStats({ stateDirectory:stateDir(t), agentRows:() => [row({ exp:{}, works:2 })], now:() => NOW, fetchImpl:posts().fetchImpl });
  const only = empty.report({ completeOnly:true }).agents[0];
  assert.equal("exp" in only, false);
  stats.close(); empty.close();
});

test("the upload holds counts only: no prompt, Line, project or Work text", t => {
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pe-usage-exp-orch-"));
  t.after(() => fs.rmSync(directory, { recursive:true, force:true }));
  const at = Date.UTC(2026, 11, 5, 9);
  const w = (id, extra = {}) => ({ id, label:"SECRET-WORK-LABEL", kind:"work", state:"done", took:"2 min", agent:"codex", picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:at, out:"SECRET-RESULT", ...extra });
  const a = (id, text) => ({ id, kind:"ask", text, unsent:false });
  const stations = [a("a1", "SECRET-PROMPT build the panel"), w("w1"), a("a2", "SECRET-FEEDBACK still broken"), w("w2"), a("a3", "SECRET-NEXT great, add export"), w("w3")];
  const project = { id:"SECRET-PROJECT", name:"SECRET-PROJECT-NAME" };
  const service = { store:{ projects:[project] }, stateOf:() => ({ lines:[{ id:"SECRET-LINE-SLUG", title:"SECRET-LINE-TITLE", stations }] }), presets:{ list:() => ({ presets:[] }) } };
  const orch = createOrchestrator({ service, directory });
  const { sent, fetchImpl } = posts();
  const stats = createUsageStats({ stateDirectory:stateDir(t), agentRows:window => orch.agentDays(project, { from:window.from, to:window.to }), now:() => NOW, fetchImpl });
  return stats.send().then(() => {
    assert.equal(sent.length, 1);
    const body = JSON.stringify(sent[0]);
    assert.doesNotMatch(body, /SECRET/);
    const agent = sent[0].agents[0];
    assert.deepEqual(agent.exp, { d0:[0, 1, 1] });
    assert.deepEqual([agent.expShort, agent.expKept, agent.expMoved], [1, 2, 0]);
    stats.close();
  });
});

test("new experience signals on a sent day change its digest, so the next automatic send uploads it again; no upload function was added", async t => {
  let rows = [row({ exp:{ d0:[0, 1, 1] }, expShort:1, expKept:1, expMoved:0, works:4 })];
  const { sent, fetchImpl } = posts();
  const stats = createUsageStats({ stateDirectory:stateDir(t), agentRows:() => rows, now:() => NOW, fetchImpl });
  await stats.send();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].agentDays, [DAY]);
  await stats.send();
  assert.equal(sent.length, 1, "an unchanged day is not sent twice");
  // The person's next Ask labels one more Work: same Works, new exp.
  rows = [row({ exp:{ d0:[0, 1, 2] }, expShort:1, expKept:1, expMoved:0, works:4 })];
  await stats.send();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].agentDays, [DAY]);
  assert.deepEqual(sent[1].agents[0].exp, { d0:[0, 1, 2] });
  // Uploads stay automatic: the module offers the same functions as before (no new upload button behind a new API).
  assert.deepEqual(Object.keys(stats).sort(), ["close", "count", "file", "observe", "report", "send", "sendRecent", "setEnabled", "setPreferences", "start", "status", "toolCall", "workRun"]);
  stats.close();
});
