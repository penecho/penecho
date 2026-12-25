"use strict";
require("../helpers/safety.js");
// End to end (PE-2656): a custom all-project Bot watches eight running Tasks every 2 minutes with one model call.
// Progress lands in that chat even when nothing changed, a question and a stopped Task each alert at once and only once,
// a restarted monitor keeps the schedule, and when every Task finishes the chat gets one final summary, the card turns
// Completed with no buttons, no timer is left and no new Task was ever made.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createBotStore } = require("../../modules/bots/store.js");
const { createBotMonitors } = require("../../modules/bots/monitors.js");

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, ms = 15000, what = "condition") {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await wait(50);
  }
}

// A stand-in Claude Code. Each Task waits for its own gate file (named in its first prompt as GATE-<name>) before it answers:
// OPTS asks a question with options, everything else says "Done.". An answer prompt finishes the Task.
function fakeClaude(dir) {
  const script = path.join(dir, "fake-claude.js");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const say = o => process.stdout.write(JSON.stringify(o) + "\\n");
const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const reply = text => {
  say({ type: "assistant", message: { id: "m" + Date.now(), model: "claude-opus-5-5", content: [{ type: "text", text }], usage } });
  say({ type: "result", subtype: "success", is_error: false, result: text, usage });
};
const textOf = o => { const c = o.message?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map(x => x.text || "").join("\\n") : ""; };
const gateDir = ${JSON.stringify(dir)};
let buf = "", asked = false;
function whenOpen(name, fn) {
  const file = path.join(gateDir, "go-" + name);
  const poll = () => fs.existsSync(file) ? fn() : setTimeout(poll, 40);
  poll();
}
process.stdin.on("data", d => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type !== "user") continue;
    const text = textOf(o);
    fs.appendFileSync(path.join(gateDir, "prompts.log"), JSON.stringify({ pid: process.pid, asked, text: text.slice(0, 300) }) + "\\n");
    say({ type: "system", subtype: "init", session_id: "fake-" + process.pid, model: "claude-opus-5-5" });
    if (asked || /ANSWERED-/.test(text)) { reply("Thanks, that settles it."); continue; }
    const gate = /GATE-([a-z0-9]+)/.exec(text)?.[1];
    if (!gate) { reply("Thanks, that settles it."); continue; }
    whenOpen(gate, () => {
      if (gate === "opts") { asked = true; reply("Pick one.\\n\\n<!-- penecho: ask=\\"Which region should we deploy to? | Tokyo | Frankfurt\\" -->"); }
      else reply("Done.");
    });
  }
}).on("end", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
`);
  return { script, open: name => fs.writeFileSync(path.join(dir, "go-" + name), "") };
}

function readMessages(stateDir, botId) {
  const store = createBotStore({ directory: stateDir });
  try { return store.messages(botId, { after: 0 }); } finally { store.close?.(); }
}

test("a Bot watch reports every 2 minutes, alerts blockers at once, survives a restart and stops itself when all Tasks finish", { timeout: 120000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bots-watch-e2e-"));
  const home = path.join(root, "home"), stateDir = path.join(root, "state"), docsBase = path.join(root, "docs");
  for (const d of [home, stateDir, docsBase]) fs.mkdirSync(d, { recursive: true });
  const fake = fakeClaude(root);
  const agents = createAgents({
    env: { PATH: "", HOME: home }, paths: { home, stateDir }, appFolders: [], isRunning: () => false,
    extra: { claude: { name: "Claude Code", mono: "Cl", color: "#a8502a", role: "Build",
      resolve: () => ({ command: process.execPath, prefixArgs: [fake.script] }),
      command: launch => ({ command: launch.command, args: [...launch.prefixArgs], stdin: true, input: "stream-json", ownInstructions: true, permissionMode: "default" }) } },
  });

  let clock = Date.parse("2026-12-20T09:00:00Z");
  const now = () => clock;
  let modelCalls = 0, engine = null, watchCall = null;
  const preset = { id: "bot-model", agent: "antigravity", available: true, answers: true };
  const createBotEngine = deps => import("../../modules/bots/engine.mjs").then(m => {
    engine = m.createBotEngine({
      ...deps, penechoSource: null,
      presets: { list: () => ({ presets: [preset] }), get: () => preset },
      runAgentSession: async ({ invoke, emit }) => {
        modelCalls++;
        const out = await invoke({ callId: "w1", name: "watch", args: watchCall });
        assert.equal(out.kind, "applied", JSON.stringify(out));
        const text = "已开启任务监控：每 2 分钟在这里汇报，阻塞立即提醒，全部完成自动停止。";
        emit({ type: "delta", text });
        return { text, finish: "completed", toolsDiscovered: true };
      },
    });
    return engine;
  });

  const api = createProjectLines({
    directory: stateDir, docsBase, agents, agentPaths: { home, stateDir },
    serviceOptions: { autoWatch: false, recoverOnStart: false, docsBase, home, memory: { home, env: {} }, conversations: { home, env: {} }, keepAgents: false, cloudView: false,
      createBotEngine, botMonitorOptions: { now, debounceMs: 0 } },
    computerRounds: 0, isThisComputer: () => true, authorizeRead: () => null, authorizeWrite: () => null,
    readJson: async req => { let s = ""; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; },
    send: (res, status, data) => { res.statusCode = status; res.body = data; },
  });
  const service = api.service;
  let restarted = null;
  t.after(async () => {
    restarted?.close();
    for (const [key, run] of [...service.runs]) { try { run.child?.kill?.("SIGTERM"); } catch {} service.runs.delete(key); }
    try { await api.close(); } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  });
  const call = async (method, url, body) => {
    const u = new URL(url, "http://local");
    const req = { method, url: u.pathname, headers: {}, async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)); } };
    const res = { setHeader() {}, writeHead() {}, end() {} };
    await api.handle(req, res, u);
    return { status: res.statusCode, body: res.body };
  };

  const project = service.store.create({ name: "Deploys", docsPath: path.join(docsBase, "Deploys") });
  Object.assign(project, { follow: false, autoWake: false, offerSkill: false });
  service.store.save();

  // Eight Tasks, all running and held at their gates.
  const names = ["a", "b", "c", "d", "e", "f", "opts", "hang"];
  const tasks = {};
  for (const n of names) tasks[n] = await service.createTopic(project, { text: `GATE-${n} job ${n}`, agent: "claude", start: true });
  await until(() => names.every(n => service.heldWorks(project, tasks[n].slug).length), 20000, "eight running Tasks");
  for (const n of names) tasks[n].code = service.buildSingleLineFast(project, tasks[n].slug).line.code;
  const taskCount = () => service.store.projects.length && fs.readdirSync(path.join(project.docsPath, "lines")).filter(f => f.endsWith(".md")).length;
  const tasksBefore = taskCount();
  assert.equal(tasksBefore, 8);

  // A custom all-project Bot named PenEcho2 starts the watch with one model call.
  const made = await call("POST", "/api/lines/bots", { name: "PenEcho2", scope: { kind: "all" } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const bot = made.body.bot;
  await call("POST", `/api/lines/bots/${bot.id}/stop`, {});
  assert.ok(engine, "the Bot engine was created");
  watchCall = { do: "create", lines: names.map(n => tasks[n].code), minutes: 2 };
  await engine.send(bot.id, { id: "req-watch", text: `每2分钟汇报 ${watchCall.lines.join(" ")} 的进度，有阻塞立即提醒，全部完成自动停止` });
  assert.equal(modelCalls, 1);
  const monitors = service.botMonitors;
  const [watch] = monitors.list({ id: bot.id });
  assert.ok(watch, "one active watch");
  assert.equal(watch.minutes, 2);
  assert.equal(watch.count, 8);
  const cardMsg = readMessages(stateDir, bot.id).find(m => m.card?.type === "watch");
  assert.ok(cardMsg, "the watch card is in the chat");
  assert.equal(monitors.get(watch.id).messageId, cardMsg.id, "the card message is bound");
  assert.equal(cardMsg.card.state, "active");
  assert.equal(monitors.activeTimerCount(), 1);

  const notices = () => readMessages(stateDir, bot.id).filter(m => m.role === "notice" && !m.card);
  // Nothing changed for 2 minutes: the chat still gets the progress summary.
  clock += 120_000;
  await monitors.tick();
  let got = notices();
  assert.equal(got.length, 1, JSON.stringify(got.map(m => m.text)));
  assert.match(got[0].text, /^进度/);
  assert.match(got[0].text, /0\/8 完成 · 8 运行中/);
  for (const n of names) assert.match(got[0].text, new RegExp(tasks[n].code));

  // The question and the stop alert at once, before the next 2-minute mark.
  fake.open("opts");
  got = await until(() => { const m = notices(); return m.length >= 2 && m; }, 20000, "question alert");
  assert.match(got[1].text, /^任务受阻 · /);
  assert.match(got[1].text, new RegExp(tasks.opts.code));
  assert.match(got[1].text, /Which region should we deploy to\?/);
  await service.stopWork(project, tasks.hang.slug);
  got = await until(() => { const m = notices(); return m.length >= 3 && m; }, 20000, "stop alert");
  assert.match(got[2].text, new RegExp("^任务受阻 · " + tasks.hang.code));
  // The same blockers do not alert again.
  monitors.onNotice({ project, slug: tasks.opts.slug });
  monitors.onNotice({ project, slug: tasks.hang.slug });
  await monitors.tick();
  await wait(200);
  assert.equal(notices().length, 3);

  // Restart: a new monitor on the same folder keeps the watch and its next report time.
  const due = monitors.get(watch.id).nextReportAt;
  monitors.close();
  const store2 = createBotStore({ directory: stateDir });
  t.after(() => store2.close?.());
  restarted = createBotMonitors({ directory: stateDir, service, store: store2, now, debounceMs: 0 });
  assert.equal(restarted.get(watch.id).nextReportAt, due);
  assert.equal(restarted.activeTimerCount(), 1);
  clock = due;
  await restarted.tick();
  got = notices();
  assert.equal(got.length, 4);
  assert.match(got[3].text, /^进度/);
  assert.match(got[3].text, /2 阻塞/);
  service.botMonitors = restarted;

  // Finish everything: answer the question, retry the stopped Task, let the rest through their gates.
  const pendingBot = { id: bot.id, scope: { kind: "all", projectId: "" } };
  const item = await until(async () => (await service.botPending.list(pendingBot)).items?.find(i => i.line === tasks.opts.slug), 20000, "pending question");
  await service.botPending.resolve(pendingBot, { key: item.key, kind: "reply", answers: { [item.key]: item.values?.[0] ?? "Tokyo" } });
  fake.open("hang");
  await service.act(project, tasks.hang.slug, "retry");
  for (const n of ["a", "b", "c", "d", "e", "f"]) fake.open(n);
  const final = await until(() => notices().find(m => /^已完成 · 自动停止/.test(m.text)), 30000, "final summary").catch(e => {
    const snap = names.map(n => { const l = service.buildSingleLineFast(project, tasks[n].slug).line; return [n, l.status, l.why, service.heldWorks(project, tasks[n].slug).length]; });
    if (process.env.WATCH_E2E_DEBUG) console.log(fs.readFileSync(path.join(root, "prompts.log"), "utf8"));
    throw new Error(e.message + " " + JSON.stringify(snap) + " " + JSON.stringify(notices().map(m => m.text)));
  });
  assert.match(final.text, /8\/8 完成/);
  const doneWatch = restarted.get(watch.id);
  assert.equal(doneWatch.state, "completed");
  assert.equal(doneWatch.ended, true);
  assert.equal(restarted.activeTimerCount(), 0);
  const card = readMessages(stateDir, bot.id).filter(m => m.id === cardMsg.id).pop();
  assert.equal(card.card.state, "completed");
  assert.equal(card.card.done, "已完成 · 自动停止");
  assert.ok((card.rev || 0) > (cardMsg.rev || 0), "the card was revised in place");

  // Ten more minutes: nothing else is posted, no Task was made and the model was called once.
  const count = notices().length;
  clock += 600_000;
  await restarted.tick();
  await wait(200);
  assert.equal(notices().length, count);
  assert.equal(taskCount(), tasksBefore);
  assert.equal(modelCalls, 1);

  // The card renders Completed with no buttons in the chat page.
  const html = chatPage().card(card.card, card.id);
  assert.match(html, /bt-pill bt-done">已完成</);
  assert.doesNotMatch(html, /<button|watch-(now|off|on)/);
});

function chatPage() {
  const vm = require("node:vm");
  const context = { fetch: async () => ({ ok: true, json: async () => ({}) }), HOSTED: null, ACT: {}, S: { projects: [], route: { view: "bots" } },
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    esc: v => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"), ic: () => "", linesIsZh: () => true,
    TextDecoder, URL, console, setTimeout, clearTimeout };
  const root = path.join(__dirname, "../../apps/web/lines");
  vm.runInNewContext(fs.readFileSync(path.join(root, "markdown.js"), "utf8"), context);
  return vm.runInNewContext(fs.readFileSync(path.join(root, "bots.js"), "utf8") + "\nBotsPage", context);
}
