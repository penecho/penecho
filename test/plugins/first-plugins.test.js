"use strict";
require("../helpers/safety.js");
// The plugins that come with PenEcho, tried the way an author tries one: with packages/plugin-sdk/testing.mjs and no PenEcho.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), test = require("node:test");
const ROOT = path.join(__dirname, "../../plugins"), load = async (id, options) => (await import("../../packages/plugin-sdk/testing.mjs")).loadPlugin(path.join(ROOT, id), options);

test("every plugin that comes with PenEcho is right, and says itself in Chinese too", async () => {
  const { pack } = await import("../../modules/plugins/files.mjs"), ids = fs.readdirSync(ROOT, { withFileTypes:true }).filter(one => one.isDirectory()).map(one => one.name);
  assert.ok(ids.length >= 2);
  for (const id of ids) {
    const { manifest } = await pack(path.join(ROOT, id));
    assert.equal(manifest.id, id);
    assert.ok(manifest.names.zh?.name && manifest.names.zh.description, `${id} has no Chinese name`);
  }
});

const TASK = { project:"p1", projectName:"Shop", task:"login", title:"Fix the login page", work:"work-1", agent:"codex", minutes:4 };
test("Task messages: each service gets the words the way it reads them", async () => {
  const sent = [], plugin = await load("task-webhook", { settings:{ address:"https://hooks.slack.com/services/x" }, fetch:async (url, init) => { sent.push({ url, ...JSON.parse(init.body) }); return { ok:true, status:200 }; } });
  await plugin.event("task.finished", { ...TASK, result:"done", summary:"**Fixed** the form.\nMore." });
  await plugin.event("task.asked", { ...TASK, question:"Which colour?" });
  await plugin.event("task.finished", { ...TASK, result:"stopped", why:"Out of credits" });
  assert.deepEqual(sent.map(one => one.text), ["Finished: Fix the login page (Shop, codex, 4 min)\nFixed the form.", "Needs your answer: Fix the login page (Shop)\nWhich colour?", "Stopped: Fix the login page (Shop, codex, 4 min)\nOut of credits"]);
  const { bodyFor } = await import("../../plugins/task-webhook/main.mjs");
  assert.deepEqual(bodyFor("https://discord.com/api/webhooks/1", "@everyone hi").allowed_mentions, { parse:[] });
  assert.equal(bodyFor("https://open.feishu.cn/hook/1", "hi").content.text, "hi");
  assert.equal(bodyFor("https://oapi.dingtalk.com/robot", "hi").text.content, "hi");
  assert.equal(bodyFor("https://example.com/", "hi", { name:"task.finished" }).event.name, "task.finished");
  const quiet = await load("task-webhook", { settings:{ address:"https://a.example/", finished:false } });
  await quiet.event("task.finished", { ...TASK, result:"done" });
  assert.deepEqual(quiet.calls, []);
  await assert.rejects((await load("task-webhook")).run("task-webhook.send", { text:"hi" }), /Fill in/);
});

test("Week in review: what finished in time and what waits, by project", async () => {
  const now = new Date().toISOString(), old = "2020-01-01T00:00:00.000Z", tasks = [{ title:"New", state:"finished", updatedAt:now, agent:"claude" }, { title:"Old", state:"finished", updatedAt:old }, { title:"Asks", state:"needs-you", updatedAt:old }];
  const plugin = await load("week-review", { answers:{ "projects.list":() => ({ projects:[{ project:"p1", name:"Shop" }, { project:"p2", name:"Empty" }] }), "tasks.list":({ project }) => ({ tasks:project === "p1" ? tasks : [] }) } });
  assert.deepEqual(await plugin.run("week-review.write", { days:7 }), { finished:1, waiting:1, text:"# The last 7 days\n\n1 finished, 1 waiting for you.\n\n## Shop\n\nFinished\n- New (claude)\n\nWaiting for you\n- Asks" });
});
