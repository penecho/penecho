"use strict";

require("../helpers/safety.js");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const test = require("node:test");
const { createEventBus } = require("../../packages/platform/event-bus.js");

function makeMockClient({ failWriteAfter = Infinity } = {}) {
  const req = new EventEmitter();
  const res = new EventEmitter();
  res.statusCode = 0;
  res.headers = {};
  res.chunks = [];
  res.writableEnded = false;
  res.destroyed = false;
  res.flushed = false;
  let writeCount = 0;

  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    res.headers = { ...headers };
  };
  res.flushHeaders = () => {
    res.flushed = true;
  };
  res.write = (chunk) => {
    if (res.writableEnded || res.destroyed) throw new Error("write after end");
    writeCount++;
    if (writeCount > failWriteAfter) throw new Error("EPIPE broken pipe");
    res.chunks.push(String(chunk));
    return true;
  };
  res.end = () => {
    if (res.writableEnded) return;
    res.writableEnded = true;
    res.emit("finish");
    res.emit("close");
  };

  return { req, res };
}

function parseSseFrames(chunks) {
  const raw = chunks.join("");
  const blocks = raw.split("\n\n").filter(Boolean);
  return blocks.map(block => {
    if (block.startsWith(":")) {
      return { comment: block.slice(1).trim() };
    }
    const frame = { id: "", event: "", data: null };
    for (const line of block.split("\n")) {
      if (line.startsWith("id:")) frame.id = line.slice(3).trim();
      else if (line.startsWith("event:")) frame.event = line.slice(6).trim();
      else if (line.startsWith("data:")) {
        const text = line.slice(5).trim();
        frame.data = JSON.parse(text);
      }
    }
    return frame;
  });
}

function waitMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test("event-bus attach writes exact SSE headers, sends initial ready frame, and tracks clientCount", () => {
  const bus = createEventBus({ heartbeatMs: 60_000, coalesceMs: 50 });
  const { req, res } = makeMockClient();

  const handle = bus.attach(req, res, { projectId: "proj-1" });
  assert.equal(bus.clientCount(), 1);
  assert.equal(res.statusCode, 200);
  assert.equal(res.flushed, true);
  assert.deepEqual(res.headers, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const frames = parseSseFrames(res.chunks);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].event, "ready");
  assert.equal(frames[0].data.ok, true);
  assert.equal(typeof frames[0].data.ts, "number");
  assert.ok(Number(frames[0].id) >= 1);

  handle.close();
  assert.equal(bus.clientCount(), 0);
  assert.equal(res.writableEnded, true);
  // Idempotent close
  handle.close();
  bus.close();
});

test("event-bus coalesces 20 rapid updates sharing a coalesceKey into 1 SSE frame with latest fields & coalesced count", async () => {
  const bus = createEventBus({ heartbeatMs: 60_000, coalesceMs: 40 });
  const client = makeMockClient();
  bus.attach(client.req, client.res);

  // Publish 20 rapid updates sharing the same coalesceKey
  for (let i = 1; i <= 20; i++) {
    bus.publish("project-changed", {
      projectId: "proj-1",
      seqNum: i,
      ...(i === 1 ? { firstField: "kept" } : {}),
      latestField: `val-${i}`,
    }, { projectId: "proj-1", coalesceKey: "proj:proj-1" });
  }

  // Nothing flushed synchronously beyond initial ready frame
  assert.equal(parseSseFrames(client.res.chunks).length, 1);

  // Wait for coalesce window to elapse
  await waitMs(80);

  const frames = parseSseFrames(client.res.chunks);
  assert.equal(frames.length, 2); // ready + 1 coalesced frame
  assert.equal(frames[1].event, "project-changed");
  assert.equal(frames[1].data.projectId, "proj-1");
  assert.equal(frames[1].data.seqNum, 20);
  assert.equal(frames[1].data.firstField, "kept");
  assert.equal(frames[1].data.latestField, "val-20");
  assert.equal(frames[1].data.coalesced, 20);

  bus.close();
});

