require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RULE_VERSION, askHash, cleanAskText, labelText, classifyNextAsk, isFeedbackAsk, LABELS,
} = require("../../modules/ratings/next-ask-label.js");

const ask = (text, extra = {}) => ({ kind:"ask", text, unsent:false, ...extra });

test("module shape: rule version, labels and a 16-hex hash of the cleaned text", () => {
  assert.equal(RULE_VERSION, 1);
  assert.deepEqual([...LABELS], ["C", "R", "N", "X"]);
  const h = askHash("Still broken");
  assert.match(h, /^[0-9a-f]{16}$/);
  // Normalized: spacing and case do not change the hash, the words do.
  assert.equal(askHash("  still   BROKEN "), h);
  assert.notEqual(askHash("still broken now"), h);
});

test("structural X: Orchestrator handoffs, Challenger briefs, workflow Asks, Grill answers, unsent and agent-written answers", () => {
  const cases = [
    ask("Implement Stage 1 of the plan in /Users/x/repo.", { byOrch:true }),
    ask("Please carry on with part 2.", { via:"Orchestrator" }),
    ask("Sent Run 2 to Opus to check for issues.", { via:"Challenger", challenge:{ role:"brief", work:"work-2" } }),
    ask("Opus checked Run 2 and found issues to fix. Address its findings and finish the job.", { challenge:{ role:"feedback", work:"work-2" } }),
    ask("Run the next workflow step.", { workflow:"build-check" }),
    ask("Answered for you by your Personal agent: option B"),
    ask("still broken", { unsent:true }),
    ask("still broken", { finishedAsk:true }),
    ask("<send_user_message_question_reply>{\"answer\":\"Option A\"}</send_user_message_question_reply>"),
  ];
  for (const station of cases) {
    const out = classifyNextAsk(station);
    assert.equal(out.label, "X", JSON.stringify(station));
    assert.equal(out.source, "structure", JSON.stringify(station));
    assert.equal(isFeedbackAsk(station), false);
  }
  assert.equal(classifyNextAsk(null).label, "X");
  assert.equal(classifyNextAsk({ kind:"work", text:"x" }).label, "X");
});

test("text X: review-fix handoffs, cross-session messages, trivial probes and delegated review briefs", () => {
  const texts = [
    "Please fix the issues flagged in the review of Work 1:\n- [Bug] (apps/web/lines/main.js:260) the tab flickers",
    "Fix the P2 and P3 findings from Work 7: works/pls-look-through-our-latest-3/work-7.md.",
    "Fix all 4 P1 and 2 P2 defects found by the independent review in Work 2 on this Line.",
    "pls fix as last review",
    "<cross-session-message from=\"local_b7d38e23\" from-name=\"PenEcho Lines side title\">The title is wrong in the other session</cross-session-message>",
    "Which layout should the panel use?: Two columns",
    "reply model id",
    "ping",
    "Read-only code review of the sub-agent's diff for bugs; do not edit any file.",
    "Second round of the same moderated discussion. Below are the other two participants' positions.",
    "I hit my usage limit while you were working, but it has reset now. Please continue from where you left off.",
    "",
  ];
  for (const text of texts) assert.equal(classifyNextAsk(ask(text)).label, "X", text);
  // The cleaned text is what the person typed, without app wrappers.
  assert.equal(cleanAskText("<cross-session-message from=\"a-b\">hi</cross-session-message>"), "");
});

test("bilingual EN/ZH corrections classify C; follow-on requests classify N", () => {
  const corrective = [
    // Held-out sample B (.work/pe-2219-ratings/label-sample-b.json), hand-labelled C.
    "不不不",
    "I do not mean lazy load part, I mean pic1 part",
    "The 2 new workflow should be system default. my cli cannot see these 2 workflows",
    // Written for this test.
    "still broken, the button does nothing",
    "it seems it did not use the workflow I picked",
    "this page is ugly and confusing, redesign it",
    "I cannot click the delete button anymore",
    "不对，标题还是错的",
    "為什麼還是沒有生效？",
    "页面太慢了，点了没反应",
    "not the sidebar, it's the header that should move",
  ];
  for (const text of corrective) {
    const out = classifyNextAsk(ask(text));
    assert.equal(out.label, "C", text);
    assert.equal(out.source, "rule");
  }
  const requests = [
    "Great, now add a dark mode toggle to settings",
    "what does the cache key contain?",
    "好的，再加一个导出按钮",
    "ship it",
  ];
  for (const text of requests) assert.equal(classifyNextAsk(ask(text)).label, "N", text);
});

test("owning the mistake is not a shortfall of the Work: my mistake / I was wrong classify N", () => {
  assert.equal(labelText("my mistake, the file is in docs/ not files/ — still use it"), "N");
  assert.equal(labelText("I was wrong about the port, it is 3889"), "N");
  assert.equal(labelText("是我的问题，路径写错了"), "N");
});

