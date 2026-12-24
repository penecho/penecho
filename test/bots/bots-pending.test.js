require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

function makeStore(t, projects) {
  const { createBotStore } = require("../../modules/bots/store.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "bot-pending-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createBotStore({ directory });
  store.list(projects);
  return store;
}

test("list returns waiting reply, option question, and approval; excludes model-wait, not-sent, archived, child, and secret", (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const fullWaitQuestion = "Please send any test message so I can verify the reply routing end-to-end without truncating this sentence.";
  const approvalReq = {
    id: "req-approve-1",
    requestType: "approval",
    toolName: "Bash",
    toolInput: "npm install left-pad",
    at: 3000,
    questions: [{
      id: "approve-req-approve-1",
      text: "Allow Bash: npm install left-pad",
      multiSelect: false,
      options: ["Allow", "Deny"],
      optionValues: ["allow", "deny"],
    }],
  };
  const secretReq = {
    id: "req-secret-1",
    requestType: "question",
    isSecret: true,
    at: 3500,
    questions: [{ id: "qs", text: "Enter API token", options: [], isSecret: true }],
  };

  const lines = [
    {
      id: "task-wait",
      slug: "task-wait",
      code: "PE-2645",
      title: "Waiting Run Task",
      status: "waiting",
      why: fullWaitQuestion,
      statusAt: 1000,
      questionRev: "rev-wait",
      questions: [],
      stations: [
        { id: "ask-1", kind: "ask", state: "done" },
        { id: "work-1", kind: "work", state: "wait", why: fullWaitQuestion },
      ],
    },
    {
      id: "task-opts",
      slug: "task-opts",
      code: "PE-2646",
      title: "Option Question Task",
      status: "waiting",
      statusAt: 2000,
      questionRev: "rev-opts",
      questions: [
        { id: "q1", workId: "work-1", text: "Which database should we use?", options: ["SQLite", "Postgres"] },
        { id: "q2", workId: "work-1", text: "Already answered?", options: ["Yes", "No"], ticked: true },
        { id: "q3", workId: "work-1", text: "Secret?", options: [], isSecret: true },
      ],
      stations: [{ id: "work-1", kind: "work", state: "wait", questionRev: "rev-opts-w1" }],
    },
    {
      id: "task-approval",
      slug: "task-approval",
      code: "PE-2647",
      title: "Approval Task",
      status: "waiting",
      statusAt: 3000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
    {
      id: "task-model-wait",
      slug: "task-model-wait",
      code: "PE-2648",
      title: "Quota Wait Task",
      status: "waiting",
      why: "Waiting for an available model",
      statusAt: 4000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", why: "Waiting for an available model" }],
    },
    {
      id: "task-not-sent",
      slug: "task-not-sent",
      code: "PE-2649",
      title: "Draft Task",
      status: "waiting",
      why: "Not sent",
      statusAt: 5000,
      questions: [],
      stations: [{ id: "ask-1", kind: "ask", unsent: true, state: "wait" }],
    },
    {
      id: "task-credits",
      slug: "task-credits",
      code: "PE-2650",
      title: "No Credits Task",
      status: "waiting",
      why: "Out of credits",
      statusAt: 5100,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
    {
      id: "task-working-on",
      slug: "task-working-on",
      code: "PE-2651",
      title: "Busy Held Task",
      status: "waiting",
      why: "Working on another task",
      statusAt: 5200,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
    {
      id: "task-archived",
      slug: "task-archived",
      code: "PE-2652",
      title: "Archived Task",
      archived: true,
      status: "waiting",
      why: "Should be skipped",
      statusAt: 5300,
      questions: [{ id: "qa", text: "Archived Q?", options: [] }],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
    {
      id: "task-child",
      slug: "task-child",
      code: "PE-2653",
      title: "Child Task",
      orchestratedBySlug: "parent-task",
      status: "waiting",
      why: "Handled by parent",
      statusAt: 5400,
      questions: [{ id: "qc", text: "Child Q?", options: [] }],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
    {
      id: "task-orch-owned",
      slug: "task-orch-owned",
      code: "PE-2654",
      title: "Orch Owned Task",
      orchOwned: true,
      status: "waiting",
      why: "Owned by orchestrator",
      statusAt: 5500,
      questions: [{ id: "qo", text: "Orch Q?", options: [] }],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
    {
      id: "task-secret-req",
      slug: "task-secret-req",
      code: "PE-2655",
      title: "Secret Request Task",
      status: "waiting",
      statusAt: 5600,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
  ];

  const held = new Map([
    ["p1/task-approval", [{ stepId: "work-1", launchId: "launch-app-1", pendingRequests: new Map([[approvalReq.id, approvalReq]]) }]],
    ["p1/task-secret-req", [{ stepId: "work-1", launchId: "launch-sec-1", pendingRequests: new Map([[secretReq.id, secretReq]]) }]],
  ]);

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => held.get(`${p.id}/${slug}`) || [],
  };

  const pending = createBotPending({ service, store });
  const { items, partial } = pending.list(bot);

  assert.equal(partial, false);
  assert.equal(items.length, 3);

  assert.equal(items[0].key, "p1/task-wait/q:__waiting__");
  assert.equal(items[0].kind, "reply");
  assert.equal(items[0].ref, "PE-2645");
  assert.equal(items[0].title, "Waiting Run Task");
  assert.equal(items[0].text, fullWaitQuestion);
  assert.equal(items[0].work, "work-1");
  assert.equal(items[0].at, 1000);

  assert.equal(items[1].key, "p1/task-opts/q:q1");
  assert.equal(items[1].kind, "reply");
  assert.equal(items[1].ref, "PE-2646");
  assert.equal(items[1].title, "Option Question Task");
  assert.equal(items[1].text, "Which database should we use?");
  assert.deepEqual(items[1].options, ["SQLite", "Postgres"]);
  assert.deepEqual(items[1].values, ["SQLite", "Postgres"]);
  assert.equal(items[1].work, "work-1");
  assert.equal(items[1].rev, "rev-opts-w1");

  assert.equal(items[2].key, "p1/task-approval/req:work-1:req-approve-1");
  assert.equal(items[2].kind, "confirm");
  assert.equal(items[2].confirmOf, "approval");
  assert.equal(items[2].ref, "PE-2647");
  assert.equal(items[2].title, "Approval Task");
  assert.equal(items[2].text, "Allow Bash: npm install left-pad");
  assert.equal(items[2].detail, "npm install left-pad");
  assert.deepEqual(items[2].options, ["Allow", "Deny"]);
  assert.deepEqual(items[2].values, ["allow", "deny"]);
  assert.equal(items[2].work, "work-1");
});

test("resolve reply reaches exact target task and right Run on same-Task two-Runs, writes handled card, publishes, and pushes when synced", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  store.update("p-p1", { sync: true });
  const bot = store.get("p-p1");

  const answerCalls = [];
  const events = [];
  const pushed = [];

  const lines = [
    {
      id: "slug1",
      slug: "slug1",
      code: "PE-101",
      title: "Two-Run Task",
      status: "waiting",
      why: "Question from second run",
      statusAt: 1000,
      questionRev: "rev-slug1",
      questions: [],
      stations: [
        { id: "work-1", kind: "work", state: "todo" },
        { id: "work-2", kind: "work", state: "wait", why: "Question from second run", questionRev: "rev-w2" },
      ],
    },
    {
      id: "slug2",
      slug: "slug2",
      code: "PE-102",
      title: "Other Task",
      status: "waiting",
      statusAt: 2000,
      questionRev: "rev-slug2",
      questions: [{ id: "q1", workId: "work-1", text: "Pick one", options: ["A", "B"] }],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
  ];

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: () => [],
    eventBus: { publish: (...args) => events.push(args) },
    answer: async (p, slug, qid, text, extra) => {
      answerCalls.push({ p, slug, qid, text, extra });
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store, push: (id) => pushed.push(id) });
  const before = pending.list(bot);
  assert.equal(before.items.length, 2);
  assert.equal(before.items[0].work, "work-2");

  const res = await pending.resolve(bot, { key: before.items[0].key, kind: "reply", text: "hello" });
  assert.equal(res.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0].p, project);
  assert.equal(answerCalls[0].slug, "slug1");
  assert.equal(answerCalls[0].qid, "__waiting__");
  assert.equal(answerCalls[0].text, "hello");
  assert.equal(answerCalls[0].extra.stepId, "work-2");
  assert.equal(answerCalls[0].extra.questionRev, "rev-w2");

  // slug2 was not called and remains in items; slug1 disappeared.
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].line, "slug2");

  // Chat message written with handled card, published, and pushed.
  const msgs = store.messages("p-p1");
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].role, "user");
  assert.equal(msgs[0].text, "hello");
  assert.deepEqual(msgs[0].card, {
    type: "handled",
    key: "p1/slug1/q:__waiting__",
    projectId: "p1",
    line: "slug1",
    title: "Two-Run Task",
    ref: "PE-101",
  });
  assert.equal(events.length, 1);
  assert.equal(events[0][0], "bot-message");
  assert.equal(events[0][1].botId, "p-p1");
  assert.deepEqual(pushed, ["p-p1"]);

  // Typing custom text on an option question sends text as note (no duplicate answer).
  const resOptText = await pending.resolve(bot, { key: "p1/slug2/q:q1", kind: "reply", text: "Use C instead" });
  assert.equal(resOptText.ok, true);
  assert.equal(answerCalls.length, 2);
  assert.equal(answerCalls[1].slug, "slug2");
  assert.equal(answerCalls[1].qid, "q1");
  assert.equal(answerCalls[1].text, "");
  assert.equal(answerCalls[1].extra.note, "Use C instead");
  assert.equal(answerCalls[1].extra.stepId, "work-1");
});

test("confirm items reject text with 409 CONFIRM_NEEDS_CLICK and route approval / step confirms properly", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const answerCalls = [];
  const actCalls = [];

  const approvalReq = {
    id: "req-99",
    requestType: "approval",
    toolName: "Bash",
    toolInput: "rm -rf dist",
    at: 1000,
    questions: [{
      id: "approve-req-99",
      text: "Allow Bash: rm -rf dist",
      multiSelect: false,
      options: ["Allow", "Deny"],
      optionValues: ["allow", "deny"],
    }],
  };
  const heldMap = new Map([["req-99", approvalReq]]);

  const lines = [
    {
      id: "slug-app",
      slug: "slug-app",
      code: "PE-201",
      title: "Approval Task",
      status: "waiting",
      statusAt: 1000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
    {
      id: "slug-grill",
      slug: "slug-grill",
      code: "PE-202",
      title: "Grill Task",
      status: "waiting",
      why: "Ready to proceed with implementation",
      statusAt: 2000,
      questions: [],
      stations: [
        { id: "ask-1", kind: "ask", state: "done", done: true },
        { id: "grill-1", kind: "grill", state: "wait", wait: true, why: "Ready to proceed with implementation" },
      ],
    },
    {
      id: "slug-proto",
      slug: "slug-proto",
      code: "PE-203",
      title: "Proto Task",
      status: "waiting",
      statusAt: 3000,
      questions: [],
      stations: [
        { id: "proto-1", kind: "prototype", state: "wait", wait: true, out: "Clickable mockup ready" },
      ],
    },
  ];

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => slug === "slug-app"
      ? [{ stepId: "work-1", launchId: "launch-99", pendingRequests: heldMap }]
      : [],
    eventBus: { publish() {} },
    answer: async (...args) => {
      answerCalls.push(args);
      heldMap.delete("req-99");
      return { ok: true };
    },
    act: async (...args) => {
      actCalls.push(args);
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const { items } = pending.list(bot);
  assert.equal(items.length, 3);
  assert.equal(items[0].confirmOf, "approval");
  assert.equal(items[1].confirmOf, "grill");
  assert.deepEqual(items[1].options, ["Go ahead"]);
  assert.equal(items[2].confirmOf, "prototype");
  assert.deepEqual(items[2].options, ["Approve and continue"]);

  // Approval rejects text reply with 409 CONFIRM_NEEDS_CLICK without calling service.answer.
  await assert.rejects(
    () => pending.resolve(bot, { key: items[0].key, kind: "reply", text: "yes" }),
    (err) => err.status === 409 && err.code === "CONFIRM_NEEDS_CLICK"
  );
  assert.equal(answerCalls.length, 0);

  // Grill step also rejects text reply with 409 CONFIRM_NEEDS_CLICK.
  await assert.rejects(
    () => pending.resolve(bot, { key: items[1].key, kind: "reply", text: "go ahead" }),
    (err) => err.status === 409 && err.code === "CONFIRM_NEEDS_CLICK"
  );
  assert.equal(actCalls.length, 0);

  // Approval confirm with valid value routes to right requestId.
  const appRes = await pending.resolve(bot, { key: items[0].key, kind: "confirm", value: "allow" });
  assert.equal(appRes.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][1], "slug-app");
  assert.equal(answerCalls[0][3], "allow");
  assert.equal(answerCalls[0][4].requestId, "req-99");
  assert.equal(answerCalls[0][4].stepId, "work-1");
  assert.equal(answerCalls[0][4].launchId, "launch-99");
  assert.equal(store.messages("p-p1").at(-1).text, "Allow");

  for (const kind of ["confirm", "dismiss"]) {
    await assert.rejects(pending.resolve(bot, { key:items[1].key, kind, value:"approve" }), { code:"STALE_STEP", status:409 });
  }
  assert.equal(actCalls.length, 0);
  // Step confirm calls service.act(p, slug, "approve", { step: id, rev }).
  const grillRes = await pending.resolve(bot, { key: items[1].key, kind: "confirm", rev: items[1].rev, value: items[1].values[0] });
  assert.equal(grillRes.ok, true);
  assert.equal(actCalls.length, 1);
  assert.deepEqual(actCalls[0], [project, "slug-grill", "approve", { step: "grill-1", rev: items[1].rev }]);
  assert.equal(store.messages("p-p1").at(-1).text, "Go ahead");

  // Step confirm stale check: if first unfinished step is no longer proto-1, reject 409 STALE_STEP with fresh items.
  lines[2].stations.unshift({ id: "earlier-1", kind: "work", state: "todo" });
  await assert.rejects(
    () => pending.resolve(bot, { key: items[2].key, kind: "confirm", rev: items[2].rev, value: items[2].values[0] }),
    (err) => err.status === 409 && err.code === "STALE_STEP" && Array.isArray(err.items)
  );
  assert.equal(actCalls.length, 1);
});

test("stale pendingRequests disappear, resolved items vanish, and STALE errors include fresh items", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const lines = [
    {
      id: "stale-req-task",
      slug: "stale-req-task",
      code: "PE-301",
      title: "Stale Tool Request",
      status: "waiting",
      statusAt: 1000,
      asking: { id: "gone-req", kind: "tool", questions: [{ id: "q1", text: "Old prompt?" }] },
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true, asking: { id: "gone-req", kind: "tool" } }],
    },
    {
      id: "multi-req-task",
      slug: "multi-req-task",
      code: "PE-302",
      title: "Grouped Request",
      status: "waiting",
      statusAt: 2000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
    {
      id: "stale-q-task",
      slug: "stale-q-task",
      code: "PE-303",
      title: "Race Question",
      status: "waiting",
      statusAt: 3000,
      questionRev: "old-rev",
      questions: [{ id: "q1", workId: "work-1", text: "Will change", options: ["A", "B"] }],
      stations: [{ id: "work-1", kind: "work", state: "wait" }],
    },
  ];

  const activeReq = {
    id: "live-req",
    requestType: "question",
    at: 2000,
    questions: [
      { id: "gq1", text: "Color?", options: ["Red", "Blue"] },
      { id: "gq2", text: "Size?", options: ["S", "L"] },
    ],
  };
  const liveMap = new Map([["live-req", activeReq]]);
  const answerCalls = [];

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => slug === "multi-req-task"
      ? [{ stepId: "work-1", launchId: "l-live", pendingRequests: liveMap }]
      : [],
    eventBus: { publish() {} },
    answer: async (p, slug, qid, text, extra) => {
      answerCalls.push({ slug, qid, text, extra });
      if (slug === "stale-q-task") {
        lines[2].questions = [];
        lines[2].stations[0].state = "active";
        throw Object.assign(new Error("The questions changed."), { code: "STALE_QUESTION", status: 409 });
      }
      liveMap.delete("live-req");
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const initial = pending.list(bot);

  // stale-req-task is NOT in pendingRequests -> must not appear at all!
  assert.ok(!initial.items.some((i) => i.line === "stale-req-task"));
  const grouped = initial.items.filter((i) => i.line === "multi-req-task");
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].key, "p1/multi-req-task/req:work-1:live-req:gq1");
  assert.equal(grouped[1].key, "p1/multi-req-task/req:work-1:live-req:gq2");
  assert.equal(grouped[0].group, "req:work-1:live-req");
  assert.equal(grouped[1].group, "req:work-1:live-req");

  // Resolve grouped request with answers map -> disappears from list.
  const res = await pending.resolve(bot, {
    key: grouped[0].key,
    kind: "reply",
    answers: { gq1: "Red", gq2: "L" },
  });
  assert.equal(res.ok, true);
  assert.equal(answerCalls[0].extra.requestId, "live-req");
  assert.deepEqual(answerCalls[0].extra.answers, { gq1: "Red", gq2: "L" });
  assert.ok(!res.items.some((i) => i.line === "multi-req-task"));
  assert.ok(!pending.list(bot).items.some((i) => i.line === "multi-req-task"));

  // Resolving an already-gone key returns 404 NOT_PENDING.
  await assert.rejects(
    () => pending.resolve(bot, { key: grouped[0].key, kind: "reply", text: "again" }),
    (err) => err.status === 404 && err.code === "NOT_PENDING"
  );

  // STALE_QUESTION from service.answer becomes 409 STALE with fresh items.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/stale-q-task/q:q1", kind: "reply", answers: { q1: "A" } }),
    (err) => err.status === 409 && err.code === "STALE" && Array.isArray(err.items) && err.items.length === 0
  );

  // Both request and step conflicts return 409 with fresh items.
  const reqRace = { id: "race-1", requestType: "question", at: 4000, questions: [{ id: "rq1", text: "Race?", options: ["A"] }] };
  const raceMap = new Map([["race-1", reqRace]]);
  const raceLines = [
    { id: "race-req", slug: "race-req", code: "PE-304", title: "Race Req", status: "waiting", statusAt: 4000, questions: [], stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }] },
    { id: "race-step", slug: "race-step", code: "PE-305", title: "Race Step", status: "waiting", statusAt: 4100, questions: [], stations: [{ id: "grill-1", kind: "grill", state: "wait", wait: true }] },
  ];
  const raceSvc = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines: raceLines } }]]),
    heldWorks: (p, slug) => slug === "race-req" ? [{ stepId: "work-1", pendingRequests: raceMap }] : [],
    eventBus: { publish() {} },
    answer: async () => {
      raceMap.delete("race-1");
      throw Object.assign(new Error("Request gone"), { code: "STALE_REQUEST", status: 409 });
    },
    act: async () => {
      raceLines[1].stations[0].state = "done";
      raceLines[1].stations[0].done = true;
      throw Object.assign(new Error("Step changed"), { code: "STALE_STEP", status: 409 });
    },
  };
  const racePending = createBotPending({ service: raceSvc, store });
  await assert.rejects(
    () => racePending.resolve(bot, { key: "p1/race-req/req:work-1:race-1", kind: "reply", text: "A" }),
    (err) => err.status === 409 && err.code === "STALE" && Array.isArray(err.items) && err.items.length === 1 && err.items[0].line === "race-step" && err.partial === false
  );
  await assert.rejects(
    () => racePending.resolve(bot, { key: "p1/race-step/step:grill-1", rev: racePending.list(bot).items[0].rev, kind: "confirm", value: "approve" }),
    (err) => err.status === 409 && err.code === "STALE_STEP" && Array.isArray(err.items) && err.items.length === 0 && err.partial === false
  );
});

