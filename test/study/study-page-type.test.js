"use strict";
require("../helpers/safety.js");
// Study Task Part 1 (server): the page type a Task's first main Work picks, manual choice winning, mistake tags, Study prompt lines,
// the page/study actions and routes, and the Line view fields (files/for-study-type-of-task/study-implementation.md, sections 二 and 三).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const F = require("../../modules/projects/format.js");
const Light = require("../../modules/projects/light-state.js");
const { Service, wantsPageAsk } = require("../../modules/lines/service.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-study-page-"));
test.after(() => fs.rmSync(temp, { recursive:true, force:true }));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label = "condition", ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await wait(20); }
  throw new Error(`Timed out waiting for ${label}`);
}

// A stand-in agent that talks like Claude Code. Run n answers with replies[n] from $STUDY_DIR/replies.json; a reply starting
// "HOLD:" waits for $STUDY_DIR/release-<n> before it answers, so a test can act while the Work is running.
const agentScript = path.join(temp, "agent.js");
fs.writeFileSync(agentScript, `
const fs = require("fs"), path = require("path");
const say = o => console.log(JSON.stringify(o));
const dir = process.env.STUDY_DIR;
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const log = path.join(dir, "prompts.json");
  const all = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];
  all.push(prompt); fs.writeFileSync(log, JSON.stringify(all));
  const n = all.length - 1, replies = JSON.parse(fs.readFileSync(path.join(dir, "replies.json"), "utf8"));
  let text = replies[n] ?? "Done.";
  say({ type:"system", subtype:"init", session_id:"session-" + n });
  const answer = () => {
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } });
    say({ type:"result", subtype:"success", is_error:false, result:text, session_id:"session-" + n });
    process.exit(0);
  };
  // "FAIL:" says its text, then the process dies with code 1 before any result.
  if (text.startsWith("FAIL:")) { say({ type:"assistant", message:{ content:[{ type:"text", text:text.slice(5) }] } }); process.exit(1); }
  if (!text.startsWith("HOLD:")) return answer();
  text = text.slice(5);
  const t = setInterval(() => { if (fs.existsSync(path.join(dir, "release-" + n))) { clearInterval(t); answer(); } }, 20);
});
`);
const fakeAgents = () => createAgents({ env:{ PATH:"" }, extra:{ fake:{ name:"Fake", mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }), command:(launch, { workdir }) => ({ command:launch.command, args:[...launch.prefixArgs], cwd:workdir, stdin:true }) } } });

let counter = 0;
function setup(t, replies = []) {
  const n = ++counter, dir = path.join(temp, `run-${n}`), directory = path.join(temp, `state-${n}`), home = path.join(temp, `home-${n}`);
  for (const d of [dir, directory, home]) fs.mkdirSync(d, { recursive:true });
  fs.writeFileSync(path.join(dir, "replies.json"), JSON.stringify(replies));
  process.env.STUDY_DIR = dir;
  const service = new Service({ directory, home, agents:fakeAgents(), autoWatch:false });
  const project = service.store.create({ name:"Study", docsPath:path.join(temp, `docs-${n}`), codePath:null });
  project.defaultAgent = "fake";
  t.after(() => service.close());
  const prompts = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "prompts.json"), "utf8")); } catch { return []; } };
  const release = i => fs.writeFileSync(path.join(dir, `release-${i}`), "");
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const works = slug => doc(slug).steps.filter(s => s.kind === "work");
  const workFront = (slug, i) => F.splitFront(service.store.readText(project, F.detailPath(slug, works(slug)[i].id)).text).front;
  const line = slug => { service.sync(project); return service.stateOf(project).lines.find(l => l.id === slug); };
  const idle = (slug, label) => until(() => !service.runs.size && !service.startsNow?.size && works(slug).length && works(slug).every(w => w.done), label);
  return { service, project, dir, prompts, release, doc, works, workFront, line, idle };
}
const PAGE_SENTENCE = /<!-- penecho: page="study" -->/;
const HINTS_SENTENCE = /<details><summary>Full solution<\/summary>/;

