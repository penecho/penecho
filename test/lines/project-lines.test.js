"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, before, after } = require("node:test");
const F = require("../../modules/projects/format.js");
const { Service, buildPrompt, buildAsk, buildInstructions, followUpPrompt } = require("../../modules/lines/service.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createAgentPresets } = require("../../modules/agents/agent-presets.js");
const { createProjectLines, zip } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-lines-test-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label = "condition", ms = 8000) {
  const start = Date.now();
  for (;;) { const value = await check(); if (value) return value; if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`); await wait(25); }
}
const gitIn = (cwd, ...args) => execFileSync("git", args, { cwd, encoding:"utf8", stdio:["ignore", "pipe", "pipe"] }).trim();
let counter = 0;
function repo() {
  const dir = path.join(temp, `code-${++counter}`);
  fs.mkdirSync(dir, { recursive:true });
  gitIn(dir, "init", "-q", "-b", "main");
  gitIn(dir, "config", "user.name", "Test"); gitIn(dir, "config", "user.email", "test@example.com");
  fs.writeFileSync(path.join(dir, "README.md"), "hello\n");
  gitIn(dir, "add", "-A"); gitIn(dir, "commit", "-q", "-m", "first");
  return dir;
}
// A stand-in agent. From the outside it behaves like Claude Code: prompt on stdin, JSON lines on stdout, can resume a conversation.
const agentScript = path.join(temp, "agent.js");
fs.writeFileSync(agentScript, `
const fs = require("fs"), cp = require("child_process");
const say = o => console.log(JSON.stringify(o));
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const resume = (process.argv.find(a => a.startsWith("--resume=")) || "").slice(9);
  fs.writeFileSync(process.env.PROMPT_LOG, prompt);
  fs.appendFileSync(process.env.PROMPT_LOG + ".runs", JSON.stringify({ resume, prompt, cwd:process.cwd() }) + "\\n");
  const mode = fs.existsSync(process.env.MODE_FILE) ? fs.readFileSync(process.env.MODE_FILE, "utf8").trim() : "";
  if (mode === "gone" && resume) { console.error("No conversation found with session ID: " + resume); process.exit(1); }
  if (mode === "fail") { console.error("tests are red"); process.exit(3); }
  say({ type:"system", subtype:"init", session_id:"session-1" });
  if (mode === "grill-options") {
    const answered = prompt.includes("Which plan should come first?: Monthly only");
    const question = answered ? "What is the launch date?" : "Which plan should come first?";
    const options = answered ? "" : " | Monthly only | Annual only";
    const example = '<!-- penecho: ask="Question? | Option A | Option B" -->';
    const text = prompt.includes("Next Tuesday") ? "Finished the work."
      : question + (prompt.includes(example) && prompt.includes("Grill question") ? '\\n\\n<!-- penecho: ask="' + question + options + '" -->' : "");
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } });
    say({ type:"result", subtype:"success", is_error:false, result:text, session_id:"session-1" });
    return;
  }
  say({ type:"assistant", message:{ content:[{ type:"text", text:"Looking at it." }, { type:"tool_use", id:"t1", name:"Bash", input:{ command:"npm test" } }] } });
  say({ type:"user", message:{ content:[{ type:"tool_result", tool_use_id:"t1", content:"3 passing" }] } });
  if (mode === "diagram" || mode === "bad-diagram") {
    const docs = process.env.PENECHO_DOCS_FOLDER, seen = fs.readdirSync(docs + "/lines").filter(f => f.endsWith(".md")).pop().replace(".md", ""), dir = docs + "/files/" + seen;
    fs.mkdirSync(dir, { recursive:true });
    const good = { type:"architecture", title:"The map", nodes:[{ id:"a", label:"A", type:"frontend" }, { id:"b", label:"B", type:"backend" }], edges:[{ from:"a", to:"b" }] };
    fs.writeFileSync(dir + "/map.diagram.json", JSON.stringify(mode === "bad-diagram" && !/could not use/.test(prompt) ? { type:"architecture", title:"Broken" } : good));
  }
  // Asked to merge, it merges where the note says the target is, the way a real agent would.
  const merge = prompt.match(/Merge (?:the whole branch \`(.+?)\`|only the changes of the Topic .+?) into \`(.+?)\`/);
  if (merge && mode !== "no-merge") {
    const into = merge[2], via = (prompt.match(/new branch \`(.+?)\`/) || [])[1], held = (prompt.match(/is checked out in (.+?)\\. Merge there/) || [])[1], add = (prompt.match(/git worktree add (.+?) /) || [])[1];
    const dir = held || add, from = merge[1] || cp.execSync("git rev-parse --abbrev-ref HEAD", { encoding:"utf8" }).trim();
    if (add) cp.execSync("git worktree add -q " + JSON.stringify(add) + " " + into, { stdio:"ignore" });
    if (via) cp.execSync("git branch " + via + " " + from, { cwd:dir, stdio:"ignore" });
    cp.execSync("git merge -q --no-ff -m merged " + (via || from), { cwd:dir, stdio:"ignore" });
  }
  else if (/clickable prototype/.test(prompt)) { const dir = prompt.match(/Project docs: (.+)\\.\\n/)[1]; const slug = prompt.match(/lines\\/(.+?)\\.md/)[1]; fs.mkdirSync(dir + "/files/" + slug, { recursive:true }); fs.writeFileSync(dir + "/files/" + slug + "/prototype.html", "<h1>x</h1>"); }
  else if (/grill the person/.test(prompt) || mode === "no-change" || mode === "no-merge") { /* Nothing changes yet. */ }
  else if (mode === "no-commit") fs.appendFileSync("left-over.txt", "x\\n");
  else if (mode === "own-branch" && !resume) {
    // It makes a branch and a folder of its own, the way an agent's worktree tool does.
    const dir = process.cwd() + "-own", command = "git worktree add -q -b agent/own " + JSON.stringify(dir);
    say({ type:"assistant", message:{ content:[{ type:"tool_use", id:"t2", name:"Bash", input:{ command } }] } });
    cp.execSync(command, { stdio:"ignore" });
    say({ type:"user", message:{ content:[{ type:"tool_result", tool_use_id:"t2", content:"" }] } });
    fs.writeFileSync(dir + "/own.txt", "own\\n");
    cp.execSync("git add -A && git commit -q -m own", { cwd:dir, stdio:"ignore" });
  }
  else if (mode === "own-branch") { /* Carrying on: nothing more to make. */ }
  else if (fs.existsSync(".git")) { fs.appendFileSync(process.env.CHANGE_FILE || "change.txt", "change\\n"); cp.execSync("git add -A && git commit -q -m change", { stdio:"ignore" }); }
  const finish = () => { say({ type:"assistant", message:{ content:[{ type:"text", text:"Finished the work.\\n\\nAll tests pass." }] } }); say({ type:"result", subtype:"success", is_error:false, result:"Finished the work.", session_id:"session-1" }); process.exit(0); };
  if (mode === "slow") setTimeout(finish, 200); else finish();
});
`);
const modeFile = path.join(temp, "mode");
const promptLog = path.join(temp, "prompt.txt");
function fakeAgents() {
  return createAgents({ env:{ PATH:"" }, extra:{ fake:{ name:"Fake", mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }), command:(launch, { workdir, resume }) => ({ command:launch.command, args:[...launch.prefixArgs, ...(resume ? [`--resume=${resume}`] : [])], cwd:workdir, stdin:true }) } } });
}
process.env.MODE_FILE = modeFile; process.env.PROMPT_LOG = promptLog;
function setup(options = {}) {
  const directory = path.join(temp, `state-${++counter}`), home = options.home || options.conversations?.home || path.join(temp, `home-${counter}`);
  fs.mkdirSync(directory, { recursive:true }); fs.mkdirSync(home, { recursive:true });
  const service = new Service({ directory, home, agents:options.agents || fakeAgents(), autoWatch:false, ...(options.router ? { router:options.router } : {}), ...(options.clipboard ? { clipboard:options.clipboard } : {}), ...(options.clipboardFiles ? { clipboardFiles:options.clipboardFiles } : {}), ...(options.conversations ? { conversations:options.conversations } : {}) });
  const docs = path.join(temp, `docs-${++counter}`), code = options.noCode ? null : repo();
  const project = service.store.create({ name:options.name || "Demo", docsPath:docs, codePath:code });
  project.defaultAgent = "fake";
  return { service, project, docs, code, home };
}
const tasksOf = (s, p, slug) => F.parseLine(s.readDoc(p, slug));
const settled = (s, p, slug, ...states) => until(() => !s.runs.size && states.includes(tasksOf(s, p, slug).status) && tasksOf(s, p, slug), `status ${states}`);
// Merge starts a new line with an Ask, Not sent. Running it is the same click as for any other Ask.
const mergeAndRun = async (s, p, slug, body = {}) => { const asked = await s.act(p, slug, "merge", body); await s.act(p, asked.slug, "run-unsent", { step:asked.step }); return asked; };
function clearMode() { try { fs.unlinkSync(modeFile); } catch { /* Not set. */ } }