test("missing cached state returns partial:true, never reads disk synchronously, warms async and publishes bot-message", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const pWarm = { id: "p-warm", name: "Warm" };
  const pCold = { id: "p-cold", name: "Cold" };
  const store = makeStore(t, [pWarm, pCold]);
  const bot = store.get("penecho");

  let stateOfCalls = 0;
  let readDocCalls = 0;
  let asyncCalls = 0;
  let resolveWarm;
  const events = [];

  const states = new Map([
    ["p-warm", { state: { lines: [{ id: "l1", code: "PE-1", title: "Ready", status: "waiting", why: "Need reply", statusAt: 100, questions: [], stations: [{ id: "work-1", kind: "work", state: "wait" }] }] } }],
  ]);

  const service = {
    store: { projects: [pWarm, pCold] },
    states,
    heldWorks: () => [],
    stateOf: () => { stateOfCalls++; throw new Error("must not call stateOf"); },
    readDoc: () => { readDocCalls++; throw new Error("must not call readDoc"); },
    cachedStateAsync: (p) => {
      asyncCalls++;
      assert.equal(p.id, "p-cold");
      return new Promise((r) => { resolveWarm = r; });
    },
    eventBus: { publish: (...args) => events.push(args) },
  };

  const pending = createBotPending({ service, store });
  const first = pending.list(bot);
  assert.equal(first.partial, true);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].projectId, "p-warm");
  assert.equal(stateOfCalls, 0);
  assert.equal(readDocCalls, 0);
  assert.equal(asyncCalls, 1);

  // Second call before warm completes coalesces without duplicating background warm.
  pending.list(bot);
  assert.equal(asyncCalls, 1);
  assert.equal(events.length, 0);

  // Complete background warm -> publishes bot-message event.
  states.set("p-cold", {
    state: {
      lines: [{ id: "l2", code: "PE-2", title: "Now Warm", status: "waiting", why: "Cold reply", statusAt: 200, questions: [], stations: [{ id: "work-1", kind: "work", state: "wait" }] }],
    },
  });
  resolveWarm();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(events.length, 1);
  assert.equal(events[0][0], "bot-message");
  assert.equal(events[0][1].botId, "penecho");

  const second = pending.list(bot);
  assert.equal(second.partial, false);
  assert.equal(second.items.length, 2);
});

