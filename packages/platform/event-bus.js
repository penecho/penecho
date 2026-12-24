"use strict";
// Single in-process Server-Sent Events (SSE) push bus for PenEcho Lines.
// Coalesces rapid bursts sharing a coalesceKey into a single SSE frame, scopes delivery
// by optional projectId vs. global subscribers, enforces maxClients eviction, sends unref'd
// periodic heartbeats only while clients are connected, and cleans up with zero leaked handles.

const MAX_BACKPRESSURE_BYTES = 1024 * 1024;

function sanitizeEventName(type) {
  const clean = String(type || "message").replace(/[\r\n]+/g, " ").trim();
  return clean || "message";
}

function attachListener(emitter, event, fn) {
  if (emitter && typeof emitter.on === "function") emitter.on(event, fn);
}

function detachListener(emitter, event, fn) {
  if (!emitter) return;
  if (typeof emitter.off === "function") emitter.off(event, fn);
  else if (typeof emitter.removeListener === "function") emitter.removeListener(event, fn);
}

function createEventBus({ heartbeatMs = 25_000, coalesceMs = 80, maxClients = 64 } = {}) {
  const hbMs = Number.isFinite(Number(heartbeatMs)) ? Math.max(0, Math.trunc(Number(heartbeatMs))) : 25_000;
  const coalMs = Number.isFinite(Number(coalesceMs)) ? Math.max(0, Math.trunc(Number(coalesceMs))) : 80;
  const capClients = Number.isFinite(Number(maxClients)) ? Math.max(1, Math.trunc(Number(maxClients))) : 64;

  const clients = new Map(); // id -> client record (insertion order = eviction order)
  const pending = new Map(); // coalesceKey -> { key, type, projectId, payload, count, timer }
  let seq = 0;
  let nextClientId = 0;
  let heartbeatTimer = null;
  let closed = false;

  function stopHeartbeatIfIdle() {
    if (clients.size === 0 && heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function ensureHeartbeat() {
    if (hbMs <= 0 || heartbeatTimer || clients.size === 0 || closed) return;
    heartbeatTimer = setInterval(() => {
      for (const client of [...clients.values()]) {
        writeToClient(client, ": ping\n\n");
      }
    }, hbMs);
    if (typeof heartbeatTimer.unref === "function") heartbeatTimer.unref();
  }

  function removeClient(client, endStream = false) {
    if (!client || client.closed) return;
    client.closed = true;
    clients.delete(client.id);
    if (client.detachListeners) {
      try { client.detachListeners(); } catch {}
      client.detachListeners = null;
    }
    if (endStream && client.res) {
      try {
        if (!client.res.writableEnded && !client.res.destroyed && typeof client.res.end === "function") {
          client.res.end();
        }
      } catch {}
    }
    stopHeartbeatIfIdle();
  }

  function writeToClient(client, frame) {
    if (!client || client.closed) return false;
    const res = client.res;
    if (!res || res.destroyed || res.writableEnded || typeof res.write !== "function") {
      removeClient(client, false);
      return false;
    }
    if (typeof res.writableLength === "number" && res.writableLength > MAX_BACKPRESSURE_BYTES) {
      removeClient(client, true);
      return false;
    }
    try {
      res.write(frame);
      return true;
    } catch {
      removeClient(client, true);
      return false;
    }
  }

  function formatFrame(type, payload) {
    const id = ++seq;
    const eventName = sanitizeEventName(type);
    const dataObj = payload && typeof payload === "object" ? payload : { value: payload };
    return `id: ${id}\nevent: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`;
  }

  // Local waiters share the coalesced stream without opening an SSE socket.
  const lineWaiters = new Set();
  function onLineChange(wake) {
    if (!closed) lineWaiters.add(wake);
    return () => lineWaiters.delete(wake);
  }
  function deliver(type, payload, projectId = "") {
    if (closed) return 0;
    const pid = String(projectId || "").trim();
    if (type === "line-updated" && lineWaiters.size) {
      for (const wake of [...lineWaiters]) wake(pid, payload.slug);
    }
    const frame = formatFrame(type, payload);
    let delivered = 0;
    for (const client of [...clients.values()]) {
      const matches = !client.projectId || (Boolean(pid) && client.projectId === pid);
      if (!matches) continue;
      if (writeToClient(client, frame)) delivered++;
    }
    return delivered;
  }

  function flushEntry(entry) {
    if (!entry || closed) return 0;
    const payload = entry.count > 1
      ? { ...entry.payload, coalesced: entry.count }
      : { ...entry.payload };
    return deliver(entry.type, payload, entry.projectId);
  }

  function attach(req, res, { projectId = "" } = {}) {
    const pid = String(projectId || "").trim();
    if (closed || !res) {
      try {
        if (res && !res.writableEnded && !res.destroyed && typeof res.end === "function") res.end();
      } catch {}
      return { id: 0, close() {} };
    }

    // Evict oldest client(s) when at capacity so memory & open sockets remain strictly bounded.
    while (clients.size >= capClients) {
      const oldest = clients.values().next().value;
      if (!oldest) break;
      removeClient(oldest, true);
    }

    const headers = {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    };

    try {
      if (typeof res.writeHead === "function") {
        res.writeHead(200, headers);
      } else if (typeof res.setHeader === "function") {
        res.statusCode = 200;
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      }
      if (typeof res.flushHeaders === "function") res.flushHeaders();
    } catch {
      try { if (typeof res.end === "function" && !res.writableEnded) res.end(); } catch {}
      return { id: 0, close() {} };
    }

    const id = ++nextClientId;
    const client = {
      id,
      projectId: pid,
      req: req || null,
      res,
      closed: false,
      detachListeners: null,
    };

    const onDisconnect = () => removeClient(client, false);
    const onError = () => removeClient(client, true);

    attachListener(req, "close", onDisconnect);
    attachListener(req, "aborted", onDisconnect);
    attachListener(res, "close", onDisconnect);
    attachListener(res, "finish", onDisconnect);
    attachListener(res, "error", onError);

    client.detachListeners = () => {
      detachListener(req, "close", onDisconnect);
      detachListener(req, "aborted", onDisconnect);
      detachListener(res, "close", onDisconnect);
      detachListener(res, "finish", onDisconnect);
      detachListener(res, "error", onError);
    };

    clients.set(id, client);

    const readyFrame = formatFrame("ready", { ok: true, ts: Date.now() });
    if (!writeToClient(client, readyFrame)) {
      return { id, close() {} };
    }

    ensureHeartbeat();
    return {
      id,
      close() {
        removeClient(client, true);
      },
    };
  }

  function publish(type, payload = {}, { projectId = "", coalesceKey = "" } = {}) {
    if (closed) return false;
    const pid = String(projectId || "").trim();
    const key = String(coalesceKey || "").trim();
    const eventType = sanitizeEventName(type);
    const base = payload && typeof payload === "object" && !Array.isArray(payload)
      ? { ...payload }
      : { value: payload };

    if (key && coalMs > 0) {
      const existing = pending.get(key);
      if (existing) {
        existing.type = eventType;
        if (pid) existing.projectId = pid;
        existing.payload = { ...existing.payload, ...base };
        existing.count += 1;
        return true;
      }
      const entry = {
        key,
        type: eventType,
        projectId: pid,
        payload: base,
        count: 1,
        timer: null,
      };
      entry.timer = setTimeout(() => {
        pending.delete(key);
        flushEntry(entry);
      }, coalMs);
      if (typeof entry.timer.unref === "function") entry.timer.unref();
      pending.set(key, entry);
      return true;
    }

    deliver(eventType, base, pid);
    return true;
  }

  function emitCodeMapEvent(projectId, type, data = {}) {
    if (!projectId || !["code-map-job", "code-map-updated", "code-map-live"].includes(type)) return false;
    return publish(type, { ...data, projectId }, { projectId });
  }

  function emitProjectChange(projectId, data = {}) {
    const pid = String(projectId || "").trim();
    const payload = {
      ...(data && typeof data === "object" ? data : {}),
      projectId: pid,
      ts: data && typeof data === "object" && data.ts !== undefined ? data.ts : Date.now(),
    };
    return publish("project-changed", payload, {
      projectId: pid,
      coalesceKey: `project-changed:${pid}`,
    });
  }

  function emitLineEvent(projectId, slug, data = {}) {
    const pid = String(projectId || "").trim();
    const sl = String(slug || "").trim();
    const payload = {
      ...(data && typeof data === "object" ? data : {}),
      projectId: pid,
      slug: sl,
      ts: data && typeof data === "object" && data.ts !== undefined ? data.ts : Date.now(),
    };
    return publish("line-updated", payload, {
      projectId: pid,
      coalesceKey: `line-updated:${pid}:${sl}`,
    });
  }

  function emitActivity(projectId, data = {}) {
    const pid = String(projectId || "").trim();
    const payload = {
      ...(data && typeof data === "object" ? data : {}),
      projectId: pid,
      ts: data && typeof data === "object" && data.ts !== undefined ? data.ts : Date.now(),
    };
    return publish("activity", payload, {
      projectId: pid,
      coalesceKey: `activity:${pid}`,
    });
  }

  function flush() {
    if (closed || pending.size === 0) return 0;
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
    }
    for (const entry of entries) {
      flushEntry(entry);
    }
    return entries.length;
  }

  function clientCount() {
    return clients.size;
  }

  function close() {
    if (closed) return;
    closed = true;
    lineWaiters.clear();
    for (const entry of pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    pending.clear();
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    for (const client of [...clients.values()]) {
      removeClient(client, true);
    }
  }

  return {
    attach,
    onLineChange,
    publish,
    emitCodeMapEvent,
    emitProjectChange,
    emitLineEvent,
    emitActivity,
    clientCount,
    flush,
    close,
  };
}

module.exports = { createEventBus };
