"use strict";
require("../helpers/safety.js");
// What each agent did before is asked for whenever a Work starts. Only Lines that changed are worked out again, with the same answer.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), test = require("node:test");
const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js"), { createOrchestrator } = require("../../modules/orchestration/orchestrator.js"), { createWorkflows } = require("../../modules/workflows/workflows.js");
const ExperienceSignal = require("../../modules/ratings/experience-signal.js");

const DAY = 86400000, now = Date.now();
function line(n, works = 3) {
  const stations = [];
  for (let i = 1; i <= works; i++) stations.push(
    { kind:"ask", id:`ask-${i}`, text:`${i === 2 ? "That is still wrong, fix it. " : ""}Implement part ${i} of feature ${n}: ${"read the files and change the parser. ".repeat(1 + n % 9)}` },
    { kind:"work", id:`work-${i}`, state:i === works && n % 7 === 0 ? "off" : "done", agent:n % 2 ? "claude" : "codex", resolvedModel:n % 2 ? "claude-sonnet-5-6" : "gpt-6", selected:{ model:"", effort:"high" }, took:"4m", startedAt:now - (n % 90) * DAY + i * 600000, tokens:{ inputTokens:1000 * i, outputTokens:200 },
      ...(n % 5 ? {} : { rating:"good" }), ...(n % 11 ? {} : { review:{ score:4, verdict:"pass", at:new Date(now).toISOString() } }) });
  return { id:`line-${n}`, slug:`line-${n}`, title:`Feature ${n}`, status:"done", createdAt:now - (n % 90) * DAY, stations, ...(n % 13 === 1 ? { orchestratedBySlug:`line-${n - 1}` } : {}) };
}
function setup(t, count) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "history-kept-")), homeMetricsDb = createHomeMetricsDb({ directory }), project = { id:"main" }, state = { rev:"1", lines:Array.from({ length:count }, (_, n) => line(n)), backlog:[], landed:[] };
  const service = { directory, store:{ projects:[project] }, states:new Map([["main", { state }]]), homeMetricsDb, stateOf:() => state, workflows:createWorkflows({ directory }) };
  const open = () => createOrchestrator({ service, directory });
  t.after(() => { homeMetricsDb.close(); fs.rmSync(directory, { recursive:true, force:true }); });
  return { directory, homeMetricsDb, open, project, state };
}
const plain = value => JSON.parse(JSON.stringify(value));

test("after one Line changed, the history is the one a fresh start gives, and no other Line is read again", async t => {
  const { homeMetricsDb, open, project, state } = setup(t, 60), kept = open(), since = now - 30 * DAY;
  t.after(() => kept.close());
  const same = words => {
    const fresh = open();
    try { for (const opts of [{}, { since }, { skipExperience:true }, { state }]) assert.deepEqual(plain(kept.history(project, opts)), plain(fresh.history(project, opts)), `${words} ${JSON.stringify(Object.keys(opts))}`); } finally { fresh.close(); }
  };
  same("at first");
  const again = kept.history(project);
  again[0].at = 5; again[0].kind = "changed by a reader";
  same("after somebody wrote on what they were given");

  const read = t.mock.method(ExperienceSignal, "computeLineExperienceSignals");
  kept.history(project);
  assert.equal(read.mock.callCount(), 0, "nothing changed, and Lines were worked out again");
  state.lines[7] = { ...line(7, 4) }; state.rev = "2";
  kept.history(project);
  assert.equal(read.mock.callCount(), 1, "one Line changed");
  read.mock.restore();
  same("after a Line changed");

  state.lines.push({ ...line(61), orchestratedBySlug:"line-7" }); state.rev = "3";
  same("after a Line got a sub-Line");
  homeMetricsDb.setWorkFeedbackLabel({ projectId:"main", slug:"line-8", workId:"work-1", askHash:"0123456789abcdef", label:"C", labeledAt:1 });
  same("after a label was learned");
});

test("a large project: the next answer costs a fraction of the first", t => {
  const { open, project, state } = setup(t, 2000), orch = open(), timed = () => { const at = performance.now(); orch.history(project); return performance.now() - at; };
  t.after(() => orch.close());
  const first = timed();
  state.lines[3] = line(3, 4); state.rev = "2";
  const next = Math.min(timed(), timed());
  t.diagnostic(`2,000 Lines, 6,000 Works: ${first.toFixed(0)} ms, then ${next.toFixed(1)} ms`);
  assert.ok(next < first / 3, `${first.toFixed(1)} ms, then ${next.toFixed(1)} ms`);
});
