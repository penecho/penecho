"use strict";
require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const sharp = require("sharp");

const { Service } = require("../../modules/lines/service.js");
const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
const { createBots } = require("../../modules/bots/http.js");
const F = require("../../modules/projects/format.js");
const { startFakeModelCloud } = require("../helpers/fake-model-cloud.js");

function parseSse(raw) {
  return String(raw || "")
    .split(/\r?\n\r?\n/)
    .filter(Boolean)
    .map(frame => {
      const event = /^event:\s*(\w+)/m.exec(frame)?.[1];
      const dataText = frame
        .split(/\r?\n/)
        .filter(l => l.startsWith("data:"))
        .map(l => l.slice(5))
        .join("\n");
      return event ? { event, data: JSON.parse(dataText || "{}") } : null;
    })
    .filter(Boolean);
}

async function createDispatchApp(t, { script = [], stateDir, docsPath, cloud: existingCloud, cloudShare = null } = {}) {
  const root = stateDir ? null : fs.mkdtempSync(path.join(os.tmpdir(), "bot-dispatch-"));
  const effectiveStateDir = stateDir || path.join(root, "state");
  const effectiveDocsPath = docsPath || path.join(root, "project-docs");
  fs.mkdirSync(effectiveStateDir, { recursive: true });
  fs.mkdirSync(effectiveDocsPath, { recursive: true });

  const cloud = existingCloud || await startFakeModelCloud({ script });
  if (!existingCloud) t.after(() => cloud.close());

  const startedWorkers = [];
  const service = new Service({
    directory: effectiveStateDir,
    autoWatch: false,
    agents: {
      available: () => [{ id: "fake", available: true, runs: true }],
      nameOf: id => id,
      env: {},
    },
  });

  const preset = { id: "fake-preset", agent: "fake", name: "Fake", available: true, allowDelegation: true };
  service.presets = {
    list: () => ({ presets: [preset], default: "fake-preset" }),
    get: id => (id === "fake-preset" ? preset : null),
  };

  let project = service.store.projects.find(p => p.docsPath === effectiveDocsPath);
  if (!project) {
    project = service.store.create({
      name: "CloudApp",
      docsPath: effectiveDocsPath,
    });
    project.follow = false;
    service.store.save();
  }

  // Prevent launching any external agent binary; record every worker launch cleanly.
  service.begin = async (p, slug) => { startedWorkers.push({ kind: "begin", project: p.id, slug }); };
  service.next = async (p, slug) => { startedWorkers.push({ kind: "next", project: p.id, slug }); };
  service.launch = async (p, slug) => { startedWorkers.push({ kind: "launch", project: p.id, slug }); };
  service.startRuntime = () => {};

  const orchestrator = createOrchestrator({ service, directory: effectiveStateDir });
  service.orchestrator = orchestrator;

  const penechoSource = {
    signedIn: () => true,
    connection: async () => ({
      id: "fake",
      apiUrl: cloud.origin,
      apiModel: "fake",
      apiKey: "test-key",
      apiFormat: "openai",
      hosted: true,
    }),
  };

  const events = [];
  service.eventBus = { publish: (...args) => events.push(args) };

  const api = createBots({
    directory: effectiveStateDir,
    service,
    cloudShare,
    penechoSource,
    readJson: async req => {
      let body = "";
      for await (const chunk of req) body += chunk;
      return JSON.parse(body || "{}");
    },
    send: (res, status, data) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    },
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    api.route(req, res, url, url.pathname.split("/").slice(3)).catch(err => {
      if (!res.headersSent) {
        res.writeHead(err.status || 500, { "content-type": "application/json" })
          .end(JSON.stringify({ code: err.code || "BOT_ERROR", error: err.message }));
      } else {
        res.end();
      }
    });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/lines/bots`;

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    api.close();
    orchestrator.close();
    server.close();
    server.closeAllConnections();
    service.close?.();
  };

  t.after(async () => {
    await close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  const request = (suffix = "", body, method = body !== undefined ? "POST" : "GET") =>
    fetch(baseUrl + suffix, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  return {
    botId: `p-${project.id}`,
    project,
    service,
    orchestrator,
    api,
    cloud,
    startedWorkers,
    events,
    request,
    close,
    stateDir: effectiveStateDir,
    docsPath: effectiveDocsPath,
  };
}

test("automatic dispatch isolates separate requests and supports mid-reply steer-in with PNG bytes", async t => {
    const buttonPng = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 30, g: 120, b: 220, alpha: 1 } },
    }).png().toBuffer();

    const llmCalls = [];
    let releaseSteerTurn;
    const steerTurnEntered = new Promise(resolve => {
      releaseSteerTurn = { notify: resolve, release: null };
    });
    const steerTurnGate = new Promise(resolve => { releaseSteerTurn.release = resolve; });

    const openaiChunk = (delta, finish = null) =>
      `data: ${JSON.stringify({ id: "cmpl-dispatch", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

    const llmServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      llmCalls.push(body);
      const userMsgs = (body.messages || []).filter(m => m.role === "user");
      const serialized = JSON.stringify(userMsgs);
      const hasToolResult = (body.messages || []).some(m => m.role === "tool");

      res.writeHead(200, { "content-type": "text/event-stream" });
      if (serialized.includes("deploy the latest Cloud changes") && !serialized.includes("remove this") && !hasToolResult) {
        res.write(openaiChunk({
          role: "assistant",
          tool_calls: [{
            index: 0,
            id: "call_deploy_1",
            type: "function",
            function: {
              name: "task",
              arguments: JSON.stringify({
                do: "create-line",
                title: "Deploy Cloud to staging.example.invalid",
                task: "Merge and deploy the latest Cloud changes to fake target staging.example.invalid.",
              }),
            },
          }],
        }));
        res.write(openaiChunk({}, "tool_calls"));
        return res.end("data: [DONE]\n\n");
      }
      if (serialized.includes("inspect toolbar") && !serialized.includes("remove this")) {
        releaseSteerTurn.notify();
        await steerTurnGate;
        res.write(openaiChunk({ role: "assistant", content: "Inspecting toolbar..." }));
        res.write(openaiChunk({}, "stop"));
        return res.end("data: [DONE]\n\n");
      }
      if (serialized.includes("remove this") && !hasToolResult) {
        res.write(openaiChunk({
          role: "assistant",
          tool_calls: [{
            index: 0,
            id: "call_button_1",
            type: "function",
            function: {
              name: "task",
              arguments: JSON.stringify({
                do: "create-line",
                title: "Remove highlighted button",
                task: "Remove the highlighted toolbar button shown in the attached screenshot.",
              }),
            },
          }],
        }));
        res.write(openaiChunk({}, "tool_calls"));
        return res.end("data: [DONE]\n\n");
      }
      const reply = serialized.includes("remove this")
        ? "Button removal Task started."
        : "Deployment Task started.";
      res.write(openaiChunk({ role: "assistant", content: reply }));
      res.write(openaiChunk({}, "stop"));
      res.end("data: [DONE]\n\n");
    });
    await new Promise(resolve => llmServer.listen(0, "127.0.0.1", resolve));
    const llmOrigin = `http://127.0.0.1:${llmServer.address().port}`;
    t.after(() => { llmServer.close(); llmServer.closeAllConnections(); });

    const fakeCloud = { origin: llmOrigin, close: async () => {} };
    const app2 = await createDispatchApp(t, { cloud: fakeCloud });

    // 1. Separate request 1: "deploy the latest Cloud changes" (zero images).
    const res1 = await app2.request(`/${app2.botId}/messages`, {
      id: "msg-94",
      text: "deploy the latest Cloud changes",
    });
    assert.equal(res1.status, 200);
    const events1 = parseSse(await res1.text());
    assert.ok(events1.every(e => e.data.requestId === "msg-94"));
    assert.equal(events1.at(-1).event, "done");

    // 2. Start turn 2 ("inspect toolbar"), then steer PNG + "remove this" directly into it while Working!
    const p2 = app2.request(`/${app2.botId}/messages`, {
      id: "msg-95",
      text: "inspect toolbar",
    });
    await steerTurnEntered;

    const p3 = app2.request(`/${app2.botId}/messages`, {
      id: "msg-96",
      text: "remove this",
      attachments: [{ name: "button.png", data: buttonPng.toString("base64") }],
    });
    for (let i = 0; i < 200 && !app2.api.store.getMessage(app2.botId, "msg-96"); i++) {
      await new Promise(r => setTimeout(r, 10));
    }
    releaseSteerTurn.release();

    const [res2, res3] = await Promise.all([p2, p3]);
    assert.equal(res2.status, 200);
    assert.equal(res3.status, 200);
    const events2 = parseSse(await res2.text());
    const events3 = parseSse(await res3.text());

    // Verify steer-in events (never queued!) and isolation from msg-94.
    assert.ok(events2.every(e => e.data.requestId === "msg-95"));
    assert.ok(events3.every(e => e.data.requestId === "msg-96"));
    assert.equal(events3.some(e => e.event === "progress" && e.data.phase === "queued"), false);
    assert.ok(events3.some(e => e.event === "steered" && e.data.steeredInto === "msg-95"));
    assert.equal(events2.at(-1).event, "done");
    assert.equal(events3.at(-1).event, "done");

    // Verify msg-94 had NO image and NO words from msg-96, while steered step received button.png.
    const req1LlmText = JSON.stringify(llmCalls[0]);
    assert.doesNotMatch(req1LlmText, /remove this|data:image\//);
    const steeredLlmCall = llmCalls.find(c => JSON.stringify(c.messages).includes("remove this"));
    assert.ok(steeredLlmCall);
    assert.match(JSON.stringify(steeredLlmCall.messages.filter(m => m.role === "user")), /data:image\//);

    const { messages } = await (await app2.request(`/${app2.botId}/messages`)).json();
    assert.equal(messages.some(m => m.card?.type === "confirm"), false);
    assert.equal(app2.startedWorkers.length, 2);
    const deployTaskCard = messages.find(m => m.card?.type === "task" && m.requestId === "msg-94");
    const buttonTaskCard = messages.find(m => m.card?.type === "task" && m.requestId === "msg-95");
    assert.ok(deployTaskCard.card.line);
    assert.ok(buttonTaskCard.card.line);
    assert.notEqual(deployTaskCard.card.line, buttonTaskCard.card.line, "two distinct Task IDs");

    // Inspect the actual stored Task markdown files and attached image bytes on disk!
    const deployDoc = F.parseLine(app2.service.readDoc(app2.project, deployTaskCard.card.line));
    const buttonDoc = F.parseLine(app2.service.readDoc(app2.project, buttonTaskCard.card.line));

    assert.equal(deployDoc.asks.length, 1);
    assert.match(deployDoc.asks[0].text, /staging\.example\.invalid/);
    assert.match(deployDoc.asks[0].text, /deploy the latest Cloud changes/);
    assert.doesNotMatch(deployDoc.asks[0].text, /remove this/);
    assert.equal(deployDoc.asks[0].pictures.length, 0, "deployment Task must have zero images");

    assert.equal(buttonDoc.asks.length, 1);
    assert.match(buttonDoc.asks[0].text, /Remove the highlighted toolbar button/);
    assert.match(buttonDoc.asks[0].text, /remove this/);
    assert.doesNotMatch(buttonDoc.asks[0].text, /deploy the latest Cloud changes|staging\.example\.invalid/);
    assert.equal(buttonDoc.asks[0].pictures.length, 1, "button Task must have its steered image");

    const buttonLineFile = path.join(app2.docsPath, "lines", `${buttonTaskCard.card.line}.md`);
    const savedPicPath = path.resolve(path.dirname(buttonLineFile), buttonDoc.asks[0].pictures[0].href);
    assert.ok(fs.existsSync(savedPicPath), "attached PNG exists on disk inside Task files");
    assert.deepEqual(fs.readFileSync(savedPicPath), buttonPng, "saved PNG matches exact original bytes");
  });

test("Stop cancels active steered turn while preserving completed writes, and two concurrent tabs share one live request", async t => {
  const app = await createDispatchApp(t, {
    script: [
      { tool: "task", args: { do: "create-line", title: "First completed task", task: "Add a status badge to the navbar." } },
      "Started first task.",
      "stall",
    ],
  });

  // 1. Complete Request 1 (creates a real Task).
  const r1 = await app.request(`/${app.botId}/messages`, { id: "req-done-1", text: "add a status badge" });
  const e1 = parseSse(await r1.text());
  assert.equal(e1.at(-1).event, "done");
  assert.equal(app.startedWorkers.length, 1);

  // 2. Start stalled Request 2 and steer Request 3 into it.
  const p2 = app.request(`/${app.botId}/messages`, { id: "req-stall-2", text: "slow task" });
  for (let i = 0; i < 100 && app.cloud.calls.length < 3; i++) await new Promise(r => setTimeout(r, 10));
  const p3 = app.request(`/${app.botId}/messages`, { id: "req-steer-3", text: "steered task" });
  await new Promise(r => setTimeout(r, 30));

  // Cancel active steered turn via POST /stop -> cancels both req-stall-2 and steered req-steer-3!
  const stopActive = await app.request(`/${app.botId}/stop`, {});
  assert.equal((await stopActive.json()).stopped, true);
  const [e2, e3] = [parseSse(await (await p2).text()), parseSse(await (await p3).text())];
  assert.equal(e2.at(-1).event, "error");
  assert.equal(e2.at(-1).data.code, "ABORTED");
  assert.ok(e3.some(e => e.event === "steered" && e.data.steeredInto === "req-stall-2"));
  assert.equal(e3.at(-1).event, "error");
  assert.equal(e3.at(-1).data.code, "ABORTED");

  // Completed Task from Request 1 is completely preserved.
  const { messages } = await (await app.request(`/${app.botId}/messages`)).json();
  assert.equal(messages.filter(m => m.card?.type === "task").length, 1);
  assert.equal(app.startedWorkers.length, 1);

  // 3. Two concurrent tabs observing the same requestId: Tab A disconnects, Tab B still finishes; only 1 inference runs.
  app.cloud.script([{ slow: 140 }]);
  const tabA = app.request(`/${app.botId}/messages`, { id: "shared-tab-req", text: "status check" });
  for (let i = 0; i < 100 && app.cloud.calls.length < 1; i++) await new Promise(r => setTimeout(r, 10));
  const tabB = app.request(`/${app.botId}/messages`, { id: "shared-tab-req", text: "status check" });
  await new Promise(r => setTimeout(r, 20));
  const resA = await tabA;
  await resA.body.cancel();
  const eB = parseSse(await (await tabB).text());
  assert.equal(eB.at(-1).event, "done");
  assert.equal(eB.at(-1).data.requestId, "shared-tab-req");
  assert.equal(app.cloud.calls.length, 1, "concurrent tabs shared one inference");
});

test("dropped response after committed card preserves card and reports error; provider failure never looks like dispatch; server restart recovers safely", async t => {
  const rename = { do:"rename", title:"Deploy after restart" };
  const app1 = await createDispatchApp(t, {
    script: [
      // 1. Committed Task card followed by dropped stream before prose arrives.
      { tool: "task", args: { do: "create-line", title: "Add export CSV button", task: "Add export CSV button to settings." } },
      "error-event",
      // 2. Pure provider failure with zero committed writes.
      "error-event",
      // 3. Pending confirmation card followed by dropped stream before prose arrives.
      { tool: "task", args: rename },
      "error-event",
      // 4. Settled normal write for restart replay proof.
      { tool: "task", args: { do: "create-line", title: "Settled before restart", task: "Add keyboard shortcut help dialog." } },
      "Started keyboard shortcut Task.",
    ],
  });

  // 1. Dropped response after committed Task card.
  const dropRes = await app1.request(`/${app1.botId}/messages`, { id: "req-drop-task", text: "add export CSV button" });
  const dropEvents = parseSse(await dropRes.text());
  assert.ok(dropEvents.some(e => e.event === "message" && e.data.message?.card?.type === "task"), "committed Task card was emitted");
  assert.equal(dropEvents.at(-1).event, "error", "interrupted stream reports error, not done");
  assert.equal(app1.startedWorkers.length, 1);

  // 2. Provider failure with zero committed writes never looks like dispatch.
  const failRes = await app1.request(`/${app1.botId}/messages`, { id: "req-fail-pure", text: "do something" });
  const failEvents = parseSse(await failRes.text());
  assert.equal(failEvents.at(-1).event, "error");
  assert.equal(failEvents.some(e => e.event === "message" && e.data.message?.card), false);
  assert.equal(app1.startedWorkers.length, 1);

  rename.line = app1.startedWorkers[0].slug;
  // 3. Pending confirm card concludes cleanly even when model disconnects before prose arrives.
  const pendRes = await app1.request(`/${app1.botId}/messages`, { id: "req-pend-drop", text: "deploy release" });
  const pendEvents = parseSse(await pendRes.text());
  assert.ok(pendEvents.some(e => e.event === "message" && e.data.message?.card?.type === "confirm"));
  assert.equal(pendEvents.at(-1).event, "done");
  assert.equal(pendEvents.at(-1).data.pending, true);

  // 4. Settled write before server restart.
  const settledRes = await app1.request(`/${app1.botId}/messages`, { id: "req-settled-1", text: "add shortcut dialog" });
  const settledEvents = parseSse(await settledRes.text());
  assert.equal(settledEvents.at(-1).event, "done");
  assert.equal(app1.startedWorkers.length, 2);

  const { messages: beforeRestart } = await (await app1.request(`/${app1.botId}/messages`)).json();
  const pendingConfirm = beforeRestart.find(m => m.card?.type === "confirm" && m.requestId === "req-pend-drop");
  assert.ok(pendingConfirm);
  const callsBeforeRestart = app1.cloud.calls.length;

  // Shut down Server 1 and reopen Server 2 against the SAME stateDir + docsPath!
  const { stateDir, docsPath, botId } = app1;
  await app1.close();

  const app2 = await createDispatchApp(t, { stateDir, docsPath, script: [] });

  // Replaying settled requestId after restart returns settled result with ZERO new LLM calls and ZERO duplicate Task launch!
  const replayRes = await app2.request(`/${botId}/messages`, { id: "req-settled-1", text: "add shortcut dialog" });
  const replayEvents = parseSse(await replayRes.text());
  assert.equal(replayEvents.at(-1).event, "done");
  assert.equal(app2.cloud.calls.length, 0, "settled replay after restart must not call model");
  assert.equal(app2.startedWorkers.length, 0, "settled replay after restart must not relaunch Task");

  // Confirming the pending card created before restart succeeds ONCE on Server 2 and cannot be replayed!
  const confirmAfterRestart = await app2.request(`/${botId}/confirm`, {
    confirmId: pendingConfirm.card.confirmId,
    yes: true,
  });
  assert.equal(confirmAfterRestart.status, 200);
  const confirmPayload = await confirmAfterRestart.json();
  assert.equal(confirmPayload.message?.card?.done, "confirmed");
  assert.equal(app2.startedWorkers.length, 0);

  const confirmAgain = await app2.request(`/${botId}/confirm`, {
    confirmId: pendingConfirm.card.confirmId,
    yes: true,
  });
  assert.ok(confirmAgain.status >= 400);
  assert.equal(app2.startedWorkers.length, 0);
  assert.ok(callsBeforeRestart >= 7);
});

test("end-to-end HTTP dispatch rejects confirmation after account switch with 403 and launches zero Tasks", async t => {
  let activeOwner = "owner-alpha";
  const app = await createDispatchApp(t, {
    script: [
      { tool: "task", args: { do: "start-line", line: "saved", title: "Deploy production", task: "Merge and deploy latest release." } },
      "Ready to confirm.",
    ],
    cloudShare: {
      accountView: () => ({ plan: "Free" }),
      botOwner: () => activeOwner,
      bots: async () => { throw new Error("offline"); },
    },
  });

  const sendRes = await app.request(`/${app.botId}/messages`, {
    id: "req-e2e-owner",
    text: "deploy the latest release",
  });
  assert.equal(sendRes.status, 200);
  const events = parseSse(await sendRes.text());
  assert.equal(events.at(-1).event, "done");

  const { messages } = await (await app.request(`/${app.botId}/messages`)).json();
  const confirmCard = messages.find(m => m.card?.type === "confirm" && m.requestId === "req-e2e-owner");
  assert.ok(confirmCard);

  activeOwner = "owner-beta";
  const confirmRes = await app.request(`/${app.botId}/confirm`, {
    confirmId: confirmCard.card.confirmId,
    yes: true,
  });
  assert.equal(confirmRes.status, 403);
  assert.equal((await confirmRes.json()).code, "BOT_OWNER_MISMATCH");
  assert.equal(app.startedWorkers.length, 0);
});

test("a bare first request asks about the target, then dispatches exactly once after the answer", async t => {
  const question = "要修复哪一处？是聊天消息丢失，还是侧栏跳转错误？";
  const app = await createDispatchApp(t, { script: [
    { tool:"task", args:{ do:"create-line", task:"修复这个" } },
    { reply:question },
    { tool:"task", args:{ do:"create-line", title:"Fix Bot chat", task:"Fix Bot chat steering with no dropped messages." } },
    { reply:"已启动任务。" }
  ] });
  const url = `/${app.botId}/messages`;
  const send = async (id,text) => parseSse(await (await app.request(url,{ id,text })).text());
  const first = await send("ambiguous","修复这个");
  assert.equal(app.startedWorkers.length,0);
  assert.ok(first.some(e => e.data.message?.text === question));
  assert.match(JSON.stringify(app.cloud.calls[0].body),/Grill Me question/);
  assert.match(JSON.stringify(app.cloud.calls[1].body),/Not started/);
  const answer = "聊天消息丢失";
  const second = await send("resolved",answer);
  assert.match(JSON.stringify(app.cloud.calls[2].body),/修复这个/);
  assert.match(JSON.stringify(app.cloud.calls[2].body),/要修复哪一处/);
  assert.equal(second.at(-1).event,"done");
  await send("resolved",answer);
  assert.equal(app.startedWorkers.length,1);
  const { messages } = await (await app.request(url)).json();
  assert.equal(messages.some(m => m.card?.type === "confirm"),false);
  assert.equal(messages.filter(m => m.card?.type === "task").length,1);
  const doc = F.parseLine(app.service.readDoc(app.project,app.startedWorkers[0].slug));
  assert.match(doc.asks[0].text,/no dropped messages/);
  assert.match(doc.asks[0].text,/聊天消息丢失/);
});

// When to Grill: only a key gap in goal, scope or expected result holds dispatch back.
// `earlier` is real chat sent first: each [person, bot] pair is one earlier turn with the bot's scripted reply.
async function dispatchOnce(t, { earlier = [], said, brief, title }) {
  const app = await createDispatchApp(t, { script: [
    ...earlier.map(([, reply]) => ({ reply })),
    { tool:"task", args:{ do:"create-line", title, task:brief } },
    { reply:"已启动任务。" }
  ] });
  const url = `/${app.botId}/messages`;
  for (const [i, [text]] of earlier.entries()) parseSse(await (await app.request(url, { id:"earlier-"+i, text })).text());
  const sent = parseSse(await (await app.request(url, { id:"now", text:said })).text());
  return { app, sent, url, now: app.cloud.calls[earlier.length] };
}

const CART_CHAT = [
  ["移动端购物车有个问题：从结算页返回后，商品数量会重置成 1。", "明白，结算页返回后购物车数量被重置。"],
];

test("a short request the chat already settles starts at once, with no question", async t => {
  const { app, sent, url, now } = await dispatchOnce(t, {
    earlier:CART_CHAT,
    said:"那个也修一下",
    brief:"修复移动端购物车：从结算页返回后商品数量会重置成 1。完成标准：返回后数量保持不变。",
    title:"购物车数量丢失",
  });
  // The model deciding to dispatch saw the earlier chat that settles what "那个" is.
  assert.match(JSON.stringify(now.body), /结算页返回后，商品数量会重置/);
  assert.match(JSON.stringify(now.body), /那个也修一下/);
  assert.equal(sent.at(-1).event, "done");
  assert.equal(app.startedWorkers.length, 1);
  const { messages } = await (await app.request(url)).json();
  assert.equal(messages.some(m => m.card?.type === "confirm"), false);
  assert.equal(messages.filter(m => m.card?.type === "task").length, 1);
  assert.equal(app.cloud.calls.length, CART_CHAT.length + 2);
  assert.doesNotMatch(JSON.stringify(app.cloud.calls.map(c => c.body)), /Not started/);
  const doc = F.parseLine(app.service.readDoc(app.project, app.startedWorkers[0].slug));
  assert.match(doc.asks[0].text, /结算页返回后商品数量/);
});

test("with the chat present, a brief that only echoes the short request is sent back to resolve it from the chat, not to the person", async t => {
  const app = await createDispatchApp(t, { script: [
    { reply:CART_CHAT[0][1] },
    { tool:"task", args:{ do:"create-line", task:"那个也修一下" } },
    { tool:"task", args:{ do:"create-line", title:"购物车数量丢失", task:"修复移动端购物车：从结算页返回后商品数量会重置成 1。完成标准：返回后数量保持不变。" } },
    { reply:"已启动任务。" }
  ] });
  const url = `/${app.botId}/messages`;
  parseSse(await (await app.request(url, { id:"earlier-0", text:CART_CHAT[0][0] })).text());
  const sent = parseSse(await (await app.request(url, { id:"now", text:"那个也修一下" })).text());
  assert.equal(sent.at(-1).event, "done");
  assert.match(JSON.stringify(app.cloud.calls[2].body), /If the chat shows what they mean/);
  assert.equal(app.startedWorkers.length, 1);
  const doc = F.parseLine(app.service.readDoc(app.project, app.startedWorkers[0].slug));
  assert.match(doc.asks[0].text, /结算页返回后商品数量/);
});

test("when the chat holds two issues and the request could mean either, nothing starts until the person picks one", async t => {
  const question = "要修哪一个？购物车数量重置，还是头像上传失败？";
  const app = await createDispatchApp(t, { script: [
    { reply:"记下了：购物车数量重置。" },
    { reply:"记下了：头像上传失败。" },
    { reply:question },
    { tool:"task", args:{ do:"create-line", title:"头像上传失败", task:"修复头像上传失败。完成标准：选择图片后头像能成功上传并显示。" } },
    { reply:"已启动任务。" }
  ] });
  const url = `/${app.botId}/messages`;
  const send = async (id, text) => parseSse(await (await app.request(url, { id, text })).text());
  await send("e0", "移动端购物车从结算页返回后数量会重置。");
  await send("e1", "还有，设置页上传头像总是失败。");
  const asked = await send("now", "修复这个");
  const askBody = JSON.stringify(app.cloud.calls[2].body);
  assert.match(askBody, /购物车从结算页返回后数量会重置/);
  assert.match(askBody, /上传头像总是失败/);
  assert.ok(asked.some(e => e.data.message?.text === question));
  assert.equal(app.startedWorkers.length, 0);
  await send("answer", "头像那个");
  assert.equal(app.startedWorkers.length, 1);
  const doc = F.parseLine(app.service.readDoc(app.project, app.startedWorkers[0].slug));
  assert.match(doc.asks[0].text, /头像上传失败/);
});

test("a request missing only small details starts at once and leaves them to the Task", async t => {
  const { app, sent } = await dispatchOnce(t, {
    said:"给设置页加个暗色模式",
    brief:"在设置页实现暗色模式。完成标准：设置页可切换到暗色，文字清晰可读。",
    title:"设置页暗色模式",
  });
  assert.equal(sent.at(-1).event, "done");
  assert.equal(app.startedWorkers.length, 1);
  const doc = F.parseLine(app.service.readDoc(app.project, app.startedWorkers[0].slug));
  assert.match(doc.asks[0].text, /暗色模式/);
  assert.doesNotMatch(JSON.stringify(app.cloud.calls.map(c => c.body)), /Not started/);
});