test("Finding 1: stale work or rev on resolve rejects with 409 STALE (including fresh items and partial) without calling service.answer", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const answerCalls = [];
  const lines = [
    {
      id: "swap-task",
      slug: "swap-task",
      code: "PE-401",
      title: "Run Swap Task",
      status: "waiting",
      why: "First question?",
      statusAt: 1000,
      questionRev: "old",
      questions: [],
      stations: [
        { id: "work-1", kind: "work", state: "wait", why: "First question?", questionRev: "old" },
      ],
    },
  ];

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: () => [],
    eventBus: { publish() {} },
    answer: async (...args) => {
      answerCalls.push(args);
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const initial = pending.list(bot);
  assert.equal(initial.items.length, 1);
  const firstItem = initial.items[0];
  assert.equal(firstItem.key, "p1/swap-task/q:__waiting__");
  assert.equal(firstItem.work, "work-1");
  assert.equal(firstItem.rev, "old");

  // Replace work-1/old with work-2/new under the same q:__waiting__ key.
  lines[0].why = "Second question?";
  lines[0].questionRev = "new";
  lines[0].stations = [
    { id: "work-1", kind: "work", state: "done", done: true },
    { id: "work-2", kind: "work", state: "wait", why: "Second question?", questionRev: "new" },
  ];

  // Stale work + rev must be rejected with 409 STALE and fresh items + partial.
  await assert.rejects(
    () => pending.resolve(bot, { key: firstItem.key, work: "work-1", rev: "old", kind: "reply", text: "For first" }),
    (err) => err.status === 409 && err.code === "STALE" && err.partial === false && err.items.length === 1 && err.items[0].work === "work-2" && err.items[0].rev === "new"
  );
  // Mismatched work alone -> 409 STALE.
  await assert.rejects(
    () => pending.resolve(bot, { key: firstItem.key, work: "work-1", kind: "reply", text: "For first" }),
    (err) => err.status === 409 && err.code === "STALE" && err.partial === false
  );
  // Mismatched rev alone -> 409 STALE.
  await assert.rejects(
    () => pending.resolve(bot, { key: firstItem.key, work: "work-2", rev: "old", kind: "reply", text: "For first" }),
    (err) => err.status === 409 && err.code === "STALE" && err.partial === false
  );
  assert.equal(answerCalls.length, 0);

  // Current work + rev succeeds and includes partial.
  const ok = await pending.resolve(bot, { key: firstItem.key, work: "work-2", rev: "new", kind: "reply", text: "For second" });
  assert.equal(ok.ok, true);
  assert.equal(ok.partial, false);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][4].stepId, "work-2");
  assert.equal(answerCalls[0][4].questionRev, "new");
});