test("event-bus convenience helpers emit expected event types and flush() delivers immediately", () => {
  const bus = createEventBus({ heartbeatMs: 60_000, coalesceMs: 5000 });
  const client = makeMockClient();
  bus.attach(client.req, client.res);

  // Multiple bursts across all 3 helpers
  for (let i = 0; i < 5; i++) bus.emitProjectChange("proj-1", { rev: `r-${i}` });
  for (let i = 0; i < 4; i++) bus.emitLineEvent("proj-1", "task-a", { step: i });
  bus.emitLineEvent("proj-1", "task-b", { step: 99 }); // distinct slug -> separate coalesceKey!
  for (let i = 0; i < 3; i++) bus.emitActivity("proj-1", { count: i });

  assert.equal(parseSseFrames(client.res.chunks).length, 1); // only ready so far
  const flushedCount = bus.flush();
  assert.equal(flushedCount, 4);

  const frames = parseSseFrames(client.res.chunks).slice(1);
  assert.equal(frames.length, 4);

  assert.equal(frames[0].event, "project-changed");
  assert.equal(frames[0].data.projectId, "proj-1");
  assert.equal(frames[0].data.rev, "r-4");
  assert.equal(frames[0].data.coalesced, 5);

  assert.equal(frames[1].event, "line-updated");
  assert.equal(frames[1].data.slug, "task-a");
  assert.equal(frames[1].data.step, 3);
  assert.equal(frames[1].data.coalesced, 4);

  assert.equal(frames[2].event, "line-updated");
  assert.equal(frames[2].data.slug, "task-b");
  assert.equal(frames[2].data.step, 99);

  assert.equal(frames[3].event, "activity");
  assert.equal(frames[3].data.count, 2);
  assert.equal(frames[3].data.coalesced, 3);

  bus.close();
});

test("event-bus filters delivery strictly by projectId vs global subscribers", () => {
  const bus = createEventBus({ heartbeatMs: 60_000, coalesceMs: 0 });
  const globalClient = makeMockClient();
  const projAClient = makeMockClient();
  const projBClient = makeMockClient();

  bus.attach(globalClient.req, globalClient.res);
  bus.attach(projAClient.req, projAClient.res, { projectId: "proj-a" });
  bus.attach(projBClient.req, projBClient.res, { projectId: "proj-b" });

  bus.publish("line-updated", { slug: "a1" }, { projectId: "proj-a" });
  bus.publish("line-updated", { slug: "b1" }, { projectId: "proj-b" });
  bus.publish("system-notice", { msg: "global-only" }); // no projectId

  const globalEvents = parseSseFrames(globalClient.res.chunks).slice(1);
  const projAEvents = parseSseFrames(projAClient.res.chunks).slice(1);
  const projBEvents = parseSseFrames(projBClient.res.chunks).slice(1);

  assert.deepEqual(globalEvents.map(f => f.data.slug || f.data.msg), ["a1", "b1", "global-only"]);
  assert.deepEqual(projAEvents.map(f => f.data.slug), ["a1"]);
  assert.deepEqual(projBEvents.map(f => f.data.slug), ["b1"]);

  bus.close();
});

test("event-bus enforces maxClients by gracefully ending and evicting the oldest client", () => {
  const bus = createEventBus({ heartbeatMs: 60_000, coalesceMs: 0, maxClients: 3 });
  const c1 = makeMockClient();
  const c2 = makeMockClient();
  const c3 = makeMockClient();
  const c4 = makeMockClient();

  bus.attach(c1.req, c1.res);
  bus.attach(c2.req, c2.res);
  bus.attach(c3.req, c3.res);
  assert.equal(bus.clientCount(), 3);
  assert.equal(c1.res.writableEnded, false);

  // Attaching 4th client evicts c1 (oldest)
  bus.attach(c4.req, c4.res);
  assert.equal(bus.clientCount(), 3);
  assert.equal(c1.res.writableEnded, true);
  assert.equal(c2.res.writableEnded, false);
  assert.equal(c3.res.writableEnded, false);
  assert.equal(c4.res.writableEnded, false);

  bus.publish("ping-ev", { n: 1 });
  assert.equal(parseSseFrames(c1.res.chunks).length, 1); // only ready
  assert.equal(parseSseFrames(c2.res.chunks).length, 2);
  assert.equal(parseSseFrames(c3.res.chunks).length, 2);
  assert.equal(parseSseFrames(c4.res.chunks).length, 2);

  bus.close();
  assert.equal(bus.clientCount(), 0);
});

test("event-bus sends periodic heartbeats and automatically clears timer when last client disconnects", async () => {
  const bus = createEventBus({ heartbeatMs: 25, coalesceMs: 0 });
  const c1 = makeMockClient();
  bus.attach(c1.req, c1.res);

  await waitMs(80);
  const pings = parseSseFrames(c1.res.chunks).filter(f => f.comment === "ping");
  assert.ok(pings.length >= 1, `expected at least 1 heartbeat ping, got ${pings.length}`);

  // Disconnect last client -> timer stops cleanly and no more writes happen
  const countBeforeDisconnect = c1.res.chunks.length;
  c1.req.emit("close");
  assert.equal(bus.clientCount(), 0);

  await waitMs(60);
  assert.equal(c1.res.chunks.length, countBeforeDisconnect);

  bus.close();
});