test("a persisted model label overrides the rule while the Ask text is unchanged and is ignored once it changes", () => {
  const station = ask("Great, now add a dark mode toggle to settings");
  const hash = classifyNextAsk(station).hash;
  assert.equal(hash, askHash(cleanAskText(station.text)));
  const model = classifyNextAsk(station, { persistedLabel:{ label:"C", source:"model", hash } });
  assert.deepEqual({ label:model.label, source:model.source }, { label:"C", source:"model" });
  // An R from the model is kept (a tweak), a garbage label is not.
  assert.equal(classifyNextAsk(station, { persistedLabel:{ label:"R", source:"model", hash } }).label, "R");
  assert.equal(classifyNextAsk(station, { persistedLabel:{ label:"bad", source:"model", hash } }).source, "rule");
  // Edited Ask: the stored hash no longer matches, so the rule decides again.
  const edited = classifyNextAsk({ ...station, text:"still broken, the toggle does nothing" }, { persistedLabel:{ label:"N", source:"model", hash } });
  assert.deepEqual({ label:edited.label, source:edited.source }, { label:"C", source:"rule" });
  // Structure always wins: a model label never turns an Orchestrator handoff into feedback.
  const handoff = classifyNextAsk({ ...station, byOrch:true }, { persistedLabel:{ label:"C", source:"model", hash } });
  assert.equal(handoff.label, "X");
});

test("home-metrics.sqlite v3 keeps reader-model labels per Work, matched by Ask hash, across schema rebuilds", t => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js");
  const { loadSqlite } = require("../../packages/platform/sqlite.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-feedback-labels-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  let db = createHomeMetricsDb({ directory:dir });
  t.after(() => db?.close?.());
  const hash = askHash("still broken");
  assert.equal(db.getWorkFeedbackLabel("p1", "line-a", "work-1", hash), null);
  assert.equal(db.setWorkFeedbackLabel({ projectId:"p1", slug:"line-a", workId:"work-1", askHash:hash, label:"C", source:"model", model:"reader-1", labeledAt:1000 }), true);
  assert.deepEqual(db.getWorkFeedbackLabel("p1", "line-a", "work-1", hash), { label:"C", source:"model", model:"reader-1", hash, labeledAt:1000 });
  // Another Ask text: the stored label no longer applies.
  assert.equal(db.getWorkFeedbackLabel("p1", "line-a", "work-1", askHash("ship it")), null);
  // Invalid labels and sources are refused; a newer label for the same Work replaces the old one.
  assert.equal(db.setWorkFeedbackLabel({ projectId:"p1", slug:"line-a", workId:"work-1", askHash:hash, label:"maybe", source:"model" }), false);
  assert.equal(db.setWorkFeedbackLabel({ projectId:"p1", slug:"line-a", workId:"work-1", askHash:hash, label:"R", source:"structure" }), false);
  db.setWorkFeedbackLabel({ projectId:"p1", slug:"line-a", workId:"work-1", askHash:hash, label:"R", source:"model", model:"reader-2", labeledAt:2000 });
  assert.equal(db.getWorkFeedbackLabel("p1", "line-a", "work-1", hash).label, "R");
  db.recordVisits("p1", { visits:{ "line-a":5000 } }, 5000);
  db.close();
  const sqlite = loadSqlite();
  if (sqlite?.DatabaseSync) {
    const raw = new sqlite.DatabaseSync(path.join(dir, "home-metrics.sqlite"));
    assert.equal(Number(raw.prepare("PRAGMA user_version").get().user_version), 3);
    raw.exec("PRAGMA user_version = 99;");
    raw.close();
  }
  // A schema mismatch rebuilds the derived tables but keeps visits and labels.
  db = createHomeMetricsDb({ directory:dir });
  assert.equal(db.getWorkFeedbackLabel("p1", "line-a", "work-1", hash).label, "R");
  assert.deepEqual(db.getVisits("p1"), { "line-a":5000 });
  // Without a directory the in-memory fallback behaves the same.
  const mem = createHomeMetricsDb({});
  mem.setWorkFeedbackLabel({ projectId:"p1", slug:"s", workId:"w", askHash:hash, label:"N", source:"rule", labeledAt:1 });
  assert.equal(mem.getWorkFeedbackLabel("p1", "s", "w", hash).label, "N");
});


test("repeated reads share an Ask hash but recheck edits, structure and feedback", t => {
  const station = ask("Still broken");
  const digest = t.mock.method(require("node:crypto"), "createHash");
  const first = classifyNextAsk(station);
  assert.equal(first.source, "rule");
  assert.equal(classifyNextAsk(station, { persistedLabel:{ hash:first.hash, label:"R" } }).label, "R");
  station.unsent = true;
  assert.equal(classifyNextAsk(station).source, "structure");
  assert.equal(digest.mock.callCount(), 1);
  station.unsent = false;
  station.text = "Add an export button";
  assert.notEqual(classifyNextAsk(station).hash, first.hash);
  assert.equal(digest.mock.callCount(), 2);
});