test("Finding 2: duplicate request ids across held Runs use work-qualified keys, resolve from one record, and reject ambiguous keys with 409 STALE", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const answerCalls = [];
  const reqW1 = {
    id: "1",
    requestType: "question",
    at: 1000,
    questions: [{ id: "q1", text: "Question from work-1?", options: ["A", "B"] }],
  };
  const reqW2 = {
    id: "1",
    requestType: "approval",
    toolName: "Bash",
    toolInput: "rm -rf /tmp/x",
    at: 2000,
    questions: [{ id: "approve-1", text: "Allow Bash: rm -rf /tmp/x", options: ["Allow", "Deny"], optionValues: ["allow", "deny"] }],
  };
  const reqAmb1 = {
    id: "dup",
    requestType: "question",
    at: 3000,
    questions: [{ id: "qa", text: "First launch question?", options: [] }],
  };
  const reqAmb2 = {
    id: "dup",
    requestType: "approval",
    toolName: "Bash",
    toolInput: "sudo nope",
    at: 3100,
    questions: [{ id: "approve-dup", text: "Allow Bash: sudo nope", options: ["Allow", "Deny"], optionValues: ["allow", "deny"] }],
  };

  const lines = [
    {
      id: "two-runs-same-req",
      slug: "two-runs-same-req",
      code: "PE-402",
      title: "Two Held Runs",
      status: "waiting",
      statusAt: 1000,
      questions: [],
      stations: [
        { id: "work-1", kind: "work", state: "wait", asked: true },
        { id: "work-2", kind: "work", state: "wait", asked: true },
      ],
    },
    {
      id: "ambiguous-task",
      slug: "ambiguous-task",
      code: "PE-403",
      title: "Ambiguous Same Run",
      status: "waiting",
      statusAt: 3000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
  ];

  const held = new Map([
    ["p1/two-runs-same-req", [
      { stepId: "work-1", launchId: "launch-1", pendingRequests: new Map([["1", reqW1]]) },
      { stepId: "work-2", launchId: "launch-2", pendingRequests: new Map([["1", reqW2]]) },
    ]],
    ["p1/ambiguous-task", [
      { stepId: "work-1", launchId: "launch-a", pendingRequests: new Map([["dup", reqAmb1]]) },
      { stepId: "work-1", launchId: "launch-b", pendingRequests: new Map([["dup", reqAmb2]]) },
    ]],
  ]);

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => held.get(`${p.id}/${slug}`) || [],
    eventBus: { publish() {} },
    answer: async (...args) => {
      answerCalls.push(args);
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const { items } = pending.list(bot);
  const w1Item = items.find((i) => i.key === "p1/two-runs-same-req/req:work-1:1");
  const w2Item = items.find((i) => i.key === "p1/two-runs-same-req/req:work-2:1");
  assert.ok(w1Item, "work-1 request key includes work-1");
  assert.ok(w2Item, "work-2 request key includes work-2");
  assert.equal(w1Item.kind, "reply");
  assert.equal(w1Item.group, "req:work-1:1");
  assert.equal(w2Item.kind, "confirm");

  // Replying to work-1 routes strictly to work-1 / launch-1, not work-2 / launch-2.
  const res = await pending.resolve(bot, { key: w1Item.key, work: "work-1", rev: "launch-1", kind: "reply", text: "A" });
  assert.equal(res.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][4].stepId, "work-1");
  assert.equal(answerCalls[0][4].launchId, "launch-1");

  // Replying with text to work-2 approval rejects with CONFIRM_NEEDS_CLICK.
  await assert.rejects(
    () => pending.resolve(bot, { key: w2Item.key, kind: "reply", text: "yes" }),
    (err) => err.status === 409 && err.code === "CONFIRM_NEEDS_CLICK"
  );
  assert.equal(answerCalls.length, 1);

  // Ambiguous key (two records sharing the exact same key) rejects defensively with 409 STALE.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/ambiguous-task/req:work-1:dup", kind: "reply", text: "hello" }),
    (err) => err.status === 409 && err.code === "STALE" && Array.isArray(err.items) && typeof err.partial === "boolean"
  );
  assert.equal(answerCalls.length, 1);

  // Watcher card keys align with pending item keys under contracts (b) and (c).
  const { createBotWatcher } = require("../../modules/bots/watcher.js");
  store.append("p-p1", { role: "user", text: "hi" });
  const watcher = createBotWatcher({ store, service, notify() {} });
  const doc = { front: {}, steps: [{ id: "work-1", kind: "work", done: false }, { id: "work-2", kind: "work", done: false }], questions: [] };
  watcher.notice({ project, slug: "two-runs-same-req", status: "waiting", title: "Two Held Runs", doc, requestId: "1", work: "work-1", questions: reqW1.questions });
  const singleCard = store.messages("p-p1", { after: 0 }).at(-1).card;
  assert.equal(singleCard.key, w1Item.key);

  watcher.notice({ project, slug: "two-runs-same-req", status: "waiting", title: "Two Held Runs", doc, requestId: "1", work: "work-2", approval: true, toolName: "Bash", toolInput: "rm -rf /tmp/x" });
  const apprCard = store.messages("p-p1", { after: 0 }).at(-1).card;
  assert.equal(apprCard.key, w2Item.key);

  const multiReq = { id: "m1", requestType: "question", at: 4000, questions: [{ id: "mq1", text: "One?" }, { id: "mq2", text: "Two?" }] };
  held.set("p1/two-runs-same-req", [{ stepId: "work-2", launchId: "l-m1", pendingRequests: new Map([["m1", multiReq]]) }]);
  watcher.notice({ project, slug: "two-runs-same-req", status: "waiting", title: "Two Held Runs", doc, requestId: "m1", work: "work-2", questions: multiReq.questions });
  const multiCard = store.messages("p-p1", { after: 0 }).at(-1).card;
  assert.equal(multiCard.key, "p1/two-runs-same-req/req:work-2:m1");
  const multiItems = pending.list(bot).items.filter((i) => i.line === "two-runs-same-req");
  assert.equal(multiItems.length, 2);
  assert.ok(multiItems.every((i) => i.key.startsWith(multiCard.key + ":")));
});

test("Finding 4: secret-only question or request never falls back to generic q:__waiting__", (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const lines = [
    {
      id: "secret-md-only",
      slug: "secret-md-only",
      code: "PE-404",
      title: "Secret Markdown Only",
      status: "waiting",
      why: "Paste your API secret token",
      statusAt: 1000,
      questions: [{ id: "qs1", workId: "work-1", text: "Paste your API secret token", options: [], isSecret: true }],
      stations: [{ id: "work-1", kind: "work", state: "wait", why: "Paste your API secret token" }],
    },
    {
      id: "secret-req-only",
      slug: "secret-req-only",
      code: "PE-405",
      title: "Secret Request Only",
      status: "waiting",
      why: "Enter database password",
      statusAt: 2000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", why: "Enter database password" }],
    },
    {
      id: "secret-mixed-req",
      slug: "secret-mixed-req",
      code: "PE-406",
      title: "Request With Secret Question",
      status: "waiting",
      why: "Enter SSH passphrase",
      statusAt: 3000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", why: "Enter SSH passphrase" }],
    },
    {
      id: "secret-station-q",
      slug: "secret-station-q",
      code: "PE-407",
      title: "Secret Station Question Only",
      status: "waiting",
      why: "Enter signing key",
      statusAt: 4000,
      questions: [],
      stations: [{
        id: "work-1",
        kind: "work",
        state: "wait",
        why: "Enter signing key",
        questions: [{ id: "sq1", text: "Enter signing key", options: [], isSecret: true }],
      }],
    },
  ];

  const held = new Map([
    ["p1/secret-req-only", [{
      stepId: "work-1",
      launchId: "l-sec-1",
      pendingRequests: new Map([["rs1", { id: "rs1", requestType: "question", isSecret: true, questions: [{ id: "q1", text: "Enter database password" }] }]]),
    }]],
    ["p1/secret-mixed-req", [{
      stepId: "work-1",
      launchId: "l-sec-2",
      pendingRequests: new Map([["rs2", {
        id: "rs2",
        requestType: "question",
        questions: [
          { id: "q1", text: "Host?", options: [] },
          { id: "q2", text: "Enter SSH passphrase", options: [], isSecret: true },
        ],
      }]]),
    }]],
  ]);

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => held.get(`${p.id}/${slug}`) || [],
  };

  const pending = createBotPending({ service, store });
  const { items } = pending.list(bot);
  assert.deepEqual(items, []);
});