test("event-bus immediately cleans up clients on req close, res close, res error, and write failure with zero leaked listeners", () => {
  const bus = createEventBus({ heartbeatMs: 60_000, coalesceMs: 0 });

  // 1) req close
  const c1 = makeMockClient();
  bus.attach(c1.req, c1.res);
  assert.equal(bus.clientCount(), 1);
  c1.req.emit("close");
  assert.equal(bus.clientCount(), 0);
  assert.equal(c1.req.listenerCount("close"), 0);
  assert.equal(c1.res.listenerCount("close"), 0);
  assert.equal(c1.res.listenerCount("error"), 0);

  // 2) res close
  const c2 = makeMockClient();
  bus.attach(c2.req, c2.res);
  c2.res.emit("close");
  assert.equal(bus.clientCount(), 0);

  // 3) res error
  const c3 = makeMockClient();
  bus.attach(c3.req, c3.res);
  c3.res.emit("error", new Error("ECONNRESET"));
  assert.equal(bus.clientCount(), 0);
  assert.equal(c3.res.writableEnded, true);

  // 4) write failure during publish drops bad client while healthy client still receives frame
  const bad = makeMockClient({ failWriteAfter: 1 }); // succeeds on ready, throws on first published frame
  const good = makeMockClient();
  bus.attach(bad.req, bad.res);
  bus.attach(good.req, good.res);
  assert.equal(bus.clientCount(), 2);

  bus.publish("update", { ok: true });
  assert.equal(bus.clientCount(), 1);
  assert.equal(bad.res.writableEnded, true);
  assert.equal(parseSseFrames(good.res.chunks).length, 2);

  bus.close();
  assert.equal(bus.clientCount(), 0);
});

test("event-bus streams over real HTTP server and closes cleanly with zero hanging sockets or timers", async t => {
  const bus = createEventBus({ heartbeatMs: 50, coalesceMs: 25, maxClients: 8 });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const projectId = url.searchParams.get("project") || "";
    bus.attach(req, res, { projectId });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  t.after(async () => {
    bus.close();
    await new Promise(resolve => server.close(resolve));
  });

  const received = [];
  let statusCode = 0;
  let contentType = "";
  let streamEnded = false;

  const gotUpdate = new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/api/lines/events?project=proj-http`, res => {
      statusCode = res.statusCode;
      contentType = String(res.headers["content-type"] || "");
      res.setEncoding("utf8");
      res.on("data", chunk => {
        received.push(chunk);
        const frames = parseSseFrames(received);
        if (frames.some(f => f.event === "line-updated")) resolve();
      });
      res.on("end", () => { streamEnded = true; });
      res.on("error", reject);
    });
    req.on("error", reject);
  });

  // Wait briefly for connection attach
  for (let i = 0; i < 40 && bus.clientCount() === 0; i++) await waitMs(10);
  assert.equal(bus.clientCount(), 1);

  // Rapid updates for another project should be filtered out; rapid updates for proj-http should coalesce
  bus.emitLineEvent("proj-other", "ignored-slug", { n: 1 });
  for (let i = 1; i <= 10; i++) {
    bus.emitLineEvent("proj-http", "live-slug", { n: i });
  }

  await gotUpdate;
  assert.equal(statusCode, 200);
  assert.equal(contentType, "text/event-stream; charset=utf-8");

  const frames = parseSseFrames(received).filter(f => !f.comment);
  assert.equal(frames[0].event, "ready");
  const lineFrames = frames.filter(f => f.event === "line-updated");
  assert.equal(lineFrames.length, 1);
  assert.equal(lineFrames[0].data.projectId, "proj-http");
  assert.equal(lineFrames[0].data.slug, "live-slug");
  assert.equal(lineFrames[0].data.n, 10);
  assert.equal(lineFrames[0].data.coalesced, 10);

  // Closing the bus ends the HTTP SSE stream cleanly
  bus.close();
  bus.close(); // idempotent
  for (let i = 0; i < 40 && !streamEnded; i++) await waitMs(10);
  assert.equal(streamEnded, true);
  assert.equal(bus.clientCount(), 0);
});

test("event-bus close cancels pending coalesced timers and ignores post-close publishes", async () => {
  const bus = createEventBus({ heartbeatMs: 25, coalesceMs: 30 });
  const c = makeMockClient();
  bus.attach(c.req, c.res);

  bus.publish("project-changed", { projectId: "proj-1", v: 1 }, { projectId: "proj-1", coalesceKey: "k1" });
  bus.close();
  assert.equal(bus.publish("project-changed", { projectId: "proj-1", v: 2 }), false);
  assert.equal(bus.flush(), 0);

  await waitMs(60);
  // Only the initial ready frame was ever written before close
  assert.equal(parseSseFrames(c.res.chunks).length, 1);
  assert.equal(bus.clientCount(), 0);
});
