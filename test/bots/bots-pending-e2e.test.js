"use strict";
require("../helpers/safety.js");
// End to end: three Tasks wait for the person at once (a free-text Grill question, a question with options, a permission request).
// The Bot chat gets one Needs-you card each, the pending list shows all three with the same keys, and each answer reaches its own
// Task only. A typed "yes" cannot pass the permission, and handled items leave the list.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");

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

// A stand-in Claude Code. Its first prompt decides how it stops: FREE → a free-text ask tag, OPTS → an ask with options,
// PERM → a can_use_tool request. Every prompt it is given is appended to prompts.log so the test sees where answers went.
function fakeClaude(dir) {
  const script = path.join(dir, "fake-claude.js");
  const log = path.join(dir, "prompts.log");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const say = o => process.stdout.write(JSON.stringify(o) + "\\n");
const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const reply = text => {
  say({ type: "assistant", message: { id: "m" + Date.now(), model: "claude-opus-5-5", content: [{ type: "text", text }], usage } });
  say({ type: "result", subtype: "success", is_error: false, result: text, usage });
};
const textOf = o => { const c = o.message?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map(x => x.text || "").join("\\n") : ""; };
let buf = "", mode = "";
process.stdin.on("data", d => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type === "user") {
      const text = textOf(o);
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, text }) + "\\n");
      say({ type: "system", subtype: "init", session_id: "fake-" + process.pid, model: "claude-opus-5-5" });
      if (/ANSWERED-/.test(text) || mode) { reply("Thanks, continuing."); continue; }
      if (/MARK-FREE/.test(text)) { mode = "free"; reply("I need one fact.\\n\\nWhat should the new file be called?\\n\\n<!-- penecho: ask=\\"What should the new file be called?\\" -->"); }
      else if (/MARK-OPTS/.test(text)) { mode = "opts"; reply("Pick one.\\n\\n<!-- penecho: ask=\\"Which colour should the button be? | Blue | Red\\" -->"); }
      else if (/MARK-PERM/.test(text)) { mode = "perm"; say({ type: "control_request", request_id: "perm-1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "python3 run_me.py", description: "Run it" } } }); }
      else reply("Done.");
    } else if (o.type === "control_response") {
      const behavior = o.response?.response?.behavior || "deny";
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, permission: behavior }) + "\\n");
      reply(behavior === "allow" ? "Allowed and ran it." : "Denied.");
    }
  }
}).on("end", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
`);
  return { script, log };
}

test("three waiting Tasks show in the Bot chat and each answer reaches only its own Task", { timeout: 90000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bots-pending-e2e-"));
  const home = path.join(root, "home"), stateDir = path.join(root, "state"), docsBase = path.join(root, "docs");
  for (const d of [home, stateDir, docsBase]) fs.mkdirSync(d, { recursive: true });
  const { script, log } = fakeClaude(root);
  const agents = createAgents({
    env: { PATH: "", HOME: home }, paths: { home, stateDir }, appFolders: [], isRunning: () => false,
    extra: { claude: { name: "Claude Code", mono: "Cl", color: "#a8502a", role: "Build",
      resolve: () => ({ command: process.execPath, prefixArgs: [script] }),
      command: launch => ({ command: launch.command, args: [...launch.prefixArgs], stdin: true, input: "stream-json", ownInstructions: true, permissionMode: "default" }) } },
  });
  const api = createProjectLines({
    directory: stateDir, docsBase, agents, agentPaths: { home, stateDir },
    serviceOptions: { autoWatch: false, recoverOnStart: false, docsBase, home, memory: { home, env: {} }, conversations: { home, env: {} }, keepAgents: false, cloudView: false },
    computerRounds: 0, isThisComputer: () => true, authorizeRead: () => null, authorizeWrite: () => null,
    readJson: async () => ({}), send: () => {},
  });
  const service = api.service;
  t.after(async () => {
    for (const [key, run] of [...service.runs]) { try { run.child?.kill?.("SIGTERM"); } catch {} service.runs.delete(key); }
    try { await api.close(); } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  });

  const project = service.store.create({ name: "Waits", docsPath: path.join(docsBase, "Waits") });
  Object.assign(project, { follow: false, autoWake: false, offerSkill: false });
  service.store.save();
  const pending = service.botPending;
  assert.ok(pending, "createBots sets service.botPending");
  // The project's Bot is started (someone wrote in it), so notices land in its chat.
  withBotStore(stateDir, store => { store.list(service.store.projects); store.append("p-" + project.id, { role: "user", text: "hi" }); });

  const free = await service.createTopic(project, { text: "MARK-FREE make a file", agent: "claude", start: true });
  const opts = await service.createTopic(project, { text: "MARK-OPTS style the button", agent: "claude", start: true });
  const perm = await service.createTopic(project, { text: "MARK-PERM run the script", agent: "claude", start: true });

  const bot = { id: "p-" + project.id, scope: { kind: "project", projectId: project.id } };
  const listNow = async () => {
    const first = pending.list(bot);
    if (first.partial) await service.cachedStateAsync(project);
    return pending.list(bot);
  };
  const items = await until(async () => {
    service.states?.delete?.(project.id);
    const got = await listNow();
    return got.items.length >= 3 && got.items;
  }, 20000, "three pending items");

  const bySlug = slug => items.find(i => i.line === slug);
  const iFree = bySlug(free.slug), iOpts = bySlug(opts.slug), iPerm = bySlug(perm.slug);
  assert.ok(iFree && iOpts && iPerm, "one item per waiting Task: " + JSON.stringify(items.map(i => [i.line, i.key])));
  assert.equal(iFree.kind, "reply");
  assert.match(iFree.text, /What should the new file be called\?/);
  assert.equal(iOpts.kind, "reply");
  assert.match(iOpts.text, /Which colour should the button be\?/);
  assert.deepEqual(iOpts.options, ["Blue", "Red"]);
  assert.equal(iPerm.kind, "confirm");
  assert.equal(iPerm.confirmOf, "approval");
  for (const i of [iFree, iOpts, iPerm]) { assert.match(i.ref, /^[A-Z]+-\d+$/); assert.ok(i.title); }

  // Every waiting Task sent a Needs-you card to the Bot chat, under the same key as its pending item.
  const notices = await until(() => {
    const msgs = readNotices(stateDir, bot.id);
    const keys = msgs.filter(m => m.role === "notice" && m.card?.type === "needs").map(m => m.card.key);
    return [iFree, iOpts, iPerm].every(i => keys.includes(i.key)) && keys;
  }, 10000, "Needs-you cards with matching keys").catch(e => {
    const msgs = readNotices(stateDir, bot.id);
    throw new Error(e.message + " — cards: " + JSON.stringify(msgs.map(m => m.card && [m.card.type, m.card.key])) + " items: " + JSON.stringify(items.map(i => i.key)));
  });
  assert.ok(notices.length >= 3);

  // A typed "yes" cannot pass the permission.
  await assert.rejects(pending.resolve(bot, { key: iPerm.key, kind: "reply", text: "yes" }), e => e.code === "CONFIRM_NEEDS_CLICK" && e.status === 409);
  await assert.rejects(pending.resolve(bot, { key: iPerm.key, kind: "confirm", text: "yes" }), e => e.code === "CONFIRM_NEEDS_CLICK");

  // The free-text answer reaches only its own Task.
  const before = fs.readFileSync(log, "utf8");
  const r1 = await pending.resolve(bot, { key: iFree.key, kind: "reply", text: "ANSWERED-FREE notes.md" });
  assert.equal(r1.ok, true);
  assert.ok(!r1.items.some(i => i.key === iFree.key), "handled item left the list");
  await until(() => fs.readFileSync(log, "utf8").slice(before.length).includes("ANSWERED-FREE notes.md"), 15000, "free answer delivered");

  const r2 = await pending.resolve(bot, { key: iOpts.key, kind: "reply", answers: { [iOpts.key]: iOpts.values?.[1] ?? "Red" } });
  assert.equal(r2.ok, true);
  assert.ok(!r2.items.some(i => i.key === iOpts.key));
  await until(() => fs.readFileSync(log, "utf8").slice(before.length).includes("Which colour should the button be?: Red"), 15000, "option answer delivered");

  const r3 = await pending.resolve(bot, { key: iPerm.key, kind: "confirm", value: iPerm.values[iPerm.options.indexOf("Allow")] });
  assert.equal(r3.ok, true);
  await until(() => /"permission":"allow"/.test(fs.readFileSync(log, "utf8")), 15000, "permission allowed");

  // Each answer went to one Task only: one prompt carries each, never both, and the permission was answered once.
  const lines = fs.readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l));
  const withFree = lines.filter(l => String(l.text || "").includes("ANSWERED-FREE notes.md"));
  const withColour = lines.filter(l => String(l.text || "").includes("Which colour should the button be?: Red"));
  assert.equal(withFree.length, 1);
  assert.equal(withColour.length, 1);
  assert.notEqual(withFree[0].pid, withColour[0].pid);
  assert.ok(!withFree[0].text.includes("Which colour"));
  assert.ok(!withColour[0].text.includes("ANSWERED-FREE"));
  assert.equal(lines.filter(l => l.permission).length, 1);

  // Nothing is left waiting once all three are handled.
  const after = await until(async () => {
    service.states?.delete?.(project.id);
    const got = await listNow();
    return !got.items.some(i => [iFree.key, iOpts.key, iPerm.key].includes(i.key)) && got;
  }, 20000, "list empty of handled items");
  assert.ok(after);
});

function withBotStore(stateDir, fn) {
  const { createBotStore } = require("../../modules/bots/store.js");
  const store = createBotStore({ directory: stateDir });
  try { return fn(store); } finally { store.close?.(); }
}
function readNotices(stateDir, botId) {
  return withBotStore(stateDir, store => store.messages(botId, { after: 0 }));
}