test("Finding 7: typed reply to a multi-question request requires sibling answers else 409 GROUP_INCOMPLETE without marking siblings handled", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const answerCalls = [];
  const mixedReq = {
    id: "mix-1",
    requestType: "question",
    at: 1000,
    questions: [
      { id: "gq1", text: "Theme?", options: ["Light", "Dark"] },
      { id: "gq2", text: "Custom title?", options: [] },
    ],
  };
  const heldMap = new Map([["mix-1", mixedReq]]);
  const lines = [
    {
      id: "mix-task",
      slug: "mix-task",
      code: "PE-408",
      title: "Mixed Group Task",
      status: "waiting",
      statusAt: 1000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
  ];

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => slug === "mix-task" ? [{ stepId: "work-1", launchId: "l-mix", pendingRequests: heldMap }] : [],
    eventBus: { publish() {} },
    answer: async (...args) => {
      answerCalls.push(args);
      heldMap.delete("mix-1");
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const { items } = pending.list(bot);
  assert.equal(items.length, 2);
  const [item1, item2] = items;
  assert.equal(item1.key, "p1/mix-task/req:work-1:mix-1:gq1");
  assert.equal(item2.key, "p1/mix-task/req:work-1:mix-1:gq2");
  assert.equal(item1.group, "req:work-1:mix-1");

  // Typed text alone for one group member -> 409 GROUP_INCOMPLETE; nothing sent, both siblings still open.
  await assert.rejects(
    () => pending.resolve(bot, { key: item2.key, kind: "reply", text: "My App" }),
    (err) => err.status === 409 && err.code === "GROUP_INCOMPLETE"
  );
  assert.equal(answerCalls.length, 0);
  assert.equal(pending.list(bot).items.length, 2);

  // Incomplete answers map alone -> 409 GROUP_INCOMPLETE; nothing sent, both siblings still open.
  await assert.rejects(
    () => pending.resolve(bot, { key: item1.key, kind: "reply", answers: { gq1: "Dark" } }),
    (err) => err.status === 409 && err.code === "GROUP_INCOMPLETE"
  );
  assert.equal(answerCalls.length, 0);
  assert.equal(pending.list(bot).items.length, 2);

  // Typed text for item2 TOGETHER with sibling answer for item1 in body.answers -> succeeds with complete answers.
  const res = await pending.resolve(bot, {
    key: item2.key,
    work: item2.work,
    rev: item2.rev,
    kind: "reply",
    text: "My App",
    answers: { [item1.key]: "Dark" },
  });
  assert.equal(res.ok, true);
  assert.equal(res.partial, false);
  assert.equal(res.items.length, 0);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][4].requestId, "mix-1");
  assert.equal(answerCalls[0][4].stepId, "work-1");
  assert.deepEqual(answerCalls[0][4].answers, { gq1: "Dark", gq2: "My App" });
  assert.equal(pending.list(bot).items.length, 0);
});

test("Finding 6: resolve preserves partial:true on POST success and 409 STALE when another project is cold", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const pWarm = { id: "p-warm", name: "Warm" };
  const pCold = { id: "p-cold", name: "Cold" };
  const store = makeStore(t, [pWarm, pCold]);
  const bot = store.get("penecho");

  const lines = [
    {
      id: "l1",
      slug: "l1",
      code: "PE-409",
      title: "Warm Wait",
      status: "waiting",
      why: "Answer me",
      statusAt: 1000,
      questionRev: "r1",
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", questionRev: "r1" }],
    },
  ];
  const service = {
    store: { projects: [pWarm, pCold] },
    states: new Map([["p-warm", { state: { lines } }]]),
    heldWorks: () => [],
    eventBus: { publish() {} },
    answer: async () => ({ ok: true }),
  };

  const pending = createBotPending({ service, store });
  await assert.rejects(
    () => pending.resolve(bot, { key: "p-warm/l1/q:__waiting__", work: "work-1", rev: "wrong", kind: "reply", text: "hi" }),
    (err) => err.status === 409 && err.code === "STALE" && err.partial === true && Array.isArray(err.items)
  );

  const ok = await pending.resolve(bot, { key: "p-warm/l1/q:__waiting__", work: "work-1", rev: "r1", kind: "reply", text: "hi" });
  assert.equal(ok.ok, true);
  assert.equal(ok.partial, true);
  assert.equal(ok.items.length, 0);
});

test("dedupes identical question text within a task, caps at 50 items with partial:true, and meets <10ms on 100 projects x 50 tasks = 5,000 tasks with heldWorks", (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");

  // 100 projects x 50 Tasks = 5,000 Tasks total, with non-empty heldWorks for some Tasks.
  const projects = [];
  const states = new Map();
  const held = new Map();
  for (let p = 0; p < 100; p++) {
    const id = `proj-${p}`;
    projects.push({ id, name: `Project ${p}` });
    const lines = [];
    for (let j = 0; j < 50; j++) {
      const idx = p * 50 + j;
      if (j === 0 && p < 40) {
        lines.push({
          id: `t-${idx}`,
          slug: `t-${idx}`,
          code: `PE-${idx}`,
          title: `Task ${idx}`,
          status: "waiting",
          statusAt: 10000 + idx,
          questions: [
            { id: "q1", workId: "work-1", text: `Question ${idx}`, options: ["Yes", "No"] },
            { id: "q2", workId: "work-1", text: `Question ${idx}`, options: ["Yes", "No"] }, // duplicate text in same task
          ],
          stations: [
            { id: "ask-1", kind: "ask", state: "done", done: true },
            { id: "work-1", kind: "work", state: "wait" },
          ],
        });
      } else if (j === 0 && p < 60) {
        lines.push({
          id: `t-${idx}`,
          slug: `t-${idx}`,
          code: `PE-${idx}`,
          title: `Approval Task ${idx}`,
          status: "waiting",
          statusAt: 10000 + idx,
          questions: [],
          stations: [
            { id: "ask-1", kind: "ask", state: "done", done: true },
            { id: "work-1", kind: "work", state: "wait", asked: true },
          ],
        });
        held.set(`${id}/t-${idx}`, [{
          stepId: "work-1",
          launchId: `launch-${idx}`,
          pendingRequests: new Map([[`req-${idx}`, {
            id: `req-${idx}`,
            requestType: "approval",
            toolName: "Bash",
            toolInput: `echo ${idx}`,
            at: 10000 + idx,
            questions: [{ id: `approve-${idx}`, text: `Allow Bash: echo ${idx}`, options: ["Allow", "Deny"], optionValues: ["allow", "deny"] }],
          }]]),
        }]);
      } else if (j === 1 && p < 20) {
        // Active held Run with no pending requests.
        lines.push({
          id: `t-${idx}`,
          slug: `t-${idx}`,
          code: `PE-${idx}`,
          title: `Working Task ${idx}`,
          status: "working",
          statusAt: 10000 + idx,
          questions: [],
          stations: [
            { id: "ask-1", kind: "ask", state: "done", done: true },
            { id: "work-1", kind: "work", state: "active" },
          ],
        });
        held.set(`${id}/t-${idx}`, [{ stepId: "work-1", launchId: `run-${idx}`, pendingRequests: new Map() }]);
      } else {
        lines.push({
          id: `t-${idx}`,
          slug: `t-${idx}`,
          code: `PE-${idx}`,
          title: `Task ${idx}`,
          status: "done",
          statusAt: 10000 + idx,
          questions: [],
          stations: [
            { id: "ask-1", kind: "ask", state: "done", done: true },
            { id: "work-1", kind: "work", state: "done", done: true },
          ],
        });
      }
    }
    states.set(id, { state: { lines } });
  }

  const store = makeStore(t, projects);
  const bot = store.get("penecho");
  const service = {
    store: { projects },
    states,
    heldWorks: (p, slug) => held.get(`${p.id}/${slug}`) || [],
  };

  const pending = createBotPending({ service, store });
  // Warm up JIT once, then measure median of 5 runs.
  const warmup = pending.list(bot);
  assert.equal(warmup.items.length, 50);
  assert.equal(warmup.partial, true);
  // Every task's duplicate question text was deduped (so 50 distinct tasks, oldest first: PE-0..PE-2450).
  assert.equal(warmup.items[0].ref, "PE-0");
  assert.equal(warmup.items[1].ref, "PE-50");
  assert.ok(warmup.items.some((i) => i.confirmOf === "approval"), "includes live heldWorks approval items");

  const times = [];
  for (let r = 0; r < 5; r++) {
    const start = performance.now();
    const out = pending.list(bot);
    times.push(performance.now() - start);
    assert.equal(out.items.length, 50);
  }
  times.sort((a, b) => a - b);
  const medianMs = times[2];
  t.diagnostic(`list() on 100 projects x 50 tasks = 5,000 tasks (40 non-empty heldWorks): median ${medianMs.toFixed(2)} ms (all: ${times.map((x) => x.toFixed(2)).join(", ")} ms)`);
  assert.ok(medianMs < 10, `Expected list() < 10 ms, got ${medianMs.toFixed(2)} ms`);
});