// ---------- format.js ----------
test("takeMeta reads one standalone page tag, never one in code, a quote or mid-sentence, and strips mistake tags into {text, fix}", () => {
  const own = F.takeMeta('Here is the plan.\n\n<!-- penecho: page="study" -->');
  assert.equal(own.page, "study");
  assert.equal(own.text, "Here is the plan.");
  assert.equal(F.takeMeta('Done.\n<!-- penecho: title="Algebra" page="default" -->').page, "default");
  // Forged or shown, not the agent's own choice.
  const fenced = F.takeMeta('Example:\n```\n<!-- penecho: page="study" -->\n```');
  assert.equal(fenced.page || "", "");
  assert.match(fenced.text, /page="study"/, "a tag shown in code stays as text");
  assert.equal(F.takeMeta('Quoted:\n> <!-- penecho: page="study" -->').page || "", "");
  assert.equal(F.takeMeta('I could write <!-- penecho: page="study" --> here.').page || "", "");
  // Conflicting or unknown values choose nothing.
  assert.equal(F.takeMeta('A\n<!-- penecho: page="study" -->\n<!-- penecho: page="default" -->').page || "", "");
  assert.equal(F.takeMeta('A\n<!-- penecho: page="exam" -->').page || "", "");
  const mistaken = F.takeMeta('Checked your work.\n<!-- penecho: mistake="Sign dropped in step 2 | Keep the minus when expanding -(x-3)" -->\n<!-- penecho: mistake="Units missing" -->');
  assert.equal(mistaken.text, "Checked your work.");
  assert.deepEqual(mistaken.mistakes, [{ text:"Sign dropped in step 2", fix:"Keep the minus when expanding -(x-3)" }, { text:"Units missing", fix:"" }]);
  const many = F.takeMeta(Array.from({ length:12 }, (_, i) => `<!-- penecho: mistake="Error ${i} | Fix ${i}" -->`).join("\n"));
  assert.equal(many.mistakes.length, 8);
  assert.equal(F.takeMeta("Plain answer.").mistakes, undefined);
});
test("metaAsk adds the page sentence only when asked, and wantsPageType is only true before a Work ended well", () => {
  assert.equal(F.metaAsk({}), "");
  assert.doesNotMatch(F.metaAsk({ title:true }), /page=/);
  const both = F.metaAsk({ title:true, page:true });
  assert.match(both, /title="…"/); assert.match(both, PAGE_SENTENCE); assert.match(both, /page="default"/);
  assert.match(F.metaAsk({ page:true }), PAGE_SENTENCE);
  const fresh = F.parseLine(F.initialLine({ title:"New", status:"working", steps:[F.askStep({ words:"Help with homework" }), F.workStep({ who:"fake" })] }));
  assert.equal(F.wantsPageType(fresh), true);
  assert.equal(F.wantsPageType({ ...fresh, front:{ ...fresh.front, "page by":"you", page:"default" } }), false);
  assert.equal(F.wantsPageType({ ...fresh, front:{ ...fresh.front, page:"study", "page by":"codex" } }), false);
  const doneWork = { ...F.workStep({ who:"fake" }), id:"work-1", done:true };
  assert.equal(F.wantsPageType({ ...fresh, steps:[fresh.steps[0], doneWork] }), false, "an old Task with a finished Work keeps the default");
  assert.equal(F.wantsPageType({ ...fresh, steps:[fresh.steps[0], { ...doneWork, off:"stopped" }] }), true, "a stopped first Work lets the next one choose");
  assert.equal(F.wantsPageType({ ...fresh, steps:[fresh.steps[0], doneWork] }, { work:"work-1" }), true, "the Work choosing is not its own earlier Work");
});
test("studySay names the mistake tag and the flashcard CSV, and the hints rule only when hints are on", () => {
  const off = F.studySay({ slug:"algebra", hints:false });
  assert.match(off, /penecho: mistake="/);
  assert.match(off, /files\/algebra\//);
  assert.match(off, /front,back/);
  assert.doesNotMatch(off, HINTS_SENTENCE);
  assert.match(F.studySay({ slug:"algebra", hints:true }), HINTS_SENTENCE);
});
test("wantsPageAsk: only a main Work asks; sub-Tasks, reviews, Challengers, checking steps, continuations and schedules never", () => {
  const doc = F.parseLine(F.initialLine({ title:"New", status:"working", steps:[F.askStep({ words:"Help" }), F.workStep({ who:"fake" })] }));
  const step = doc.steps.find(s => s.kind === "work");
  assert.equal(wantsPageAsk({ doc, step }), true);
  assert.equal(wantsPageAsk({ doc, step, continuation:true }), false);
  assert.equal(wantsPageAsk({ doc, step:{ ...step, continuedFromWork:"work-0" } }), false);
  assert.equal(wantsPageAsk({ doc, step, challengerRun:true }), false);
  assert.equal(wantsPageAsk({ doc, step, wfCheckingRun:true }), false);
  assert.equal(wantsPageAsk({ doc, step, sub:{ line:"parent" } }), false);
  assert.equal(wantsPageAsk({ doc:{ ...doc, parent:"parent-line" }, step }), false);
  assert.equal(wantsPageAsk({ doc:{ ...doc, front:{ ...doc.front, "orchestrated by":"PE-1" } }, step }), false);
  assert.equal(wantsPageAsk({ doc, step:{ ...step, kind:"review" } }), false);
  assert.equal(wantsPageAsk({ doc, step:{ ...step, kind:"orch-review" } }), false);
  assert.equal(wantsPageAsk({ doc, step, scheduled:true }), false);
});

// ---------- service: whole Works ----------
test("the first Work's tag sets page and page by; mistakes leave the result for the Work's front; the second Work is not asked and its tag is ignored", async t => {
  const h = setup(t, [
    'Your answer has two slips.\n\n<!-- penecho: mistake="Dropped the sign in step 2 | Keep the minus" -->\n<!-- penecho: title="Algebra homework" -->\n<!-- penecho: page="study" -->',
    'Next one done.\n<!-- penecho: page="default" -->',
  ]);
  const { service:s, project:p } = h;
  const asked = await s.request(p, { text:"Check my algebra homework", topic:"new" });
  await h.idle(asked.slug, "first Work");
  assert.match(h.prompts()[0], PAGE_SENTENCE, "the first main Work is asked for the page type");
  let doc = h.doc(asked.slug);
  assert.equal(doc.front.page, "study");
  assert.equal(doc.front["page by"], "fake");
  assert.equal(doc.front["page pick"], undefined, "the credential is spent");
  const result = F.resultOf(F.sectionText(s.store.readText(p, F.detailPath(asked.slug, h.works(asked.slug)[0].id)).text, "Result")).text;
  assert.doesNotMatch(result, /penecho:/);
  assert.match(result, /two slips/);
  assert.deepEqual(JSON.parse(h.workFront(asked.slug, 0).mistakes), [{ text:"Dropped the sign in step 2", fix:"Keep the minus" }]);
  let view = h.line(asked.slug);
  assert.equal(view.pageType, "study"); assert.equal(view.pageTypeBy, "fake"); assert.equal(view.hints, false);
  assert.equal(Light.lightLine(view).pageType, "study", "the light line carries pageType");
  await s.act(p, asked.slug, "feedback", { text:"Another one please", taskMode:"continue" });
  await until(() => h.works(asked.slug).length === 2, "second Work");
  await h.idle(asked.slug, "second Work");
  const second = h.prompts()[1];
  assert.doesNotMatch(second, PAGE_SENTENCE, "the second Work is not asked again");
  assert.match(second, /penecho: mistake="/, "a Study Task's Work hears the Study lines");
  assert.doesNotMatch(second, HINTS_SENTENCE, "hints are off by default");
  doc = h.doc(asked.slug);
  assert.equal(doc.front.page, "study", "the second Work's tag is ignored");
  assert.equal(h.workFront(asked.slug, 1).mistakes, undefined);
});
test("a default Task: no tag leaves the page undecided and shown as default, and the next Work is not asked", async t => {
  const h = setup(t, ["Here is the report."]);
  const { service:s, project:p } = h;
  const asked = await s.request(p, { text:"Write the quarterly report", topic:"new" });
  await h.idle(asked.slug, "first Work");
  const doc = h.doc(asked.slug), view = h.line(asked.slug);
  assert.equal(doc.front.page, undefined); assert.equal(doc.front["page by"], undefined); assert.equal(doc.front["page pick"], undefined);
  assert.equal(view.pageType, ""); assert.equal(view.pageTypeBy, ""); assert.equal(view.hints, false);
  assert.doesNotMatch(h.prompts()[0], /penecho: mistake=/, "a default Task hears no Study lines");
  await s.act(p, asked.slug, "feedback", { text:"Shorter", taskMode:"continue" });
  await until(() => h.works(asked.slug).length === 2, "second Work");
  await h.idle(asked.slug, "second Work");
  assert.doesNotMatch(h.prompts()[1], PAGE_SENTENCE);
});
test("switching by hand mid-Run wins: the agent's later tag is ignored, also after switching back to default", async t => {
  const h = setup(t, ['HOLD:Done.\n<!-- penecho: page="study" -->']);
  const { service:s, project:p } = h;
  const asked = await s.request(p, { text:"Prepare me for the exam", topic:"new" });
  await until(() => h.prompts().length === 1, "the Work to start");
  assert.match(h.doc(asked.slug).front["page pick"] || "", /^work-\S+ \S+$/, "the first main Work holds the choice before it runs");
  await s.act(p, asked.slug, "page", { type:"study" });
  assert.equal(h.line(asked.slug).pageType, "study", "the person's pick shows at once");
  await s.act(p, asked.slug, "page", { type:"default" });
  let doc = h.doc(asked.slug);
  assert.equal(doc.front.page, "default"); assert.equal(doc.front["page by"], "you"); assert.equal(doc.front["page pick"], undefined, "a manual write spends the credential");
  h.release(0);
  await h.idle(asked.slug, "the Work to end");
  doc = h.doc(asked.slug);
  assert.equal(doc.front.page, "default"); assert.equal(doc.front["page by"], "you");
  const view = h.line(asked.slug);
  assert.equal(view.pageType, ""); assert.equal(view.pageTypeBy, "you");
});
test("a stopped first Work without a tag lets the next main Work choose", async t => {
  const h = setup(t, ["HOLD:never", 'Done.\n<!-- penecho: page="study" -->']);
  const { service:s, project:p } = h;
  const asked = await s.request(p, { text:"Help me revise biology", topic:"new" });
  await until(() => h.prompts().length === 1, "the Work to start");
  await s.act(p, asked.slug, "stop", {});
  await until(() => !s.runs.size, "the stop");
  assert.equal(h.doc(asked.slug).front.page, undefined);
  await s.act(p, asked.slug, "feedback", { text:"Try again", taskMode:"continue" });
  await until(() => h.prompts().length === 2, "the next Work");
  await until(() => !s.runs.size && h.works(asked.slug).at(-1).done, "the next Work to end");
  assert.match(h.prompts()[1], PAGE_SENTENCE, "the next main Work is asked");
  assert.equal(h.doc(asked.slug).front.page, "study");
  assert.equal(h.doc(asked.slug).front["page by"], "fake");
});
test("a first Work that printed a page tag and then failed saves no page, and releases the choice for the next main Work", async t => {
  const h = setup(t, ['FAIL:Half done.\n<!-- penecho: page="study" -->', 'Done.\n<!-- penecho: page="default" -->']);
  const { service:s, project:p } = h;
  const asked = await s.request(p, { text:"Check my chemistry answers", topic:"new" });
  await until(() => h.prompts().length === 1, "the Work to start");
  await until(() => !s.runs.size && h.doc(asked.slug).status === "stopped", "the failed Work");
  let doc = h.doc(asked.slug);
  assert.equal(doc.front.page, undefined, "a failed Work's tag is not applied");
  assert.equal(doc.front["page by"], undefined);
  assert.equal(doc.front["page pick"], undefined, "the failed Work gives up the choice");
  await s.act(p, asked.slug, "feedback", { text:"Try again", taskMode:"continue" });
  await until(() => h.prompts().length === 2, "the next Work");
  await until(() => !s.runs.size && h.works(asked.slug).at(-1).done, "the next Work to end");
  assert.match(h.prompts()[1], PAGE_SENTENCE, "the next main Work is asked");
  doc = h.doc(asked.slug);
  assert.equal(doc.front.page, "default"); assert.equal(doc.front["page by"], "fake");
});
test("hints: the rule is sent only on a study Task with hints on, snapshotted on the Work, and a later switch leaves earlier Works alone", async t => {
  const h = setup(t, ["One.", "Two.", "Three."]);
  const { service:s, project:p } = h;
  const asked = await s.request(p, { text:"Teach me derivatives", topic:"new" });
  await h.idle(asked.slug, "first Work");
  // Hints on a default Task are kept but never sent.
  await s.act(p, asked.slug, "study", { hints:true });
  assert.equal(h.line(asked.slug).hints, true);
  await s.act(p, asked.slug, "page", { type:"study" });
  await s.act(p, asked.slug, "feedback", { text:"Problem 3", taskMode:"continue" });
  await until(() => h.works(asked.slug).length === 2, "second Work");
  await h.idle(asked.slug, "second Work");
  assert.match(h.prompts()[1], HINTS_SENTENCE);
  assert.equal(h.workFront(asked.slug, 1).hints, "first");
  assert.equal(h.workFront(asked.slug, 0).hints, undefined);
  await s.act(p, asked.slug, "study", { hints:false });
  assert.equal(h.line(asked.slug).hints, false);
  assert.equal(h.doc(asked.slug).front.hints, undefined, "off is no field at all");
  await s.act(p, asked.slug, "feedback", { text:"Problem 4", taskMode:"continue" });
  await until(() => h.works(asked.slug).length === 3, "third Work");
  await h.idle(asked.slug, "third Work");
  assert.doesNotMatch(h.prompts()[2], HINTS_SENTENCE);
  assert.match(h.prompts()[2], /penecho: mistake="/);
  assert.equal(h.workFront(asked.slug, 1).hints, "first", "the earlier answer keeps its hints");
  assert.equal(h.workFront(asked.slug, 2).hints, undefined);
  const stations = h.line(asked.slug).stations.filter(st => st.kind === "work");
  assert.equal(stations[1].hints, true); assert.ok(!stations[2].hints);
});

// ---------- service: the credential ----------
function bare(t) {
  const h = setup(t);
  const { service:s, project:p } = h;
  s.writeDoc(p, "two", F.initialLine({ title:"Two", status:"working", steps:[F.askStep({ words:"Help" }), { ...F.workStep({ who:"fake" }), id:"work-1" }, F.askStep({ words:"More" }), { ...F.workStep({ who:"fake" }), id:"work-2" }] }));
  s.sync(p);
  return h;
}
test("concurrent Works: only one holds the choice, a forged or late launch is refused, and a held one whose Work ended can be taken over", t => {
  const h = bare(t);
  const { service:s, project:p } = h;
  const doc = () => h.doc("two"), ids = h.works("two").map(w => w.id);
  const first = s.claimPage(p, "two", { id:ids[0] }, "launch-a");
  assert.deepEqual(first, { work:ids[0], launch:"launch-a" });
  assert.equal(s.claimPage(p, "two", { id:ids[1] }, "launch-b"), null, "a parallel Work does not take part");
  // A forged credential, or the right Work's late result after a restart (no credential in memory), writes nothing.
  assert.equal(s.setPageType(p, "two", "study", "fake", { work:ids[0], launch:"launch-x" }), false);
  s.takeMeta(p, "two", { said:'Done.\n<!-- penecho: page="study" -->', agent:"fake", stepId:ids[0], launchId:"launch-a" });
  assert.equal(doc().front.page, undefined);
  assert.equal(doc().front["page pick"], `${ids[0]} launch-a`, "the holder's credential is still there");
  // Its Work ended without choosing (stopped): the next main Work may choose.
  s.writeDoc(p, "two", F.updateSteps(s.readDoc(p, "two"), steps => { const w = steps.find(x => x.id === ids[0]); w.done = true; w.off = "stopped"; }));
  const second = s.claimPage(p, "two", { id:ids[1] }, "launch-b");
  assert.deepEqual(second, { work:ids[1], launch:"launch-b" });
  assert.equal(s.setPageType(p, "two", "study", "fake", first), false, "the old holder's result is late");
  assert.equal(s.setPageType(p, "two", "bogus", "fake", second), false, "an unknown type chooses nothing");
  assert.equal(doc().front["page pick"], undefined, "an end without a choice spends the credential");
  const third = s.claimPage(p, "two", { id:ids[1] }, "launch-c");
  assert.equal(s.setPageType(p, "two", "study", "fake", third), true);
  assert.equal(doc().front.page, "study"); assert.equal(doc().front["page by"], "fake");
  assert.equal(s.claimPage(p, "two", { id:ids[1] }, "launch-d"), null, "once chosen, nobody else is asked");
});

test("parallel Runs: a Work alongside that ended first does not cancel the holder's choice; only a person's choice does", t => {
  const h = bare(t);
  const { service:s, project:p } = h;
  const doc = () => h.doc("two"), ids = h.works("two").map(w => w.id);
  const endWell = id => s.writeDoc(p, "two", F.updateSteps(s.readDoc(p, "two"), steps => { steps.find(x => x.id === id).done = true; }));
  const first = s.claimPage(p, "two", { id:ids[0] }, "launch-a");
  assert.equal(s.claimPage(p, "two", { id:ids[1] }, "launch-b"), null);
  endWell(ids[1]);
  assert.equal(s.setPageType(p, "two", "study", "fake", first), true, "the holder's valid tag still counts");
  assert.equal(doc().front.page, "study"); assert.equal(doc().front["page by"], "fake"); assert.equal(doc().front["page pick"], undefined);
  // The person chose while the holder ran: theirs wins, even if the file still carried the holder's pick.
  s.writeDoc(p, "two", F.setFront(s.readDoc(p, "two"), { page:"default", "page by":"you", "page pick":`${ids[0]} launch-c` }));
  assert.equal(s.setPageType(p, "two", "study", "fake", { work:ids[0], launch:"launch-c" }), false);
  assert.equal(doc().front.page, "default"); assert.equal(doc().front["page by"], "you"); assert.equal(doc().front["page pick"], undefined);
});

// ---------- act and routes ----------
test("act page/study round-trip, bad bodies and archived Tasks are refused, grade and mistake go to StudyPractice", async t => {
  const h = bare(t);
  const { service:s, project:p } = h;
  const calls = [];
  s.studyPractice = {
    read:(svc, project, slug) => { calls.push(["read", slug]); return { dueCount:0, cardCount:0, due:[], decks:[], mistakes:[], resolved:[] }; },
    act:(svc, project, slug, body) => { calls.push(["act", slug, body]); return { dueCount:1, cardCount:1, due:[], decks:[], mistakes:[], resolved:[] }; },
  };
  await assert.rejects(s.act(p, "two", "page", { type:"exam" }), { code:"BAD_PAGE" });
  await assert.rejects(s.act(p, "two", "study", { hints:"yes" }), { code:"BAD_STUDY" });
  await assert.rejects(s.act(p, "two", "study", {}), { code:"BAD_STUDY" });
  const picked = await s.act(p, "two", "page", { type:"study" });
  assert.equal(picked.pageType, "study");
  assert.equal(h.line("two").pageType, "study"); assert.equal(h.line("two").pageTypeBy, "you");
  const on = await s.act(p, "two", "study", { hints:true });
  assert.equal(on.hints, true);
  assert.equal(h.doc("two").front.hints, "first");
  const graded = await s.act(p, "two", "study", { grade:{ card:"c1", grade:"good" } });
  assert.equal(graded.dueCount, 1);
  await s.act(p, "two", "study", { mistake:{ id:"m1", fixed:true } });
  assert.deepEqual(calls, [["act", "two", { grade:{ card:"c1", grade:"good" } }], ["act", "two", { mistake:{ id:"m1", fixed:true } }]]);
  assert.deepEqual(s.studyRead(p, "two").due, []);
  // Archived: read-only, so nothing is written.
  s.writeDoc(p, "two", F.setFront(s.readDoc(p, "two"), { status:"closed" }));
  const before = s.readDoc(p, "two");
  await assert.rejects(s.act(p, "two", "page", { type:"default" }), { code:"ARCHIVED" });
  await assert.rejects(s.act(p, "two", "study", { hints:false }), { code:"ARCHIVED" });
  await assert.rejects(s.act(p, "two", "study", { grade:{ card:"c1", grade:"good" } }), { code:"ARCHIVED" });
  assert.equal(s.readDoc(p, "two"), before);
  assert.equal(calls.length, 3, "an archived Task's grade never reaches StudyPractice");
});
test("HTTP: GET study reads through StudyPractice without writing; POST page and study are Line actions", async t => {
  const root = fs.mkdtempSync(path.join(temp, "http-")), directory = path.join(root, "state");
  fs.mkdirSync(directory);
  const lines = createProjectLines({
    directory, agents:{ available:() => [], desktop:() => null, terminal:() => "" }, serviceOptions:{ autoWatch:false }, isThisComputer:() => true,
    authorizeRead:() => null, authorizeWrite:() => null,
    readJson:async req => { let body = ""; for await (const chunk of req) body += chunk; return JSON.parse(body || "{}"); },
    send:(res, status, data) => { res.writeHead(status, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const s = lines.service;
  const p = s.store.create({ name:"Http", docsPath:path.join(root, "docs") });
  s.writeDoc(p, "one", F.initialLine({ title:"One", status:"done", steps:[F.askStep({ words:"Help" }), { ...F.workStep({ who:"fake" }), done:true }] }));
  s.sync(p);
  const reads = [];
  s.studyPractice = { read:(svc, project, slug) => { reads.push(slug); return { dueCount:2, cardCount:5, due:[], decks:[], mistakes:[], resolved:[] }; }, act:() => ({}) };
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://localhost")));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(async () => { lines.close(); await new Promise(r => server.close(r)); });
  const base = `http://127.0.0.1:${server.address().port}/api/lines/projects/${p.id}/topics/one`;
  const before = s.readDoc(p, "one");
  const got = await fetch(`${base}/study`).then(r => r.json());
  assert.equal(got.dueCount, 2); assert.deepEqual(reads, ["one"]);
  assert.equal(s.readDoc(p, "one"), before, "a read writes nothing");
  const posted = await fetch(`${base}/page`, { method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify({ type:"study" }) });
  assert.equal(posted.status, 200);
  assert.equal(F.parseLine(s.readDoc(p, "one")).front["page by"], "you");
  const hinted = await fetch(`${base}/study`, { method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify({ hints:true }) });
  assert.equal(hinted.status, 200);
  assert.equal(F.parseLine(s.readDoc(p, "one")).front.hints, "first");
});