test("front matter edits keep everything else in the file", () => {
  const md = "---\nstatus: working\nnote: keep me\n---\n\n# Title\n\nBody.\n";
  const next = F.setFront(md, { status:"ready", why:"x" });
  assert.match(next, /status: ready/); assert.match(next, /note: keep me/); assert.match(next, /why: x/); assert.match(next, /Body\./);
  assert.doesNotMatch(F.setFront(next, { why:null }), /why:/);
});
test("a Topic written by hand or by any agent parses the same way", () => {
  const doc = F.parseLine(`---
status: working
who: @codex
branch: feature/x
---

# Something

## Questions for you

**Which one?** (@codex)

- [ ] Option A
- [x] Option B

## Handoffs between agents

> @opus to @codex: Build from the spec.

## Ask · 2026-11-05 09:12 · Claude desktop

First line

Second paragraph of the same words

![a](../files/x/a.png)

## [x] Work 1 · @opus · 26 min

Agreed what to do.

![picture](../files/x/b.png)

[Details](something/work-1.md)

## [x] Review · @opus · 3 min

## Ask

Typed by hand with no time

## [ ] Work 2 · @codex

## [ ] Merge · @you
`);
  assert.equal(doc.isLine, true);
  assert.equal(doc.status, "working");
  assert.equal(doc.title, "Something");
  assert.deepEqual(doc.steps.map(s => s.id), ["ask-1", "work-1", "review", "ask-2", "work-2", "merge"]);
  assert.deepEqual(doc.steps.map(s => s.done), [true, true, true, true, false, false]);
  assert.equal(doc.steps[0].text, "First line\n\nSecond paragraph of the same words", "every paragraph stays in the one message");
  assert.equal(doc.steps[0].when, "2026-11-05 09:12"); assert.equal(doc.steps[0].via, "Claude desktop");
  assert.equal(doc.steps[1].took, "26 min"); assert.equal(doc.steps[1].who, "opus"); assert.equal(doc.steps[1].out, "Agreed what to do.");
  assert.deepEqual(doc.steps[1].pictures.map(p => p.name), ["picture"]);
  assert.deepEqual(doc.steps[1].files, [], "the link to its detail file is not one of its files");
  assert.equal(doc.questions[0].ticked, "Option B");
  assert.equal(doc.handoffs[0].to, "codex");
  assert.equal(doc.words, "First line\n\nSecond paragraph of the same words");
});

test("a new project is a real folder, and nonempty docs cannot be adopted by Create", () => {
  const { service, project, docs } = setup({ noCode:true });
  assert.ok(fs.existsSync(path.join(docs, "MEMORY.md")));
  assert.ok(fs.statSync(path.join(docs, "lines")).isDirectory());
  service.sync(project);
  assert.match(fs.readFileSync(path.join(docs, "README.md"), "utf8"), /Start here/);
  const other = path.join(temp, "existing-docs");
  fs.mkdirSync(other); fs.writeFileSync(path.join(other, "MEMORY.md"), "Mine\n");
  assert.throws(() => service.store.create({ name:"Existing", docsPath:other }), { code:"FOLDER_NOT_EMPTY" });
  assert.equal(fs.readFileSync(path.join(other, "MEMORY.md"), "utf8"), "Mine\n");
});
test("paths cannot leave the docs folder, even through a link", () => {
  const { service, project, docs } = setup({ noCode:true });
  for (const bad of ["../secret", "/etc/passwd", "a/../../b", "", "x\0y"]) assert.throws(() => service.store.resolve(project, bad), /docs folder/);
  const outside = path.join(temp, "outside"); fs.mkdirSync(outside, { recursive:true }); fs.writeFileSync(path.join(outside, "secret.txt"), "no");
  fs.symlinkSync(outside, path.join(docs, "link"));
  assert.throws(() => service.store.readText(project, "link/secret.txt"), /leaves the docs folder/);
  assert.equal(service.store.walk(project).some(f => f.path.startsWith("link")), false);
  assert.throws(() => service.store.writeText(project, "script.sh", "x"), /Markdown/);
});
test("editing a file keeps the earlier version, and a stale edit is refused", () => {
  const { service, project, docs } = setup({ noCode:true });
  const first = service.store.writeText(project, "lines/a.md", "# One\n");
  service.store.writeText(project, "lines/a.md", "# Two\n", { history:true, baseHash:first.hash });
  assert.equal(fs.readdirSync(path.join(docs, ".history")).length, 1);
  assert.throws(() => service.store.writeText(project, "lines/a.md", "# Three\n", { baseHash:first.hash }), e => e.status === 409 && e.current === "# Two\n");
});

test("Git instructions scope explicit approval to the requested action, repository and changes", () => {
  const step = { kind:"work" };
  for (const branch of ["", "feature"]) {
    const ctx = { project:"Demo", docs:"/docs", slug:"release", code:true, git:true, branch, agent:"codex", compact:true,
      words:"You can push to penecho_cloud, not the public repository.", files:[], said:[] };
    for (const prompt of [buildInstructions(ctx, step), buildPrompt({ ...ctx, words:"Fix it" }, step)]) {
      const rule = prompt.split("\n").find(line => line.startsWith("Your current directory"));
      assert.doesNotMatch(rule, /Do not merge or push/);
      assert.match(rule, /Merge or push only .*explicitly authorizes that action, repository and changes for this task/);
    }
    assert.match(buildInstructions({ ...ctx, merging:true }, step), /Merge only as the person asked, and do not push/);
  }
});