test("dismiss hides item per bot without touching Task, persists across restart, re-shows on new rev/work, dismisses whole group, omits from prompt, and 404s unknown keys", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const { createBotStore } = require("../../modules/bots/store.js");
  const { prompt } = require("../../modules/bots/prompt.js");

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "bot-pending-dismiss-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const project = { id: "p1", name: "Alpha" };
  const store = createBotStore({ directory });
  store.list([project]);
  const bot = store.get("p-p1");
  const allBot = store.get("penecho");

  const answerCalls = [];
  const actCalls = [];
  const groupReq = {
    id: "grp-1",
    requestType: "question",
    at: 2000,
    questions: [
      { id: "gq1", text: "Color?", options: ["Blue", "Red"] },
      { id: "gq2", text: "Size?", options: ["S", "L"] },
    ],
  };
  const approvalReq = {
    id: "app-1",
    requestType: "approval",
    toolName: "Bash",
    toolInput: "ls -la",
    at: 3000,
    questions: [{ id: "approve-app-1", text: "Allow Bash: ls -la", options: ["Allow", "Deny"], optionValues: ["allow", "deny"] }],
  };
  const held = new Map([
    ["p1/group-task", [{ stepId: "work-1", launchId: "l-grp", pendingRequests: new Map([["grp-1", groupReq]]) }]],
    ["p1/app-task", [{ stepId: "work-1", launchId: "l-app", pendingRequests: new Map([["app-1", approvalReq]]) }]],
  ]);
  const lines = [
    {
      id: "wait-task",
      slug: "wait-task",
      code: "PE-501",
      title: "Wait Task",
      status: "waiting",
      why: "First waiting prompt",
      statusAt: 1000,
      questionRev: "rev-1",
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", why: "First waiting prompt", questionRev: "rev-1" }],
    },
    {
      id: "group-task",
      slug: "group-task",
      code: "PE-502",
      title: "Group Task",
      status: "waiting",
      statusAt: 2000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
    {
      id: "app-task",
      slug: "app-task",
      code: "PE-503",
      title: "Approval Task",
      status: "waiting",
      statusAt: 3000,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", asked: true }],
    },
  ];
  const service = {
    store: { projects: [project], directory },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: (p, slug) => held.get(`${p.id}/${slug}`) || [],
    eventBus: { publish() {} },
    answer: async (...args) => { answerCalls.push(args); return { ok: true }; },
    act: async (...args) => { actCalls.push(args); return { ok: true }; },
  };

  const pending = createBotPending({ directory, service, store });
  const initial = pending.list(bot);
  assert.equal(initial.items.length, 4);
  assert.deepEqual(initial.dismissed, []);

  // Dismiss unknown key -> 404 NOT_PENDING.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/nope/q:missing", kind: "dismiss", rev: "r1", work: "w1" }),
    (err) => err.status === 404 && err.code === "NOT_PENDING"
  );

  // Stale rev on dismiss -> 409 STALE without dismissing.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/wait-task/q:__waiting__", kind: "dismiss", rev: "wrong-rev", work: "work-1" }),
    (err) => err.status === 409 && err.code === "STALE" && err.items.length === 4
  );

  // Dismiss wait-task -> hidden from list().items (and prompt), listed in dismissed, Task untouched, no chat message written.
  const d1 = await pending.resolve(bot, { key: "p1/wait-task/q:__waiting__", kind: "dismiss", rev: "rev-1", work: "work-1" });
  assert.equal(d1.ok, true);
  assert.equal(d1.partial, false);
  assert.equal(d1.items.length, 3);
  assert.ok(!d1.items.some((i) => i.key === "p1/wait-task/q:__waiting__"));
  assert.deepEqual(d1.dismissed, ["p1/wait-task/q:__waiting__"]);
  assert.equal(answerCalls.length, 0);
  assert.equal(actCalls.length, 0);
  assert.equal(store.messages("p-p1").length, 0);

  // Dismissed item is absent from Bot model's prompt built from pending.list(bot).items.
  const botPrompt = prompt(bot, [project], [], pending.list(bot).items);
  assert.ok(!botPrompt.includes("First waiting prompt"), "dismissed item must not appear in Bot prompt");
  assert.ok(botPrompt.includes("Allow Bash: ls -la"), "non-dismissed items stay in Bot prompt");

  // Per-Bot isolation: penecho bot still sees wait-task!
  assert.equal(pending.list(allBot).items.length, 4);
  assert.deepEqual(pending.list(allBot).dismissed, []);

  // Dismiss one member of multi-question group -> dismisses the whole group.
  const dGroup = await pending.resolve(bot, { key: "p1/group-task/req:work-1:grp-1:gq1", kind: "dismiss", rev: "l-grp", work: "work-1" });
  assert.equal(dGroup.ok, true);
  assert.equal(dGroup.items.length, 1);
  assert.equal(dGroup.items[0].key, "p1/app-task/req:work-1:app-1");
  assert.deepEqual(dGroup.dismissed.sort(), [
    "p1/group-task/req:work-1:grp-1:gq1",
    "p1/group-task/req:work-1:grp-1:gq2",
    "p1/wait-task/q:__waiting__",
  ]);

  // Dismiss confirm (approval) item works without CONFIRM_NEEDS_CLICK and does not touch Task.
  const dApp = await pending.resolve(bot, { key: "p1/app-task/req:work-1:app-1", kind: "dismiss", rev: "l-app", work: "work-1" });
  assert.equal(dApp.ok, true);
  assert.equal(dApp.items.length, 0);
  assert.equal(answerCalls.length, 0);

  // Persistence across a fresh createBotPending instance on the same directory (refresh / restart).
  const restarted = createBotPending({ directory, service, store });
  const afterRestart = restarted.list(bot);
  assert.equal(afterRestart.items.length, 0);
  assert.equal(afterRestart.dismissed.length, 4);

  // Same key with a new rev shows again (and drops out of dismissed).
  lines[0].why = "Second waiting prompt";
  lines[0].questionRev = "rev-2";
  lines[0].stations[0].why = "Second waiting prompt";
  lines[0].stations[0].questionRev = "rev-2";
  const afterNewRev = restarted.list(bot);
  assert.equal(afterNewRev.items.length, 1);
  assert.equal(afterNewRev.items[0].key, "p1/wait-task/q:__waiting__");
  assert.equal(afterNewRev.items[0].rev, "rev-2");
  assert.ok(!afterNewRev.dismissed.includes("p1/wait-task/q:__waiting__"));

  // Once a dismissed item is no longer waiting, it drops out of dismissed too.
  held.delete("p1/app-task");
  lines[2].stations[0].state = "done";
  lines[2].stations[0].done = true;
  const afterResolved = restarted.list(bot);
  assert.ok(!afterResolved.dismissed.includes("p1/app-task/req:work-1:app-1"));

  store.close?.();
});

test("P1 project scope beyond 50: resolve(bot, body, { projectIds }) blocks cross-project keys past the 50-item cap", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const projA = { id: "a", name: "Alpha" };
  const projB = { id: "b", name: "Beta" };
  const store = makeStore(t, [projA, projB]);
  const allBot = store.get("penecho");

  const linesA = [];
  for (let i = 0; i < 51; i++) {
    linesA.push({
      id: `wait-${i}`,
      slug: `wait-${i}`,
      code: `PE-${1000 + i}`,
      title: `Wait ${i}`,
      status: "waiting",
      why: `Question ${i}`,
      statusAt: 1000 + i,
      questionRev: `rev-${i}`,
      questions: [],
      stations: [{ id: "work-1", kind: "work", state: "wait", why: `Question ${i}`, questionRev: `rev-${i}` }],
    });
  }

  const answerCalls = [];
  const service = {
    store: { projects: [projA, projB] },
    states: new Map([
      ["a", { state: { lines: linesA } }],
      ["b", { state: { lines: [] } }],
    ]),
    heldWorks: () => [],
    eventBus: { publish() {} },
    answer: async (...args) => {
      answerCalls.push(args);
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const listed = pending.list(allBot);
  assert.equal(listed.items.length, 50);
  assert.equal(listed.partial, true);
  assert.ok(!listed.items.some((i) => i.key === "a/wait-50/q:__waiting__"), "51st item is past the 50-item display cap");

  // Explicit projectIds: ["b"] MUST reject the 51st item from project "a" with 400 BOT_SCOPE.
  await assert.rejects(
    () => pending.resolve(allBot, { key: "a/wait-50/q:__waiting__", kind: "reply", text: "nope" }, { projectIds: ["b"] }),
    (err) => err.status === 400 && err.code === "BOT_SCOPE"
  );
  // Empty projectIds also rejects with 400 BOT_SCOPE.
  await assert.rejects(
    () => pending.resolve(allBot, { key: "a/wait-50/q:__waiting__", kind: "reply", text: "nope" }, { projectIds: [] }),
    (err) => err.status === 400 && err.code === "BOT_SCOPE"
  );
  // Dismiss also respects projectIds scope.
  await assert.rejects(
    () => pending.resolve(allBot, { key: "a/wait-50/q:__waiting__", kind: "dismiss", rev: "rev-50", work: "work-1" }, { projectIds: ["b"] }),
    (err) => err.status === 400 && err.code === "BOT_SCOPE"
  );
  assert.equal(answerCalls.length, 0);

  // Missing key within allowed projectIds still returns 404 NOT_PENDING.
  await assert.rejects(
    () => pending.resolve(allBot, { key: "b/missing/q:none", kind: "reply", text: "hi" }, { projectIds: ["b"] }),
    (err) => err.status === 404 && err.code === "NOT_PENDING"
  );

  // Allowed projectIds: ["a"] resolves the 51st item normally.
  const ok = await pending.resolve(allBot, { key: "a/wait-50/q:__waiting__", kind: "reply", text: "for a" }, { projectIds: ["a"] });
  assert.equal(ok.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][0], projA);
  assert.equal(answerCalls[0][1], "wait-50");
  assert.equal(answerCalls[0][3], "for a");
});

