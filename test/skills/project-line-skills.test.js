"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");
const Skills = require("../../modules/skills/skills.js");

async function until(find, what = "the Work") {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const value = find();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// A runner that answers each Work with the next planned result and keeps the prompt it was given.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "line-skills-"));
  const script = path.join(root, "runner.cjs"), calls = [], plans = [];
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:"fixture" });
  say({ type:"assistant", message:{ id:plan.promptFile, model:"fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result || "Done." }] } });
  setTimeout(() => { say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." }); process.stdin.unref(); }, plan.delay || 1);
});`);
  const agents = {
    available:() => [{ id:"fake", name:"Fake", available:true }],
    command:(agent, { workdir, resume }) => {
      const plan = { session:`session-${calls.length + 1}`, ...plans.shift(), promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };
  const directory = path.join(root, "state");
  const service = new Service({ directory, agents, autoWatch:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } });
  const project = service.store.create({ name:"Skills test", docsPath:path.join(root, "docs") });
  project.follow = false;
  t.after(async () => {
    for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {});
    service.close();
    fs.rmSync(root, { recursive:true, force:true });
  });
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const rest = slug => until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working" && doc(slug), "the Line to come to rest");
  return { service, project, calls, plans, doc, rest, directory, root };
}

test("a Skill line on an Ask is kept, read back and left out of its words", () => {
  const ask = F.askStep({ words:"Make the page.", refs:[F.skillLine(["Plain words", "Tests with every change"])] });
  const md = F.updateSteps("---\nstatus: working\n---\n# T\n", steps => { steps.push(ask, F.workStep({ who:"fake" })); });
  const steps = F.parseLine(md).steps;
  assert.deepEqual(steps[0].skills, ["Plain words", "Tests with every change"]);
  assert.equal(steps[0].text, "Make the page.");
  assert.equal(F.skillLine([]), "");
  assert.equal(F.skillLine(["a", "b", "c", "d", "e", "f"]), "> Skill · a · b · c · d · e");
  assert.deepEqual(F.skillsOfBody("Words.\n\n> Skill · Plain words\n> Skill · Tests with every change"), ["Plain words"]);
});

test("an unsent Ask keeps its Skill line, apart from its words", async t => {
  const f = fixture(t);
  const saved = await f.service.saveUnsent(f.project, { text:"Do this later.", skills:["plain-words"] });
  const step = f.doc(saved.slug).steps.find(F.isUnsent);
  assert.deepEqual(step.skills, ["Plain words"]);
  assert.equal(step.text, "Do this later.");
});

test("the saved Skills: PenEcho's own, the person's, and what stays removed", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const list = Skills.createSkills({ directory:dir });
  assert.ok(list.all().length >= 4);
  assert.ok(list.byName("plain words"));
  assert.equal(list.alwaysOn().length, 0);
  const mine = list.create({ name:"Brand voice", text:"Sound like us.", always:true });
  assert.equal(list.view(mine).always, true);
  assert.equal(list.alwaysOn().length, 1);
  assert.throws(() => list.create({ name:"brand voice", text:"x" }), { code:"NAME_TAKEN" });
  assert.throws(() => list.create({ name:"No text" }), { code:"NO_TEXT" });
  assert.equal(list.resolve(["plain-words", "Brand voice", "gone", "plain-words", "tests", "sources", "follow"]).length, 5);
  assert.equal(list.line(["Brand voice", "plain-words"]), "> Skill · Brand voice · Plain words");
  assert.equal(list.remove("plain-words"), true);
  list.update("tests", { text:"Mine now." });
  // A new PenEcho reads the same file: the removed one stays removed, the changed one stays changed.
  const again = Skills.createSkills({ directory:dir });
  assert.equal(again.get("plain-words"), null);
  assert.equal(again.get("tests").text, "Mine now.");
  assert.equal(again.view(again.get("tests")).changed, true);
  assert.equal(again.missing(), 1);
  again.restore();
  assert.ok(again.get("plain-words"));
  assert.notEqual(again.get("tests").text, "Mine now.");
  assert.ok(again.byName("Brand voice").always);
  again.count(["plain-words"]); again.count(["plain-words"]);
  assert.equal(again.get("plain-words").uses, 2);
});

test("a picked Skill and an always-on Skill go to the Work once, and uses count", async t => {
  const f = fixture(t), { service, project } = f;
  const picked = service.skills.get("debug-a-problem");
  const always = service.skills.create({ name:"Always", text:"Do the always thing.", always:true });
  f.plans.push({ result:"Done." });
  const { slug } = await service.request(project, { text:"Build it.", topic:"new", agent:"fake", skills:[picked.id, picked.id, always.id] });
  await until(() => f.calls.length === 1, "the Work");
  await f.rest(slug);
  const prompt = f.calls[0].prompt();
  assert.match(prompt, /PenEcho has Skills for this work: follow them in everything you do here\./);
  assert.equal((prompt.match(/<skill name="Debug a problem">/g) || []).length, 1);
  assert.equal((prompt.match(/<skill name="Always">/g) || []).length, 1);
  assert.match(prompt, /smallest reliable reproduction/);
  assert.doesNotMatch(prompt, /<skill name="Research a question">/);
  assert.match(prompt, /Do the always thing\./);
  assert.deepEqual([service.skills.get(picked.id).uses, service.skills.get(always.id).uses], [1, 1]);
});

test("a deleted picked Skill is skipped; a renamed or changed one is sent again to the same conversation", async t => {
  const f = fixture(t), { service, project } = f;
  const skill = service.skills.create({ name:"Mine", text:"First words." });
  const gone = service.skills.create({ name:"Gone", text:"Never sent." });
  f.plans.push({ result:"One." });
  const first = await service.request(project, { text:"First.", topic:"new", agent:"fake", skills:[skill.id, gone.id] });
  await until(() => f.calls.length === 1, "the first Work");
  await f.rest(first.slug);
  service.skills.remove(gone.id);
  f.plans.push({ result:"Two." });
  await service.request(project, { text:"Second.", topic:first.slug, agent:"fake", skills:[skill.id, gone.id] });
  await until(() => f.calls.length === 2, "the second Work");
  await f.rest(first.slug);
  assert.doesNotMatch(f.calls[1].prompt(), /<skill name="Mine">/, "the same text in the same conversation is not sent again");
  assert.doesNotMatch(f.calls[1].prompt(), /Never sent\./);
  service.skills.update(skill.id, { text:"Second words." });
  f.plans.push({ result:"Three." });
  await service.request(project, { text:"Third.", topic:first.slug, agent:"fake", skills:[skill.id] });
  await until(() => f.calls.length === 3, "the third Work");
  await f.rest(first.slug);
  assert.match(f.calls[2].prompt(), /<skill name="Mine">\nSecond words\.\n<\/skill>/);
  // The record survives a restart of PenEcho: it is in sessions.json.
  assert.match(fs.readFileSync(path.join(f.directory, "sessions.json"), "utf8"), /skillsSent/);
  // Changed text counts as put in a prompt; the unchanged second Work did not count.
  assert.equal(service.skills.get(skill.id).uses, 2);
});

test("a scheduled run gets the always-on Skills and not the picked ones", async t => {
  const f = fixture(t), { service, project } = f;
  service.skills.create({ name:"Always", text:"Always read this.", always:true });
  const picked = service.skills.create({ name:"Picked", text:"Only when picked." });
  const { slug } = await service.createTopic(project, { text:"Run by itself.", agent:"fake", start:false, skills:[picked.id] });
  const step = f.doc(slug).steps.find(s => F.AGENT_LIKE(s) && !s.done);
  service.scheduledSteps.add(`${service.key(project, slug)}:${step.id}`);
  f.plans.push({ result:"Done." });
  await service.begin(project, slug);
  await until(() => f.calls.length === 1, "the scheduled Work");
  await f.rest(slug);
  const prompt = f.calls[0].prompt();
  assert.match(prompt, /<skill name="Always">/);
  assert.doesNotMatch(prompt, /Only when picked\./);
});

test("a Challenger's own Work is not told the Skills", async t => {
  const f = fixture(t), { service, project } = f;
  service.skills.create({ name:"Always", text:"Always read this.", always:true });
  f.plans.push({ result:"Built it." }, { result:"Challenge: nothing to fix" });
  const { slug } = await service.request(project, { text:"Build the page.", topic:"new", agent:"fake", challengers:["screen-walkthrough"] });
  await until(() => f.calls.length === 2, "the Challenger");
  await f.rest(slug);
  assert.match(f.calls[0].prompt(), /<skill name="Always">/);
  assert.doesNotMatch(f.calls[1].prompt(), /<skill name="Always">/);
});

test("the agent-help copy names Challengers and Skills, and an old copy is replaced", t => {
  const AgentHelp = require("../../modules/projects/agent-help.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "line-help-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  fs.writeFileSync(path.join(dir, "agent-help.md"), "# Old help\n\n## Schedules (runs at set times)\n");
  assert.equal(AgentHelp.install(dir, { embeddedBrowser:true }), true);
  const text = fs.readFileSync(path.join(dir, "agent-help.md"), "utf8");
  assert.match(text, /## Challengers \(a saved second pair of eyes\)/);
  assert.match(text, /## Skills \(the words an agent is told\)/);
  assert.match(text, /\$PENECHO_CHALLENGER_URL/);
  assert.match(text, /\$PENECHO_SKILL_URL/);
  assert.match(text, /\+ → Challenger/);
  assert.match(text, /\+ → Skill/);
});

test("Skills carry curated EN/ZH keywords, normalize custom keywords, upgrade cleanly, and restore defaults", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-kw-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  // Every built-in Skill ships with both English and Chinese keywords.
  for (const b of Skills.BUILT_IN) {
    assert.ok(Array.isArray(b.keywords) && b.keywords.length >= 4, `${b.id} has keywords`);
    assert.ok(b.keywords.some(k => /[a-z]/i.test(k)), `${b.id} has English keywords`);
    assert.ok(b.keywords.some(k => /[\u4e00-\u9fff]/.test(k)), `${b.id} has Chinese keywords`);
  }
  // Legacy skills.json without keywords upgrades built-ins to curated defaults.
  fs.writeFileSync(path.join(dir, "skills.json"), JSON.stringify({
    skills:[{ id:"debug-a-problem", builtIn:"debug-a-problem", name:"Debug a problem", text:Skills.BUILT_IN.find(b => b.id === "debug-a-problem").text, always:false, uses:1 }],
    known:Skills.BUILT_IN.map(b => b.id),
  }));
  const list = Skills.createSkills({ directory:dir });
  const dbgView = list.view(list.get("debug-a-problem"));
  assert.ok(dbgView.keywords.includes("crash") && dbgView.keywords.includes("崩溃"));
  assert.equal(dbgView.changed, false);
  // Explicit empty keywords array is preserved across reload and marks built-in as changed until restored.
  list.update("debug-a-problem", { keywords:[] });
  const reloaded = Skills.createSkills({ directory:dir });
  assert.deepEqual(reloaded.view(reloaded.get("debug-a-problem")).keywords, []);
  assert.equal(reloaded.view(reloaded.get("debug-a-problem")).changed, true);
  reloaded.restore();
  assert.ok(reloaded.view(reloaded.get("debug-a-problem")).keywords.includes("crash"));
  assert.equal(reloaded.view(reloaded.get("debug-a-problem")).changed, false);
  // Custom Skill accepts comma/Chinese-comma string or array, deduplicates case-insensitively, caps at 30.
  const custom = reloaded.create({ name:"Grill me", text:"Ask sharp questions.", keywords:"grill me，Grill Me、 edge cases ; 先问我\n追问" });
  assert.deepEqual(reloaded.view(custom).keywords, ["grill me", "edge cases", "先问我", "追问"]);
  const many = Array.from({ length:40 }, (_, i) => `kw${i}`);
  const capped = reloaded.update(custom.id, { keywords:many });
  assert.equal(reloaded.view(capped).keywords.length, 30);
});

test("test-a-web-app names $PENECHO_BROWSER_HELPER and auto-upgrades untouched prior shipped copies", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-web-app-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const builtIn = Skills.BUILT_IN.find(b => b.id === "test-a-web-app");
  assert.ok(builtIn, "test-a-web-app built-in exists");
  assert.match(builtIn.text, /\$PENECHO_BROWSER_HELPER/);
  // An untouched saved copy holding the previous shipped wording upgrades cleanly without marking changed.
  const prevText = [
    "Turn the requested behavior into concrete browser scenarios: starting state, user action, and visible outcome.",
    "Open the running page in headless browser tooling at desktop and phone widths, click through primary controls, check for zero console/page errors, and inspect rendered screenshots.",
    "Report the exact scenarios verified and any state you could not reach.",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "skills.json"), JSON.stringify({
    skills:[{ id:"test-a-web-app", builtIn:"test-a-web-app", name:"Test a web app", text:prevText, always:false, uses:3 }],
    known:Skills.BUILT_IN.map(b => b.id),
  }));
  const list = Skills.createSkills({ directory:dir });
  const upgraded = list.get("test-a-web-app");
  assert.match(upgraded.text, /\$PENECHO_BROWSER_HELPER/);
  assert.equal(list.view(upgraded).changed, false);
});