test("Git follow-ups replace sessions that still carry the old unconditional ban", async t => {
  clearMode();
  const { service, project } = setup();
  t.after(() => service.close());
  const { slug } = await service.createTopic(project, { text:"Prepare the Cloud change." });
  await settled(service, project, slug, "ready", "done");
  const sessions = Object.values(service.sessions[service.key(project, slug)]);
  assert.ok(sessions.length);
  for (const saved of sessions) saved.policyVersion = 1;
  await service.request(project, { topic:slug, text:"You can push to penecho_cloud GitHub.", taskMode:"continue" });
  await settled(service, project, slug, "ready", "done");
  const lastRun = () => JSON.parse(fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").pop());
  const run = lastRun();
  assert.equal(run.resume, "");
  assert.match(run.prompt, /You can push to penecho_cloud GitHub/);
  assert.match(run.prompt, /Prepare the Cloud change/);
  assert.match(run.prompt, /Merge or push only/);
  await service.request(project, { topic:slug, text:"Show the status.", taskMode:"continue" });
  await settled(service, project, slug, "ready", "done");
  assert.equal(lastRun().resume, "session-1", "the refreshed session is reused");
});

test("with no branch chosen, a code request works in your folder on its branch, so its change is there at once", async () => {
  clearMode();
  const { service, project, code } = setup();
  const { slug } = await service.createTopic(project, { text:"Add a change file." });
  assert.ok(!tasksOf(service, project, slug).front.branch, "no branch of its own");
  const done = await settled(service, project, slug, "ready", "done");
  assert.ok(!done.front.branch);
  assert.equal(fs.realpathSync(JSON.parse(fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").pop()).cwd), fs.realpathSync(code), "it ran in your folder");
  assert.equal(gitIn(code, "branch", "--list", "penecho/*"), "", "and PenEcho made no branch");
  assert.equal(gitIn(code, "symbolic-ref", "--short", "HEAD"), "main");
  service.close();
});
test("a code request is one agent run on its own branch, and nothing merges unless you do it", async () => {
  clearMode();
  const { service, project, docs, code } = setup();
  const before = gitIn(code, "rev-parse", "HEAD");
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Add a change file." });
  assert.match(fs.readFileSync(path.join(docs, `lines/${slug}.md`), "utf8"), /Add a change file\./);
  const tasks = await settled(service, project, slug, "ready");
  assert.deepEqual(tasks.steps.map(s => [s.kind, s.done]), [["ask", true], ["work", true]], "merging is not a step");
  assert.equal(fs.existsSync(path.join(docs, `lines/${slug}.tasks.md`)), false, "one Topic is one file");
  assert.match(fs.readFileSync(path.join(docs, `works/${slug}/work-1.md`), "utf8"), /## Result[\s\S]*Finished the work\.[\s\S]*All tests pass\.[\s\S]*## Changes[\s\S]*change\.txt[\s\S]*## How it was done[\s\S]*Ran `npm test`/, "the work's own file has the whole of it");
  assert.match(fs.readFileSync(path.join(docs, `lines/${slug}.md`), "utf8"), /## \[x\] Work 1 · @fake · \d+ min\n\nFinished the work\.\n\n\[Details\]\(.+\/work-1\.md\)/, "and the Topic says what came of it in a few words");
  assert.doesNotMatch(fs.readFileSync(path.join(docs, `lines/${slug}.md`), "utf8"), /All tests pass/);
  assert.equal(tasks.status, "ready");
  assert.equal(fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").pop().includes('"resume":""'), true);
  assert.equal(gitIn(code, "rev-parse", "HEAD"), before, "main does not move until you merge");
  assert.equal(fs.existsSync(path.join(code, "change.txt")), false, "your checkout is untouched");
  const prompt = fs.readFileSync(promptLog, "utf8");
  assert.match(prompt, /<request>\nAdd a change file\.\n<\/request>/); assert.match(prompt, /MEMORY\.md/); assert.match(prompt, /way you normally would/); assert.doesNotMatch(prompt, /one step|Self-review/);
  const line = service.stateOf(project).lines[0];
  assert.equal(line.stations.at(-1).kind, "work");
  assert.match(line.result.text, /Finished the work/);
  assert.match(fs.readFileSync(path.join(docs, "README.md"), "utf8"), /## Finished, not merged/);
  await until(async () => { service.stateOf(project); return service.gitCache.get(`${project.id}/${slug}`)?.diff?.files === 1; }, "diff stat");
  const asked = await service.act(project, slug, "merge", { ink:{ d:"M1,1L5,5Z", w:10, h:10 } });
  assert.equal(asked.into, "main");
  assert.notEqual(asked.slug, slug, "Merge starts a new line");
  const mergeLine = tasksOf(service, project, asked.slug), unsent = mergeLine.steps.find(s => s.id === asked.step);
  assert.deepEqual(mergeLine.steps.map(s => s.id), [asked.step], "whose only step is the merge Ask");
  assert.equal(mergeLine.front.branch, tasksOf(service, project, slug).front.branch, "on the branch it merges");
  assert.equal(mergeLine.front["merge of"], slug);
  assert.ok(F.isUnsent(unsent), "Merge writes a normal Ask, Not sent, and nothing runs yet");
  assert.match(unsent.text, /Merge the whole branch `.+` into `main`\.[\s\S]*Never throw work away/, "its words are the whole merge, so pasting it works too");
  assert.equal(service.runs.size, 0);
  assert.equal(tasksOf(service, project, slug).steps.length, 2, "the Topic itself gets nothing new");
  await service.act(project, asked.slug, "run-unsent", { step:asked.step });
  await settled(service, project, asked.slug, "done");
  const landed = await settled(service, project, slug, "done");
  const run = fs.readFileSync(promptLog, "utf8");
  assert.match(run, /Merge the whole branch `.+` into `main`\./, "the agent hears what you chose");
  assert.equal(fs.realpathSync(run.match(/`main` is checked out in (.+?)\. Merge there/)[1]), fs.realpathSync(code), "and where to merge");
  assert.match(run, /Never throw work away[\s\S]*uncommitted edits never stop the merge[\s\S]*git merge --autostash[\s\S]*Do not push/);
  assert.doesNotMatch(run, /stop to ask\. Edits in files/, "your own edits are no reason to stop");
  assert.ok(fs.existsSync(path.join(code, "change.txt")), "the agent's merge is real");
  assert.deepEqual(landed.steps.map(s => s.kind), ["ask", "work", "merge"], "the Topic says Merged");
  assert.deepEqual(tasksOf(service, project, asked.slug).steps.map(s => s.kind), ["ask", "work", "merge"], "the merge line holds the merge Ask and its Work, then Merged");
  assert.equal(landed.front.commit, gitIn(code, "rev-parse", "--short", "HEAD"), "the commit is the one Git shows");
  assert.equal(landed.front["merge into"], undefined, "nothing is left waiting");
  assert.equal(fs.existsSync(service.worktreeFor(project, slug)), false, "the worktree is cleaned up");
  // Merged work is listed in the README, not in MEMORY.md, which keeps only what every agent should know.
  assert.doesNotMatch(fs.readFileSync(path.join(docs, "MEMORY.md"), "utf8"), new RegExp(landed.front.commit));
  // Merged, the line stays active (never auto-archived) until archived manually.
  assert.match(fs.readFileSync(path.join(docs, "files", slug, "merge-arrow.svg"), "utf8"), /M1,1L5,5Z/);
  assert.ok(fs.existsSync(path.join(docs, "lines", `${slug}.md`)));
  assert.equal(fs.existsSync(path.join(docs, "archive", "lines", `${slug}.md`)), false);
  await until(() => /## Landed/.test(fs.readFileSync(path.join(docs, "README.md"), "utf8")), "README to say Landed");
  await service.act(project, slug, "close");
  assert.match(fs.readFileSync(path.join(docs, "archive", "files", slug, "merge-arrow.svg"), "utf8"), /M1,1L5,5Z/);
  assert.ok(fs.existsSync(path.join(docs, "archive", "lines", `${slug}.md`)));
  service.close();
});
test("your own edits never stop the Merge click, and an agent that did not merge leaves the Topic not merged", async () => {
  clearMode();
  const { service, project, code } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Change something.", kinds:["ask", "work", "merge"] });
  await settled(service, project, slug, "ready");
  fs.writeFileSync(path.join(code, "README.md"), "my own edit\n");
  const head = gitIn(code, "rev-parse", "HEAD");
  fs.writeFileSync(modeFile, "no-merge");
  const asked = await mergeAndRun(service, project, slug);
  assert.equal((await settled(service, project, asked.slug, "ready")).front.why, "Not merged into main yet");
  const after = await settled(service, project, slug, "ready");
  assert.equal(gitIn(code, "rev-parse", "HEAD"), head, "PenEcho changed nothing in your folder");
  assert.equal(fs.readFileSync(path.join(code, "README.md"), "utf8"), "my own edit\n", "and your edit is still there");
  // Merged by hand later, it is still seen without auto-archiving.
  gitIn(code, "stash", "-q"); gitIn(code, "merge", "-q", "--no-ff", "-m", "by hand", after.front.branch); gitIn(code, "stash", "pop", "-q");
  await service.watchAll();
  assert.equal(tasksOf(service, project, slug).status, "done");
  assert.ok(tasksOf(service, project, slug).front.commit);
  assert.equal(tasksOf(service, project, asked.slug).status, "done");
  assert.ok(tasksOf(service, project, asked.slug).front.commit);
  clearMode(); service.close();
});
test("Merge is refused while the agent is still working", async () => {
  fs.writeFileSync(modeFile, "slow");
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Change something.", kinds:["ask", "work"] });
  await until(() => service.runs.size, "the run");
  await assert.rejects(service.act(project, slug, "merge", {}), e => e.code === "NOT_READY");
  await settled(service, project, slug, "ready");
  clearMode(); service.close();
});
test("what an agent leaves uncommitted is committed when it finishes, in its words", async () => {
  fs.writeFileSync(modeFile, "no-commit");
  const { service, project, code } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Add the left over file.", kinds:["ask", "work", "merge"] });
  await settled(service, project, slug, "ready");
  const branch = tasksOf(service, project, slug).front.branch;
  assert.match(gitIn(code, "show", "--stat", "--format=%s", branch), /Finished the work\..*left-over\.txt/s);
  clearMode(); service.close();
});
test("a prototype waits for you, then the work carries on by itself", async () => {
  clearMode();
  const { service, project, docs } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Redesign it. Show me first.", kinds:["ask", "prototype", "work"] });
  const tasks = await settled(service, project, slug, "waiting");
  assert.equal(tasks.front.why, "You asked to see this first");
  assert.equal(tasks.steps[1].done, false, "the prototype stays current until you approve it");
  assert.ok(fs.existsSync(path.join(docs, "files", slug, "prototype.html")));
  assert.match(fs.readFileSync(promptLog, "utf8"), /ask which one to use with Grill/);
  await service.act(project, slug, "approve");
  const after = await settled(service, project, slug, "ready");
  assert.deepEqual(after.steps.map(s => s.done), [true, true, true], "approving does not skip the work");
  assert.match(fs.readFileSync(promptLog, "utf8"), /approved the prototype/);
  service.close();
});
test("a normal Work gives an interview request Grill options and passes the answer back", async t => {
  fs.writeFileSync(modeFile, "grill-options");
  const { service, project } = setup({ noCode:true });
  t.after(() => { clearMode(); service.close(); });
  const text = "This is a test. Ask me questions about the billing change.";
  const { slug } = await service.createTopic(project, { text, kinds:["ask", "work"] });
  const tasks = await settled(service, project, slug, "done", "waiting");
  assert.deepEqual(tasks.steps.map(s => s.kind), ["ask", "work"]);
  const prompt = fs.readFileSync(promptLog, "utf8");
  assert.match(prompt, /Grill question/);
  assert.match(prompt, /whenever you ask the person to reply, including during a requested interview/);
  assert.equal(tasks.status, "waiting");
  const line = service.stateOf(project).lines.find(l => l.slug === slug);
  const [q] = line.questions;
  assert.deepEqual([q.text, q.options], ["Which plan should come first?", ["Monthly only", "Annual only"]]);
  await service.answer(project, slug, q.id, q.options[0], { stepId:"work-1" });
  const followUp = await settled(service, project, slug, "waiting");
  assert.equal(followUp.front.why, "What is the launch date?");
  const lastRun = () => JSON.parse(fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").pop());
  const second = lastRun();
  assert.equal(second.resume, "session-1");
  assert.match(second.prompt, /Which plan should come first\?: Monthly only/);
  assert.match(second.prompt, /Grill question/);
  await service.answer(project, slug, "__waiting__", "", { note:"Next Tuesday", stepId:"work-2" });
  await settled(service, project, slug, "done");
  assert.match(lastRun().prompt, /Next Tuesday/);
});
test("grill me asks first, your answer goes back to the same conversation, and go ahead starts the work", async t => {
  fs.writeFileSync(modeFile, "grill-options");
  const { service, project, code } = setup();
  t.after(() => { clearMode(); service.close(); });
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Plan the billing change.", kinds:["ask", "grill", "work"] });
  let tasks = await settled(service, project, slug, "waiting");
  assert.equal(tasks.front.why, "Which plan should come first?");
  const prompt = fs.readFileSync(promptLog, "utf8");
  assert.match(prompt, /grill the person/);
  assert.match(prompt, /Ask one question at a time/);
  assert.doesNotMatch(prompt, /unticked checkboxes/);
  assert.match(prompt, /Grill question/);
  const [q] = service.stateOf(project).lines.find(l => l.slug === slug).questions;
  assert.deepEqual(q.options, ["Monthly only", "Annual only"]);
  clearMode();
  await service.answer(project, slug, q.id, q.options[0], { stepId:"grill-me" });
  tasks = await settled(service, project, slug, "waiting");
  const runs = fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").map(line => JSON.parse(line)).slice(-1)[0];
  assert.equal(runs.resume, "session-1"); assert.match(runs.prompt, /Which plan should come first\?: Monthly only/); assert.doesNotMatch(runs.prompt, /<request>/);
  assert.deepEqual(tasks.steps.map(s => s.id), ["ask-1", "grill-me", "ask-2", "grill-me-2", "work-1"], "each answer gets its own turn on the line");
  await service.act(project, slug, "approve");
  tasks = await settled(service, project, slug, "ready");
  assert.ok(tasks.steps.every(s => s.done));
  assert.match(fs.readFileSync(promptLog, "utf8"), /enough questions/);
  assert.ok(gitIn(code, "rev-list", "--count", `main..${tasks.front.branch}`) !== "0");
});
test("when the agent fails it stops at once and says why, and retrying carries on", async () => {
  fs.writeFileSync(modeFile, "fail");
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"This will fail.", kinds:["ask", "work", "merge"] });
  const tasks = await settled(service, project, slug, "stopped");
  assert.match(tasks.front.why, /tests are red/);
  assert.equal(fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").length >= 1, true);
  assert.ok(service.activityOf(project, slug, 0).rows.some(row => row.kind === "error" && /tests are red/.test(row.text)));
  clearMode();
  await service.act(project, slug, "retry");
  await settled(service, project, slug, "ready");
  service.close();
});
test("Stop greys out the work still to do; the line counts as it did before it", async () => {
  clearMode();
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Build it." });
  await settled(service, project, slug, "ready");
  fs.writeFileSync(modeFile, "slow");
  await service.act(project, slug, "feedback", { text:"Now merge it." });
  await until(() => service.runs.size, "the second work to start");
  await assert.rejects(service.act(project, slug, "pause"), { code:"BAD_ACTION" });
  clearMode();
  await service.act(project, slug, "stop");
  const doc = await settled(service, project, slug, "ready");
  const work = doc.steps.filter(s => s.kind === "work");
  assert.deepEqual(work.map(s => [s.done, s.off || ""]), [[true, ""], [true, "stopped"]]);
  assert.match(service.readDoc(project, slug), /^## \[x\] Work 2 · @fake · stopped$/m);
  const line = service.stateOf(project).lines.find(l => l.slug === slug);
  assert.deepEqual(line.stations.filter(s => s.kind === "work").map(s => [s.state, s.off]), [["done", ""], ["off", "stopped"]]);
  await wait(200);
  assert.equal(service.runs.size, 0, "a stopped work does not start again");
  await assert.rejects(service.act(project, slug, "stop"), /no Run to stop/);
  service.close();
});
test("a Work that stopped can be discarded; then the line is not stopped any more", async () => {
  fs.writeFileSync(modeFile, "fail");
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"This will fail." });
  const stopped = await settled(service, project, slug, "stopped");
  const id = stopped.steps.find(s => s.kind === "work").id;
  clearMode();
  await assert.rejects(service.act(project, slug, "discard", { step:"ask-1" }), /not on this Task/);
  await service.act(project, slug, "discard", { step:id });
  const doc = await settled(service, project, slug, "done");
  assert.equal(doc.steps.find(s => s.id === id).off, "discarded");
  const line = service.stateOf(project).lines.concat(service.stateOf(project).landed).find(l => l.slug === slug);
  assert.equal(line.stations.find(s => s.id === id).state, "off");
  await assert.rejects(service.act(project, slug, "discard", { step:id }), /Only a Run that stopped/);
  service.close();
});
test("a Work that failed can be sent again: its Ask is Not sent where it was, the Work goes to the trash, and another agent can run it", async () => {
  fs.writeFileSync(modeFile, "fail");
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"This will fail." });
  const stopped = await settled(service, project, slug, "stopped");
  const id = stopped.steps.find(s => s.kind === "work").id, detail = `works/${slug}/${id}.md`;
  clearMode();
  await assert.rejects(service.act(project, slug, "resend", { step:"ask-1" }), /not on this Task/);
  const { steps, removed } = await service.act(project, slug, "resend", { step:id });
  let doc = tasksOf(service, project, slug);
  assert.deepEqual(doc.steps.map(s => [s.kind, s.via || ""]), [["ask", "Not sent"]]);
  assert.deepEqual(steps, [doc.steps[0].id]);
  assert.match(doc.steps[0].text, /This will fail\./);
  assert.equal(doc.status, "waiting");
  assert.equal(service.store.exists(project, detail), false, "a later Work with this number must not find the old detail file");
  assert.equal(service.removedByLine(project).get(slug)[0].removed, removed);
  await wait(200);
  assert.equal(service.runs.size, 0, "an Ask given back waits for you to choose who runs it");
  await service.act(project, slug, "run-unsent", { step:steps[0], agent:"fake" });
  doc = await settled(service, project, slug, "ready");
  assert.deepEqual(doc.steps.map(s => [s.kind, s.done, s.off || ""]), [["ask", true, ""], ["work", true, ""]]);
  await assert.rejects(service.act(project, slug, "resend", { step:doc.steps[1].id }), /Only a Run that stopped/);
  service.close();
});
test("an Ask after a Work that stopped gets a new Work under it, and the stopped one stays where it ended", async () => {
  fs.writeFileSync(modeFile, "fail");
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"This will fail." });
  await settled(service, project, slug, "stopped");
  clearMode();
  await service.act(project, slug, "feedback", { text:"Try it another way." });
  const doc = await settled(service, project, slug, "done", "ready");
  assert.deepEqual(doc.steps.map(s => [s.kind, s.off || "", s.done]), [["ask", "", true], ["work", "ended", true], ["ask", "", true], ["work", "", true]]);
  assert.match(service.readDoc(project, slug), /^## \[x\] Work 1 · @fake · ended$/m);
  assert.match(service.store.readText(project, F.detailPath(slug, "work-1")).text, /## Stopped/);
  const line = service.stateOf(project).lines.concat(service.stateOf(project).landed).find(l => l.slug === slug);
  assert.deepEqual(line.stations.filter(s => s.kind === "work").map(s => [s.state, s.off]), [["off", "ended"], ["done", ""]]);
  service.close();
});
test("a request that changes no code finishes by itself, with nothing to merge and no branch left behind", async () => {
  fs.writeFileSync(modeFile, "no-change");
  const { service, project, code, docs } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"List the branches." });
  const tasks = await settled(service, project, slug, "done");
  assert.deepEqual(tasks.steps.map(s => s.kind), ["ask", "work"]);
  assert.equal(fs.existsSync(service.worktreeFor(project, slug)), false);
  assert.doesNotMatch(gitIn(code, "branch"), /penecho\//);
  assert.match(fs.readFileSync(path.join(docs, `works/${slug}/work-1.md`), "utf8"), /## Result[\s\S]*Finished the work\./, "the answer can be read from any Markdown viewer");
  assert.match(service.stateOf(project).lines[0].result.text, /^Finished the work\./, "and the page reads it without the markers");
  clearMode(); service.close();
});
test("a branch the agent makes for itself becomes the line's, so all of the line is on it, and later work happens there", async () => {
  fs.writeFileSync(modeFile, "own-branch");
  const { service, project, docs, code } = setup();
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Make a branch of your own." });
  const tasks = await settled(service, project, slug, "ready");
  assert.equal(tasks.front.branch, "agent/own", "the line moves to the agent's branch");
  assert.equal(tasks.front.base, "main", "and still merges where it would have");
  assert.match(fs.readFileSync(path.join(docs, `works/${slug}/work-1.md`), "utf8"), /## Changes\n\nOn branch `agent\/own`: \+1 −0 in 1 file\.\n\n- `own\.txt`/, "the work says what it did on which branch");
  assert.equal(service.stateOf(project).lines[0].branch, "agent/own", "the map shows it there");
  const own = fs.realpathSync(gitIn(code, "worktree", "list", "--porcelain").match(/worktree (.+)\nHEAD .+\nbranch refs\/heads\/agent\/own/)[1]);

  await service.act(project, slug, "feedback", { text:"Carry on.",taskMode:"continue" });
  await settled(service, project, slug, "ready");
  assert.match(fs.readFileSync(promptLog, "utf8"), new RegExp(`This line's work is on branch agent/own, checked out in ${own.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\. Work and commit there`), "the same conversation, in its old folder, hears where the branch is");

  fs.writeFileSync(modeFile, "gone");
  await service.act(project, slug, "feedback", { text:"Once more." });
  await settled(service, project, slug, "ready");
  const last = JSON.parse(fs.readFileSync(`${promptLog}.runs`, "utf8").trim().split("\n").pop());
  assert.equal(fs.realpathSync(last.cwd), own, "a new conversation starts on the line's branch");
  assert.match(last.prompt, /on branch agent\/own\. Commit your work on this branch/);
  assert.equal(tasksOf(service, project, slug).front.branch, "agent/own", "and the line stays on it");
  clearMode(); service.close();
});
test("the agents are Claude Code and Codex themselves, each carrying on its own conversation", () => {
  const dir = path.join(temp, "bins");
  fs.mkdirSync(dir, { recursive:true });
  for (const name of ["claude", "codex"]) fs.writeFileSync(path.join(dir, name), "#!/bin/sh\n", { mode:0o755 });
  const agents = createAgents({ env:{ PATH:dir, HOME:temp } });
  assert.deepEqual(agents.available().filter(a => a.available).map(a => a.name), ["Claude Code", "Codex"]);
  const options = { workdir:temp, docs:"/docs", gitDir:"/git" };
  const claude = agents.command("claude", options), codex = agents.command("codex", options);
  assert.ok(claude.args.includes("stream-json")); assert.equal(codex.protocol, "app-server", "threads started this way are listed with Codex's desktop threads");
  assert.equal(claude.args[claude.args.indexOf("--input-format") + 1], "stream-json"); assert.equal(claude.input, "stream-json", "Claude's input stays open, so words said while it works can join its turn");
  assert.ok(agents.command("codex", { ...options, plain:true }).args.includes("--json"), "the plain way remains for an older Codex");
  assert.ok(!claude.args.includes("--resume"));
  const allowed = claude.args[claude.args.indexOf("--allowedTools") + 1].split(",");
  const memoryCmd = process.platform === "win32" ? null : "sh /docs/.penecho/memory";
  if (memoryCmd) assert.ok(allowed.includes(`Bash(${memoryCmd}:*)`) && allowed.includes("Bash(sh '/docs/.penecho/memory':*)"), "the memory command runs without a prompt nobody is there to answer");
  assert.ok(!allowed.includes("Bash(sh:*)"), "only that command, not every sh");
  const again = agents.command("claude", { ...options, resume:"s1" }), next = agents.command("codex", { ...options, resume:"t1", plain:true });
  assert.equal(again.args[again.args.indexOf("--resume") + 1], "s1");
  assert.ok(next.args.includes("resume")); assert.ok(next.args.includes("t1")); assert.ok(next.args.includes('sandbox_mode="danger-full-access"'));
  assert.deepEqual([codex.thread.approvalPolicy, codex.thread.sandbox, codex.turn.sandboxPolicy.type], ["never", "danger-full-access", "dangerFullAccess"]);
  const codexReviewed = agents.command("codex", { ...options, access:"reviewed" });
  assert.deepEqual(codexReviewed.turn.sandboxPolicy.writableRoots, ["/docs", "/git"]);
  assert.equal(codexReviewed.thread.approvalPolicy, "on-request", "Reviewed mode lets Codex ask to step outside its sandbox");
  assert.equal(codexReviewed.thread.approvalsReviewer, "auto_review", "Reviewed mode routes escalations to Codex's auto-reviewer like Codex Desktop");
  const nextReviewed = agents.command("codex", { ...options, resume:"t1", plain:true, access:"reviewed" });
  assert.ok(nextReviewed.args.some(a => a.includes("writable_roots") && a.includes("/docs")));
  const { declined } = require("../../modules/agents/codex-server.js");
  assert.deepEqual(declined("item/commandExecution/requestApproval"), { decision:"decline" });
  assert.deepEqual(declined("item/fileChange/requestApproval"), { decision:"decline" });
  assert.deepEqual(declined("execCommandApproval"), { decision:"denied" });
  assert.deepEqual(declined("item/permissions/requestApproval"), { permissions:{}, scope:"turn" });
  assert.deepEqual(declined("item/tool/requestUserInput"), {});
  assert.equal(agents.desktop("codex", "t1")?.args?.[0] ?? "codex://threads/t1", "codex://threads/t1");
  assert.ok(![...claude.args, ...codex.args].some(a => /CODEX_HOME|penecho.*home/i.test(a)), "their own sign-in and settings apply");
  const told = agents.command("claude", { ...options, instructions:"Do it well" }), toldCodex = agents.command("codex", { ...options, instructions:"Do it well" });
  assert.equal(told.args[told.args.indexOf("--append-system-prompt") + 1], "Do it well", "PenEcho's instructions go in Claude Code's system prompt");
  assert.equal(toldCodex.thread.developerInstructions, "Do it well", "and in Codex's developer instructions");
  assert.ok(told.ownInstructions && toldCodex.ownInstructions && !claude.args.includes("--append-system-prompt"));
  assert.ok(!agents.command("codex", { ...options, plain:true, instructions:"x" }).ownInstructions, "codex exec still gets everything in the message");
  const named = agents.command("claude", { ...options, name:"Make it blue" });
  assert.equal(named.args[named.args.indexOf("--name") + 1], "Make it blue", "a new Claude conversation is named after its Topic");
  assert.ok(!agents.command("claude", { ...options, name:"Make it blue", resume:"s1" }).args.includes("--name"), "carrying one on keeps the name it has");
});
test("a diagram file becomes a real Canvas and a picture linked from its Topic", async () => {
  fs.writeFileSync(modeFile, "diagram");
  const { service, project, docs } = setup({ noCode:true });
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Map it.", kinds:["ask", "work"] });
  await settled(service, project, slug, "done");
  const bundle = JSON.parse(fs.readFileSync(path.join(docs, "files", slug, "map.penecho.json"), "utf8"));
  assert.equal(bundle.bundleVersion, 2); assert.equal(bundle.mode, "snapshot"); assert.equal(bundle.manifest.format, "penecho-raster-tiles");
  assert.equal(bundle.assets.filter(a => a.kind === "preview").length, 1);
  const widget = JSON.parse(Buffer.from(bundle.assets.find(a => a.kind === "widget").dataBase64, "base64").toString());
  assert.match(widget.html, /data-penecho-architecture/); assert.equal(widget.title, "The map");
  assert.equal(fs.readFileSync(path.join(docs, "files", slug, "map.png")).subarray(0, 4).toString("latin1"), "\x89PNG");
  assert.match(fs.readFileSync(path.join(docs, `lines/${slug}.md`), "utf8"), /!\[The map\]\(\.\.\/files\/.+\/map\.png\)/);
  const state = service.stateOf(project), pic = state.pictures.find(p => p.path.endsWith("map.png"));
  assert.ok(pic.hasPicture); assert.equal(pic.topic, slug);
  clearMode(); service.close();
});
const agentsNamed = (...names) => createAgents({ env:{ PATH:"" }, extra:Object.fromEntries(names.map(name => [name, { name, mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }), command:(launch, { workdir, resume }) => ({ command:launch.command, args:[...launch.prefixArgs, ...(resume ? [`--resume=${resume}`] : [])], cwd:workdir, stdin:true }) }])) });
function claudeHome() {
  const home = path.join(temp, `home-${++counter}`);
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive:true });
  return home;
}
const { encodeFolder, claudeLine, humanWords } = require("../../modules/agents/conversations.js");
function claudeChat(home, folder, id, lines) {
  const dir = path.join(home, ".claude", "projects", encodeFolder(folder));
  fs.mkdirSync(dir, { recursive:true });
  fs.appendFileSync(path.join(dir, `${id}.jsonl`), lines.map(line => `${JSON.stringify(line)}\n`).join(""));
}
const said = (folder, text, extra = {}) => ({ type:"user", isSidechain:false, cwd:folder, sessionId:"s", gitBranch:"main", entrypoint:"claude-desktop", timestamp:new Date().toISOString(), origin:{ kind:"human" }, message:{ role:"user", content:[{ type:"text", text }] }, ...extra });
const answered = (folder, text) => ({ type:"assistant", isSidechain:false, cwd:folder, entrypoint:"claude-desktop", timestamp:new Date().toISOString(), message:{ content:[{ type:"text", text }] } });
test("OpenCode, Pi and dsh are found where their installers put them, and carry on the same conversation", () => {
  const home = path.join(temp, "other-agents-home");
  for (const [folder, name] of [[".opencode/bin", "opencode"], [".local/bin", "pi"], ["path-bin", "dsh"]]) { fs.mkdirSync(path.join(home, folder), { recursive:true }); fs.writeFileSync(path.join(home, folder, name), "#!/bin/sh\n", { mode:0o755 }); }
  const agents = createAgents({ env:{ HOME:home, PATH:path.join(home, "path-bin") } });
  assert.deepEqual(agents.available().filter(a => a.available).map(a => a.name), ["OpenCode", "Pi", "dsh"]);
  const options = { workdir:temp, docs:temp, gitDir:"/git" };
  const opencode = agents.command("opencode", options), pi = agents.command("pi", options), dsh = agents.command("dsh", options);
  for (const command of [opencode, pi, dsh]) assert.equal(command.stdin, true, "the prompt goes on stdin, not where other programs can read it");
  assert.equal(opencode.dialect, "opencode"); assert.ok(opencode.args.includes("json") && opencode.args.includes("--auto")); assert.ok(!opencode.args.includes("--session"));
  assert.ok(pi.args.includes("rpc")); assert.ok(!pi.args.includes("--session"));
  assert.ok(dsh.args.includes("--json") && dsh.args.includes("danger-full-access")); assert.deepEqual(dsh.args.slice(0, 2), ["--profile", "headless"]);
  const dshFolders = agents.command("dsh", { ...options, access:"folders" });
  assert.ok(dshFolders.args.includes("workspace-write"));
  assert.equal(dshFolders.args[dshFolders.args.lastIndexOf("--add-dir") + 1], "/git");
  const resumed = (id, flag, value) => { const args = agents.command(id, { ...options, resume:value }).args; assert.equal(args[args.indexOf(flag) + 1], value); };
  resumed("opencode", "--session", "ses_1"); resumed("pi", "--session", "abc"); resumed("dsh", "--session-id", "session-1");
  assert.equal(agents.desktop("pi", "abc"), null);
  assert.equal(agents.terminal("opencode", "ses_1"), process.platform === "darwin" && fs.existsSync("/Applications/OpenCode.app/Contents/Resources/opencode-cli") ? "/Applications/OpenCode.app/Contents/Resources/opencode-cli --session ses_1" : "opencode --session ses_1");
  assert.equal(agents.terminal("dsh", "s"), "dsh web", "dsh ships no terminal app, and its web app lists a folder's conversations");
  assert.ok(agents.classifier().args.includes("--no-session"), "with only these agents, Pi answers which Topic a message belongs to");
  const set = createAgents({ env:{ HOME:path.join(temp, "nowhere"), PATH:"", PI_CLI_PATH:path.join(home, ".local/bin/pi") } });
  assert.deepEqual(set.available().filter(a => a.available).map(a => a.id), ["pi"]);
});
test("what OpenCode, Pi and dsh print becomes the same plain rows", () => {
  const { parseDialect } = require("../../modules/agents/activity.js");
  const pi = o => parseDialect("pi", JSON.stringify(o)), oc = o => parseDialect("opencode", JSON.stringify(o)), dsh = o => parseDialect("dsh", JSON.stringify(o));
  assert.deepEqual(pi({ type:"session", id:"p1", cwd:"/x" }), [{ session:"p1" }]);
  const ran = pi({ type:"tool_execution_start", toolCallId:"t", toolName:"bash", args:{ command:"npm test" } })[0].add;
  assert.equal(ran.verb, "Ran"); assert.equal(ran.target, "npm test"); assert.equal(ran.state, "running");
  assert.equal(pi({ type:"tool_execution_end", toolCallId:"t", result:{ content:[{ type:"text", text:"ok" }] }, isError:true })[0].patch.state, "failed");
  assert.equal(pi({ type:"tool_execution_start", toolCallId:"e", toolName:"edit", args:{ path:"/a/b.js" } })[0].add.verb, "Edited");
  const answer = pi({ type:"message_end", message:{ role:"assistant", stopReason:"stop", content:[{ type:"text", text:"Done" }] } });
  assert.ok(answer.some(c => c.said === "Done")); assert.ok(answer.some(c => c.recovered));
  assert.equal(pi({ type:"message_end", message:{ role:"assistant", stopReason:"error", errorMessage:"Request timed out.", content:[] } })[0].failed, "Request timed out.");
  assert.deepEqual(pi({ type:"message_end", message:{ role:"user", content:[{ type:"text", text:"hello" }] } }), []);

  assert.deepEqual(oc({ type:"step_start", sessionID:"ses_1", part:{} }), [{ session:"ses_1" }]);
  const used = oc({ type:"tool_use", part:{ tool:"read", callID:"c", state:{ status:"completed", input:{ filePath:"/a/b.js" }, output:"text" } } })[0].upsert;
  assert.equal(used.verb, "Read"); assert.equal(used.target, "/a/b.js"); assert.equal(used.state, "done");
  assert.equal(oc({ type:"tool_use", part:{ tool:"bash", callID:"c", state:{ status:"error", input:{ command:"x" }, error:"no" } } })[0].upsert.state, "failed");
  assert.ok(oc({ type:"text", part:{ text:"Done" } }).some(c => c.said === "Done"));
  assert.equal(oc({ type:"error", sessionID:"ses_1", error:{ name:"APIError", data:{ message:"No credit" } } }).find(c => "failed" in c).failed, "No credit");

  assert.deepEqual(dsh({ type:"session", sessionId:"session-1", cwd:"/x" }), [{ session:"session-1" }]);
  assert.ok(dsh({ type:"text", text:"Done" }).some(c => c.said === "Done"));
  assert.deepEqual(dsh({ type:"thinking", text:"Hmm" }), [{ add:{ kind:"say", thinking:true, text:"Hmm" } }], "a thought is shown as one, and is not its answer");
  assert.equal(dsh({ type:"tool_call", callId:"c", tool:"edit", input:{ file_path:"/a.js" } })[0].add.verb, "Edited");
  const failedTool = dsh({ type:"tool_result", callId:"c", status:"error", result:"no" })[0].patch;
  assert.equal(failedTool.state, "failed"); assert.equal(failedTool.output, "no");
  assert.deepEqual(dsh({ type:"status", phase:"turn_end", reason:{ kind:"completed" } }), [{ turnEnd:true }]);
  assert.equal(dsh({ type:"status", phase:"turn_end", reason:{ kind:"max_steps" } })[0].failed, "max_steps");
  assert.equal(dsh({ type:"error", message:"session gone" })[0].failed, "session gone");
  for (const dialect of ["pi", "opencode", "dsh"]) assert.deepEqual(parseDialect(dialect, "not json"), []);
});
const dshFrames = rows => Buffer.concat(rows.map(row => require("node:zlib").zstdCompressSync(Buffer.from(`${JSON.stringify(row)}\n`))));
test("dsh runs through its documented headless command and carries on the same conversation", async () => {
  clearMode();
  const script = path.join(temp, "dsh-standin.js"), runs = path.join(temp, "dsh-standin.runs");
  fs.writeFileSync(script, `
const fs = require("fs");
const say = o => console.log(JSON.stringify(o));
const args = process.argv.slice(2), after = flag => args[args.indexOf(flag) + 1];
if (args[0] === "--version") { console.log("0.2.2"); process.exit(0); }
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const resume = args.includes("--session-id") ? after("--session-id") : "";
  const patch = args.includes("--patch") ? JSON.parse(fs.readFileSync(after("--patch"), "utf8")) : null;
  fs.appendFileSync(${JSON.stringify(runs)}, JSON.stringify({ args, resume, prompt, patch }) + "\\n");
  if (/under a preset/.test(prompt) && resume) { console.error('dsh: session "' + resume + '" runs under agent preset "cordis", which the one-shot runner does not compose'); process.exit(1); }
  if (/open in the web app/.test(prompt) && resume) { say({ type:"error", message:'session "' + resume + '" is already owned by an active write handle' }); process.exit(1); }
  const id = resume || "session-new";
  say({ type:"session", sessionId:id, cwd:process.cwd() });
  say({ type:"status", phase:"turn_start", turn:1 });
  say({ type:"thinking", text:"Let me see." });
  say({ type:"tool_call", callId:"c1", tool:"bash", input:{ command:"npm test" } });
  say({ type:"tool_result", callId:"c1", status:"completed", result:"3 passing" });
  if (/give up/.test(prompt)) { say({ type:"status", phase:"turn_end", turn:1, reason:{ kind:"max_steps" } }); say({ type:"final", sessionId:id, reason:{ kind:"max_steps" }, text:"" }); process.exit(1); }
  say({ type:"text", text:"Finished in dsh." });
  say({ type:"status", phase:"turn_end", turn:1, reason:{ kind:"completed" } });
  say({ type:"final", sessionId:id, reason:{ kind:"completed" }, text:"Finished in dsh." });
});`);
  const home = path.join(temp, "work-dsh-home"), profile = path.join(home, "profiles", "headless");
  fs.mkdirSync(profile, { recursive:true });
  fs.writeFileSync(path.join(profile, "package.json"), JSON.stringify({ dsh:{ profile:{ bundles:["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless"] } } }));
  fs.writeFileSync(path.join(profile, "cordis.patch.yml"), JSON.stringify([{ id:"agent-default-model", config:{ provider:"deepseek-official", model:"deepseek-flash" } }]));
  fs.writeFileSync(path.join(home, "cordis.patch.yml"), JSON.stringify([{ id:"agent-default-model", config:{ provider:"deepseek-official", model:"deepseek-v4-pro", reasoningEffort:"low" } }]));
  const agents = createAgents({ env:{ PATH:"", DSH_CLI_PATH:script, DSH_HOME:home } });
  assert.deepEqual(agents.available().filter(a => a.available).map(a => a.id), ["dsh"]);
  const { service, project } = setup({ agents, noCode:true });
  project.defaultAgent = "dsh";
  const records = () => fs.readFileSync(runs, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const asked = await service.request(project, { text:"Tidy the notes", topic:"new", workflows:false });
  await settled(service, project, asked.slug, "done");
  const first = records()[0];
  assert.ok(first.args.includes("--json")); assert.equal(first.resume, ""); assert.match(first.prompt, /Tidy the notes/);
  assert.equal(first.patch, null, "the default leaves the dsh profile in charge");
  const firstWork = tasksOf(service, project, asked.slug).steps.find(step => step.kind === "work");
  const firstFacts = service.detailOf(project, F.detailPath(asked.slug, firstWork.id)).front;
  assert.equal(firstFacts["recorded selection"], "auto");
  assert.equal(firstFacts["dsh route"], "deepseek-official/deepseek-v4-pro");
  assert.equal(firstFacts["resolved model"], "deepseek-v4-pro");
  const pricing = require("../../packages/shared/work-pricing.js"), proPrice = { model:"deepseek-v4-pro", input:1 };
  assert.equal(pricing.priceFor(pricing.modelOf({ agent:"dsh", resolvedModel:firstFacts["resolved model"] }), [proPrice]), proPrice);
  assert.equal(first.args[first.args.indexOf("--permission-mode") + 1], "danger-full-access", "dsh defaults to Full access (danger-full-access) on 0.2.2+");
  assert.equal(first.args[first.args.indexOf("--approval-policy") + 1], "never");
  const rows = service.activityOf(project, asked.slug, 0).rows;
  assert.deepEqual(rows.filter(r => r.kind === "tool").map(r => [r.verb, r.target, r.state, r.output]), [["Ran", "npm test", "done", "3 passing"]]);
  assert.match(service.readDoc(project, asked.slug), /Finished in dsh/);
  const card = service.conversationOf(project, asked.slug, tasksOf(service, project, asked.slug));
  assert.equal(card.agent, "dsh"); assert.equal(card.canOpen, false); assert.equal(card.terminal, "dsh web");
  assert.match(card.terminalFull, /^cd '.+' && dsh web$/, "copied, it starts in the conversation's folder");
  agents.pickModel("dsh", "deepseek-official/deepseek-v4-pro", "max");
  await service.act(project, asked.slug, "feedback", { text:"And the index",taskMode:"continue" });
  await until(() => records().length === 2 && !service.runs.size, "the follow-up");
  assert.equal(records()[1].resume, "session-new", "the same conversation carries on");
  assert.deepEqual(records()[1].patch, [{ id:"agent-default-model", config:{ provider:"deepseek-official", model:"deepseek-v4-pro", reasoningEffort:"max" } }]);
  const patchPath = records()[1].args[records()[1].args.indexOf("--patch") + 1];
  assert.equal(path.dirname(path.dirname(patchPath)), path.join(service.directory, "keep"));
  assert.ok(!fs.existsSync(patchPath), "a finished Work removes the launch overlay without a sweep");
  // The keeper ends, and a Work read to its end has its folder swept at once.
  await until(() => fs.existsSync(path.join(path.dirname(patchPath), "exit.json")) || !fs.existsSync(path.dirname(patchPath)), "the keeper to end");
  const work = tasksOf(service, project, asked.slug).steps.filter(step => step.kind === "work").at(-1);
  const facts = service.detailOf(project, F.detailPath(asked.slug, work.id)).front;
  assert.equal(facts["selected model"], "deepseek-official/deepseek-v4-pro");
  assert.equal(facts["resolved model"], "deepseek-v4-pro");
  assert.equal(facts["dsh route"], "deepseek-official/deepseek-v4-pro");
  // A conversation dsh will not resume here carries on as a new one, from the files.
  await service.act(project, asked.slug, "feedback", { text:"This one ran under a preset",taskMode:"continue" });
  await until(() => records().length === 4 && !service.runs.size, "the fresh conversation");
  assert.equal(records()[2].resume, "session-new"); assert.equal(records()[3].resume, "");
  assert.equal(tasksOf(service, project, asked.slug).status, "done");
  // So does one that is open in dsh's web app right now, which holds on to it.
  await service.act(project, asked.slug, "feedback", { text:"This one is open in the web app",taskMode:"continue" });
  await until(() => records().length === 6 && !service.runs.size, "another fresh conversation");
  assert.equal(records()[4].resume, "session-new"); assert.equal(records()[5].resume, "");
  assert.equal(tasksOf(service, project, asked.slug).status, "done");
  const failed = await service.request(project, { text:"Now give up", topic:"new", workflows:false });
  const stopped = await settled(service, project, failed.slug, "stopped");
  assert.match(stopped.front.why, /max_steps/);
  service.close();
});

test("the API checks access, and serves files safely", async () => {
  clearMode();
  let denied = false;
  const directory = path.join(temp, "state-http"); fs.mkdirSync(directory);
  const lines = createProjectLines({
    directory, agents:fakeAgents(), serviceOptions:{ autoWatch:false }, authorizeRead:() => denied ? "Nope" : null, authorizeWrite:() => denied ? "Nope" : null,
    readJson:req => new Promise(res => { let s = ""; req.on("data", d => s += d).on("end", () => res(s ? JSON.parse(s) : {})); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const server = http.createServer(async (req, res) => { const url = new URL(req.url, "http://x"); if (!await lines.handle(req, res, url)) { res.writeHead(404); res.end(); } });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const call = async (p, init) => { const r = await fetch(base + p, init); return { status:r.status, headers:r.headers, body:await r.json().catch(() => null) }; };
  const post = (p, body, method = "POST") => call(p, { method, body:JSON.stringify(body) });
  const docs = path.join(temp, "docs-http");
  const created = await post("/projects", { name:"HTTP", docsPath:docs });
  const id = created.body.project.id;
  assert.equal(created.status, 200);
  assert.equal((await post("/projects", { name:"Relative", docsPath:"docs/x" })).status, 400);
  assert.equal((await call(`/projects/${id}/doc?path=../../etc/passwd`)).status, 400);
  assert.equal((await call(`/projects/nope/state`)).status, 404);
  const state = await call(`/projects/${id}/state`);
  assert.equal(state.body.project.name, "HTTP");
  assert.deepEqual(await call(`/projects/${id}/state?rev=${state.body.rev}`).then(r => r.body.same), true);
  const doc = await call(`/projects/${id}/doc?path=MEMORY.md`);
  assert.match(doc.body.md, /Project memory/);
  assert.equal((await post(`/projects/${id}/doc`, { path:"MEMORY.md", md:"# Mine\n", baseHash:doc.body.hash }, "PUT")).status, 200);
  const stale = await post(`/projects/${id}/doc`, { path:"MEMORY.md", md:"# Stale\n", baseHash:doc.body.hash }, "PUT");
  assert.equal(stale.status, 409); assert.equal(stale.body.current, "# Mine\n");
  fs.writeFileSync(path.join(docs, "files", "page.html"), "<script>alert(1)</script>");
  const page = await fetch(`${base}/projects/${id}/file?path=files/page.html`);
  assert.match(page.headers.get("content-security-policy"), /sandbox/);
  const upload = await fetch(`${base}/projects/${id}/upload?name=../../evil.txt`, { method:"POST", body:"hello" }).then(r => r.json());
  assert.match(upload.path, /^files\/_incoming\/.*evil\.txt$/);
  assert.equal(fs.readFileSync(path.join(docs, upload.path), "utf8"), "hello");
  assert.equal((await fetch(`${base}/projects/${id}/upload?dir=../..&name=x`, { method:"POST", body:"x" })).status, 400);
  // A big picture sent with an Ask is kept smaller under its own name; one added on the Files page is kept as it is.
  const shotPng = await require("sharp")({ create:{ width:4000, height:2500, channels:3, background:"#ffffff", noise:{ type:"gaussian", mean:200, sigma:20 } } }).png({ compressionLevel:1 }).toBuffer();
  const sentShot = await fetch(`${base}/projects/${id}/upload?name=image.png`, { method:"POST", body:shotPng }).then(r => r.json());
  assert.match(sentShot.path, /^files\/_incoming\/image.*\.png$/);
  assert.ok(sentShot.size < shotPng.length && sentShot.size === fs.statSync(path.join(docs, sentShot.path)).size);
  const shown = await require("sharp")(fs.readFileSync(path.join(docs, sentShot.path))).metadata();
  assert.ok(shown.format === "png" && shown.width * shown.height <= 2560 * 1600 * 1.01, `${shown.width}x${shown.height}`);
  const added = await fetch(`${base}/projects/${id}/upload?dir=files%2Fadded&name=asset.png`, { method:"POST", body:shotPng }).then(r => r.json());
  assert.deepEqual(fs.readFileSync(path.join(docs, added.path)), shotPng);
  const project = lines.service.store.get(id), seen = lines.service.activity;
  seen.add(project, "pics", { kind:"tool", id:"r1", verb:"Read", state:"running" });
  const [shot] = seen.patch(project, "pics", "r1", { state:"done", images:[{ type:"image/png", data:Buffer.from("png").toString("base64") }] }).pictures;
  const picture = await fetch(`${base}/projects/${id}/topics/pics/activity-picture?name=${shot}`);
  assert.equal(picture.headers.get("content-type"), "image/png"); assert.equal(await picture.text(), "png");
  assert.equal((await fetch(`${base}/projects/${id}/topics/pics/activity-picture?name=../pics.activity.jsonl`)).status, 404);
  const zipped = await fetch(`${base}/projects/${id}/zip`);
  assert.equal(zipped.headers.get("content-type"), "application/zip");
  const zipPath = path.join(temp, "folder.zip"); fs.writeFileSync(zipPath, Buffer.from(await zipped.arrayBuffer()));
  const listed = execFileSync("unzip", ["-l", zipPath], { encoding:"utf8" });
  assert.match(listed, /MEMORY\.md/); assert.match(listed, /README\.md/);
  denied = true;
  assert.equal((await call(`/projects/${id}/state`)).status, 403);
  denied = false;
  lines.close();
  await new Promise(r => server.close(r));
});

// ---------- Which branch a new line works on ----------
function pasteSetup(options = {}) {
  const copied = [], agents = fakeAgents();
  const made = setup({ agents, clipboard:text => copied.push(text), ...options });
  return { ...made, copied };
}

const skillFiles = root => [".claude/skills/penecho-canvas/SKILL.md", ".agents/skills/penecho-canvas/SKILL.md"].map(p => path.join(root, p));
const inGit = (dir, ...args) => execFileSync("git", args, { cwd:dir, encoding:"utf8", stdio:["ignore", "pipe", "pipe"] }).trim();

const hoursAgo = n => new Date(Date.now() - n * 3600000).toISOString();
test("finished work stays on the lines until you archive it, and comes back when you ask", async () => {
  clearMode();
  const { service, project } = setup({ noCode:true });
  const { slug } = await service.createTopic(project, { chosen:{ newFrom:"main" }, text:"Write release notes.", kinds:["ask", "work"] });
  await settled(service, project, slug, "done");
  let state = service.stateOf(project);
  assert.deepEqual(state.lines.map(l => l.slug), [slug], "finishing does not take it off the home");
  assert.equal(state.lines[0].landed, true);
  assert.equal(state.lines[0].archived, false);
  assert.equal(state.landed.length, 0);
  await service.act(project, slug, "close");
  state = service.stateOf(project);
  assert.equal(state.lines.length, 0);
  assert.deepEqual(state.landed.map(l => [l.slug, l.archived]), [[slug, true]]);
  await service.act(project, slug, "reopen");
  state = service.stateOf(project);
  assert.deepEqual(state.lines.map(l => [l.slug, l.status]), [[slug, "done"]]);
  assert.equal(state.landed.length, 0);
  service.close();
});

// ---------- The map's branches, from real Git ----------
const { branchTree } = require("../../modules/projects/branches.js");
function commitOn(dir, branch, from, name) {
  gitIn(dir, "checkout", "-q", ...(from ? ["-b", branch, from] : [branch]));
  fs.writeFileSync(path.join(dir, `${name}.txt`), `${name}\n`);
  gitIn(dir, "add", "-A"); gitIn(dir, "commit", "-q", "-m", name);
}

// ---------- PenEcho Lines: notes, drawings, lines off main, your own order ----------
test("a note and a drawing are your own nodes: done, read by no agent, and they round-trip in the file", () => {
  let md = F.initialLine({ title:"Lesson 1", id:"LA-1", status:"notes", steps:[F.noteStep({ words:"Vectors are arrows: $\\vec v = (2, 1)$", when:"2026-11-07 09:12" }), F.canvasStep({ picture:"../files/lesson-1/board.png", title:"Board", when:"2026-11-07 09:20" })] });
  md = F.updateSteps(md, steps => steps.push(F.askStep({ words:"Turn it into notes", via:F.NOT_SENT, when:"2026-11-07 09:30" })));
  md = F.addYours(md, F.noteStep({ words:"One more thing", when:"2026-11-07 09:31" }));
  const doc = F.parseLine(md);
  assert.deepEqual(doc.steps.map(s => [s.id, s.kind, s.done]), [["note-1", "note", true], ["canvas-1", "canvas", true], ["note-2", "note", true], ["ask-1", "ask", true]], "a note lands before an Ask still waiting to be sent");
  assert.match(md, /^## Note · 2026-11-07 09:12$/m);
  assert.match(md, /^## Canvas · 2026-11-07 09:20$/m);
  assert.equal(doc.steps[1].pictures[0].href, "../files/lesson-1/board.png");
  assert.equal(doc.steps.filter(F.AGENT_LIKE).length, 0, "neither is work");
  assert.equal(F.stepWords(doc.steps[0]), "Vectors are arrows: $\\vec v = (2, 1)$");
  assert.equal(F.parseLine(F.renderSteps(doc.steps)).isLine, false, "without front matter it is not a line");
  assert.match(F.statusBlock(doc, "main"), /Notes and drawings/);
});
test("Save as note starts a line or adds to one, a note can be edited and removed, and nothing runs", async () => {
  clearMode();
  const { service, project, docs } = setup({ noCode:true });
  const first = await service.saveYours(project, { kind:"note", text:"\\documentclass{article}\\begin{document}Lesson 1: \\LaTeX notes\\end{document}" });
  assert.equal(first.added, false);
  assert.equal(tasksOf(service, project, first.slug).status, "notes");
  assert.equal(tasksOf(service, project, first.slug).title, "Lesson 1: LaTeX notes", "a LaTeX document's wrapper is not the title");
  fs.mkdirSync(path.join(docs, "files/_incoming"), { recursive:true });
  fs.writeFileSync(path.join(docs, "files/_incoming/drawing-x.png"), "png");
  fs.writeFileSync(path.join(docs, "files/_incoming/drawing-x.penecho.json"), "{}");
  const drawn = await service.saveYours(project, { kind:"canvas", topic:first.slug, picture:"files/_incoming/drawing-x.png" });
  assert.equal(drawn.added, true);
  assert.ok(fs.existsSync(path.join(docs, `files/${first.slug}/drawing-x.png`)), "the drawing moves into the line's folder");
  assert.ok(fs.existsSync(path.join(docs, `files/${first.slug}/drawing-x.penecho.json`)), "with its Canvas beside it");
  await service.act(project, first.slug, "edit-note", { step:first.step, text:"Lesson 1, corrected" });
  let doc = tasksOf(service, project, first.slug);
  assert.equal(doc.steps.find(s => s.id === first.step).text, "Lesson 1, corrected");
  await assert.rejects(service.act(project, first.slug, "edit-note", { step:"ask-1", text:"x" }), /not on this Task/, "only notes can be edited");
  const gone = await service.act(project, first.slug, "drop-yours", { step:drawn.step });
  doc = tasksOf(service, project, first.slug);
  assert.deepEqual(doc.steps.map(s => s.kind), ["note"]);
  assert.match(gone.removed, /^[a-f0-9]{12}$/, "removing says how to bring it back");
  assert.ok(fs.existsSync(path.join(project.docsPath, ".trash", "removed", `${first.slug}--${gone.removed}.json`)), "a removed drawing is kept in .trash");
  assert.equal(service.stateOf(project).lines.find(l => l.id === first.slug).removed[0].kind, "canvas", "the line lists what it can bring back");
  await service.act(project, first.slug, "restore-yours", { removed:gone.removed });
  assert.deepEqual(tasksOf(service, project, first.slug).steps.map(s => s.kind), ["note", "canvas"], "Undo puts it back where it was");
  assert.equal(service.stateOf(project).lines.find(l => l.id === first.slug).removed.length, 0);
  await assert.rejects(service.act(project, first.slug, "restore-yours", { removed:gone.removed }), /not in the trash/, "it comes back once");
  await assert.rejects(service.act(project, first.slug, "restore-yours", { removed:"../../etc" }), /not in the trash/);
  await service.act(project, first.slug, "drop-yours", { step:tasksOf(service, project, first.slug).steps.find(s => s.kind === "canvas").id });
  doc = tasksOf(service, project, first.slug);
  assert.deepEqual(doc.steps.map(s => s.kind), ["note"]);
  const saved = await service.saveUnsent(project, { text:"Make flashcards", topic:first.slug });
  assert.equal(tasksOf(service, project, first.slug).status, "waiting", "an Ask to send moves a notes line on");
  assert.ok(saved.step);
  assert.equal(service.runs.size, 0);
  const state = service.stateOf(project), line = state.lines.find(l => l.id === first.slug);
  assert.deepEqual(line.stations.map(s => s.kind), ["note", "ask"]);
  assert.equal(line.stations[0].detail, "", "a note has no detail file");
  service.close();
});
test("a line off main has nothing to do with Git: no branch, its work in the docs folder, and Paste says no branch", async () => {
  clearMode();
  const copied = [];
  const { service, project, docs } = setup({ clipboard:text => copied.push(text) });
  await service.refreshTrunk(project);
  const note = await service.saveYours(project, { kind:"note", text:"Launch plan", offMain:true });
  const doc = tasksOf(service, project, note.slug);
  assert.equal(doc.front.git, "no");
  assert.ok(!doc.front.branch && !doc.front["new branch from"]);
  const ask = await service.saveUnsent(project, { text:"Draft the launch post", offMain:true, topic:"new" });
  const asked = tasksOf(service, project, ask.slug);
  assert.equal(asked.front.git, "no");
  assert.ok(!asked.front.branch && !asked.front["new branch from"], "an Ask off main makes no branch");
  const pasted = await service.pasteUnsent(project, ask.slug, { step:ask.step, context:true });
  assert.ok(!/on branch/.test(pasted.text), "and its Paste names no branch");
  const line = service.stateOf(project).lines.find(l => l.id === ask.slug);
  assert.equal(line.offMain, true);
  assert.equal(line.branch, "");
  assert.equal(line.folder, docs);
  service.close();
});
test("Deleted keeps lines, notes and drawings for a week, and they can come back", async () => {
  clearMode();
  const { service, project } = setup({ noCode:true });
  const kept = await service.saveYours(project, { kind:"note", text:"Keep me" });
  const gone = await service.saveYours(project, { kind:"note", text:"Delete me" });
  await service.saveYours(project, { kind:"note", text:"A second note", topic:kept.slug });
  const hash = slug => service.store.readText(project, `lines/${slug}.md`).hash;
  await service.act(project, gone.slug, "delete", { confirm:gone.slug, baseHash:hash(gone.slug) });
  let state = service.stateOf(project);
  assert.deepEqual(state.deleted.lines.map(l => [l.slug, l.title]), [[gone.slug, "Delete me"]], "a deleted line is listed with its title");
  assert.ok(state.deleted.lines[0].goneAt - state.deleted.lines[0].deletedAt === 7 * 86400000, "for seven days");
  service.restoreLine(project, { slug:gone.slug });
  state = service.stateOf(project);
  assert.ok(state.lines.some(l => l.id === gone.slug), "Restore puts the line back");
  assert.equal(state.deleted.lines.length, 0);
  // A week later it is gone for good.
  await service.act(project, gone.slug, "delete", { confirm:gone.slug, baseHash:hash(gone.slug) });
  const record = Object.values(service.store.deleted).find(r => r.slug === gone.slug), trash = path.join(project.docsPath, record.trash);
  assert.ok(fs.existsSync(trash));
  record.deletedAt = Date.now() - 8 * 86400000;
  state = service.stateOf(project);
  assert.equal(state.deleted.lines.length, 0, "after a week it is no longer offered");
  assert.equal(fs.existsSync(trash), false, "and its file is gone");
  assert.throws(() => service.restoreLine(project, { slug:gone.slug }), /not in Deleted/);
  // A note taken off a line is listed too, with its line, until a week has passed.
  const second = service.stateOf(project).lines.find(l => l.id === kept.slug).stations.find(s => s.kind === "note" && s.text === "A second note");
  const off = await service.act(project, kept.slug, "drop-yours", { step:second.id });
  state = service.stateOf(project);
  assert.deepEqual(state.deleted.nodes.map(n => [n.kind, n.line, n.lineGone]), [["note", "Keep me", false]]);
  const file = path.join(project.docsPath, ".trash", "removed", `${kept.slug}--${off.removed}.json`), rec = JSON.parse(fs.readFileSync(file, "utf8"));
  rec.removedAt = new Date(Date.now() - 8 * 86400000).toISOString(); fs.writeFileSync(file, JSON.stringify(rec));
  assert.equal(service.stateOf(project).deleted.nodes.length, 0, "a week later the note is gone for good");
  assert.equal(fs.existsSync(file), false);
  service.close();
});
test("a project can be archived and restored, and keeps its folders", () => {
  clearMode();
  const { service, project } = setup({ noCode:true });
  service.store.update(project.id, { pinned:true });
  service.store.update(project.id, { archived:true });
  assert.equal(service.store.get(project.id).archived, true);
  assert.equal(service.store.get(project.id).pinned, false, "an archived project is not pinned");
  assert.ok(fs.existsSync(project.docsPath), "its folders stay");
  service.store.update(project.id, { archived:false });
  assert.equal(service.store.get(project.id).archived, false);
  service.close();
});

test("The agent list says which agents PenEcho can run, and an agent it cannot run is refused", async () => {
  const appOnly = { name:"App only", mono:"Ap", color:"#000", role:"Build", resolve:() => ({ app:true }), command:() => null };
  const agents = createAgents({ env:{ PATH:"" }, extra:{ fake:{ name:"Fake", mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }), command:(launch, { workdir }) => ({ command:launch.command, args:launch.prefixArgs, cwd:workdir, stdin:true }) }, apponly:appOnly } });
  const list = Object.fromEntries(agents.available().map(a => [a.id, a]));
  assert.equal(list.fake.runs, true);
  assert.equal(list.apponly.available, true);
  assert.equal(list.apponly.runs, false);
  assert.equal(await agents.openNow("fake"), null, "only Claude can say what is open, and only for the real server");
  const { service, project } = setup({ noCode:true, agents });
  const { slug, step } = await service.saveUnsent(project, { text:"Run me", topic:"new" });
  await assert.rejects(service.act(project, slug, "run-unsent", { step, agent:"apponly" }), /cannot run App only/);
  assert.match(fs.readFileSync(path.join(project.docsPath, "lines", `${slug}.md`), "utf8"), /Not sent/);
  service.close();
});

// Stop shows as soon as Run with is pressed (PE-600): pressed before the agent runs, it ends the start, and no agent is run.
async function startHeld(gateAt) {
  const { service, project } = setup();
  const { slug } = await service.createTopic(project, { text:"Do it later.", unsent:true, start:false });
  // A line whose Work finished, with an Ask Not sent after it: no open Work until the start makes one.
  if (gateAt === "after a Work") {
    service.writeDoc(project, slug, F.setFront(F.updateSteps(service.readDoc(project, slug), steps => { steps.splice(0, steps.length, F.askStep({ words:"Fix it." }), { ...F.workStep({ who:"fake" }), done:true, summary:"Fixed." }, F.askStep({ words:"Do more.", via:F.NOT_SENT })); }), { status:"waiting", why:F.NOT_SENT }));
    assert.deepEqual(tasksOf(service, project, slug).steps.map(s => [s.kind, F.isUnsent(s)]), [["ask", false], ["work", false], ["ask", true]]);
  }
  const step = tasksOf(service, project, slug).steps.find(F.isUnsent).id;
  let open, reached;
  const gate = new Promise(r => { open = r; }), there = new Promise(r => { reached = r; });
  if (gateAt !== "while starting") { const add = service.addFeedback.bind(service); service.addFeedback = async (...a) => { reached(); await gate; return add(...a); }; }
  else service.agents.creditsRefusal = async () => { reached(); await gate; return null; };
  try { fs.unlinkSync(`${promptLog}.runs`); } catch { /* None yet. */ }
  const running = service.act(project, slug, "run-unsent", { step, agent:"fake" });
  await there;
  return { service, project, slug, open, running };
}
for (const at of ["before work", "after a Work", "while starting"]) {
  test(`Stop pressed ${at} ends the start before the agent runs`, async () => {
    const { service, project, slug, open, running } = await startHeld(at);
    await service.act(project, slug, "stop");
    open(); await running; await wait(150);
    const doc = tasksOf(service, project, slug);
    assert.equal(service.runs.size, 0);
    assert.equal(fs.existsSync(`${promptLog}.runs`), false, "no agent was run");
    assert.equal(doc.steps.some(F.isUnsent), false, "the Ask stays sent");
    assert.deepEqual(doc.steps.filter(s => s.kind === "work").map(s => [s.done, s.off]).slice(-1), [[true, "stopped"]]);
    assert.equal(doc.steps.filter(s => s.kind === "work").length, at === "after a Work" ? 2 : 1, "one Work for the Ask, stopped");
    assert.notEqual(doc.status, "working");
    service.close();
  });
}