test("P1 stale step revisions: stepRevision(station) detects content changes on approve and dismiss, passes {step, rev} to service.act", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const { stepRevision } = require("../../modules/bots/step-revision");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const protoStation = { id: "work-1", kind: "prototype", state: "wait", wait: true, out: "Design v1" };
  const grillStation = { id: "grill-1", kind: "grill", state: "wait", wait: true, why: "Plan v1" };
  const lines = [
    {
      id: "proto-task",
      slug: "proto-task",
      code: "PE-601",
      title: "Prototype Task",
      status: "waiting",
      statusAt: 1000,
      questions: [],
      stations: [protoStation],
    },
    {
      id: "grill-task",
      slug: "grill-task",
      code: "PE-602",
      title: "Grill Task",
      status: "waiting",
      statusAt: 2000,
      questions: [],
      stations: [grillStation],
    },
  ];

  const actCalls = [];
  let failActStale = false;
  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: () => [],
    eventBus: { publish() {} },
    act: async (...args) => {
      actCalls.push(args);
      if (failActStale) {
        throw Object.assign(new Error("Step content changed."), { code: "STALE_STEP", status: 409 });
      }
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  const initial = pending.list(bot);
  const protoV1 = initial.items.find((i) => i.line === "proto-task");
  const grillV1 = initial.items.find((i) => i.line === "grill-task");
  assert.ok(protoV1 && grillV1);
  assert.equal(protoV1.rev, stepRevision(protoStation));
  assert.equal(grillV1.rev, stepRevision(grillStation));
  assert.notEqual(protoV1.rev, "work-1");

  // Dismiss grill v1 -> hidden.
  const d1 = await pending.resolve(bot, { key: grillV1.key, kind: "dismiss", work: "grill-1", rev: grillV1.rev });
  assert.equal(d1.ok, true);
  assert.ok(!d1.items.some((i) => i.line === "grill-task"));
  assert.deepEqual(d1.dismissed, [grillV1.key]);

  // Update prototype output from Design v1 -> Design v2 on the SAME step id.
  protoStation.out = "Design v2";
  const revV2 = stepRevision(protoStation);
  assert.notEqual(revV2, protoV1.rev);

  // Old rev for prototype MUST reject with 409 STALE_STEP without calling service.act.
  await assert.rejects(
    () => pending.resolve(bot, { key: protoV1.key, kind: "confirm", value: "approve", work: "work-1", rev: protoV1.rev }),
    (err) => err.status === 409 && err.code === "STALE_STEP" && err.items.some((i) => i.key === protoV1.key && i.rev === revV2)
  );
  assert.equal(actCalls.length, 0);

  // Update grill content from Plan v1 -> Plan v2 on the SAME step id: dismissed step MUST re-appear!
  grillStation.why = "Plan v2";
  const grillRevV2 = stepRevision(grillStation);
  assert.notEqual(grillRevV2, grillV1.rev);
  const afterGrillChange = pending.list(bot);
  const grillV2 = afterGrillChange.items.find((i) => i.line === "grill-task");
  assert.ok(grillV2, "dismissed step re-appears when content changes");
  assert.equal(grillV2.rev, grillRevV2);
  assert.ok(!afterGrillChange.dismissed.includes(grillV1.key));

  // Stale dismiss rev rejects with 409 STALE.
  await assert.rejects(
    () => pending.resolve(bot, { key: grillV1.key, kind: "dismiss", work: "grill-1", rev: grillV1.rev }),
    (err) => err.status === 409 && err.code === "STALE_STEP"
  );

  // Valid v2 confirm passes { step, rev } to service.act.
  const okProto = await pending.resolve(bot, { key: protoV1.key, kind: "confirm", value: "approve", work: "work-1", rev: revV2 });
  assert.equal(okProto.ok, true);
  assert.equal(actCalls.length, 1);
  assert.deepEqual(actCalls[0], [project, "proto-task", "approve", { step: "work-1", rev: revV2 }]);

  // Authoritative STALE_STEP thrown by service.act maps to 409 STALE_STEP with fresh items.
  failActStale = true;
  await assert.rejects(
    () => pending.resolve(bot, { key: grillV2.key, kind: "confirm", value: "approve", work: "grill-1", rev: grillRevV2 }),
    (err) => err.status === 409 && err.code === "STALE_STEP" && Array.isArray(err.items)
  );
});

test("P1 q: wrong-id routing and cross-run suppression: rejects foreign question IDs and never suppresses other Runs", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" };
  const store = makeStore(t, [project]);
  const bot = store.get("p-p1");

  const answerCalls = [];
  const lines = [
    {
      id: "multi-run-q",
      slug: "multi-run-q",
      code: "PE-701",
      title: "Two-Run Questions",
      status: "waiting",
      statusAt: 1000,
      questions: [
        { id: "qa", workId: "w1", text: "Question A?", options: ["A1", "A2"] },
        { id: "qb", workId: "w2", text: "Question B?", options: ["B1", "B2"] },
      ],
      stations: [
        { id: "w1", kind: "work", state: "wait", questionRev: "rev-w1" },
        { id: "w2", kind: "work", state: "wait", questionRev: "rev-w2" },
      ],
    },
    {
      id: "wait-only",
      slug: "wait-only",
      code: "PE-702",
      title: "Waiting Only",
      status: "waiting",
      why: "Tell me more",
      statusAt: 2000,
      questions: [],
      stations: [{ id: "w1", kind: "work", state: "wait", why: "Tell me more", questionRev: "rev-wait" }],
    },
  ];

  const service = {
    store: { projects: [project] },
    states: new Map([["p1", { state: { lines } }]]),
    heldWorks: () => [],
    eventBus: { publish() {} },
    answer: async (...args) => {
      answerCalls.push(args);
      return { ok: true };
    },
  };

  const pending = createBotPending({ service, store });
  assert.equal(pending.list(bot).items.length, 3);

  // Passing qb's answer while targeting q:qa MUST reject (400 BOT_INVALID_ARGS), never call service.answer, never suppress qb.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/multi-run-q/q:qa", kind: "reply", answers: { qb: "wrong" } }),
    (err) => err.status === 400 && err.code === "BOT_INVALID_ARGS"
  );
  // Passing both qa and foreign qb MUST also reject without calling service.answer or suppressing qb.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/multi-run-q/q:qa", kind: "reply", answers: { qa: "A1", qb: "wrong" } }),
    (err) => err.status === 400 && err.code === "BOT_INVALID_ARGS"
  );
  // Passing foreign key to q:__waiting__ MUST reject without calling service.answer.
  await assert.rejects(
    () => pending.resolve(bot, { key: "p1/wait-only/q:__waiting__", kind: "reply", answers: { other: "wrong" } }),
    (err) => err.status === 400 && err.code === "BOT_INVALID_ARGS"
  );
  assert.equal(answerCalls.length, 0);
  assert.equal(pending.list(bot).items.length, 3);

  // Answering q:qa with its own qid routes only to qa / w1 and leaves qb / w2 visible (no cross-run suppression).
  const okQa = await pending.resolve(bot, { key: "p1/multi-run-q/q:qa", kind: "reply", answers: { qa: "A1" } });
  assert.equal(okQa.ok, true);
  assert.equal(answerCalls.length, 1);
  assert.equal(answerCalls[0][2], "qa");
  assert.equal(answerCalls[0][3], "A1");
  assert.equal(answerCalls[0][4].stepId, "w1");
  assert.deepEqual(answerCalls[0][4].answers, { qa: "A1" });
  assert.ok(!okQa.items.some((i) => i.key === "p1/multi-run-q/q:qa"));
  assert.ok(okQa.items.some((i) => i.key === "p1/multi-run-q/q:qb"), "qb on w2 must remain visible");

  // Answering q:qb using its full item key works and routes to qb / w2.
  const okQb = await pending.resolve(bot, { key: "p1/multi-run-q/q:qb", kind: "reply", answers: { "p1/multi-run-q/q:qb": "B2" } });
  assert.equal(okQb.ok, true);
  assert.equal(answerCalls.length, 2);
  assert.equal(answerCalls[1][2], "qb");
  assert.equal(answerCalls[1][3], "B2");
  assert.equal(answerCalls[1][4].stepId, "w2");
});

test("P1 bounded warm coalescing: bounds concurrency, deduplicates across bots, coalesces notifications, and bounds queue", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const projects = [];
  for (let i = 0; i < 80; i++) projects.push({ id: `cold-${i}`, name: `Cold ${i}` });
  const store = makeStore(t, projects);
  const allBot = store.get("penecho");
  const bot0 = store.get("p-cold-0");

  const states = new Map();
  const events = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const callsByProject = new Map();
  const resolvers = [];

  const service = {
    store: { projects },
    states,
    heldWorks: () => [],
    cachedStateAsync: (p) => {
      inFlight++;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      callsByProject.set(p.id, (callsByProject.get(p.id) || 0) + 1);
      return new Promise((resolve, reject) => {
        resolvers.push({ project: p, resolve, reject });
      }).finally(() => {
        inFlight--;
      });
    },
    eventBus: { publish: (...args) => events.push(args) },
  };

  const pending = createBotPending({ service, store });
  t.after(() => pending.close?.());

  // List from both allBot and bot0 while all 80 projects are cold.
  const firstAll = pending.list(allBot);
  const firstBot0 = pending.list(bot0);
  assert.equal(firstAll.partial, true);
  assert.equal(firstBot0.partial, true);

  // Concurrency is strictly bounded (<= 4) and cold-0 is warmed at most once across both bots.
  assert.ok(maxInFlight > 0 && maxInFlight <= 4, `expected bounded concurrency <= 4, got ${maxInFlight}`);
  assert.equal(callsByProject.get("cold-0"), 1);

  // Drain the entire first bounded wave synchronously via microtasks (fail one to verify error recovery).
  let waveCount = 0;
  while (resolvers.length > 0) {
    const batch = resolvers.splice(0, resolvers.length);
    for (const item of batch) {
      waveCount++;
      if (item.project.id === "cold-1") {
        item.reject(new Error("transient read error"));
      } else {
        states.set(item.project.id, { state: { lines: [] } });
        item.resolve();
      }
    }
    await new Promise((r) => setImmediate(r));
  }

  // Queue + concurrency was bounded (< all 80 projects in one wave), and every warmed project ran once.
  assert.ok(maxInFlight <= 4, `maxInFlight stayed <= 4, got ${maxInFlight}`);
  assert.ok(waveCount < 80, `expected bounded warm wave < 80, got ${waveCount}`);
  for (const [pid, count] of callsByProject) {
    assert.equal(count, 1, `project ${pid} warmed once in wave`);
  }

  // Notifications were coalesced: allBot got 1 event (not waveCount), bot0 got 1 event.
  const allEvents = events.filter((e) => e[0] === "bot-message" && e[1].botId === "penecho");
  const bot0Events = events.filter((e) => e[0] === "bot-message" && e[1].botId === "p-cold-0");
  assert.equal(allEvents.length, 1, `expected 1 coalesced event for penecho, got ${allEvents.length}`);
  assert.equal(bot0Events.length, 1, `expected 1 coalesced event for p-cold-0, got ${bot0Events.length}`);

  // Next list() warms the remaining cold projects (including failed cold-1 retry) and finishes cleanly.
  const nextAll = pending.list(allBot);
  assert.equal(nextAll.partial, true);
  while (resolvers.length > 0) {
    const batch = resolvers.splice(0, resolvers.length);
    for (const item of batch) {
      states.set(item.project.id, { state: { lines: [] } });
      item.resolve();
    }
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(pending.list(allBot).partial, false);
});

test("P1 dense review scale: list() stays fast (<50ms) and exact on 100 projects x 50 tasks x 50 stations x 50 questions", (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");

  for (const order of ["asc", "desc", "same"]) {
    const projects = [];
    const states = new Map();
    for (let p = 0; p < 100; p++) {
      const id = `proj-${String(p).padStart(3, "0")}`;
      projects.push({ id, name: `Project ${p}` });
      const lines = [];
      for (let j = 0; j < 50; j++) {
        const idx = p * 50 + j;
        const stations = [];
        for (let s = 0; s < 50; s++) {
          stations.push({ id: `work-${s}`, kind: "work", state: s === 49 ? "wait" : "done", done: s !== 49, questionRev: `rev-${idx}-${s}` });
        }
        const questions = [];
        for (let q = 0; q < 50; q++) {
          questions.push({ id: `q-${String(q).padStart(2, "0")}`, workId: `work-${q}`, text: `Question ${idx}-${q}?`, options: ["Yes", "No"] });
        }
        const statusAt = order === "desc" ? (100000 - idx) : order === "same" ? 50000 : (10000 + idx);
        lines.push({
          id: `t-${String(idx).padStart(4, "0")}`,
          slug: `t-${String(idx).padStart(4, "0")}`,
          code: `PE-${idx}`,
          title: `Task ${idx}`,
          status: "waiting",
          statusAt,
          questions,
          stations,
        });
      }
      states.set(id, { state: { lines } });
    }

    const bot = { id: "penecho", scope: { kind: "all" } };
    const service = { store: { projects }, states, heldWorks: () => [] };
    const pending = createBotPending({ service });

    const warmup = pending.list(bot);
    assert.equal(warmup.items.length, 50);
    assert.equal(warmup.partial, true);
    if (order === "desc") {
      assert.equal(warmup.items[0].line, "t-4999");
      assert.equal(warmup.items[0].rev, "rev-4999-0");
    } else {
      assert.equal(warmup.items[0].line, "t-0000");
      assert.equal(warmup.items[0].rev, "rev-0-0");
    }

    const times = [];
    for (let r = 0; r < 5; r++) {
      const start = performance.now();
      const out = pending.list(bot);
      times.push(performance.now() - start);
      assert.equal(out.items.length, 50);
      assert.equal(out.partial, true);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[2];
    t.diagnostic(`dense review scale (${order}) 100x50x50x50: median ${medianMs.toFixed(2)} ms (all: ${times.map((x) => x.toFixed(2)).join(", ")} ms)`);
    assert.ok(medianMs < 50, `Expected dense list() (${order}) < 50 ms, got ${medianMs.toFixed(2)} ms`);
  }
});

test("a known project that changed since it was read is read again in the background, once for each change, and the Bot is told only of something new", async (t) => {
  const { createBotPending } = require("../../modules/bots/pending.js");
  const project = { id: "p1", name: "Alpha" }, store = makeStore(t, [project]), bot = store.get("penecho");
  const working = { lines: [{ id: "l1", code: "PE-1", title: "Deploy", status: "working", statusAt: 100, questions: [], stations: [{ id: "work-1", kind: "work", state: "run" }] }] };
  const waiting = { lines: [{ id: "l1", code: "PE-1", title: "Deploy", status: "waiting", why: "Which region?", statusAt: 200, questions: [], stations: [{ id: "work-1", kind: "work", state: "wait" }] }] };
  const states = new Map([["p1", { state: working }]]), events = [], reads = [];
  let mark = "1|0", next = working;
  const pending = createBotPending({ store, service: {
    store: { projects: [project] }, states, heldWorks: () => [], changeMark: () => mark,
    cachedStateAsync: async (p, options) => { reads.push(options?.want || "state"); await null; if (next !== states.get(p.id).state) states.set(p.id, { state: next }); },
    eventBus: { publish: (...args) => events.push(args) },
  } });
  t.after(() => pending.close?.());
  const settle = () => new Promise(r => setTimeout(r, 10));

  assert.equal(pending.list(bot).items.length, 0);
  await settle();
  pending.list(bot); pending.list(bot);
  await settle();
  assert.deepEqual(reads, ["summary"], "nothing changed: read once, and not as if the project were opened");
  assert.equal(events.length, 0, "nothing new, so no page is asked to look again");

  // An agent asks something while no page has the project open.
  mark = "2|1"; next = waiting;
  assert.equal(pending.list(bot).items.length, 0, "answered at once from memory");
  await settle();
  assert.equal(events.length, 1);
  assert.deepEqual(pending.list(bot).items.map(i => i.line), ["l1"]);
  await settle();
  assert.equal(reads.length, 2);
  assert.equal(events.length, 1);
});
